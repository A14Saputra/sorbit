/**
 * Router HTTP modul Assistants & Rules/Overlays (`@sorbit/core` Fase 2).
 *
 * 100% selaras dengan kontrak `Assistant` & `AssistantDetail`
 * (`packages/desktop/src/common/types/agent/assistantTypes.ts`),
 * termasuk `preferences` dari tabel `assistant_preferences`, `prompts.recommended`,
 * `defaults.*.value`, `enabled_skills`, dan `agent.acp_backend`.
 *
 * Melayani:
 * - GET    /api/assistants
 * - GET    /api/assistants/:id (?locale=...)
 * - POST   /api/assistants
 * - PUT    /api/assistants/:id
 * - DELETE /api/assistants/:id
 * - PUT    /api/assistants/:id/state (dan PATCH/POST)
 * - POST   /api/assistants/import
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import {
  isCliCommandInstalled,
  normalizeAgentIcon,
  normalizeAgentName,
  type AgentMetadataRow,
} from '../agents/routes.js';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { isPathWithinRoot, readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';

type AssistantDefRow = {
  id: string;
  user_id: string | null;
  assistant_id: string;
  source: 'builtin' | 'user' | 'generated';
  owner_type: 'system' | 'user';
  source_ref: string | null;
  name: string;
  name_i18n: string;
  description: string | null;
  description_i18n: string;
  avatar_type: 'none' | 'emoji' | 'builtin_asset' | 'user_asset';
  avatar_value: string | null;
  agent_id: string;
  rule_resource_type: 'none' | 'builtin_asset' | 'user_file' | 'extension';
  rule_resource_ref: string | null;
  recommended_prompts: string;
  recommended_prompts_i18n: string;
  default_model_mode: 'auto' | 'fixed';
  default_model_value: string | null;
  default_permission_mode: 'auto' | 'fixed';
  default_permission_value: string | null;
  default_thought_level_mode: 'auto' | 'fixed';
  default_thought_level_value: string | null;
  default_skills_mode: 'auto' | 'fixed';
  default_skill_ids: string;
  custom_skill_names: string;
  default_disabled_builtin_skill_ids: string;
  default_mcps_mode: 'auto' | 'fixed';
  default_mcp_ids: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
};

type OverlayRow = {
  user_id: string;
  assistant_definition_id: string;
  enabled: number;
  sort_order: number;
  agent_id_override: string | null;
  last_used_at: number | null;
};

type PreferenceRow = {
  user_id: string;
  assistant_definition_id: string;
  last_model_id: string | null;
  last_permission_value: string | null;
  last_thought_level_value: string | null;
  last_skill_ids: string;
  last_disabled_builtin_skill_ids: string;
  last_mcp_ids: string;
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function resolveRuleFileCandidates(
  dataDir: string,
  ref: string | null,
  assistantId: string,
  locale?: string
): string[] {
  const candidates: string[] = [];
  const loc = (locale || 'id-ID').trim();
  const safeId = assistantId.replace(/[^a-zA-Z0-9._-]/g, '_');

  if (ref && ref.trim()) {
    const cleanRef = ref.trim();
    if (path.isAbsolute(cleanRef)) {
      candidates.push(cleanRef);
    } else {
      const replaced = cleanRef.replace('{locale}', loc);
      const fallbackEn = cleanRef.replace('{locale}', 'en-US');
      candidates.push(path.join(dataDir, 'builtin-assistants', replaced));
      candidates.push(path.join(dataDir, 'builtin-assistants', fallbackEn));
      candidates.push(path.join(dataDir, 'assistants', replaced));
      candidates.push(path.join(dataDir, 'assistants', cleanRef));
    }
  }
  candidates.push(path.join(dataDir, 'assistants', 'rules', `${safeId}.${loc}.md`));
  candidates.push(path.join(dataDir, 'assistants', 'rules', `${safeId}.md`));
  return candidates;
}

export async function readAssistantRuleContent(
  dataDir: string,
  row: Pick<AssistantDefRow, 'assistant_id' | 'rule_resource_ref'>,
  locale?: string
): Promise<string> {
  const allowedBase = path.resolve(dataDir);
  const candidates = resolveRuleFileCandidates(dataDir, row.rule_resource_ref, row.assistant_id, locale);
  const checks = await Promise.all(
    candidates.map(async (c) => {
      const resolved = path.resolve(c);
      if (!isPathWithinRoot(resolved, allowedBase)) return null;
      try {
        return await fs.readFile(resolved, 'utf8');
      } catch {
        return null;
      }
    })
  );
  return checks.find((x) => x !== null) ?? '';
}

export async function writeAssistantRuleContent(
  dataDir: string,
  assistantId: string,
  content: string,
  locale?: string
): Promise<string> {
  const safeId = assistantId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileName = locale && locale.trim() ? `${safeId}.${locale.trim()}.md` : `${safeId}.md`;
  const rulesDir = path.join(dataDir, 'assistants', 'rules');
  const target = path.resolve(rulesDir, fileName);
  if (!isPathWithinRoot(target, path.resolve(dataDir))) {
    throw new Error('PATH_FORBIDDEN');
  }
  await fs.mkdir(rulesDir, { recursive: true });
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, content, 'utf8');
  await fs.rename(tmp, target);
  return path.relative(path.join(dataDir, 'assistants'), target);
}

function buildAgentMetaMap(db: SorbitDb): Map<string, AgentMetadataRow> {
  const map = new Map<string, AgentMetadataRow>();
  try {
    const rows = db.prepare('SELECT * FROM agent_metadata').all<AgentMetadataRow>();
    for (const r of rows) {
      map.set(r.agent_id, r);
    }
  } catch {
    // tabel belum tersedia
  }
  return map;
}

function buildOverlayMap(db: SorbitDb, userId: string): Map<string, OverlayRow> {
  const map = new Map<string, OverlayRow>();
  try {
    const rows = db
      .prepare('SELECT * FROM assistant_overlays WHERE user_id = ? OR user_id = ?')
      .all<OverlayRow>(userId, 'system_default_user');
    for (const r of rows) {
      if (!map.has(r.assistant_definition_id) || r.user_id === userId) {
        map.set(r.assistant_definition_id, r);
      }
    }
  } catch {
    // tabel belum tersedia
  }
  return map;
}

function findAssistantPreference(db: SorbitDb, defId: string, userId: string): PreferenceRow | undefined {
  try {
    return db
      .prepare(
        `SELECT * FROM assistant_preferences
         WHERE assistant_definition_id = ? AND (user_id = ? OR user_id = 'system_default_user')
         ORDER BY CASE WHEN user_id = ? THEN 0 ELSE 1 END
         LIMIT 1`
      )
      .get<PreferenceRow>(defId, userId, userId);
  } catch {
    return undefined;
  }
}

function computeAgentStatus(agent: AgentMetadataRow | undefined): {
  status: string;
  supportsTeam: boolean;
  agentShape: { type: string; source: string; acp_backend?: string };
} {
  if (!agent) {
    return { status: 'offline', supportsTeam: false, agentShape: { type: 'acp', source: 'custom' } };
  }
  const isInternal =
    agent.agent_source === 'internal' || agent.agent_type === 'aionrs' || agent.agent_type === 'sorbit-cli';
  const installed = isInternal ? true : isCliCommandInstalled(agent.command_override || agent.command);
  const status = !installed ? 'missing' : agent.last_check_status || 'online';
  const policy = parseJson<{ supports_team?: boolean }>(agent.behavior_policy, {});
  const agentShape: { type: string; source: string; acp_backend?: string } = {
    type: agent.agent_type,
    source: agent.agent_source,
  };
  if (agent.backend) {
    agentShape.acp_backend = agent.backend;
  }
  return { status, supportsTeam: policy.supports_team !== false, agentShape };
}

function serializeAssistantSummary(
  row: AssistantDefRow,
  overlay: OverlayRow | undefined,
  agentMap: Map<string, AgentMetadataRow>
): Record<string, unknown> {
  const effectiveAgentId = overlay?.agent_id_override || row.agent_id;
  const agent = agentMap.get(effectiveAgentId);
  const { status, supportsTeam, agentShape } = computeAgentStatus(agent);
  const enabled = overlay ? Boolean(overlay.enabled) : true;
  const sortOrder = overlay ? overlay.sort_order : 1000;
  const teamSelectable = enabled && status === 'online' && supportsTeam;
  const avatar = normalizeAgentIcon(row.avatar_value);
  const nameI18n = parseJson<Record<string, string>>(row.name_i18n, {});
  const descI18n = parseJson<Record<string, string>>(row.description_i18n, {});
  const defaultSkills = parseJson<string[]>(row.default_skill_ids, []);
  const customSkills = parseJson<string[]>(row.custom_skill_names, []);
  const disabledBuiltinSkills = parseJson<string[]>(row.default_disabled_builtin_skill_ids, []);
  const prompts = parseJson<string[]>(row.recommended_prompts, []);
  const promptsI18n = parseJson<Record<string, string[]>>(row.recommended_prompts_i18n, {});

  const out: Record<string, unknown> = {
    id: row.assistant_id,
    source: row.source,
    name: normalizeAgentName(row.name),
    name_i18n: nameI18n,
    description_i18n: descI18n,
    enabled,
    sort_order: sortOrder,
    agent_id: effectiveAgentId,
    agent: agentShape,
    enabled_skills: defaultSkills,
    custom_skill_names: customSkills,
    disabled_builtin_skills: disabledBuiltinSkills,
    context_i18n: {},
    prompts,
    prompts_i18n: promptsI18n,
    models: row.default_model_value ? [row.default_model_value] : [],
    agent_status: status,
    team_selectable: teamSelectable,
    deletable: row.source === 'user',
    // Alias tambahan untuk kompatibilitas backward dengan pemanggil internal
    default_skill_ids: defaultSkills,
    default_disabled_builtin_skill_ids: disabledBuiltinSkills,
  };
  if (avatar) out.avatar = avatar;
  if (row.description) out.description = row.description;
  if (overlay?.last_used_at) out.last_used_at = overlay.last_used_at;
  if (!teamSelectable) {
    out.team_block_reason = !enabled ? 'Asisten nonaktif.' : `Agen berstatus ${status}.`;
  }
  return out;
}

async function serializeAssistantDetail(
  db: SorbitDb,
  dataDir: string,
  userId: string,
  row: AssistantDefRow,
  overlay: OverlayRow | undefined,
  agentMap: Map<string, AgentMetadataRow>,
  locale?: string
): Promise<Record<string, unknown>> {
  const effectiveAgentId = overlay?.agent_id_override || row.agent_id;
  const agent = agentMap.get(effectiveAgentId);
  const { status, supportsTeam, agentShape } = computeAgentStatus(agent);
  const enabled = overlay ? Boolean(overlay.enabled) : true;
  const sortOrder = overlay ? overlay.sort_order : 1000;
  const teamSelectable = enabled && status === 'online' && supportsTeam;
  const ruleContent = await readAssistantRuleContent(dataDir, row, locale);
  const pref = findAssistantPreference(db, row.id, userId);

  const defaultSkills = parseJson<string[]>(row.default_skill_ids, []);
  const customSkills = parseJson<string[]>(row.custom_skill_names, []);
  const disabledBuiltinSkills = parseJson<string[]>(row.default_disabled_builtin_skill_ids, []);
  const defaultMcps = parseJson<string[]>(row.default_mcp_ids, []);
  const prompts = parseJson<string[]>(row.recommended_prompts, []);
  const promptsI18n = parseJson<Record<string, string[]>>(row.recommended_prompts_i18n, {});
  const nameI18n = parseJson<Record<string, string>>(row.name_i18n, {});
  const descI18n = parseJson<Record<string, string>>(row.description_i18n, {});
  const avatar = normalizeAgentIcon(row.avatar_value);

  const preferences: Record<string, unknown> = {
    last_skill_ids: parseJson<string[]>(pref?.last_skill_ids, []),
    last_disabled_builtin_skill_ids: parseJson<string[]>(pref?.last_disabled_builtin_skill_ids, []),
    last_mcp_ids: parseJson<string[]>(pref?.last_mcp_ids, []),
  };
  if (pref?.last_model_id) preferences.last_model_id = pref.last_model_id;
  if (pref?.last_permission_value) preferences.last_permission_value = pref.last_permission_value;
  if (pref?.last_thought_level_value) preferences.last_thought_level_value = pref.last_thought_level_value;

  const profile: Record<string, unknown> = {
    name: normalizeAgentName(row.name),
    name_i18n: nameI18n,
    description_i18n: descI18n,
  };
  if (row.description) profile.description = row.description;
  if (avatar) profile.avatar = avatar;

  const state: Record<string, unknown> = {
    enabled,
    sort_order: sortOrder,
  };
  if (overlay?.last_used_at) state.last_used_at = overlay.last_used_at;

  const detail: Record<string, unknown> = {
    id: row.assistant_id,
    source: row.source,
    agent_status: status,
    team_selectable: teamSelectable,
    deletable: row.source === 'user',
    profile,
    state,
    engine: {
      agent_id: effectiveAgentId,
      agent: agentShape,
    },
    rules: {
      content: ruleContent,
      storage_mode: row.rule_resource_type === 'builtin_asset' ? 'builtin_asset' : 'user_file',
    },
    prompts: {
      recommended: prompts,
      recommended_i18n: promptsI18n,
    },
    defaults: {
      model:
        row.default_model_mode === 'fixed' && row.default_model_value
          ? { mode: 'fixed', value: row.default_model_value }
          : { mode: 'auto' },
      permission:
        row.default_permission_mode === 'fixed' && row.default_permission_value
          ? { mode: 'fixed', value: row.default_permission_value }
          : { mode: 'auto' },
      thought_level:
        row.default_thought_level_mode === 'fixed' && row.default_thought_level_value
          ? { mode: 'fixed', value: row.default_thought_level_value }
          : { mode: 'auto' },
      skills: {
        mode: row.default_skills_mode === 'fixed' ? 'fixed' : 'auto',
        value: defaultSkills,
      },
      mcps: {
        mode: row.default_mcps_mode === 'fixed' ? 'fixed' : 'auto',
        value: defaultMcps,
      },
    },
    capabilities: {
      default_skill_ids: defaultSkills,
      custom_skill_names: customSkills,
      default_disabled_builtin_skill_ids: disabledBuiltinSkills,
    },
    preferences,
  };

  if (!teamSelectable) {
    detail.team_block_reason = !enabled ? 'Asisten nonaktif.' : `Agen berstatus ${status}.`;
  }
  return detail;
}

function findAssistantDef(db: SorbitDb, assistantId: string, userId: string): AssistantDefRow | undefined {
  return db
    .prepare(
      `SELECT * FROM assistant_definitions
       WHERE assistant_id = ? AND deleted_at IS NULL
         AND (user_id = ? OR user_id = 'system_default_user' OR user_id IS NULL)
       ORDER BY CASE WHEN user_id = ? THEN 0 WHEN user_id = 'system_default_user' THEN 1 ELSE 2 END
       LIMIT 1`
    )
    .get<AssistantDefRow>(assistantId, userId, userId);
}

export async function handleAssistantsRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/assistants')) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  // GET /api/assistants
  if (method === 'GET' && pathname === '/api/assistants') {
    const rows = db
      .prepare(
        `SELECT * FROM assistant_definitions
         WHERE deleted_at IS NULL
           AND (user_id = ? OR user_id = 'system_default_user' OR user_id IS NULL)
         ORDER BY created_at ASC`
      )
      .all<AssistantDefRow>(authUser.id);
    const dedup = new Map<string, AssistantDefRow>();
    for (const r of rows) {
      if (!dedup.has(r.assistant_id) || r.user_id === authUser.id) {
        dedup.set(r.assistant_id, r);
      }
    }
    const agentMap = buildAgentMetaMap(db);
    const overlayMap = buildOverlayMap(db, authUser.id);
    const list = [...dedup.values()]
      .map((r) => serializeAssistantSummary(r, overlayMap.get(r.id), agentMap))
      .toSorted((a, b) => Number(a.sort_order ?? 1000) - Number(b.sort_order ?? 1000));
    sendOk(res, list);
    return true;
  }

  // POST /api/assistants/import
  if (method === 'POST' && pathname === '/api/assistants/import') {
    try {
      const body = await readJsonBody<{ assistants?: Array<Record<string, unknown>> }>(req, 2 * 1024 * 1024);
      const items = Array.isArray(body.assistants) ? body.assistants : [];
      const now = Date.now();
      let imported = 0;

      db.transaction(() => {
        for (const item of items) {
          const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : '';
          if (!name) continue;
          const asstId =
            typeof item.id === 'string' && item.id.trim()
              ? item.id.trim()
              : `custom-${now}-${crypto.randomBytes(2).toString('hex')}`;
          const rowId = `asstdef_${crypto.randomUUID()}`;
          db.prepare(
            `INSERT INTO assistant_definitions (
              id, user_id, assistant_id, source, owner_type, name, description,
              avatar_type, avatar_value, agent_id, rule_resource_type,
              default_model_mode, default_permission_mode, default_thought_level_mode,
              default_skills_mode, default_mcps_mode, created_at, updated_at
            ) VALUES (?, ?, ?, 'user', 'user', ?, ?, 'emoji', ?, ?, 'user_file', 'auto', 'auto', 'auto', 'auto', 'auto', ?, ?)`
          ).run(
            rowId,
            authUser.id,
            asstId,
            name,
            typeof item.description === 'string' ? item.description : null,
            typeof item.avatar === 'string' ? item.avatar : null,
            typeof item.agent_id === 'string' ? item.agent_id : '632f31d2',
            now,
            now
          );
          imported++;
        }
      });

      sendOk(res, { imported, skipped: items.length - imported, failed: 0, errors: [] });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal mengimpor asisten', 'IMPORT_FAILED');
    }
    return true;
  }

  // POST /api/assistants
  if (method === 'POST' && pathname === '/api/assistants') {
    try {
      const body = await readJsonBody<Record<string, unknown>>(req, 512 * 1024);
      const profile = (body.profile && typeof body.profile === 'object' ? body.profile : body) as Record<string, unknown>;
      const engine = (body.engine && typeof body.engine === 'object' ? body.engine : body) as Record<string, unknown>;
      const rules = (body.rules && typeof body.rules === 'object' ? body.rules : {}) as Record<string, unknown>;
      const defaults = (body.defaults && typeof body.defaults === 'object' ? body.defaults : {}) as Record<string, unknown>;
      const skillsDef = (defaults.skills && typeof defaults.skills === 'object' ? defaults.skills : {}) as Record<string, unknown>;

      const now = Date.now();
      const assistantId =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim()
          : `custom-${now}-${crypto.randomBytes(2).toString('hex')}`;
      const rowId = `asstdef_${crypto.randomUUID()}`;
      const name = typeof profile.name === 'string' && profile.name.trim() ? profile.name.trim() : 'Asisten Baru';
      const agentId = typeof engine.agent_id === 'string' && engine.agent_id.trim() ? engine.agent_id.trim() : '632f31d2';

      let ruleRef: string | null = null;
      if (typeof rules.content === 'string' && rules.content.trim()) {
        ruleRef = await writeAssistantRuleContent(config.dataDir, assistantId, rules.content);
      }

      const defaultSkillsMode = skillsDef.mode === 'fixed' ? 'fixed' : 'auto';
      const defaultSkillIds = Array.isArray(skillsDef.value)
        ? skillsDef.value
        : Array.isArray(body.default_skill_ids)
          ? body.default_skill_ids
          : Array.isArray(body.enabled_skills)
            ? body.enabled_skills
            : [];

      db.transaction(() => {
        db.prepare(
          `INSERT INTO assistant_definitions (
            id, user_id, assistant_id, source, owner_type, name, name_i18n, description, description_i18n,
            avatar_type, avatar_value, agent_id, rule_resource_type, rule_resource_ref,
            default_model_mode, default_permission_mode, default_thought_level_mode,
            default_skills_mode, default_skill_ids, default_mcps_mode, created_at, updated_at
          ) VALUES (?, ?, ?, 'user', 'user', ?, '{}', ?, '{}', 'emoji', ?, ?, 'user_file', ?, 'auto', 'auto', 'auto', ?, ?, 'auto', ?, ?)`
        ).run(
          rowId,
          authUser.id,
          assistantId,
          name,
          typeof profile.description === 'string' ? profile.description : null,
          typeof profile.avatar === 'string' ? profile.avatar : null,
          agentId,
          ruleRef,
          defaultSkillsMode,
          JSON.stringify(defaultSkillIds),
          now,
          now
        );

        db.prepare(
          `INSERT OR REPLACE INTO assistant_overlays (user_id, assistant_definition_id, enabled, sort_order, created_at, updated_at)
           VALUES (?, ?, 1, 1000, ?, ?)`
        ).run(authUser.id, rowId, now, now);
      });

      const created = findAssistantDef(db, assistantId, authUser.id);
      const agentMap = buildAgentMetaMap(db);
      const overlayMap = buildOverlayMap(db, authUser.id);
      sendOk(
        res,
        created
          ? await serializeAssistantDetail(db, config.dataDir, authUser.id, created, overlayMap.get(created.id), agentMap)
          : { id: assistantId },
        201
      );
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal membuat asisten', 'ASSISTANT_CREATE_FAILED');
    }
    return true;
  }

  // PUT/PATCH/POST /api/assistants/:id/state
  const stateMatch = /^\/api\/assistants\/([^/]+)\/state$/.exec(pathname);
  if (stateMatch && (method === 'PUT' || method === 'PATCH' || method === 'POST')) {
    const id = decodeURIComponent(stateMatch[1]);
    const def = findAssistantDef(db, id, authUser.id);
    if (!def) {
      sendError(res, 404, 'Asisten tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    try {
      const body = await readJsonBody<{
        enabled?: boolean;
        sort_order?: number;
        agent_id_override?: string | null;
        last_used_at?: number;
      }>(req, 32 * 1024);
      const now = Date.now();
      const existingOverlay = buildOverlayMap(db, authUser.id).get(def.id);
      const nextEnabled = typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : (existingOverlay?.enabled ?? 1);
      const nextSort = typeof body.sort_order === 'number' ? body.sort_order : (existingOverlay?.sort_order ?? 1000);
      const nextAgentOverride =
        body.agent_id_override !== undefined ? body.agent_id_override : (existingOverlay?.agent_id_override ?? null);
      const nextLastUsed =
        typeof body.last_used_at === 'number' ? body.last_used_at : (existingOverlay?.last_used_at ?? null);

      db.prepare(
        `INSERT INTO assistant_overlays (user_id, assistant_definition_id, enabled, sort_order, agent_id_override, last_used_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, assistant_definition_id) DO UPDATE SET
           enabled = excluded.enabled,
           sort_order = excluded.sort_order,
           agent_id_override = excluded.agent_id_override,
           last_used_at = excluded.last_used_at,
           updated_at = excluded.updated_at`
      ).run(authUser.id, def.id, nextEnabled, nextSort, nextAgentOverride, nextLastUsed, now, now);

      const agentMap = buildAgentMetaMap(db);
      const overlayMap = buildOverlayMap(db, authUser.id);
      sendOk(res, serializeAssistantSummary(def, overlayMap.get(def.id), agentMap));
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal memperbarui status asisten', 'INVALID_BODY');
    }
    return true;
  }

  // GET / PUT / DELETE /api/assistants/:id
  const idMatch = /^\/api\/assistants\/([^/]+)$/.exec(pathname);
  if (idMatch) {
    const id = decodeURIComponent(idMatch[1]);
    const def = findAssistantDef(db, id, authUser.id);
    if (!def) {
      sendError(res, 404, 'Asisten tidak ditemukan', 'NOT_FOUND');
      return true;
    }

    if (method === 'GET') {
      const locale = url.searchParams.get('locale') ?? undefined;
      const agentMap = buildAgentMetaMap(db);
      const overlayMap = buildOverlayMap(db, authUser.id);
      sendOk(
        res,
        await serializeAssistantDetail(db, config.dataDir, authUser.id, def, overlayMap.get(def.id), agentMap, locale)
      );
      return true;
    }

    if (method === 'DELETE') {
      if (def.source !== 'user') {
        sendError(res, 403, 'Asisten bawaan tidak dapat dihapus', 'FORBIDDEN');
        return true;
      }
      db.prepare('UPDATE assistant_definitions SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
        Date.now(),
        Date.now(),
        def.id
      );
      sendOk(res, { deleted: true });
      return true;
    }

    if (method === 'PUT' || method === 'PATCH') {
      try {
        const body = await readJsonBody<Record<string, unknown>>(req, 512 * 1024);
        const profile = (body.profile && typeof body.profile === 'object' ? body.profile : body) as Record<string, unknown>;
        const engine = (body.engine && typeof body.engine === 'object' ? body.engine : {}) as Record<string, unknown>;
        const rules = (body.rules && typeof body.rules === 'object' ? body.rules : {}) as Record<string, unknown>;
        const defaults = (body.defaults && typeof body.defaults === 'object' ? body.defaults : {}) as Record<string, unknown>;
        const skillsDef = (defaults.skills && typeof defaults.skills === 'object' ? defaults.skills : {}) as Record<string, unknown>;
        const now = Date.now();

        let nextRuleRef = def.rule_resource_ref;
        if (typeof rules.content === 'string') {
          nextRuleRef = await writeAssistantRuleContent(config.dataDir, def.assistant_id, rules.content);
        }

        const nextSkillsMode =
          skillsDef.mode === 'fixed' || skillsDef.mode === 'auto' ? skillsDef.mode : def.default_skills_mode;
        const nextSkillIds = Array.isArray(skillsDef.value)
          ? JSON.stringify(skillsDef.value)
          : Array.isArray(body.default_skill_ids)
            ? JSON.stringify(body.default_skill_ids)
            : Array.isArray(body.enabled_skills)
              ? JSON.stringify(body.enabled_skills)
              : def.default_skill_ids;

        db.prepare(
          `UPDATE assistant_definitions SET
            name = ?, description = ?, avatar_value = ?, agent_id = ?,
            rule_resource_ref = ?, default_skills_mode = ?, default_skill_ids = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          typeof profile.name === 'string' && profile.name.trim() ? profile.name.trim() : def.name,
          typeof profile.description === 'string' ? profile.description : def.description,
          typeof profile.avatar === 'string' ? profile.avatar : def.avatar_value,
          typeof engine.agent_id === 'string' && engine.agent_id.trim() ? engine.agent_id.trim() : def.agent_id,
          nextRuleRef,
          nextSkillsMode,
          nextSkillIds,
          now,
          def.id
        );

        const updated = findAssistantDef(db, id, authUser.id);
        const agentMap = buildAgentMetaMap(db);
        const overlayMap = buildOverlayMap(db, authUser.id);
        sendOk(
          res,
          updated
            ? await serializeAssistantDetail(db, config.dataDir, authUser.id, updated, overlayMap.get(updated.id), agentMap)
            : { id }
        );
      } catch (err) {
        sendError(res, 400, err instanceof Error ? err.message : 'Gagal memperbarui asisten', 'ASSISTANT_UPDATE_FAILED');
      }
      return true;
    }
  }

  return false;
}
