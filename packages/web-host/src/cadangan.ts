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
import fs from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const CADANGAN_API_PREFIX = '/cadangan-api/';
const MAX_UNGGAH_BYTES = 64 * 1024 * 1024;
const NAMA_DB = 'aionui-backend.db';
const DIR_TERTUNDA = '.pulihkan-tertunda';

// Berkas/direktori tambahan di dataDir yang ikut dicadangkan (opsional, tidak rahasia).
const EKSTRA_CADANGAN = ['extension-states.json', 'extension-user-states.json', 'builtin-assistants', 'conversations'];
const BERKAS_DIZINKAN = new Set([NAMA_DB, ...EKSTRA_CADANGAN]);

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

/** Verifikasi sesi dengan meneruskan cookie/auth ke backend `/api/auth/user`. */
export function sudahMasuk(req: IncomingMessage, backendPort: number): Promise<boolean> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {};
    if (typeof req.headers.cookie === 'string') headers.cookie = req.headers.cookie;
    if (typeof req.headers.authorization === 'string') headers.authorization = req.headers.authorization;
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
  });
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

/** Buat arsip `.tar.gz` cadangan aman (WAL-safe) dan kembalikan isinya sebagai Buffer. */
export async function buatArsipCadangan(dataDir: string): Promise<Buffer> {
  const dbAsal = path.join(dataDir, NAMA_DB);
  if (!(await adaBerkas(dbAsal))) {
    throw new Error('DB_TIDAK_DITEMUKAN');
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-cadangan-'));
  try {
    const dbSalinan = path.join(tmpDir, NAMA_DB);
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
    const argTar = ['-czf', arsipPath, '-C', tmpDir, NAMA_DB];
    for (const nama of EKSTRA_CADANGAN) {
      if (await adaBerkas(path.join(dataDir, nama))) {
        argTar.push('-C', dataDir, nama);
      }
    }
    await execFileAsync('tar', argTar, { timeout: 60_000 });
    return await fs.readFile(arsipPath);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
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

    // Validasi & ekstrak dengan Python tarfile agar path traversal dan symlink tertolak sejak awal.
    await execFileAsync(
      'python3',
      [
        '-c',
        `import os, sqlite3, sys, tarfile
arsip, tujuan = sys.argv[1], os.path.abspath(sys.argv[2])
diizinkan = set(sys.argv[3].split(','))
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
                out.write(src.read())
db = os.path.join(tujuan, 'aionui-backend.db')
if not os.path.isfile(db):
    raise ValueError('aionui-backend.db tidak ditemukan dalam arsip')
con = sqlite3.connect(db)
res = con.execute('PRAGMA quick_check').fetchone()
con.close()
if not res or res[0] != 'ok':
    raise ValueError('database rusak: ' + str(res))`,
        arsipPath,
        ekstrakDir,
        Array.from(BERKAS_DIZINKAN).join(','),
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
  const dbBaru = path.join(tertunda, NAMA_DB);
  if (!(await adaBerkas(dbBaru))) return false;

  const dbSekarang = path.join(dataDir, NAMA_DB);
  if (await adaBerkas(dbSekarang)) {
    const cadanganDarurat = path.join(dataDir, `${NAMA_DB}.sebelum-pulihkan`);
    await fs.rm(cadanganDarurat, { force: true });
    await fs.rename(dbSekarang, cadanganDarurat);
  }
  await fs.rm(path.join(dataDir, `${NAMA_DB}-wal`), { force: true });
  await fs.rm(path.join(dataDir, `${NAMA_DB}-shm`), { force: true });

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
    const adaTertunda = await adaBerkas(path.join(dataDir, DIR_TERTUNDA, NAMA_DB));
    let ukuranDbBytes = 0;
    try {
      ukuranDbBytes = (await fs.stat(path.join(dataDir, NAMA_DB))).size;
    } catch {
      ukuranDbBytes = 0;
    }
    kirimJson(res, 200, { adaTertunda, ukuranDbBytes });
    return;
  }

  if (aksi === 'unduh' && req.method === 'GET') {
    try {
      const buf = await buatArsipCadangan(dataDir);
      const tgl = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, (m) => (m === 'T' ? '-' : ''));
      res.writeHead(200, {
        'content-type': 'application/gzip',
        'content-disposition': `attachment; filename="sorbit-cadangan-${tgl}.tar.gz"`,
        'content-length': String(buf.length),
        'cache-control': 'no-store',
      });
      res.end(buf);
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
