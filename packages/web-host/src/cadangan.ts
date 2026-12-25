/**
 * Cadangan & pemulihan data Sorbit (WebUI).
 *
 * Hanya membungkus berkas penting: salinan utuh `aionui-backend.db` (lewat
 * `sqlite3.backup` agar WAL ikut masuk), `extension-states.json`,
 * `extension-user-states.json`, `builtin-assistants/`, dan `conversations/`.
 * Berkas besar/sementara (browser-profile, logs, runtime, unduh) dan
 * `kredensial.txt` tidak disertakan.
 *
 * Semua endpoint HTTP wajib terautentikasi ke backend `/api/auth/user`.
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const CADANGAN_API_PREFIX = '/cadangan-api/';
const MAX_UNGGAH_BYTES = 64 * 1024 * 1024;
const MAX_EKSTRAK_BYTES = 512 * 1024 * 1024;
const NAMA_DB_UTAMA = 'sorbit.db';
const NAMA_DB_LAMA = 'aionui-backend.db';
const DIR_TERTUNDA = '.pulihkan-tertunda';

// Berkas/direktori tambahan di dataDir yang ikut dicadangkan (opsional, tidak rahasia).
const EKSTRA_CADANGAN = ['extension-states.json', 'extension-user-states.json', 'builtin-assistants', 'conversations'];
const BERKAS_DIZINKAN = new Set([NAMA_DB_UTAMA, NAMA_DB_LAMA, ...EKSTRA_CADANGAN]);

async function pilihNamaDbAktif(dir: string): Promise<string | null> {
  if (await adaBerkas(path.join(dir, NAMA_DB_UTAMA))) return NAMA_DB_UTAMA;
  if (await adaBerkas(path.join(dir, NAMA_DB_LAMA))) return NAMA_DB_LAMA;
  return null;
}

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

const AUTH_CACHE_TTL_MS = 15_000;
const AUTH_CACHE_MAX = 64;
const cacheSesiSah = new Map<string, number>();
const sedangCekSesi = new Map<string, Promise<boolean>>();

function kunciSesi(cookie: string | undefined, authorization: string | undefined, backendPort: number): string {
  const h = createHash('sha256');
  h.update(String(backendPort));
  h.update('\0');
  h.update(typeof cookie === 'string' ? cookie : '');
  h.update('\0');
  h.update(typeof authorization === 'string' ? authorization : '');
  return h.digest('hex');
}

/** Bersihkan cache verifikasi sesi (mis. saat pengguna keluar lewat /logout). */
export function bersihkanCacheSesi(): void {
  cacheSesiSah.clear();
}

/** Verifikasi sesi dengan meneruskan header cookie/authorization ke backend `/api/auth/user`.
 *  Menyatukan cek serentak dan men-cache sesi sah singkat agar muatan banyak aset
 *  (seperti noVNC di `/peramban/*`) tidak memicu rate limit 429 pada `/api/auth/user`. */
export function sudahMasukHeader(
  cookie: string | undefined,
  authorization: string | undefined,
  backendPort: number
): Promise<boolean> {
  const kunci = kunciSesi(cookie, authorization, backendPort);
  const sekarang = Date.now();
  const kadaluarsa = cacheSesiSah.get(kunci);
  if (kadaluarsa !== undefined) {
    if (kadaluarsa > sekarang) return Promise.resolve(true);
    cacheSesiSah.delete(kunci);
  }
  const berjalan = sedangCekSesi.get(kunci);
  if (berjalan) return berjalan;

  const janji = new Promise<boolean>((resolve) => {
    const headers: Record<string, string> = {};
    if (typeof cookie === 'string' && cookie.length > 0) headers.cookie = cookie;
    if (typeof authorization === 'string' && authorization.length > 0) headers.authorization = authorization;
    const cek = http.request(
      { hostname: '127.0.0.1', port: backendPort, path: '/api/auth/user', method: 'GET', headers, timeout: 5000 },
      (r) => {
        r.resume();
        resolve(r.statusCode === 200);
      }
    );
    cek.on('timeout', () => {
      cek.destroy();
      resolve(false);
    });
    cek.on('error', () => resolve(false));
    cek.end();
  })
    .then((sah) => {
      if (sah) {
        if (cacheSesiSah.size >= AUTH_CACHE_MAX) {
          const pertama = cacheSesiSah.keys().next().value;
          if (pertama !== undefined) cacheSesiSah.delete(pertama);
        }
        cacheSesiSah.set(kunci, Date.now() + AUTH_CACHE_TTL_MS);
      }
      return sah;
    })
    .finally(() => {
      sedangCekSesi.delete(kunci);
    });

  sedangCekSesi.set(kunci, janji);
  return janji;
}

/** Verifikasi sesi dengan meneruskan cookie/auth dari IncomingMessage ke backend `/api/auth/user`. */
export function sudahMasuk(req: IncomingMessage, backendPort: number): Promise<boolean> {
  return sudahMasukHeader(
    typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined,
    typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
    backendPort
  );
}

function bacaBadanBiner(req: IncomingMessage, batasBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const potongan: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > batasBytes) {
        reject(new Error('TERLALU_BESAR'));
        req.destroy();
        return;
      }
      potongan.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(potongan)));
    req.on('error', reject);
  });
}

async function adaBerkas(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Buat arsip `.tar.gz` cadangan aman (WAL-safe) ke berkas sementara, siap di-stream. */
async function buatArsipCadanganBerkas(dataDir: string): Promise<{ arsipPath: string; ukuran: number; bersihkan: () => Promise<void> }> {
  const namaDb = await pilihNamaDbAktif(dataDir);
  if (!namaDb) {
    throw new Error('DB_TIDAK_DITEMUKAN');
  }
  const dbAsal = path.join(dataDir, namaDb);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-cadangan-'));
  const bersihkan = () => fs.rm(tmpDir, { recursive: true, force: true });
  try {
    const dbSalinan = path.join(tmpDir, namaDb);
    // Salin memakai sqlite3.backup agar transaksi di file -wal ikut terbawa utuh.
    await execFileAsync(
      'python3',
      [
        '-c',
        'import sqlite3, sys\nsrc = sqlite3.connect(sys.argv[1])\ndst = sqlite3.connect(sys.argv[2])\nsrc.backup(dst)\ndst.close()\nsrc.close()',
        dbAsal,
        dbSalinan,
      ],
      { timeout: 60_000 }
    );

    const arsipPath = path.join(tmpDir, 'cadangan.tar.gz');
    const argTar = ['-czf', arsipPath, '-C', tmpDir, namaDb];
    for (const nama of EKSTRA_CADANGAN) {
      if (await adaBerkas(path.join(dataDir, nama))) {
        argTar.push('-C', dataDir, nama);
      }
    }
    await execFileAsync('tar', argTar, { timeout: 60_000 });
    const st = await fs.stat(arsipPath);
    return { arsipPath, ukuran: st.size, bersihkan };
  } catch (err) {
    await bersihkan();
    throw err;
  }
}

/** Buat arsip `.tar.gz` cadangan aman (WAL-safe) dan kembalikan isinya sebagai Buffer. */
export async function buatArsipCadangan(dataDir: string): Promise<Buffer> {
  const { arsipPath, bersihkan } = await buatArsipCadanganBerkas(dataDir);
  try {
    return await fs.readFile(arsipPath);
  } finally {
    await bersihkan();
  }
}

/**
 * Validasi arsip `.tar.gz` (tolak path traversal/symlink, wajib ada DB lolos
 * `PRAGMA quick_check`) lalu simpan ke `<dataDir>/.pulihkan-tertunda`.
 */
export async function siapkanPemulihan(dataDir: string, arsip: Buffer): Promise<void> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-pulih-'));
  const arsipPath = path.join(tmpDir, 'unggah.tar.gz');
  const ekstrakDir = path.join(tmpDir, 'isi');
  const tertunda = path.join(dataDir, DIR_TERTUNDA);

  try {
    await fs.writeFile(arsipPath, arsip);
    await fs.mkdir(ekstrakDir, { recursive: true });

    // Validasi & ekstrak dengan Python tarfile agar path traversal, symlink, dan zip-bomb tertolak sejak awal.
    await execFileAsync(
      'python3',
      [
        '-c',
        `import os, sqlite3, sys, tarfile
arsip, tujuan = sys.argv[1], os.path.abspath(sys.argv[2])
diizinkan = set(sys.argv[3].split(','))
batas_total = int(sys.argv[4])
total_ekstrak = 0
with tarfile.open(arsip, 'r:gz') as tf:
    for m in tf.getmembers():
        if m.issym() or m.islnk() or m.isdev():
            raise ValueError('tautan/perangkat tidak diizinkan')
        bersih = os.path.normpath(m.name).lstrip('./')
        if not bersih or bersih == '.':
            continue
        if os.path.isabs(m.name) or bersih.startswith('..'):
            raise ValueError('jalur tidak sah')
        akar = bersih.split('/')[0]
        if akar not in diizinkan:
            raise ValueError('berkas di luar cakupan cadangan: ' + akar)
        target = os.path.abspath(os.path.join(tujuan, bersih))
        if target != tujuan and not target.startswith(tujuan + os.sep):
            raise ValueError('keluar direktori')
        if m.isdir():
            os.makedirs(target, exist_ok=True)
        elif m.isfile():
            os.makedirs(os.path.dirname(target), exist_ok=True)
            src = tf.extractfile(m)
            with open(target, 'wb') as out:
                while True:
                    potong = src.read(65536)
                    if not potong:
                        break
                    total_ekstrak += len(potong)
                    if total_ekstrak > batas_total:
                        raise ValueError('ukuran hasil ekstraksi melebihi batas aman')
                    out.write(potong)
db_sorbit = os.path.join(tujuan, 'sorbit.db')
db_lama = os.path.join(tujuan, 'aionui-backend.db')
db = db_sorbit if os.path.isfile(db_sorbit) else db_lama
if not os.path.isfile(db):
    raise ValueError('sorbit.db maupun aionui-backend.db tidak ditemukan dalam arsip')
con = sqlite3.connect(db)
res = con.execute('PRAGMA quick_check').fetchone()
con.close()
if not res or res[0] != 'ok':
    raise ValueError('database rusak: ' + str(res))`,
        arsipPath,
        ekstrakDir,
        Array.from(BERKAS_DIZINKAN).join(','),
        String(MAX_EKSTRAK_BYTES),
      ],
      { timeout: 60_000 }
    );

    // Pindahkan secara bersih ke .pulihkan-tertunda di dalam dataDir.
    const staging = path.join(dataDir, `.pulihkan-tmp-${process.pid}-${Date.now()}`);
    await fs.cp(ekstrakDir, staging, { recursive: true });
    await fs.rm(tertunda, { recursive: true, force: true });
    await fs.rename(staging, tertunda);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Terapkan pemulihan tertunda sebelum backend SQLite dibuka (`webui.ts`).
 * Menyimpan DB lama sebagai `.sebelum-pulihkan` dan membuang `-wal`/`-shm` lama.
 */
export async function terapkanPemulihanTertunda(dataDir: string): Promise<boolean> {
  const tertunda = path.join(dataDir, DIR_TERTUNDA);
  const namaDb = await pilihNamaDbAktif(tertunda);
  if (!namaDb) return false;

  const dbSekarang = path.join(dataDir, namaDb);
  if (await adaBerkas(dbSekarang)) {
    const cadanganDarurat = path.join(dataDir, `${namaDb}.sebelum-pulihkan`);
    await fs.rm(cadanganDarurat, { force: true });
    await fs.rename(dbSekarang, cadanganDarurat);
  }
  await fs.rm(path.join(dataDir, `${namaDb}-wal`), { force: true });
  await fs.rm(path.join(dataDir, `${namaDb}-shm`), { force: true });

  const entri = await fs.readdir(tertunda);
  for (const nama of entri) {
    if (!BERKAS_DIZINKAN.has(nama)) continue;
    const asal = path.join(tertunda, nama);
    const tujuan = path.join(dataDir, nama);
    await fs.rm(tujuan, { recursive: true, force: true });
    await fs.rename(asal, tujuan);
  }
  await fs.rm(tertunda, { recursive: true, force: true });
  return true;
}

export async function layaniCadanganApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  dataDir: string
): Promise<void> {
  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { error: 'PERLU_MASUK' });
    return;
  }

  const aksi = url.pathname.slice(CADANGAN_API_PREFIX.length);

  if (aksi === 'status' && req.method === 'GET') {
    const adaTertunda = (await pilihNamaDbAktif(path.join(dataDir, DIR_TERTUNDA))) !== null;
    const namaDbAktif = await pilihNamaDbAktif(dataDir);
    let ukuranDbBytes = 0;
    if (namaDbAktif) {
      try {
        ukuranDbBytes = (await fs.stat(path.join(dataDir, namaDbAktif))).size;
      } catch {
        ukuranDbBytes = 0;
      }
    }
    kirimJson(res, 200, { adaTertunda, ukuranDbBytes });
    return;
  }

  if (aksi === 'unduh' && req.method === 'GET') {
    try {
      const { arsipPath, ukuran, bersihkan } = await buatArsipCadanganBerkas(dataDir);
      const tgl = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, (m) => (m === 'T' ? '-' : ''));
      res.writeHead(200, {
        'content-type': 'application/gzip',
        'content-disposition': `attachment; filename="sorbit-cadangan-${tgl}.tar.gz"`,
        'content-length': String(ukuran),
        'cache-control': 'no-store',
      });
      const stream = createReadStream(arsipPath);
      const selesai = () => {
        void bersihkan();
      };
      stream.once('error', () => {
        res.destroy();
        selesai();
      });
      res.once('close', selesai);
      res.once('finish', selesai);
      stream.pipe(res);
    } catch (galat) {
      kirimJson(res, 500, { error: galat instanceof Error ? galat.message : 'GAGAL_CADANGAN' });
    }
    return;
  }

  if (aksi === 'pulihkan' && req.method === 'POST') {
    let badan: Buffer;
    try {
      badan = await bacaBadanBiner(req, MAX_UNGGAH_BYTES);
    } catch (galat) {
      const kode = galat instanceof Error && galat.message === 'TERLALU_BESAR' ? 413 : 400;
      kirimJson(res, kode, { error: kode === 413 ? 'BERKAS_TERLALU_BESAR' : 'GAGAL_BACA' });
      return;
    }
    if (badan.length === 0) {
      kirimJson(res, 400, { error: 'ARSIP_KOSONG' });
      return;
    }
    try {
      await siapkanPemulihan(dataDir, badan);
      kirimJson(res, 200, { ok: true, perluRestart: true });
    } catch (galat) {
      kirimJson(res, 400, { error: galat instanceof Error ? galat.message : 'ARSIP_TIDAK_SAH' });
    }
    return;
  }

  if (aksi === 'batal' && req.method === 'POST') {
    await fs.rm(path.join(dataDir, DIR_TERTUNDA), { recursive: true, force: true });
    kirimJson(res, 200, { ok: true });
    return;
  }

  kirimJson(res, 404, { error: 'AKSI_TIDAK_DIKENAL' });
}
