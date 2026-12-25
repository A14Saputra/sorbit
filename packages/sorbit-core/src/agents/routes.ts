/**
 * Router HTTP modul Agents & Health Check CLI (`@sorbit/core` Fase 2).
 *
 * Melayani:
 * - GET    /api/agents/management & /api/agents
 * - POST   /api/agents/refresh
 * - GET    /api/agents/:id/overrides
 * - PUT    /api/agents/:id/overrides
 * - POST   /api/agents/:id/enabled (dan PUT)
 * - POST   /api/agents/:id/health-check
 * - POST   /api/agents/provider-health-check
 * - POST   /api/agents/custom
 * - POST   /api/agents/custom/try-connect
 * - PUT    /api/agents/custom/:id
 * - DELETE /api/agents/custom/:id
 */

import crypto from 'node:crypto';
import fsSync from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';

export type AgentMetadataRow = {
  id: string;
  agent_id: string;
  user_id: string | null;
  icon: string | null;
  name: string;
  name_i18n: string | null;
  description: string | null;
  description_i18n: string | null;
  backend: string | null;
  agent_type: string;
  agent_source: string;
  agent_source_info: string | null;
  enabled: number;
  command: string | null;
  args: string | null;
  env: string | null;
  native_skills_dirs: string | null;
  behavior_policy: string | null;
  yolo_id: string | null;
  agent_capabilities: string | null;
  auth_methods: string | null;
  config_options: string | null;
  available_modes: string | null;
  available_models: string | null;
  available_commands: string | null;
  sort_order: number;
  last_check_status: string | null;
  last_check_kind: string | null;
  last_check_error_code: string | null;
  last_check_error_message: string | null;
  last_check_guidance: string | null;
  last_check_latency_ms: number | null;
  last_check_at: number | null;
  last_success_at: number | null;
  last_failure_at: number | null;
  command_override: string | null;
  env_override: string | null;
  skill_delivery: string | null;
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

export function normalizeAgentName(name: string): string {
  const trimmed = name.trim();
  if (/^aion\s*cli$/i.test(trimmed)) return 'Sorbit CLI';
  return name.replace(/\bAion\s+CLI\b/gi, 'Sorbit CLI').replace(/\bAionUi\b/gi, 'Sorbit');
}

export function normalizeAgentIcon(icon: string | null | undefined): string | undefined {
  if (!icon) return undefined;
  if (/(?:^|\/)logos\/brand\/aion\.svg(?:[?#].*)?$/i.test(icon)) return '/pwa/icon-192.png';
  return icon;
}

export function isCliCommandInstalled(command: string | null | undefined): boolean {
  if (!command || !command.trim()) return false;
  const cmd = command.trim();
  if (cmd.includes('/') || cmd.includes(path.sep)) {
    try {
      fsSync.accessSync(cmd, fsSync.constants.X_OK);
      return fsSync.statSync(cmd).isFile();
    } catch {
      return false;
    }
  }
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, cmd);
    try {
      fsSync.accessSync(candidate, fsSync.constants.X_OK);
      if (fsSync.statSync(candidate).isFile()) return true;
    } catch {
      // lanjut
    }
  }
  return false;
}

type AgentEnvEntry = {
  name: string;
  value: string;
  description?: string;
};

function parseEnvEntries(raw: string | null | undefined): AgentEnvEntry[] {
  const parsed = parseJson<unknown>(raw, []);
  if (Array.isArray(parsed)) {
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const entry: AgentEnvEntry = {
          name: typeof item.name === 'string' ? item.name : '',
          value: typeof item.value === 'string' ? item.value : String(item.value ?? ''),
        };
        if (typeof item.description === 'string' && item.description) {
          entry.description = item.description;
        }
        return entry;
      })
      .filter((entry) => entry.name.length > 0);
  }
  if (parsed && typeof parsed === 'object') {
    return Object.entries(parsed as Record<string, unknown>).map(([name, val]) => ({
      name,
      value: typeof val === 'string' ? val : String(val ?? ''),
    }));
  }
  return [];
}

function normalizeEnvOverrideInput(raw: unknown): AgentEnvEntry[] | null {
  if (raw === null || raw === undefined) return null;
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        name: typeof item.name === 'string' ? item.name.trim() : '',
        value: typeof item.value === 'string' ? item.value : String(item.value ?? ''),
      }))
      .filter((entry) => entry.name.length > 0);
  }
  if (typeof raw === 'object') {
    return Object.entries(raw as Record<string, unknown>)
      .filter(([k]) => k.trim().length > 0)
      .map(([name, val]) => ({
        name: name.trim(),
        value: typeof val === 'string' ? val : String(val ?? ''),
      }));
  }
  return null;
}

export function serializeManagedAgent(row: AgentMetadataRow): Record<string, unknown> {
  const isBuiltinCli = row.agent_type === 'aionrs' || row.agent_type === 'sorbit-cli' || row.agent_source === 'internal';
  const effectiveCmd = row.command_override || row.command;
  const installed = isBuiltinCli ? true : isCliCommandInstalled(effectiveCmd);
  const status = !installed ? 'missing' : row.last_check_status || 'unchecked';
  const icon = normalizeAgentIcon(row.icon);
  const policy = parseJson<{ supports_team?: boolean } & Record<string, unknown>>(row.behavior_policy, {});
  const envOverrideEntries = parseEnvEntries(row.env_override);
  const configOptions = row.config_options ? parseJson<unknown>(row.config_options, undefined) : undefined;
  const availableModes = row.available_modes ? parseJson<unknown>(row.available_modes, undefined) : undefined;
  const availableModels = row.available_models ? parseJson<unknown>(row.available_models, undefined) : undefined;
  const availableCommands = row.available_commands ? parseJson<unknown>(row.available_commands, undefined) : undefined;
  const agentCapabilities = row.agent_capabilities ? parseJson<unknown>(row.agent_capabilities, undefined) : undefined;
  const authMethods = row.auth_methods ? parseJson<unknown>(row.auth_methods, undefined) : undefined;

  const out: Record<string, unknown> = {
    id: row.agent_id,
    name: normalizeAgentName(row.name),
    agent_type: row.agent_type,
    agent_source: row.agent_source,
    agent_source_info: parseJson<Record<string, unknown>>(row.agent_source_info, {}),
    enabled: Boolean(row.enabled),
    available: installed,
    installed,
    isExtension: row.agent_source === 'extension',
    team_capable: policy.supports_team !== false,
    status,
    has_command_override: Boolean(row.command_override),
    env_override_key_count: envOverrideEntries.length,
    sort_order: row.sort_order,
    native_skills_dirs: parseJson<string[]>(row.native_skills_dirs, []),
    behavior_policy: policy,
    skill_delivery: parseJson<Record<string, unknown> | null>(row.skill_delivery, null),
  };

  if (icon) out.icon = icon;
  if (row.backend) out.backend = row.backend;
  if (row.description) out.description = row.description;
  if (row.name_i18n) out.name_i18n = parseJson<Record<string, string>>(row.name_i18n, {});
  if (row.description_i18n) out.description_i18n = parseJson<Record<string, string>>(row.description_i18n, {});
  if (effectiveCmd) out.command = effectiveCmd;
  if (row.args) out.args = parseJson<string[]>(row.args, []);
  if (row.env) out.env = parseEnvEntries(row.env);
  if (row.yolo_id) out.yolo_id = row.yolo_id;
  if (configOptions !== undefined) out.config_options = configOptions;
  if (availableModes !== undefined) out.available_modes = availableModes;
  if (availableModels !== undefined) out.available_models = availableModels;
  if (availableCommands !== undefined) out.available_commands = availableCommands;
  if (row.command_override) out.command_override = row.command_override;
  if (envOverrideEntries.length > 0) out.env_override = envOverrideEntries;

  // Snapshot pemeriksaan kesehatan top-level sesuai kontrak `AgentMetadata` / `ManagedAgent`
  if (row.last_check_status === 'online' || row.last_check_status === 'offline') {
    out.last_check_status = row.last_check_status;
  }
  if (row.last_check_kind) out.last_check_kind = row.last_check_kind;
  if (row.last_check_error_code) out.last_check_error_code = row.last_check_error_code;
  if (row.last_check_error_message) out.last_check_error_message = row.last_check_error_message;
  if (row.last_check_guidance) out.last_check_guidance = row.last_check_guidance;
  if (row.last_check_latency_ms !== null) out.last_check_latency_ms = row.last_check_latency_ms;
  if (row.last_check_at !== null) out.last_check_at = row.last_check_at;
  if (row.last_success_at !== null) out.last_success_at = row.last_success_at;
  if (row.last_failure_at !== null) out.last_failure_at = row.last_failure_at;

  const handshake: Record<string, unknown> = {};
  if (agentCapabilities !== undefined) handshake.agent_capabilities = agentCapabilities;
  if (authMethods !== undefined) handshake.auth_methods = authMethods;
  if (configOptions !== undefined) handshake.config_options = configOptions;
  if (availableModes !== undefined) handshake.available_modes = availableModes;
  if (availableModels !== undefined) handshake.available_models = availableModels;
  if (availableCommands !== undefined) handshake.available_commands = availableCommands;
  if (Object.keys(handshake).length > 0) {
    out.handshake = handshake;
  }

  return out;
}

export async function handleAgentsRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/agents')) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  // GET /api/agents/management atau GET /api/agents
  if (method === 'GET' && (pathname === '/api/agents/management' || pathname === '/api/agents')) {
    const rows = db
      .prepare('SELECT * FROM agent_metadata ORDER BY sort_order ASC, name ASC')
      .all<AgentMetadataRow>();
    const list = rows.map(serializeManagedAgent);
    sendOk(res, pathname === '/api/agents' ? list.filter((a) => a.enabled === true) : list);
    return true;
  }

  // POST /api/agents/refresh
  if (method === 'POST' && pathname === '/api/agents/refresh') {
    const rows = db.prepare('SELECT * FROM agent_metadata').all<AgentMetadataRow>();
    const now = Date.now();
    const updateStmt = db.prepare('UPDATE agent_metadata SET last_check_status = ?, updated_at = ? WHERE agent_id = ?');
    db.transaction(() => {
      for (const row of rows) {
        if (row.agent_source === 'internal') continue;
        const ok = isCliCommandInstalled(row.command_override || row.command);
        if (!ok && row.last_check_status === 'online') {
          updateStmt.run('offline', now, row.agent_id);
        }
      }
    });
    sendOk(res, { refreshed: true });
    return true;
  }

  // POST /api/agents/provider-health-check
  if (method === 'POST' && pathname === '/api/agents/provider-health-check') {
    const enabledCount = db.prepare('SELECT COUNT(*) AS cnt FROM providers WHERE enabled = 1').get<{ cnt: number }>();
    const online = Number(enabledCount?.cnt ?? 0) > 0;
    sendOk(res, {
      status: online ? 'online' : 'offline',
      message: online ? 'Penyedia model aktif tersedia.' : 'Belum ada penyedia model aktif.',
    });
    return true;
  }

  // POST /api/agents/custom/try-connect
  if (method === 'POST' && pathname === '/api/agents/custom/try-connect') {
    try {
      const body = await readJsonBody<{ command?: string; defaultCliPath?: string }>(req, 64 * 1024);
      const cmd = (body.command || body.defaultCliPath || '').trim();
      const started = Date.now();
      const ok = isCliCommandInstalled(cmd);
      const latency = Date.now() - started;
      sendOk(res, {
        step: ok ? 'success' : 'fail_cli',
        success: ok,
        status: ok ? 'online' : 'missing',
        latency_ms: latency,
        ...(ok ? {} : { error: `Perintah CLI tidak ditemukan atau tidak executable: ${cmd}` }),
      });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal menguji koneksi agen', 'TRY_CONNECT_FAILED');
    }
    return true;
  }

  // POST /api/agents/custom
  if (method === 'POST' && pathname === '/api/agents/custom') {
    try {
      const body = await readJsonBody<Record<string, unknown>>(req, 128 * 1024);
      const agentId =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim()
          : `custom_${crypto.randomBytes(4).toString('hex')}`;
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Agen Kustom';
      const command =
        typeof body.command === 'string'
          ? body.command.trim()
          : typeof body.defaultCliPath === 'string'
            ? body.defaultCliPath.trim()
            : '';
      const args = Array.isArray(body.args)
        ? body.args
        : Array.isArray(body.acpArgs)
          ? body.acpArgs
          : ['acp'];
      const env = body.env && typeof body.env === 'object' ? body.env : {};
      const now = Date.now();
      const installed = isCliCommandInstalled(command);

      db.prepare(
        `INSERT INTO agent_metadata (
          id, agent_id, user_id, icon, name, description, backend, agent_type, agent_source,
          agent_source_info, enabled, command, args, env, native_skills_dirs, behavior_policy,
          sort_order, last_check_status, last_check_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'custom', ?, 1, ?, ?, ?, '[]', '{"supports_team":true}', 1500, ?, ?, ?, ?)`
      ).run(
        agentId,
        agentId,
        authUser.id,
        typeof body.icon === 'string' ? body.icon : typeof body.avatar === 'string' ? body.avatar : null,
        name,
        typeof body.description === 'string' ? body.description : null,
        typeof body.backend === 'string' ? body.backend : 'custom',
        typeof body.agent_type === 'string' ? body.agent_type : 'acp',
        JSON.stringify({ binary_name: command }),
        command || null,
        JSON.stringify(args),
        JSON.stringify(env),
        installed ? 'online' : 'offline',
        now,
        now,
        now
      );

      const created = db.prepare('SELECT * FROM agent_metadata WHERE agent_id = ? LIMIT 1').get<AgentMetadataRow>(agentId);
      sendOk(res, created ? serializeManagedAgent(created) : { id: agentId }, 201);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal membuat agen kustom', 'AGENT_CREATE_FAILED');
    }
    return true;
  }

  // PUT & DELETE /api/agents/custom/:id
  const customMatch = /^\/api\/agents\/custom\/([^/]+)$/.exec(pathname);
  if (customMatch) {
    const id = decodeURIComponent(customMatch[1]);
    const existing = db.prepare('SELECT * FROM agent_metadata WHERE agent_id = ? LIMIT 1').get<AgentMetadataRow>(id);
    if (!existing) {
      sendError(res, 404, 'Agen tidak ditemukan', 'NOT_FOUND');
      return true;
    }

    if (method === 'DELETE') {
      if (existing.agent_source !== 'custom') {
        sendError(res, 403, 'Agen bawaan tidak dapat dihapus', 'FORBIDDEN');
        return true;
      }
      db.prepare('DELETE FROM agent_metadata WHERE agent_id = ?').run(id);
      sendOk(res, { deleted: true });
      return true;
    }

    if (method === 'PUT' || method === 'PATCH') {
      try {
        const body = await readJsonBody<Record<string, unknown>>(req, 128 * 1024);
        const command =
          typeof body.command === 'string'
            ? body.command.trim()
            : typeof body.defaultCliPath === 'string'
              ? body.defaultCliPath.trim()
              : existing.command;
        db.prepare(
          `UPDATE agent_metadata SET name = ?, description = ?, icon = ?, command = ?, args = ?, env = ?, updated_at = ? WHERE agent_id = ?`
        ).run(
          typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name,
          typeof body.description === 'string' ? body.description : existing.description,
          typeof body.icon === 'string' ? body.icon : typeof body.avatar === 'string' ? body.avatar : existing.icon,
          command,
          Array.isArray(body.args)
            ? JSON.stringify(body.args)
            : Array.isArray(body.acpArgs)
              ? JSON.stringify(body.acpArgs)
              : existing.args,
          body.env && typeof body.env === 'object' ? JSON.stringify(body.env) : existing.env,
          Date.now(),
          id
        );
        const updated = db.prepare('SELECT * FROM agent_metadata WHERE agent_id = ? LIMIT 1').get<AgentMetadataRow>(id);
        sendOk(res, updated ? serializeManagedAgent(updated) : { id });
      } catch (err) {
        sendError(res, 400, err instanceof Error ? err.message : 'Gagal memperbarui agen', 'AGENT_UPDATE_FAILED');
      }
      return true;
    }
  }

  // GET & PUT /api/agents/:id/overrides
  const overridesMatch = /^\/api\/agents\/([^/]+)\/overrides$/.exec(pathname);
  if (overridesMatch) {
    const id = decodeURIComponent(overridesMatch[1]);
    const existing = db.prepare('SELECT * FROM agent_metadata WHERE agent_id = ? LIMIT 1').get<AgentMetadataRow>(id);
    if (!existing) {
      sendError(res, 404, 'Agen tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    if (method === 'GET') {
      const payload: Record<string, unknown> = {
        env_override: parseEnvEntries(existing.env_override),
      };
      if (existing.command_override) {
        payload.command_override = existing.command_override;
      }
      sendOk(res, payload);
      return true;
    }
    if (method === 'PUT' || method === 'POST') {
      try {
        const body = await readJsonBody<{
          command_override?: string | null;
          env_override?: AgentEnvEntry[] | Record<string, string> | null;
        }>(req, 64 * 1024);
        const cmdOverride =
          typeof body.command_override === 'string' && body.command_override.trim()
            ? body.command_override.trim()
            : null;
        const normalizedEnv = normalizeEnvOverrideInput(body.env_override);
        const envOverrideJson = normalizedEnv && normalizedEnv.length > 0 ? JSON.stringify(normalizedEnv) : null;
        db.prepare('UPDATE agent_metadata SET command_override = ?, env_override = ?, updated_at = ? WHERE agent_id = ?').run(
          cmdOverride,
          envOverrideJson,
          Date.now(),
          id
        );
        const updated = db.prepare('SELECT * FROM agent_metadata WHERE agent_id = ? LIMIT 1').get<AgentMetadataRow>(id);
        sendOk(res, updated ? serializeManagedAgent(updated) : { id });
      } catch (err) {
        sendError(res, 400, err instanceof Error ? err.message : 'Gagal menyimpan override agen', 'INVALID_BODY');
      }
      return true;
    }
  }

  // POST/PUT/PATCH /api/agents/:id/enabled
  const enabledMatch = /^\/api\/agents\/([^/]+)\/enabled$/.exec(pathname);
  if (enabledMatch && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
    const id = decodeURIComponent(enabledMatch[1]);
    const existing = db.prepare('SELECT * FROM agent_metadata WHERE agent_id = ? LIMIT 1').get<AgentMetadataRow>(id);
    if (!existing) {
      sendError(res, 404, 'Agen tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    try {
      const body = await readJsonBody<{ enabled?: boolean }>(req, 16 * 1024);
      const enabled = body.enabled !== false ? 1 : 0;
      db.prepare('UPDATE agent_metadata SET enabled = ?, updated_at = ? WHERE agent_id = ?').run(enabled, Date.now(), id);
      const updated = db.prepare('SELECT * FROM agent_metadata WHERE agent_id = ? LIMIT 1').get<AgentMetadataRow>(id);
      sendOk(res, updated ? serializeManagedAgent(updated) : { id, enabled: Boolean(enabled) });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal mengubah status agen', 'INVALID_BODY');
    }
    return true;
  }

  // POST /api/agents/:id/health-check
  const hcMatch = /^\/api\/agents\/([^/]+)\/health-check$/.exec(pathname);
  if (hcMatch && method === 'POST') {
    const id = decodeURIComponent(hcMatch[1]);
    const existing = db.prepare('SELECT * FROM agent_metadata WHERE agent_id = ? LIMIT 1').get<AgentMetadataRow>(id);
    if (!existing) {
      sendError(res, 404, 'Agen tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    const started = Date.now();
    const isInternal = existing.agent_source === 'internal' || existing.agent_type === 'aionrs' || existing.agent_type === 'sorbit-cli';
    let ok = false;
    let errMsg: string | null = null;
    if (isInternal) {
      const provCount = db.prepare('SELECT COUNT(*) AS cnt FROM providers WHERE enabled = 1').get<{ cnt: number }>();
      ok = Number(provCount?.cnt ?? 0) > 0;
      if (!ok) errMsg = 'Belum ada penyedia model aktif untuk Sorbit CLI.';
    } else {
      const cmd = existing.command_override || existing.command;
      ok = isCliCommandInstalled(cmd);
      if (!ok) errMsg = `Biner CLI tidak ditemukan: ${cmd || '(kosong)'}`;
    }
    const now = Date.now();
    const latency = Math.max(1, now - started);
    const nextStatus = ok ? 'online' : 'offline';

    db.prepare(
      `UPDATE agent_metadata SET
        last_check_status = ?, last_check_error_message = ?, last_check_latency_ms = ?,
        last_check_at = ?, last_success_at = CASE WHEN ? = 1 THEN ? ELSE last_success_at END,
        last_failure_at = CASE WHEN ? = 0 THEN ? ELSE last_failure_at END,
        updated_at = ?
       WHERE agent_id = ?`
    ).run(nextStatus, errMsg, latency, now, ok ? 1 : 0, now, ok ? 1 : 0, now, now, id);

    const updated = db.prepare('SELECT * FROM agent_metadata WHERE agent_id = ? LIMIT 1').get<AgentMetadataRow>(id);
    sendOk(res, updated ? serializeManagedAgent(updated) : { id, status: nextStatus, latency_ms: latency });
    return true;
  }

  return false;
}
