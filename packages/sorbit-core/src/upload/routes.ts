/**
 * Router Upload Berkas Multipart `/api/fs/upload` (`@sorbit/core` Fase 3).
 *
 * Menerima multipart/form-data (field `file`, opsional `file_name` & `conversation_id`)
 * tanpa dependensi eksternal, membersihkan nama berkas dari path traversal, lalu menyimpan
 * berkas ke `/tmp/sorbit/<conversation_id_atau_temp>/` (atau workspace percakapan bila
 * pengaturan `saveUploadToWorkspace` aktif) dan mengembalikan `ApiResponse<string>` path absolut.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { isPathWithinRoot, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB

type ParsedMultipart = {
  fields: Record<string, string>;
  file?: { filename: string; data: Buffer };
};

function sanitizeUploadFileName(raw: string): string {
  const base = path.basename(raw).replaceAll('\0', '_').replace(/[\r\n/\\]/g, '_').trim();
  const clean = base.replace(/^\.+/, '');
  return clean || `upload-${Date.now()}.bin`;
}

function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('FILE_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function parseMultipartFormData(body: Buffer, contentType: string): ParsedMultipart {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!match) {
    throw new Error('MISSING_BOUNDARY');
  }
  const boundary = match[1] || match[2];
  const delimiter = Buffer.from(`--${boundary}`);
  const headerSep = Buffer.from('\r\n\r\n');
  const fields: Record<string, string> = {};
  let file: { filename: string; data: Buffer } | undefined;

  let pos = body.indexOf(delimiter);
  while (pos >= 0) {
    const partStart = pos + delimiter.length;
    if (body[partStart] === 0x2d && body[partStart + 1] === 0x2d) break; // -- closing boundary
    const contentStart = body[partStart] === 0x0d && body[partStart + 1] === 0x0a ? partStart + 2 : partStart;
    const nextPos = body.indexOf(delimiter, contentStart);
    if (nextPos < 0) break;

    // Strip trailing \r\n before next boundary
    let partEnd = nextPos;
    if (partEnd >= 2 && body[partEnd - 2] === 0x0d && body[partEnd - 1] === 0x0a) {
      partEnd -= 2;
    }

    const headerEnd = body.indexOf(headerSep, contentStart);
    if (headerEnd >= 0 && headerEnd < partEnd) {
      const headersText = body.subarray(contentStart, headerEnd).toString('utf8');
      const payload = body.subarray(headerEnd + 4, partEnd);
      const nameMatch = /name="([^"]+)"/i.exec(headersText);
      const filenameMatch = /filename="([^"]*)"/i.exec(headersText);
      const fieldName = nameMatch?.[1] ?? '';

      if (filenameMatch) {
        file = {
          filename: filenameMatch[1] || 'upload.bin',
          data: Buffer.from(payload),
        };
      } else if (fieldName) {
        fields[fieldName] = payload.toString('utf8');
      }
    }
    pos = nextPos;
  }

  return { fields, file };
}

export async function handleUploadRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'POST' || url.pathname !== '/api/fs/upload') {
    return false;
  }

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  const contentType = String(req.headers['content-type'] ?? '');
  try {
    const raw = await readRawBody(req, MAX_UPLOAD_BYTES);
    let fileName = 'upload.bin';
    let fileBytes: Buffer;
    let convId = '';

    if (contentType.toLowerCase().includes('multipart/form-data')) {
      const parsed = parseMultipartFormData(raw, contentType);
      if (!parsed.file) {
        sendError(res, 400, 'Field berkas `file` wajib disertakan', 'MISSING_FILE');
        return true;
      }
      fileName = sanitizeUploadFileName(parsed.fields.file_name || parsed.file.filename);
      fileBytes = parsed.file.data;
      convId = (parsed.fields.conversation_id || '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
    } else {
      fileName = sanitizeUploadFileName(url.searchParams.get('file_name') || 'upload.bin');
      fileBytes = raw;
      convId = (url.searchParams.get('conversation_id') || '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
    }

    const uploadRoot = path.resolve(path.join(os.tmpdir(), 'sorbit'));
    const subDir = convId || `tmp-${crypto.randomBytes(4).toString('hex')}`;
    const targetDir = path.resolve(uploadRoot, subDir);
    if (!isPathWithinRoot(targetDir, uploadRoot)) {
      sendError(res, 403, 'Direktori unggahan tidak diizinkan', 'PATH_FORBIDDEN');
      return true;
    }

    await fs.mkdir(targetDir, { recursive: true });
    const targetPath = path.resolve(targetDir, fileName);
    if (!isPathWithinRoot(targetPath, targetDir)) {
      sendError(res, 403, 'Nama berkas unggahan tidak diizinkan', 'PATH_FORBIDDEN');
      return true;
    }

    const tmpFile = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpFile, fileBytes);
    await fs.rename(tmpFile, targetPath);

    sendOk(res, targetPath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal mengunggah berkas';
    if (msg === 'FILE_TOO_LARGE') {
      sendError(res, 413, 'Ukuran berkas melebihi batas 100 MB', 'FILE_TOO_LARGE');
      return true;
    }
    sendError(res, 400, msg, 'UPLOAD_FAILED');
  }
  return true;
}
