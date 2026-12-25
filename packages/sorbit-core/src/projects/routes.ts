/**
 * Router HTTP modul Project Explorer Control Plane (`@sorbit/core` Fase 3).
 *
 * Melayani:
 * - GET    /api/projects/:id
 * - POST   /api/projects/:id/folders
 * - DELETE /api/projects/:id/folders/:pe_id
 * - POST   /api/projects/:id/resolve-ref
 */

import crypto from 'node:crypto';
import fsSync from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { isPathWithinRoot, readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';

type ProjectRow = {
  project_id: string;
  user_id: string;
  name: string;
  kind: string;
};

type PeJoinedRow = {
  pe_id: string;
  role: string;
  display_name: string | null;
  order_index: number;
  resource_uri: string;
  resource_canonical: string;
};

function uriToFsPath(uri: string): string {
  if (uri.startsWith('file://')) {
    try {
      return fileURLToPath(uri);
    } catch {
      return uri.slice('file://'.length);
    }
  }
  return path.resolve(uri);
}

function probeRuntimeStatus(fsPath: string): 'available' | 'missing' | 'permission_denied' {
  try {
    fsSync.accessSync(fsPath, fsSync.constants.R_OK);
    return fsSync.statSync(fsPath).isDirectory() ? 'available' : 'missing';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EACCES' || code === 'EPERM') return 'permission_denied';
    return 'missing';
  }
}

function serializePeEntry(row: PeJoinedRow) {
  const fsPath = uriToFsPath(row.resource_uri);
  return {
    pe_id: row.pe_id,
    role: row.role === 'workspace' ? 'workspace' : 'attached',
    display_name: row.display_name,
    display_path: fsPath,
    order_index: row.order_index,
    runtime_status: probeRuntimeStatus(fsPath),
  };
}

function loadProjectEntries(db: SorbitDb, projectId: string): PeJoinedRow[] {
  return db
    .prepare(
      `SELECT pe.pe_id, pe.role, pe.display_name, pe.order_index, f.resource_uri, f.resource_canonical
       FROM project_explorer pe
       JOIN folders f ON f.folder_id = pe.folder_id
       WHERE pe.project_id = ?
       ORDER BY pe.order_index ASC, pe.id ASC`
    )
    .all<PeJoinedRow>(projectId);
}

export async function handleProjectsRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/projects/')) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  // GET /api/projects/:id
  const getMatch = /^\/api\/projects\/([^/]+)$/.exec(pathname);
  if (method === 'GET' && getMatch) {
    const projectId = decodeURIComponent(getMatch[1]);
    const proj = db
      .prepare('SELECT project_id, user_id, name, kind FROM projects WHERE project_id = ? LIMIT 1')
      .get<ProjectRow>(projectId);
    if (!proj) {
      sendError(res, 404, 'Proyek tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    const entries = loadProjectEntries(db, projectId);
    const workspaceEntry = entries.find((e) => e.role === 'workspace') ?? entries[0];
    sendOk(res, {
      project_id: proj.project_id,
      name: proj.name,
      explorer: {
        workspace_pe_id: workspaceEntry?.pe_id ?? '',
        entries: entries.map(serializePeEntry),
      },
    });
    return true;
  }

  // POST /api/projects/:id/resolve-ref
  const resolveMatch = /^\/api\/projects\/([^/]+)\/resolve-ref$/.exec(pathname);
  if (method === 'POST' && resolveMatch) {
    const projectId = decodeURIComponent(resolveMatch[1]);
    try {
      const body = await readJsonBody<{ file?: Record<string, unknown> }>(req, 64 * 1024);
      const fileRef = body.file;
      if (!fileRef || typeof fileRef !== 'object') {
        sendError(res, 400, 'Payload file tidak valid', 'INVALID_BODY');
        return true;
      }
      if (fileRef.kind === 'local' && typeof fileRef.path === 'string') {
        const absFile = path.resolve(fileRef.path);
        const entries = loadProjectEntries(db, projectId);
        for (const entry of entries) {
          const root = path.resolve(uriToFsPath(entry.resource_uri));
          if (isPathWithinRoot(absFile, root)) {
            const rel = path.relative(root, absFile).split(path.sep).join('/');
            sendOk(res, {
              file: { kind: 'project', pe_id: entry.pe_id, relative_path: rel },
              upgraded: true,
            });
            return true;
          }
        }
      }
      sendOk(res, { file: fileRef, upgraded: false });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal menyelesaikan referensi file', 'INVALID_BODY');
    }
    return true;
  }

  // POST /api/projects/:id/folders
  const attachMatch = /^\/api\/projects\/([^/]+)\/folders$/.exec(pathname);
  if (method === 'POST' && attachMatch) {
    const projectId = decodeURIComponent(attachMatch[1]);
    const proj = db.prepare('SELECT project_id FROM projects WHERE project_id = ? LIMIT 1').get<{ project_id: string }>(projectId);
    if (!proj) {
      sendError(res, 404, 'Proyek tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    try {
      const body = await readJsonBody<{ uri?: string; display_name?: string }>(req, 32 * 1024);
      const rawUri = (body.uri || '').trim();
      if (!rawUri) {
        sendError(res, 400, 'URI folder wajib diisi', 'INVALID_BODY');
        return true;
      }
      const fsPath = path.resolve(uriToFsPath(rawUri));
      const canonicalUri = pathToFileURL(fsPath).href;
      const existing = loadProjectEntries(db, projectId);

      for (const entry of existing) {
        const entryPath = path.resolve(uriToFsPath(entry.resource_uri));
        if (entryPath === fsPath) {
          sendError(res, 409, 'Folder sudah terpasang di proyek ini', 'project_explorer_duplicate');
          return true;
        }
        if (isPathWithinRoot(fsPath, entryPath)) {
          sendOk(res, serializePeEntry(entry));
          return true;
        }
        if (isPathWithinRoot(entryPath, fsPath)) {
          sendError(res, 409, 'Folder menimpa folder lain di proyek ini', 'project_explorer_overlap');
          return true;
        }
      }

      const now = Date.now();
      const folderId = `folder_${crypto.randomUUID()}`;
      const peId = `pe_${crypto.randomUUID()}`;
      const nextOrder = existing.length;
      db.transaction(() => {
        db.prepare(
          'INSERT INTO folders (folder_id, resource_uri, resource_canonical, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
        ).run(folderId, canonicalUri, canonicalUri, now, now);
        db.prepare(
          `INSERT INTO project_explorer (pe_id, project_id, owner_user_id, folder_id, role, display_name, order_index, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'attached', ?, ?, ?, ?)`
        ).run(peId, projectId, authUser.id, folderId, body.display_name?.trim() || null, nextOrder, now, now);
      });

      sendOk(
        res,
        serializePeEntry({
          pe_id: peId,
          role: 'attached',
          display_name: body.display_name?.trim() || null,
          order_index: nextOrder,
          resource_uri: canonicalUri,
          resource_canonical: canonicalUri,
        }),
        201
      );
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal menautkan folder', 'ATTACH_FAILED');
    }
    return true;
  }

  // DELETE /api/projects/:id/folders/:pe_id
  const delMatch = /^\/api\/projects\/([^/]+)\/folders\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && delMatch) {
    const projectId = decodeURIComponent(delMatch[1]);
    const peId = decodeURIComponent(delMatch[2]);
    const row = db
      .prepare('SELECT pe_id, role FROM project_explorer WHERE project_id = ? AND pe_id = ? LIMIT 1')
      .get<{ pe_id: string; role: string }>(projectId, peId);
    if (!row) {
      sendError(res, 404, 'Folder proyek tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    if (row.role === 'workspace') {
      sendError(res, 403, 'Folder workspace utama tidak dapat dilepas', 'FORBIDDEN');
      return true;
    }
    db.prepare('DELETE FROM project_explorer WHERE project_id = ? AND pe_id = ?').run(projectId, peId);
    res.writeHead(204);
    res.end();
    return true;
  }

  return false;
}
