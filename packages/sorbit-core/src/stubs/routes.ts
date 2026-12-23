/**
 * Stub kompatibel 100% untuk domain 0-data aktif di VPS Bos (`@sorbit/core` Fase 2):
 * - /api/channel/*
 * - /api/remote-agents/*
 * - /api/hub/*
 * - /api/google/subscription-status
 * - /api/bedrock/test-connection
 *
 * Memastikan seluruh halaman Pengaturan tetap bebas error 404/500 ketika biner lama
 * dicabut di Fase 6 tanpa menambah beban kode saluran pihak ketiga yang tidak dipakai.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';

const DEFAULT_CHANNEL_PLUGINS = [
  { plugin_id: 'telegram', type: 'telegram', name: 'Telegram', enabled: false, status: 'stopped', connected: false, has_token: false, active_users: 0, is_extension: false },
  { plugin_id: 'lark', type: 'lark', name: 'Lark', enabled: false, status: 'stopped', connected: false, has_token: false, active_users: 0, is_extension: false },
  { plugin_id: 'dingtalk', type: 'dingtalk', name: 'DingTalk', enabled: false, status: 'stopped', connected: false, has_token: false, active_users: 0, is_extension: false },
];

export async function handleFase2StubRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;

  const isStubPrefix =
    pathname.startsWith('/api/channel') ||
    pathname.startsWith('/api/remote-agents') ||
    pathname.startsWith('/api/hub') ||
    pathname === '/api/google/subscription-status' ||
    pathname === '/api/bedrock/test-connection';

  if (!isStubPrefix) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  if (pathname === '/api/channel/plugins' && method === 'GET') {
    sendOk(res, DEFAULT_CHANNEL_PLUGINS);
    return true;
  }
  if (
    (pathname === '/api/channel/pairings' ||
      pathname === '/api/channel/users' ||
      pathname === '/api/channel/sessions' ||
      pathname === '/api/remote-agents' ||
      pathname === '/api/hub/extensions') &&
    method === 'GET'
  ) {
    sendOk(res, []);
    return true;
  }
  if (pathname === '/api/hub/check-updates' && method === 'POST') {
    sendOk(res, []);
    return true;
  }
  if (pathname === '/api/google/subscription-status') {
    sendOk(res, { active: false, tier: 'none' });
    return true;
  }
  if (pathname === '/api/bedrock/test-connection') {
    sendOk(res, { success: false, message: 'AWS Bedrock belum dikonfigurasi' });
    return true;
  }
  if (pathname.startsWith('/api/channel/') || pathname.startsWith('/api/remote-agents/') || pathname.startsWith('/api/hub/')) {
    sendOk(res, { ok: true });
    return true;
  }

  return false;
}
