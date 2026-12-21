/**
 * Layanan Checkpoint & Undo Berkas 1-Ketuk Sorbit (`/rollback-api/*`).
 *
 * Memungkinkan Bos mengembalikan perubahan berkas dari 1 giliran agen AI
 * (ala Codex / Claude Code Checkpoints) langsung dari HP dengan 1 ketuk.
 *
 * Keamanan:
 * - Wajib sesi login Sorbit (`sudahMasuk`).
 * - Hanya izinkan berkas di bawah direktori kerja yang diizinkan (anti path traversal & symlink escape).
 * - Blokir berkas sensitif (kredensial, kunci privat, .env, database).
 * - Selalu simpan cadangan salinan terakhir di `~/.sorbit/rollback-snapshots/` sebelum memulihkan.
 */

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { sudahMasuk } from './cadangan.js';

const execFileAsync = promisify(execFile);

export const ROLLBACK_API_PREFIX = '/rollback-api/';

const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_ITEMS = 30;
const MAX_SNAPSHOTS = 40;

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

export interface RollbackRequestItem {
  path: string;
  oldText?: string;
  wasCreated?: boolean;
}

export interface RollbackOptions {
  allowedRoots?: string[];
  snapshotDir?: string;
}

function defaultAllowedRoots(): string[] {
  const home = os.homedir();
  return [
    path.join(home, 'proyek'),
    path.join(home, 'catatan-bos'),
    path.join(home, '.sorbit'),
    '/tmp',
  ];
}

function defaultSnapshotDir(): string {
  return path.join(os.homedir(), '.sorbit', 'rollback-snapshots');
}

function kirimJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(payload));
}

async function bacaJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('BODY_TERLALU_BESAR');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as unknown;
}

async function resolveSafePath(rawPath: string, allowedRoots: string[]): Promise<string | null> {
  if (!rawPath || typeof rawPath !== 'string' || !path.isAbsolute(rawPath)) return null;
  const normalized = path.resolve(rawPath);
  const baseName = path.basename(normalized).toLowerCase();
  const ext = path.extname(normalized).toLowerCase();
  if (NAMA_TERLARANG.has(baseName) || EKSTENSI_TERLARANG.has(ext)) return null;

  // Pastikan induk ada atau dapat di-realpath agar symlink tidak lolos keluar root.
  let checkTarget = normalized;
  try {
    checkTarget = await fsp.realpath(normalized);
  } catch {
    try {
      const parentReal = await fsp.realpath(path.dirname(normalized));
      checkTarget = path.join(parentReal, path.basename(normalized));
    } catch {
      checkTarget = normalized;
    }
  }

  const resolvedRoots = await Promise.all(
    allowedRoots.map(async (root) => {
      const resolved = path.resolve(root);
      try {
        return await fsp.realpath(resolved);
      } catch {
        return resolved;
      }
    })
  );

  for (const realRoot of resolvedRoots) {
    if (checkTarget === realRoot || checkTarget.startsWith(realRoot + path.sep)) {
      return checkTarget;
    }
  }
  return null;
}

async function simpanSnapshotAman(filePath: string, snapshotDir: string): Promise<void> {
  try {
    const st = await fsp.stat(filePath);
    if (!st.isFile()) return;
    await fsp.mkdir(snapshotDir, { recursive: true });
    const safeName = path.basename(filePath).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60);
    const hash = crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 8);
    const snapPath = path.join(snapshotDir, `${Date.now()}-${hash}-${safeName}`);
    await fsp.copyFile(filePath, snapPath);

    // Pangkas snapshot lama agar disk tidak penuh.
    const entries = await fsp.readdir(snapshotDir);
    if (entries.length > MAX_SNAPSHOTS) {
      const sorted = entries.toSorted();
      const hapus = sorted.slice(0, entries.length - MAX_SNAPSHOTS);
      await Promise.all(hapus.map((name) => fsp.unlink(path.join(snapshotDir, name)).catch(() => {})));
    }
  } catch {
    // Abaikan bila berkas memang belum ada di disk.
  }
}

async function pulihkanViaGit(filePath: string): Promise<{ ok: boolean; alasan?: string }> {
  const dir = path.dirname(filePath);
  try {
    const { stdout: topOut } = await execFileAsync('git', ['rev-parse', '--show-toplevel'], {
      cwd: dir,
      timeout: 5000,
    });
    const repoRoot = topOut.trim();
    if (!repoRoot) return { ok: false, alasan: 'Bukan repositori git' };
    const relPath = path.relative(repoRoot, filePath);
    if (!relPath || relPath.startsWith('..')) return { ok: false, alasan: 'Di luar repositori git' };

    // Cek apakah berkas dilacak di HEAD
    try {
      await execFileAsync('git', ['cat-file', '-e', `HEAD:${relPath}`], { cwd: repoRoot, timeout: 5000 });
      await execFileAsync('git', ['checkout', 'HEAD', '--', relPath], { cwd: repoRoot, timeout: 8000 });
      return { ok: true };
    } catch {
      // Berkas baru (untracked) → hapus berkas buatan giliran ini (snapshot sudah tersimpan)
      await fsp.unlink(filePath).catch(() => {});
      return { ok: true };
    }
  } catch {
    return { ok: false, alasan: 'Tidak ada snapshot isi lama dan bukan repositori git' };
  }
}

async function pulihkanSatuItem(
  item: RollbackRequestItem,
  allowedRoots: string[],
  snapshotDir: string
): Promise<{ ok: boolean; path: string; alasan?: string }> {
  const safePath = await resolveSafePath(item.path, allowedRoots);
  if (!safePath) {
    return { ok: false, path: item.path, alasan: 'Lokasi berkas tidak diizinkan untuk Undo' };
  }

  await simpanSnapshotAman(safePath, snapshotDir);

  try {
    if (item.wasCreated === true && (!item.oldText || item.oldText.length === 0)) {
      await fsp.unlink(safePath).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err;
      });
      return { ok: true, path: safePath };
    }

    if (typeof item.oldText === 'string') {
      await fsp.mkdir(path.dirname(safePath), { recursive: true });
      await fsp.writeFile(safePath, item.oldText, 'utf8');
      return { ok: true, path: safePath };
    }

    const gitResult = await pulihkanViaGit(safePath);
    if (gitResult.ok) {
      return { ok: true, path: safePath };
    }
    return { ok: false, path: safePath, alasan: gitResult.alasan ?? 'Gagal memulihkan lewat git' };
  } catch (err) {
    return {
      ok: false,
      path: safePath,
      alasan: err instanceof Error ? err.message : 'Gagal menulis ulang berkas',
    };
  }
}

export async function jalankanRollback(
  items: RollbackRequestItem[],
  options?: RollbackOptions
): Promise<{ ok: boolean; dipulihkan: string[]; gagal: Array<{ path: string; alasan: string }> }> {
  const allowedRoots = options?.allowedRoots ?? defaultAllowedRoots();
  const snapshotDir = options?.snapshotDir ?? defaultSnapshotDir();
  const hasil = await Promise.all(
    items.slice(0, MAX_ITEMS).map((item) => pulihkanSatuItem(item, allowedRoots, snapshotDir))
  );

  const dipulihkan: string[] = [];
  const gagal: Array<{ path: string; alasan: string }> = [];
  for (const r of hasil) {
    if (r.ok) {
      dipulihkan.push(r.path);
    } else {
      gagal.push({ path: r.path, alasan: r.alasan ?? 'Gagal memulihkan berkas' });
    }
  }

  return {
    ok: dipulihkan.length > 0 && gagal.length === 0,
    dipulihkan,
    gagal,
  };
}

export async function layaniRollbackApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  options?: RollbackOptions
): Promise<void> {
  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { ok: false, error: 'PERLU_MASUK' });
    return;
  }

  const subPath = url.pathname.slice(ROLLBACK_API_PREFIX.length);
  if (req.method === 'POST' && subPath === 'pulihkan') {
    let body: unknown;
    try {
      body = await bacaJsonBody(req);
    } catch (err) {
      const msg = err instanceof Error && err.message === 'BODY_TERLALU_BESAR' ? 'Payload terlalu besar' : 'JSON tidak valid';
      kirimJson(res, 400, { ok: false, error: msg });
      return;
    }

    const items = (body as { items?: unknown })?.items;
    if (!Array.isArray(items) || items.length === 0) {
      kirimJson(res, 400, { ok: false, error: 'Daftar berkas kosong' });
      return;
    }

    const validItems: RollbackRequestItem[] = [];
    for (const raw of items) {
      if (raw && typeof raw === 'object' && typeof (raw as { path?: unknown }).path === 'string') {
        const obj = raw as { path: string; oldText?: unknown; wasCreated?: unknown };
        validItems.push({
          path: obj.path,
          oldText: typeof obj.oldText === 'string' ? obj.oldText : undefined,
          wasCreated: typeof obj.wasCreated === 'boolean' ? obj.wasCreated : undefined,
        });
      }
    }

    if (validItems.length === 0) {
      kirimJson(res, 400, { ok: false, error: 'Tidak ada berkas valid' });
      return;
    }

    const result = await jalankanRollback(validItems, options);
    kirimJson(res, result.dipulihkan.length > 0 ? 200 : 422, result);
    return;
  }

  kirimJson(res, 404, { ok: false, error: 'TIDAK_DITEMUKAN' });
}
