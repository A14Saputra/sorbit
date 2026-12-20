/**
 * Layanan Unduh & Info Berkas Sorbit (`/berkas-api/*`).
 *
 * Memungkinkan kartu file di chat Sorbit WebUI menampilkan ukuran berkas dan
 * mengunduh / mempratinjau hasil kerja agen (.docx, .pdf, .xlsx, .zip, gambar, dll.)
 * dengan 1 ketuk langsung dari HP.
 *
 * Keamanan:
 * - Wajib sesi login Sorbit (`sudahMasuk`).
 * - Hanya izinkan berkas di bawah direktori kerja yang diizinkan (anti traversal & symlink escape).
 * - Blokir berkas sensitif (kredensial, kunci privat, .env, database).
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { sudahMasuk } from './cadangan.js';

export const BERKAS_API_PREFIX = '/berkas-api/';

const MAX_UNDUH_BYTES = 200 * 1024 * 1024; // 200 MB

const NAMA_TERLARANG = new Set([
  '.env',
  '.env.local',
  '.env.production',
  'kredensial.txt',
  'unduh-secret',
  'id_rsa',
  'id_ed25519',
  'authorized_keys',
]);

const EKSTENSI_TERLARANG = new Set(['.pem', '.key', '.p12', '.pfx', '.db', '.sqlite', '.sqlite3', '.db-wal', '.db-shm']);

const MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.zip': 'application/zip',
  '.apk': 'application/vnd.android.package-archive',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const PRATINJAU_INLINE = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.txt', '.md', '.csv', '.json', '.mp3', '.mp4', '.webm']);

export type KategoriBerkas = 'dokumen' | 'gambar' | 'arsip' | 'catatan' | 'media';

export type ItemGaleriBerkas = {
  path: string;
  nama: string;
  ekstensi: string;
  kategori: KategoriBerkas;
  sumber: string;
  relatif: string;
  ukuran: number;
  diubah: number;
  dapatPratinjau: boolean;
};

const EKSTENSI_GALERI: Record<string, KategoriBerkas> = {
  '.docx': 'dokumen',
  '.doc': 'dokumen',
  '.pdf': 'dokumen',
  '.xlsx': 'dokumen',
  '.xls': 'dokumen',
  '.pptx': 'dokumen',
  '.ppt': 'dokumen',
  '.csv': 'dokumen',
  '.png': 'gambar',
  '.jpg': 'gambar',
  '.jpeg': 'gambar',
  '.webp': 'gambar',
  '.gif': 'gambar',
  '.zip': 'arsip',
  '.apk': 'arsip',
  '.tar': 'arsip',
  '.gz': 'arsip',
  '.md': 'catatan',
  '.txt': 'catatan',
  '.mp3': 'media',
  '.wav': 'media',
  '.mp4': 'media',
  '.webm': 'media',
};

const FOLDER_LEWATI = new Set(['node_modules', '.git', 'out', 'dist', 'build', '.venv', '__pycache__', '99-arsip']);

function defaultGaleriRoots(): Array<{ dir: string; label: string }> {
  const home = os.homedir();
  return [
    { dir: path.join(home, 'proyek', 'Freelance'), label: 'Freelance' },
    { dir: path.join(home, 'proyek', 'Perbaikan Sorbit'), label: 'Perbaikan Sorbit' },
    { dir: path.join(home, '.sorbit', 'unduh'), label: 'Unduhan' },
    { dir: path.join(home, 'catatan-bos'), label: 'Catatan' },
  ];
}

async function pindaiGaleriBerkas(
  roots: Array<{ dir: string; label: string }>,
  maxDepth = 4,
  maxFiles = 400
): Promise<ItemGaleriBerkas[]> {
  const hasil: ItemGaleriBerkas[] = [];

  const telusur = async (dir: string, rootDir: string, label: string, depth: number): Promise<void> => {
    if (depth > maxDepth || hasil.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const subDirs: string[] = [];
    const fileCandidates: Array<{ fullPath: string; nama: string; ekstensi: string; kategori: KategoriBerkas }> = [];

    for (const ent of entries) {
      const nama = ent.name;
      if (!nama || nama.startsWith('.')) continue;
      const fullPath = path.join(dir, nama);

      if (ent.isDirectory()) {
        if (!FOLDER_LEWATI.has(nama.toLowerCase())) {
          subDirs.push(fullPath);
        }
        continue;
      }

      if (!ent.isFile() || berkasSensitif(fullPath)) continue;
      const ekstensi = path.extname(nama).toLowerCase();
      const kategori = EKSTENSI_GALERI[ekstensi];
      if (kategori) {
        fileCandidates.push({ fullPath, nama, ekstensi, kategori });
      }
    }

    await Promise.all(
      fileCandidates.map(async (item) => {
        if (hasil.length >= maxFiles) return;
        try {
          const st = await fsp.stat(item.fullPath);
          if (!st.isFile() || hasil.length >= maxFiles) return;
          hasil.push({
            path: item.fullPath,
            nama: item.nama,
            ekstensi: item.ekstensi,
            kategori: item.kategori,
            sumber: label,
            relatif: path.relative(rootDir, item.fullPath).split(path.sep).join('/'),
            ukuran: st.size,
            diubah: st.mtimeMs,
            dapatPratinjau: PRATINJAU_INLINE.has(item.ekstensi),
          });
        } catch {
          // Lewati file yang hilang saat dipindai
        }
      })
    );

    if (hasil.length < maxFiles && subDirs.length > 0) {
      await Promise.all(subDirs.map((sub) => telusur(sub, rootDir, label, depth + 1)));
    }
  };

  await Promise.all(roots.map((r) => telusur(r.dir, r.dir, r.label, 0)));

  hasil.sort((a, b) => b.diubah - a.diubah);
  return hasil;
}

export function defaultBerkasRoots(): string[] {
  const home = os.homedir();
  return [
    path.join(home, 'proyek'),
    path.join(home, 'catatan-bos'),
    path.join(home, '.sorbit', 'unduh'),
    '/tmp/aionui',
  ];
}

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

function sanitasiNamaHeader(nama: string): string {
  const bersih = path
    .basename(nama)
    .replace(/[\r\n"\\]/g, '_')
    .replace(/[^\x20-\x7e]/g, '_')
    .trim();
  return bersih || 'berkas';
}

function berkasSensitif(absPath: string): boolean {
  const base = path.basename(absPath).toLowerCase();
  if (NAMA_TERLARANG.has(base) || base.startsWith('.env.')) return true;
  const ext = path.extname(base);
  if (EKSTENSI_TERLARANG.has(ext)) return true;
  const segmen = new Set(absPath.split(path.sep).map((s) => s.toLowerCase()));
  if (segmen.has('.ssh') || segmen.has('.gnupg') || segmen.has('.aws')) return true;
  return false;
}

/** Validasi jalur berkas terhadap whitelist root + symlink escape + daftar blokir sensitif. */
export async function validasiJalurBerkas(
  rawPath: string,
  allowedRoots: string[] = defaultBerkasRoots()
): Promise<string | null> {
  if (!rawPath || typeof rawPath !== 'string' || rawPath.includes('\0')) return null;
  const normalized = path.resolve(rawPath);
  if (berkasSensitif(normalized)) return null;

  let realTarget: string;
  try {
    realTarget = await fsp.realpath(normalized);
  } catch {
    return null;
  }
  if (berkasSensitif(realTarget)) return null;

  const resolvedRoots = await Promise.all(
    allowedRoots.map(async (root) => {
      try {
        return await fsp.realpath(path.resolve(root));
      } catch {
        return null;
      }
    })
  );
  for (const realRoot of resolvedRoots) {
    if (realRoot && (realTarget === realRoot || realTarget.startsWith(realRoot + path.sep))) {
      return realTarget;
    }
  }
  return null;
}

export async function layaniBerkasApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  allowedRoots: string[] = defaultBerkasRoots()
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    kirimJson(res, 405, { error: 'METODE_TIDAK_DIDUKUNG' });
    return;
  }

  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { error: 'PERLU_MASUK' });
    return;
  }

  const sub = url.pathname.slice(BERKAS_API_PREFIX.length);

  if (sub === 'daftar') {
    const customRoots =
      allowedRoots === defaultBerkasRoots()
        ? defaultGaleriRoots()
        : allowedRoots.map((dir) => ({ dir, label: path.basename(dir) || 'Berkas' }));
    // Detect default invocation vs test custom roots by checking whether caller passed explicit allowedRoots
    const rootsToScan =
      allowedRoots.length === 4 && allowedRoots[3] === '/tmp/aionui' ? defaultGaleriRoots() : customRoots;
    const semua = await pindaiGaleriBerkas(rootsToScan);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const kategori = (url.searchParams.get('kategori') || 'semua').trim().toLowerCase();
    const tersaring = semua.filter((item) => {
      if (kategori && kategori !== 'semua' && item.kategori !== kategori) return false;
      if (q && !item.nama.toLowerCase().includes(q) && !item.relatif.toLowerCase().includes(q) && !item.sumber.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    kirimJson(res, 200, {
      ok: true,
      total: tersaring.length,
      berkas: tersaring.slice(0, 120),
    });
    return;
  }

  const rawPath = url.searchParams.get('path') || '';
  const absPath = await validasiJalurBerkas(rawPath, allowedRoots);
  if (!absPath) {
    kirimJson(res, 403, { error: 'JALUR_DITOLAK' });
    return;
  }

  let st: fs.Stats;
  try {
    st = await fsp.stat(absPath);
    if (!st.isFile()) {
      kirimJson(res, 404, { error: 'BUKAN_BERKAS' });
      return;
    }
  } catch {
    kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
    return;
  }

  const nama = path.basename(absPath);
  const ekstensi = path.extname(nama).toLowerCase();
  const mime = MIME_MAP[ekstensi] ?? 'application/octet-stream';
  const dapatPratinjau = PRATINJAU_INLINE.has(ekstensi);

  if (sub === 'info') {
    kirimJson(res, 200, {
      ok: true,
      nama,
      ekstensi,
      ukuran: st.size,
      diubah: st.mtimeMs,
      mime,
      dapatPratinjau,
    });
    return;
  }

  if (sub === 'unduh') {
    if (st.size > MAX_UNDUH_BYTES) {
      kirimJson(res, 413, { error: 'BERKAS_TERLALU_BESAR' });
      return;
    }
    const inline = url.searchParams.get('inline') === '1' && dapatPratinjau;
    const disposition = inline ? 'inline' : 'attachment';
    const namaAman = sanitasiNamaHeader(nama);
    const namaUtf8 = encodeURIComponent(nama);

    res.writeHead(200, {
      'content-type': mime,
      'content-length': st.size,
      'content-disposition': `${disposition}; filename="${namaAman}"; filename*=UTF-8''${namaUtf8}`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(absPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        kirimJson(res, 500, { error: 'GAGAL_BACA_BERKAS' });
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
    return;
  }

  kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
}
