/**
 * Router HTTP modul Pratinjau & Konversi Dokumen Office (`@sorbit/core` Fase 5).
 *
 * Melayani:
 * - POST /api/document/convert
 * - POST /api/{ppt,word,excel}-preview/{start,stop}
 */

import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';

export async function handleOfficeRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  const isOffice =
    pathname === '/api/document/convert' ||
    pathname.startsWith('/api/ppt-preview/') ||
    pathname.startsWith('/api/word-preview/') ||
    pathname.startsWith('/api/excel-preview/');

  if (!isOffice || method !== 'POST') return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  if (pathname === '/api/document/convert') {
    try {
      const body = await readJsonBody<{ filePath?: string; file_path?: string; to?: string }>(req, 64 * 1024);
      const targetPath = (body.filePath || body.file_path || '').trim();
      const targetFormat = (body.to || 'markdown').toLowerCase();
      if (!targetPath) {
        sendError(res, 400, 'file_path wajib diisi', 'INVALID_PARAMS');
        return true;
      }
      const ext = path.extname(targetPath).toLowerCase();
      if (['.md', '.txt', '.csv', '.json', '.html'].includes(ext)) {
        const content = await fs.readFile(targetPath, 'utf8');
        sendOk(res, {
          to: targetFormat,
          result: { success: true, data: content },
        });
        return true;
      }
      sendOk(res, {
        to: targetFormat,
        result: {
          success: false,
          error: `Pratinjau langsung berkas ${ext || 'dokumen'} tersedia lewat tombol Unduh / Galeri Berkas.`,
        },
      });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal mengonversi dokumen', 'CONVERT_FAILED');
    }
    return true;
  }

  if (pathname.endsWith('/stop')) {
    sendOk(res, { stopped: true });
    return true;
  }

  if (pathname.endsWith('/start')) {
    try {
      const body = await readJsonBody<{ file_path?: string }>(req, 32 * 1024);
      const filePath = (body.file_path || '').trim();
      sendOk(res, {
        url: filePath ? `/berkas-api/unduh?path=${encodeURIComponent(filePath)}&inline=1` : '',
      });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal memulai pratinjau dokumen', 'PREVIEW_FAILED');
    }
    return true;
  }

  return false;
}
