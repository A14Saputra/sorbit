/**
 * Router HTTP modul MCP Server Manager (`@sorbit/core` Fase 5).
 *
 * Melayani seluruh `/api/mcp/*`:
 * - GET    /api/mcp/servers
 * - POST   /api/mcp/servers
 * - POST   /api/mcp/servers/import
 * - PUT    /api/mcp/servers/:id
 * - DELETE /api/mcp/servers/:id
 * - POST   /api/mcp/servers/:id/toggle
 * - GET    /api/mcp/agent-configs
 * - POST   /api/mcp/test-connection (probe stdio JSON-RPC `initialize` + `tools/list` atau HTTP)
 * - POST   /api/mcp/oauth/{check-status,login,logout} & GET /api/mcp/oauth/authenticated
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';

type McpServerRow = {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  enabled: number;
  transport_type: string;
  transport_config: string;
  tools: string | null;
  last_test_status: string;
  last_connected: number | null;
  original_json: string | null;
  builtin: number;
  deleted_at: number | null;
  created_at: number;
  updated_at: number;
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function serializeMcpServer(row: McpServerRow) {
  const cfg = parseJson<Record<string, unknown>>(row.transport_config, {});
  const tools = row.tools ? parseJson<unknown[]>(row.tools, []) : undefined;
  return {
    id: row.id,
    name: row.name,
    ...(row.description ? { description: row.description } : {}),
    enabled: Boolean(row.enabled),
    transport: Object.assign({ type: row.transport_type }, cfg),
    ...(tools ? { tools } : {}),
    last_test_status: row.last_test_status || 'disconnected',
    ...(row.last_connected ? { last_connected: row.last_connected } : {}),
    created_at: row.created_at,
    updated_at: row.updated_at,
    original_json: row.original_json || JSON.stringify(cfg, null, 2),
    builtin: Boolean(row.builtin),
  };
}

async function probeStdioMcp(command: string, args: string[], env?: Record<string, string>) {
  return new Promise<{ success: boolean; tools?: Array<{ name: string; description?: string; input_schema?: unknown }>; error?: string }>((resolve) => {
    const child = spawn(command, args, {
      env: Object.assign({}, process.env, env ?? {}),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buf = '';
    let settled = false;
    const done = (result: { success: boolean; tools?: Array<{ name: string; description?: string; input_schema?: unknown }>; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill('SIGTERM');
      } catch {
        // abaikan
      }
      resolve(result);
    };

    const timer = setTimeout(() => done({ success: false, error: 'Timeout menguji koneksi server MCP stdio (12 detik)' }), 12_000);
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buf += chunk;
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line.startsWith('{')) {
          try {
            const msg = JSON.parse(line) as { id?: number; result?: { tools?: Array<Record<string, unknown>> }; error?: { message?: string } };
            if (msg.id === 1) {
              if (msg.error) {
                done({ success: false, error: msg.error.message || 'Initialize MCP ditolak' });
                return;
              }
              child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);
              child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
            } else if (msg.id === 2) {
              const rawTools = Array.isArray(msg.result?.tools) ? msg.result.tools : [];
              const tools = rawTools.map((t) => {
                const entry: { name: string; description?: string; input_schema?: unknown } = {
                  name: String(t.name ?? ''),
                };
                if (typeof t.description === 'string') entry.description = t.description;
                if (t.inputSchema) entry.input_schema = t.inputSchema;
                return entry;
              });
              done({ success: true, tools });
              return;
            }
          } catch {
            // abaikan output non-JSON
          }
        }
        nl = buf.indexOf('\n');
      }
    });

    child.on('error', (err) => done({ success: false, error: err.message }));
    child.on('exit', (code) => done({ success: false, error: `Server MCP berhenti lebih awal (code=${code ?? 'null'})` }));

    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'Sorbit', version: '1.0.0' },
        },
      })}\n`
    );
  });
}

export async function handleMcpRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/mcp/')) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  // GET /api/mcp/servers
  if (method === 'GET' && pathname === '/api/mcp/servers') {
    const rows = db
      .prepare(
        "SELECT * FROM mcp_servers WHERE (user_id = ? OR user_id = 'system_default_user') AND deleted_at IS NULL ORDER BY created_at ASC"
      )
      .all<McpServerRow>(authUser.id);
    sendOk(res, rows.map(serializeMcpServer));
    return true;
  }

  // POST /api/mcp/servers
  if (method === 'POST' && pathname === '/api/mcp/servers') {
    try {
      const body = await readJsonBody<Record<string, unknown>>(req, 256 * 1024);
      const id = `mcp_${crypto.randomUUID()}`;
      const now = Date.now();
      const transport = (body.transport && typeof body.transport === 'object' ? body.transport : {}) as Record<string, unknown>;
      const transportType = typeof transport.type === 'string' ? transport.type : 'stdio';
      const cfgCopy = Object.assign({}, transport);
      delete cfgCopy.type;

      db.prepare(
        `INSERT INTO mcp_servers (
          id, user_id, name, description, enabled, transport_type, transport_config,
          last_test_status, original_json, builtin, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'disconnected', ?, ?, ?, ?)`
      ).run(
        id,
        authUser.id,
        typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'MCP Baru',
        typeof body.description === 'string' ? body.description : null,
        body.enabled === false ? 0 : 1,
        transportType,
        JSON.stringify(cfgCopy),
        typeof body.original_json === 'string' ? body.original_json : JSON.stringify(cfgCopy, null, 2),
        body.builtin === true ? 1 : 0,
        now,
        now
      );

      const created = db.prepare('SELECT * FROM mcp_servers WHERE id = ? LIMIT 1').get<McpServerRow>(id)!;
      sendOk(res, serializeMcpServer(created), 201);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal membuat server MCP', 'MCP_CREATE_FAILED');
    }
    return true;
  }

  // POST /api/mcp/servers/import
  if (method === 'POST' && pathname === '/api/mcp/servers/import') {
    try {
      const body = await readJsonBody<{ servers?: Array<Record<string, unknown>> }>(req, 512 * 1024);
      const items = Array.isArray(body.servers) ? body.servers : [];
      const createdIds: string[] = [];
      const now = Date.now();
      db.transaction(() => {
        for (const item of items) {
          const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : '';
          if (!name) continue;
          const id = `mcp_${crypto.randomUUID()}`;
          const transport = (item.transport && typeof item.transport === 'object' ? item.transport : {}) as Record<string, unknown>;
          const type = typeof transport.type === 'string' ? transport.type : 'stdio';
          const cfgCopy = Object.assign({}, transport);
          delete cfgCopy.type;
          db.prepare(
            `INSERT INTO mcp_servers (id, user_id, name, description, enabled, transport_type, transport_config, last_test_status, original_json, builtin, created_at, updated_at)
             VALUES (?, ?, ?, ?, 1, ?, ?, 'disconnected', ?, 0, ?, ?)`
          ).run(id, authUser.id, name, typeof item.description === 'string' ? item.description : null, type, JSON.stringify(cfgCopy), JSON.stringify(cfgCopy, null, 2), now, now);
          createdIds.push(id);
        }
      });
      const rows = createdIds
        .map((id) => db.prepare('SELECT * FROM mcp_servers WHERE id = ? LIMIT 1').get<McpServerRow>(id))
        .filter((r): r is McpServerRow => Boolean(r));
      sendOk(res, rows.map(serializeMcpServer), 201);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal mengimpor server MCP', 'MCP_IMPORT_FAILED');
    }
    return true;
  }

  // POST /api/mcp/test-connection
  if (method === 'POST' && pathname === '/api/mcp/test-connection') {
    try {
      const body = await readJsonBody<{ id?: string; transport?: Record<string, unknown> }>(req, 128 * 1024);
      const transport = body.transport ?? {};
      const type = String(transport.type ?? 'stdio');

      let result: { success: boolean; tools?: Array<{ name: string; description?: string; input_schema?: unknown }>; error?: string };
      if (type === 'stdio') {
        const command = typeof transport.command === 'string' ? transport.command.trim() : '';
        const args = Array.isArray(transport.args) ? transport.args.map(String) : [];
        const env = transport.env && typeof transport.env === 'object' ? (transport.env as Record<string, string>) : undefined;
        if (!command) {
          result = { success: false, error: 'Perintah stdio server MCP kosong' };
        } else {
          result = await probeStdioMcp(command, args, env);
        }
      } else {
        const serverUrl = typeof transport.url === 'string' ? transport.url.trim() : '';
        if (!serverUrl) {
          result = { success: false, error: 'URL server MCP kosong' };
        } else {
          try {
            const probe = await fetch(serverUrl, { method: 'GET', signal: AbortSignal.timeout(8000) });
            result = { success: probe.ok || probe.status === 405, ...(probe.ok || probe.status === 405 ? { tools: [] } : { error: `HTTP ${probe.status}` }) };
          } catch (err) {
            result = { success: false, error: err instanceof Error ? err.message : 'Gagal terhubung ke server MCP' };
          }
        }
      }

      if (body.id) {
        const now = Date.now();
        db.prepare(
          `UPDATE mcp_servers SET last_test_status = ?, last_connected = ?, tools = ?, updated_at = ? WHERE id = ?`
        ).run(
          result.success ? 'connected' : 'error',
          result.success ? now : null,
          result.tools ? JSON.stringify(result.tools) : null,
          now,
          body.id
        );
      }

      sendOk(res, result);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal menguji koneksi MCP', 'MCP_TEST_FAILED');
    }
    return true;
  }

  // GET /api/mcp/agent-configs & OAuth endpoints
  if (method === 'GET' && pathname === '/api/mcp/agent-configs') {
    sendOk(res, []);
    return true;
  }
  if (method === 'GET' && pathname === '/api/mcp/oauth/authenticated') {
    sendOk(res, []);
    return true;
  }
  if (method === 'POST' && pathname === '/api/mcp/oauth/check-status') {
    sendOk(res, { authenticated: false });
    return true;
  }
  if (method === 'POST' && (pathname === '/api/mcp/oauth/login' || pathname === '/api/mcp/oauth/logout')) {
    sendOk(res, { success: true });
    return true;
  }

  // POST /api/mcp/servers/:id/toggle
  const toggleMatch = /^\/api\/mcp\/servers\/([^/]+)\/toggle$/.exec(pathname);
  if (method === 'POST' && toggleMatch) {
    const id = decodeURIComponent(toggleMatch[1]);
    const existing = db.prepare('SELECT * FROM mcp_servers WHERE id = ? AND deleted_at IS NULL LIMIT 1').get<McpServerRow>(id);
    if (!existing) {
      sendError(res, 404, 'Server MCP tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    const nextEnabled = existing.enabled ? 0 : 1;
    db.prepare('UPDATE mcp_servers SET enabled = ?, updated_at = ? WHERE id = ?').run(nextEnabled, Date.now(), id);
    const updated = db.prepare('SELECT * FROM mcp_servers WHERE id = ? LIMIT 1').get<McpServerRow>(id)!;
    sendOk(res, serializeMcpServer(updated));
    return true;
  }

  // PUT & DELETE /api/mcp/servers/:id
  const idMatch = /^\/api\/mcp\/servers\/([^/]+)$/.exec(pathname);
  if (idMatch) {
    const id = decodeURIComponent(idMatch[1]);
    const existing = db.prepare('SELECT * FROM mcp_servers WHERE id = ? AND deleted_at IS NULL LIMIT 1').get<McpServerRow>(id);
    if (!existing) {
      sendError(res, 404, 'Server MCP tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    if (method === 'DELETE') {
      db.prepare('UPDATE mcp_servers SET deleted_at = ?, updated_at = ? WHERE id = ?').run(Date.now(), Date.now(), id);
      sendOk(res, { deleted: true });
      return true;
    }
    if (method === 'PUT' || method === 'PATCH') {
      const body = await readJsonBody<Record<string, unknown>>(req, 256 * 1024);
      let transportType = existing.transport_type;
      let transportConfig = existing.transport_config;
      if (body.transport && typeof body.transport === 'object') {
        const t = Object.assign({}, body.transport as Record<string, unknown>);
        if (typeof t.type === 'string') transportType = t.type;
        delete t.type;
        transportConfig = JSON.stringify(t);
      }
      db.prepare(
        `UPDATE mcp_servers SET name = ?, description = ?, transport_type = ?, transport_config = ?, original_json = ?, updated_at = ? WHERE id = ?`
      ).run(
        typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name,
        typeof body.description === 'string' ? body.description : existing.description,
        transportType,
        transportConfig,
        typeof body.original_json === 'string' ? body.original_json : existing.original_json,
        Date.now(),
        id
      );
      const updated = db.prepare('SELECT * FROM mcp_servers WHERE id = ? LIMIT 1').get<McpServerRow>(id)!;
      sendOk(res, serializeMcpServer(updated));
      return true;
    }
  }

  return false;
}
