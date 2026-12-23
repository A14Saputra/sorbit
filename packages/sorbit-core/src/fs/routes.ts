/**
 * Router HTTP modul File Explorer & Shell Aman (`@sorbit/core` Fase 1).
 *
 * Melayani:
 * - POST /api/fs/dir
 * - POST /api/fs/list
 * - POST /api/fs/read
 * - POST /api/fs/write
 * - POST /api/fs/metadata
 * - POST /api/fs/image-base64
 * - POST /api/fs/content
 * - PUT  /api/fs/content          (mendukung optimistic concurrency header If-Match -> 409)
 * - POST /api/fs/content/metadata
 * - POST /api/fs/copy
 * - POST /api/shell/check-tool-installed
 * - POST /api/shell/open-file | show-item-in-folder | open-external | open-folder-with
 *
 * Keamanan:
 * - Seluruh endpoint wajib terautentikasi (HTTP 401 tanpa sesi).
 * - Seluruh path diverifikasi berada di dalam akar direktori sah dan tidak boleh
 *   menyentuh berkas rahasia sistem (`~/.ssh`, `~/.brankas`, `session.secret`, `.keystore`, `.pass`).
 */

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { isPathWithinRoot, readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig, SorbitCoreModule } from '../types.js';

const MAX_READ_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_LIST_FILES = 2500;
const MAX_LIST_DEPTH = 8;

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'out', 'target', '__pycache__']);

const SENSITIVE_BASENAMES = new Set(['session.secret', 'android-release.keystore', 'android-keystore.pass']);

type ChatFileRef =
  | { kind: 'project'; pe_id: string; relative_path: string }
  | { kind: 'upload'; path: string }
  | { kind: 'local'; path: string };

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
};

function guessMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

function isSensitivePath(resolvedPath: string): boolean {
  const home = os.homedir();
  const forbiddenDirs = [
    path.join(home, '.ssh'),
    path.join(home, '.brankas'),
    path.join(home, '.gnupg'),
    path.join(home, '.aws'),
  ];
  for (const dir of forbiddenDirs) {
    if (isPathWithinRoot(resolvedPath, dir)) return true;
  }
  const base = path.basename(resolvedPath);
  if (SENSITIVE_BASENAMES.has(base)) return true;
  if (base.endsWith('.keystore') || base.endsWith('.pem') || base === 'id_rsa' || base === 'id_ed25519') {
    return true;
  }
  return false;
}

function uriToFilePath(uri: string): string | null {
  const trimmed = uri.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('file://')) {
    try {
      return fileURLToPath(trimmed);
    } catch {
      return null;
    }
  }
  return path.resolve(trimmed);
}

function collectAllowedRoots(db: SorbitDb, config: SorbitCoreConfig): string[] {
  const home = os.homedir();
  const roots = new Set<string>([
    path.resolve(config.dataDir),
    path.resolve('/tmp/sorbit'),
    path.resolve('/tmp/aionui'),
    path.join(home, 'proyek'),
    path.join(home, 'catatan-bos'),
  ]);
  if (config.allowedFsRoots) {
    for (const r of config.allowedFsRoots) {
      if (r) roots.add(path.resolve(r));
    }
  }
  try {
    const rows = db.prepare('SELECT resource_canonical, resource_uri FROM folders').all<{
      resource_canonical: string;
      resource_uri: string;
    }>();
    for (const row of rows) {
      const p = uriToFilePath(row.resource_canonical || row.resource_uri);
      if (p) roots.add(path.resolve(p));
    }
  } catch {
    // tabel folders belum ada di DB minimal
  }
  return [...roots];
}

function canonicalizePathSafe(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  try {
    return fsSync.realpathSync(resolved);
  } catch {
    // Jika file belum ada (untuk write), resolve direktori induknya
    try {
      const parentReal = fsSync.realpathSync(path.dirname(resolved));
      return path.join(parentReal, path.basename(resolved));
    } catch {
      return resolved;
    }
  }
}

function assertPathAllowed(targetPath: string, db: SorbitDb, config: SorbitCoreConfig, workspace?: string): string {
  const candidate = canonicalizePathSafe(targetPath);
  if (isSensitivePath(candidate)) {
    throw new Error('PATH_FORBIDDEN');
  }
  if (workspace && workspace.trim()) {
    const wsRoot = canonicalizePathSafe(workspace);
    if (!isPathWithinRoot(candidate, wsRoot)) {
      throw new Error('PATH_OUTSIDE_WORKSPACE');
    }
  }
  const allowedRoots = collectAllowedRoots(db, config).map((r) => canonicalizePathSafe(r));
  const insideAllowed = allowedRoots.some((root) => isPathWithinRoot(candidate, root));
  if (!insideAllowed) {
    throw new Error('PATH_NOT_ALLOWED');
  }
  return candidate;
}

function resolveProjectEntryRoot(db: SorbitDb, peId: string, userId: string): string | null {
  const row = db
    .prepare(
      `SELECT f.resource_canonical, f.resource_uri
       FROM project_explorer pe
       JOIN folders f ON f.folder_id = pe.folder_id
       WHERE pe.pe_id = ? AND (pe.owner_user_id = ? OR pe.owner_user_id = 'system_default_user')
       LIMIT 1`
    )
    .get<{ resource_canonical: string; resource_uri: string }>(peId, userId);
  if (!row) return null;
  return uriToFilePath(row.resource_canonical || row.resource_uri);
}

function resolveChatFileRef(
  ref: ChatFileRef,
  db: SorbitDb,
  config: SorbitCoreConfig,
  userId: string
): string {
  if (!ref || typeof ref !== 'object') {
    throw new Error('INVALID_FILE_REF');
  }
  if (ref.kind === 'project') {
    const root = resolveProjectEntryRoot(db, ref.pe_id, userId);
    if (!root) throw new Error('PROJECT_ENTRY_NOT_FOUND');
    const joined = path.resolve(root, ref.relative_path || '.');
    return assertPathAllowed(joined, db, config, root);
  }
  if (ref.kind === 'upload') {
    const candidate = canonicalizePathSafe(ref.path);
    const inSorbitTmp = isPathWithinRoot(candidate, canonicalizePathSafe('/tmp/sorbit'));
    const inLegacyTmp = isPathWithinRoot(candidate, canonicalizePathSafe('/tmp/aionui'));
    const inUploads = isPathWithinRoot(candidate, canonicalizePathSafe(path.join(config.dataDir, 'uploads')));
    if (!inSorbitTmp && !inLegacyTmp && !inUploads) {
      throw new Error('PATH_NOT_ALLOWED');
    }
    if (isSensitivePath(candidate)) throw new Error('PATH_FORBIDDEN');
    return candidate;
  }
  if (ref.kind === 'local') {
    return assertPathAllowed(ref.path, db, config);
  }
  throw new Error('INVALID_FILE_REF');
}

async function listFlatWorkspaceFiles(
  rootDir: string
): Promise<Array<{ name: string; full_path: string; relative_path: string }>> {
  const out: Array<{ name: string; full_path: string; relative_path: string }> = [];

  async function walkLevel(dirs: string[], depth: number): Promise<void> {
    if (dirs.length === 0 || depth > MAX_LIST_DEPTH || out.length >= MAX_LIST_FILES) return;
    const batch = await Promise.all(
      dirs.map(async (dir) => {
        try {
          const entries = await fs.readdir(dir, { withFileTypes: true });
          return { dir, entries };
        } catch {
          return { dir, entries: [] as fsSync.Dirent[] };
        }
      })
    );
    const nextDirs: string[] = [];
    for (const { dir, entries } of batch) {
      for (const entry of entries) {
        if (out.length >= MAX_LIST_FILES) break;
        if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          nextDirs.push(fullPath);
        } else if (entry.isFile()) {
          out.push({
            name: entry.name,
            full_path: fullPath,
            relative_path: path.relative(rootDir, fullPath).split(path.sep).join('/'),
          });
        }
      }
    }
    await walkLevel(nextDirs, depth + 1);
  }

  await walkLevel([rootDir], 0);
  return out.toSorted((a, b) => a.relative_path.localeCompare(b.relative_path));
}

function checkToolOnPath(tool: string): boolean {
  if (!/^[a-zA-Z0-9._-]+$/.test(tool)) return false;
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, tool);
    try {
      fsSync.accessSync(candidate, fsSync.constants.X_OK);
      const st = fsSync.statSync(candidate);
      if (st.isFile()) return true;
    } catch {
      // lanjut ke direktori PATH berikutnya
    }
  }
  return false;
}

function sendFsError(res: ServerResponse, err: unknown): void {
  const code = err instanceof Error ? err.message : 'FS_ERROR';
  if (code === 'PATH_FORBIDDEN' || code === 'PATH_NOT_ALLOWED' || code === 'PATH_OUTSIDE_WORKSPACE') {
    sendError(res, 403, 'Akses path ditolak demi keamanan', code);
    return;
  }
  if (code === 'PROJECT_ENTRY_NOT_FOUND') {
    sendError(res, 404, 'Direktori proyek tidak ditemukan', code);
    return;
  }
  if (code === 'ENOENT' || (err as NodeJS.ErrnoException)?.code === 'ENOENT') {
    sendError(res, 404, 'Berkas atau direktori tidak ditemukan', 'NOT_FOUND');
    return;
  }
  if (code === 'FILE_TOO_LARGE' || code === 'BODY_TOO_LARGE') {
    sendError(res, 413, 'Ukuran berkas melebihi batas maksimum', code);
    return;
  }
  sendError(res, 400, code, 'FS_ERROR');
}

export async function handleFsAndShellRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager,
  enabledModules: ReadonlySet<SorbitCoreModule>
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;

  // Modul `shell`: /api/shell/*
  if (enabledModules.has('shell') && pathname.startsWith('/api/shell/')) {
    const authUser = await sessions.authenticateRequest(req, db, config);
    if (!authUser) {
      sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
      return true;
    }

    if (method === 'POST' && pathname === '/api/shell/check-tool-installed') {
      try {
        const body = await readJsonBody<{ tool?: string }>(req, 16 * 1024);
        const tool = typeof body.tool === 'string' ? body.tool.trim() : '';
        sendOk(res, tool ? checkToolOnPath(tool) : false);
      } catch (err) {
        sendFsError(res, err);
      }
      return true;
    }

    if (
      method === 'POST' &&
      (pathname === '/api/shell/open-file' ||
        pathname === '/api/shell/show-item-in-folder' ||
        pathname === '/api/shell/open-external' ||
        pathname === '/api/shell/open-folder-with')
    ) {
      // Di lingkungan server headless Linux WebUI, aksi buka jendela desktop adalah no-op aman.
      sendOk(res, null);
      return true;
    }

    return false;
  }

  // Modul `fs`: /api/fs/*
  if (!enabledModules.has('fs') || !pathname.startsWith('/api/fs/')) {
    return false;
  }

  // Jangan ambil alih /api/fs/watch/* bila masih memakai event bus backend lama
  if (pathname.startsWith('/api/fs/watch')) {
    return false;
  }

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  // POST /api/fs/dir
  if (method === 'POST' && pathname === '/api/fs/dir') {
    try {
      const body = await readJsonBody<{ dir?: string; root?: string }>(req, 64 * 1024);
      const rootDir = assertPathAllowed(body.root || body.dir || '', db, config);
      const targetDir = assertPathAllowed(body.dir || rootDir, db, config, rootDir);
      const entries = await fs.readdir(targetDir, { withFileTypes: true });
      const items = entries
        .filter((e) => e.name !== '.DS_Store')
        .map((entry) => {
          const fullPath = path.join(targetDir, entry.name);
          const relativePath = path.relative(rootDir, fullPath).split(path.sep).join('/');
          return {
            name: entry.name,
            fullPath,
            relativePath,
            isDir: entry.isDirectory(),
            isFile: entry.isFile(),
          };
        })
        .toSorted((a, b) => {
          if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
      sendOk(res, items);
    } catch (err) {
      sendFsError(res, err);
    }
    return true;
  }

  // POST /api/fs/list
  if (method === 'POST' && pathname === '/api/fs/list') {
    try {
      const body = await readJsonBody<{ root?: string }>(req, 64 * 1024);
      const rootDir = assertPathAllowed(body.root || '', db, config);
      const files = await listFlatWorkspaceFiles(rootDir);
      sendOk(res, files);
    } catch (err) {
      sendFsError(res, err);
    }
    return true;
  }

  // POST /api/fs/read
  if (method === 'POST' && pathname === '/api/fs/read') {
    try {
      const body = await readJsonBody<{ path?: string; workspace?: string }>(req, 64 * 1024);
      const target = assertPathAllowed(body.path || '', db, config, body.workspace);
      const st = await fs.stat(target);
      if (st.size > MAX_READ_BYTES) throw new Error('FILE_TOO_LARGE');
      const content = await fs.readFile(target, 'utf8');
      sendOk(res, content);
    } catch (err) {
      sendFsError(res, err);
    }
    return true;
  }

  // POST /api/fs/write
  if (method === 'POST' && pathname === '/api/fs/write') {
    try {
      const body = await readJsonBody<{ path?: string; data?: string; workspace?: string }>(req, MAX_READ_BYTES);
      const target = assertPathAllowed(body.path || '', db, config, body.workspace);
      const content = typeof body.data === 'string' ? body.data : '';
      await fs.mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.sorbit-${process.pid}-${Date.now()}.tmp`;
      await fs.writeFile(tmp, content, 'utf8');
      await fs.rename(tmp, target);
      sendOk(res, true);
    } catch (err) {
      sendFsError(res, err);
    }
    return true;
  }

  // POST /api/fs/metadata
  if (method === 'POST' && pathname === '/api/fs/metadata') {
    try {
      const body = await readJsonBody<{ path?: string; workspace?: string }>(req, 64 * 1024);
      const target = assertPathAllowed(body.path || '', db, config, body.workspace);
      const st = await fs.stat(target);
      sendOk(res, {
        name: path.basename(target),
        path: target,
        size: st.size,
        type: st.isDirectory() ? 'directory' : guessMime(target),
        lastModified: Math.floor(st.mtimeMs),
        isDirectory: st.isDirectory(),
      });
    } catch (err) {
      sendFsError(res, err);
    }
    return true;
  }

  // POST /api/fs/image-base64
  if (method === 'POST' && pathname === '/api/fs/image-base64') {
    try {
      const body = await readJsonBody<{ path?: string; workspace?: string }>(req, 64 * 1024);
      const target = assertPathAllowed(body.path || '', db, config, body.workspace);
      const st = await fs.stat(target);
      if (st.size > MAX_READ_BYTES) throw new Error('FILE_TOO_LARGE');
      const buf = await fs.readFile(target);
      const mime = guessMime(target);
      sendOk(res, `data:${mime};base64,${buf.toString('base64')}`);
    } catch (err) {
      sendFsError(res, err);
    }
    return true;
  }

  // POST /api/fs/content
  if (method === 'POST' && pathname === '/api/fs/content') {
    try {
      const body = await readJsonBody<{ file?: ChatFileRef; encoding?: 'utf8' | 'base64' | 'dataurl' }>(req, 64 * 1024);
      if (!body.file) throw new Error('INVALID_FILE_REF');
      const target = resolveChatFileRef(body.file, db, config, authUser.id);
      const st = await fs.stat(target);
      if (st.size > MAX_READ_BYTES) throw new Error('FILE_TOO_LARGE');
      const encoding = body.encoding ?? 'utf8';
      if (encoding === 'utf8') {
        sendOk(res, await fs.readFile(target, 'utf8'));
      } else if (encoding === 'base64') {
        sendOk(res, (await fs.readFile(target)).toString('base64'));
      } else {
        const buf = await fs.readFile(target);
        sendOk(res, `data:${guessMime(target)};base64,${buf.toString('base64')}`);
      }
    } catch (err) {
      sendFsError(res, err);
    }
    return true;
  }

  // PUT /api/fs/content (optimistic concurrency via If-Match)
  if (method === 'PUT' && pathname === '/api/fs/content') {
    try {
      const body = await readJsonBody<{ file?: ChatFileRef; data?: string }>(req, MAX_READ_BYTES);
      if (!body.file) throw new Error('INVALID_FILE_REF');
      const target = resolveChatFileRef(body.file, db, config, authUser.id);

      const ifMatchHeader = req.headers['if-match'];
      if (typeof ifMatchHeader === 'string' && ifMatchHeader.trim()) {
        const expectedMtime = Number(ifMatchHeader.trim().replace(/^"|"$/g, ''));
        if (Number.isFinite(expectedMtime)) {
          const st = await fs.stat(target);
          const actualMtime = Math.floor(st.mtimeMs);
          if (Math.abs(actualMtime - expectedMtime) > 2) {
            sendError(res, 409, 'Berkas telah berubah di disk sejak terakhir dibuka', 'CONFLICT', {
              expected_mtime: expectedMtime,
              actual_mtime: actualMtime,
            });
            return true;
          }
        }
      }

      await fs.mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.sorbit-${process.pid}-${Date.now()}.tmp`;
      await fs.writeFile(tmp, typeof body.data === 'string' ? body.data : '', 'utf8');
      await fs.rename(tmp, target);
      sendOk(res, true);
    } catch (err) {
      sendFsError(res, err);
    }
    return true;
  }

  // POST /api/fs/content/metadata
  if (method === 'POST' && pathname === '/api/fs/content/metadata') {
    try {
      const body = await readJsonBody<{ file?: ChatFileRef }>(req, 64 * 1024);
      if (!body.file) throw new Error('INVALID_FILE_REF');
      const target = resolveChatFileRef(body.file, db, config, authUser.id);
      const st = await fs.stat(target);
      sendOk(res, {
        name: path.basename(target),
        path: body.file.kind === 'project' ? body.file.relative_path : target,
        size: st.size,
        type: st.isDirectory() ? 'directory' : guessMime(target),
        last_modified: Math.floor(st.mtimeMs),
        is_directory: st.isDirectory(),
      });
    } catch (err) {
      sendFsError(res, err);
    }
    return true;
  }

  // POST /api/fs/copy
  if (method === 'POST' && pathname === '/api/fs/copy') {
    try {
      const body = await readJsonBody<{
        file_paths?: string[];
        target?: { pe_id: string; relative_path: string };
        source_root?: string;
      }>(req, 256 * 1024);
      if (!body.target?.pe_id || !Array.isArray(body.file_paths)) {
        sendError(res, 400, 'Parameter salin tidak lengkap', 'INVALID_PARAMS');
        return true;
      }
      const targetDir = resolveChatFileRef(
        { kind: 'project', pe_id: body.target.pe_id, relative_path: body.target.relative_path || '.' },
        db,
        config,
        authUser.id
      );
      await fs.mkdir(targetDir, { recursive: true });

      const pairs = body.file_paths.map((srcRaw) => {
        const src = assertPathAllowed(srcRaw, db, config, body.source_root);
        const dst = assertPathAllowed(path.join(targetDir, path.basename(src)), db, config, targetDir);
        return { src, dst };
      });
      await Promise.all(pairs.map(({ src, dst }) => fs.copyFile(src, dst)));
      sendOk(res, { copied: pairs.map((p) => p.dst) });
    } catch (err) {
      sendFsError(res, err);
    }
    return true;
  }

  return false;
}
