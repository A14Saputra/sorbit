/**
 * Router HTTP modul Extensions (`@sorbit/core` Fase 2).
 *
 * Melayani seluruh `/api/extensions/*` termasuk aset ekstensi
 * (`/api/extensions/:name/assets/*` seperti `brankas.svg`, `settings/muat.html`).
 */

import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { isPathWithinRoot, readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';
import { saveExtensionState, scanExtensions } from './loader.js';

const ASSET_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
};

export async function handleExtensionsRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/extensions')) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  const extensions = scanExtensions(config.dataDir, config.extensionsDir);
  const active = extensions.filter((e) => e.enabled);

  // GET /api/extensions/:name/assets/* (sajikan ikon & HTML settings tab secara aman)
  const assetMatch = /^\/api\/extensions\/([^/]+)\/assets\/(.+)$/.exec(pathname);
  if (method === 'GET' && assetMatch) {
    const extName = decodeURIComponent(assetMatch[1]);
    const relPath = decodeURIComponent(assetMatch[2]);
    const ext = extensions.find((e) => e.name === extName);
    if (!ext) {
      sendError(res, 404, 'Ekstensi tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    const resolved = path.resolve(ext.dir, relPath);
    if (!isPathWithinRoot(resolved, ext.dir)) {
      sendError(res, 403, 'Akses aset ekstensi ditolak', 'PATH_FORBIDDEN');
      return true;
    }
    try {
      const buf = await fs.readFile(resolved);
      const mime = ASSET_MIME[path.extname(resolved).toLowerCase()] ?? 'application/octet-stream';
      res.writeHead(200, {
        'content-type': mime,
        'content-length': String(buf.length),
        'cache-control': 'no-cache',
      });
      res.end(buf);
    } catch {
      sendError(res, 404, 'Aset ekstensi tidak ditemukan', 'NOT_FOUND');
    }
    return true;
  }

  // GET /api/extensions
  if (method === 'GET' && pathname === '/api/extensions') {
    sendOk(
      res,
      extensions.map((e) => ({
        name: e.name,
        version: e.version,
        display_name: e.displayName,
        description: e.description,
        enabled: e.enabled,
        source: e.source,
        manifest_file: e.manifestFile,
      }))
    );
    return true;
  }

  // GET /api/extensions/settings-tabs
  if (method === 'GET' && pathname === '/api/extensions/settings-tabs') {
    const tabs: Array<Record<string, unknown>> = [];
    for (const ext of active) {
      const declared = ext.manifest.contributes?.settingsTabs ?? [];
      for (const tab of declared) {
        const iconPath = tab.icon ? `/api/extensions/${encodeURIComponent(ext.name)}/assets/${tab.icon}` : undefined;
        const entryUrl = `/api/extensions/${encodeURIComponent(ext.name)}/assets/${tab.entryPoint}`;
        tabs.push({
          extensionName: ext.name,
          id: `ext-${ext.name}-${tab.id}`,
          label: tab.name,
          ...(iconPath ? { icon: iconPath } : {}),
          url: entryUrl,
          position: {
            relativeTo: tab.position?.relativeTo || tab.position?.anchor || 'system',
            placement: tab.position?.placement || 'before',
          },
          order: tab.order ?? 100,
        });
      }
    }
    const sortedTabs = tabs.toSorted((a, b) => Number(a.order ?? 100) - Number(b.order ?? 100));
    sendOk(res, sortedTabs);
    return true;
  }

  // GET /api/extensions/themes | assistants | agents | acp-adapters | mcp-servers | skills | webui | agent-activity
  if (method === 'GET' && pathname === '/api/extensions/themes') {
    sendOk(res, active.flatMap((e) => e.manifest.contributes?.themes ?? []));
    return true;
  }
  if (method === 'GET' && pathname === '/api/extensions/assistants') {
    sendOk(res, active.flatMap((e) => e.manifest.contributes?.assistants ?? []));
    return true;
  }
  if (method === 'GET' && pathname === '/api/extensions/agents') {
    sendOk(res, active.flatMap((e) => e.manifest.contributes?.agents ?? []));
    return true;
  }
  if (method === 'GET' && pathname === '/api/extensions/acp-adapters') {
    sendOk(res, active.flatMap((e) => e.manifest.contributes?.acpAdapters ?? []));
    return true;
  }
  if (method === 'GET' && pathname === '/api/extensions/mcp-servers') {
    sendOk(res, active.flatMap((e) => e.manifest.contributes?.mcpServers ?? []));
    return true;
  }
  if (method === 'GET' && pathname === '/api/extensions/skills') {
    sendOk(res, active.flatMap((e) => e.manifest.contributes?.skills ?? []));
    return true;
  }
  if (method === 'GET' && pathname === '/api/extensions/webui') {
    sendOk(res, active.flatMap((e) => e.manifest.contributes?.webui ?? []));
    return true;
  }
  if (method === 'GET' && pathname === '/api/extensions/agent-activity') {
    sendOk(res, {
      generatedAt: Date.now(),
      totalConversations: 0,
      runningConversations: 0,
      agents: [],
    });
    return true;
  }

  // POST /api/extensions/i18n
  if (method === 'POST' && pathname === '/api/extensions/i18n') {
    sendOk(res, {});
    return true;
  }

  // POST /api/extensions/enable | disable
  if (method === 'POST' && (pathname === '/api/extensions/enable' || pathname === '/api/extensions/disable')) {
    try {
      const body = await readJsonBody<{ name?: string; reason?: string }>(req, 16 * 1024);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || !extensions.some((e) => e.name === name)) {
        sendError(res, 404, 'Ekstensi tidak ditemukan', 'NOT_FOUND');
        return true;
      }
      saveExtensionState(config.dataDir, name, pathname.endsWith('/enable'), body.reason);
      sendOk(res, { updated: true });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal mengubah status ekstensi', 'INVALID_BODY');
    }
    return true;
  }

  // POST /api/extensions/permissions | risk-level
  if (method === 'POST' && pathname === '/api/extensions/permissions') {
    sendOk(res, []);
    return true;
  }
  if (method === 'POST' && pathname === '/api/extensions/risk-level') {
    sendOk(res, 'low');
    return true;
  }

  return false;
}
