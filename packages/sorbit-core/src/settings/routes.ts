/**
 * Router HTTP modul Settings & System (`@sorbit/core` Fase 1).
 *
 * Melayani:
 * - GET   /api/settings
 * - PATCH /api/settings
 * - GET   /api/settings/client (?keys=k1,k2)
 * - PUT   /api/settings/client
 * - GET   /api/system/info
 * - GET   /api/system/current-user
 * - GET   /api/sorbit-core/status  (diagnostik modul aktif Strangler Fig)
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig, SorbitCoreModule } from '../types.js';

const DEFAULT_USER_ID = 'system_default_user';

/** Kunci preferensi tampilan non-sensitif yang aman dibaca sebelum login (untuk halaman /login). */
const PUBLIC_CLIENT_PREF_KEYS = new Set(['language', 'theme.activeId', 'fontSize', 'fontFamily']);

type SystemSettingsRow = {
  user_id: string;
  language: string;
  notification_enabled: number;
  cron_notification_enabled: number;
  command_queue_enabled: number;
  save_upload_to_workspace: number;
  cross_session_message_enabled: number;
  updated_at: number;
};

function serializeSystemSettings(row: SystemSettingsRow | undefined) {
  return {
    language: row?.language || 'id-ID',
    notification_enabled: row ? Boolean(row.notification_enabled) : true,
    cron_notification_enabled: row ? Boolean(row.cron_notification_enabled) : false,
    command_queue_enabled: row ? Boolean(row.command_queue_enabled) : false,
    save_upload_to_workspace: row ? Boolean(row.save_upload_to_workspace) : false,
    cross_session_message_enabled: row ? Boolean(row.cross_session_message_enabled) : true,
  };
}

function parseStoredPrefValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export async function handleSettingsRoutes(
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

  // GET /api/sorbit-core/status (diagnostik status Fase Strangler Fig)
  if (method === 'GET' && pathname === '/api/sorbit-core/status') {
    const authUser = await sessions.authenticateRequest(req, db, config);
    if (!authUser) {
      sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
      return true;
    }
    sendOk(res, {
      engine: 'sorbit-core',
      version: '0.5.0',
      phase: 'fase-0+1+2+3+4+5',
      active_modules: [...enabledModules].toSorted(),
      db_file: path.basename(db.filePath),
      runtime: typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined' ? 'bun' : 'node',
    });
    return true;
  }

  // Modul `settings`: /api/settings & /api/settings/client
  if (enabledModules.has('settings')) {
    if (method === 'GET' && pathname === '/api/settings') {
      const authUser = await sessions.authenticateRequest(req, db, config);
      const userId = authUser?.id ?? DEFAULT_USER_ID;
      const row = db
        .prepare(
          'SELECT user_id, language, notification_enabled, cron_notification_enabled, command_queue_enabled, save_upload_to_workspace, cross_session_message_enabled, updated_at FROM system_settings WHERE user_id = ? LIMIT 1'
        )
        .get<SystemSettingsRow>(userId);
      sendOk(res, serializeSystemSettings(row));
      return true;
    }

    if (method === 'PATCH' && pathname === '/api/settings') {
      const authUser = await sessions.authenticateRequest(req, db, config);
      if (!authUser) {
        sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
        return true;
      }

      let body: Record<string, unknown>;
      try {
        body = await readJsonBody<Record<string, unknown>>(req, 64 * 1024);
      } catch {
        sendError(res, 400, 'Format permintaan tidak valid', 'INVALID_BODY');
        return true;
      }

      const existing = db
        .prepare(
          'SELECT user_id, language, notification_enabled, cron_notification_enabled, command_queue_enabled, save_upload_to_workspace, cross_session_message_enabled, updated_at FROM system_settings WHERE user_id = ? LIMIT 1'
        )
        .get<SystemSettingsRow>(authUser.id);
      const current = serializeSystemSettings(existing);

      const next = {
        language: typeof body.language === 'string' && body.language.trim() ? body.language.trim() : current.language,
        notification_enabled:
          typeof body.notification_enabled === 'boolean' ? body.notification_enabled : current.notification_enabled,
        cron_notification_enabled:
          typeof body.cron_notification_enabled === 'boolean'
            ? body.cron_notification_enabled
            : current.cron_notification_enabled,
        command_queue_enabled:
          typeof body.command_queue_enabled === 'boolean'
            ? body.command_queue_enabled
            : current.command_queue_enabled,
        save_upload_to_workspace:
          typeof body.save_upload_to_workspace === 'boolean'
            ? body.save_upload_to_workspace
            : current.save_upload_to_workspace,
        cross_session_message_enabled:
          typeof body.cross_session_message_enabled === 'boolean'
            ? body.cross_session_message_enabled
            : current.cross_session_message_enabled,
      };

      const now = Date.now();
      db.prepare(
        `INSERT INTO system_settings (
          user_id, language, notification_enabled, cron_notification_enabled,
          command_queue_enabled, save_upload_to_workspace, cross_session_message_enabled, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          language = excluded.language,
          notification_enabled = excluded.notification_enabled,
          cron_notification_enabled = excluded.cron_notification_enabled,
          command_queue_enabled = excluded.command_queue_enabled,
          save_upload_to_workspace = excluded.save_upload_to_workspace,
          cross_session_message_enabled = excluded.cross_session_message_enabled,
          updated_at = excluded.updated_at`
      ).run(
        authUser.id,
        next.language,
        next.notification_enabled ? 1 : 0,
        next.cron_notification_enabled ? 1 : 0,
        next.command_queue_enabled ? 1 : 0,
        next.save_upload_to_workspace ? 1 : 0,
        next.cross_session_message_enabled ? 1 : 0,
        now
      );

      sendOk(res, next);
      return true;
    }

    if (method === 'GET' && pathname === '/api/settings/client') {
      const authUser = await sessions.authenticateRequest(req, db, config);
      const userId = authUser?.id ?? DEFAULT_USER_ID;
      const keysParam = url.searchParams.get('keys');
      const requestedKeys = keysParam
        ? keysParam
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean)
        : null;

      const rows = db
        .prepare('SELECT key, value FROM client_preferences WHERE user_id = ?')
        .all<{ key: string; value: string }>(userId);

      const data: Record<string, unknown> = {};
      for (const row of rows) {
        if (requestedKeys && !requestedKeys.includes(row.key)) continue;
        // Jika belum login, hanya izinkan kunci tampilan non-sensitif agar API key/konfigurasi pribadi terlindungi.
        if (!authUser && !PUBLIC_CLIENT_PREF_KEYS.has(row.key)) continue;
        data[row.key] = parseStoredPrefValue(row.value);
      }

      sendOk(res, data);
      return true;
    }

    if (method === 'PUT' && pathname === '/api/settings/client') {
      const authUser = await sessions.authenticateRequest(req, db, config);
      if (!authUser) {
        sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
        return true;
      }

      let body: Record<string, unknown>;
      try {
        body = await readJsonBody<Record<string, unknown>>(req, 4 * 1024 * 1024);
      } catch (err) {
        const msg = err instanceof Error && err.message === 'BODY_TOO_LARGE' ? 'Payload terlalu besar' : 'Format JSON tidak valid';
        sendError(res, 400, msg, 'INVALID_BODY');
        return true;
      }

      const now = Date.now();
      const upsertStmt = db.prepare(
        `INSERT INTO client_preferences (user_id, key, value, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      );
      const deleteStmt = db.prepare('DELETE FROM client_preferences WHERE user_id = ? AND key = ?');

      db.transaction(() => {
        for (const [key, value] of Object.entries(body)) {
          if (!key || key.length > 128) continue;
          if (value === null || value === undefined) {
            deleteStmt.run(authUser.id, key);
          } else {
            upsertStmt.run(authUser.id, key, JSON.stringify(value), now);
          }
        }
      });

      sendOk(res, { updated: true });
      return true;
    }
  }

  // Modul `system`: /api/system/info & /api/system/current-user
  if (enabledModules.has('system')) {
    if (method === 'GET' && pathname === '/api/system/info') {
      const authUser = await sessions.authenticateRequest(req, db, config);
      if (!authUser) {
        sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
        return true;
      }
      const cacheDir = config.dirs?.cacheDir || config.dataDir;
      const workDir = config.dirs?.workDir || config.dataDir;
      const logDir = config.dirs?.logDir || path.join(config.dataDir, 'logs');
      sendOk(res, {
        cache_dir: cacheDir,
        work_dir: workDir,
        log_dir: logDir,
        platform: process.platform,
        arch: process.arch,
        hostname: os.hostname(),
      });
      return true;
    }

    if (method === 'GET' && pathname === '/api/system/current-user') {
      const authUser = await sessions.authenticateRequest(req, db, config);
      if (!authUser) {
        sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
        return true;
      }
      sendOk(res, {
        id: authUser.id,
        username: authUser.username,
      });
      return true;
    }
  }

  return false;
}
