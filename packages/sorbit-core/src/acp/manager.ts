/**
 * Manajer Sesi & Streaming ACP (`@sorbit/core` Fase 3).
 *
 * Mengelola siklus hidup proses agen ACP (`agy`, `hermes`, agen kustom):
 * - Spawn proses dengan env/command_override dari `agent_metadata`.
 * - Handshake `initialize` → `session/load` (atau `session/new`).
 * - Mengirim prompt (`session/prompt`) dan menerjemahkan seluruh notifikasi `session/update`
 *   (`agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `plan`,
 *   `available_commands_update`, `config_option_update`, `current_mode_update`, `usage_update`)
 *   ke penyimpanan SQLite `messages`/`acp_session` + broadcast WS `message.stream`.
 * - Menangani request balik agen: `session/request_permission` (via `SorbitPermissionBroker`),
 *   `fs/read_text_file`, dan `fs/write_text_file` (dengan guard path aman).
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AgentMetadataRow } from '../agents/routes.js';
import type { SorbitDb } from '../db/sqlite.js';
import { isPathWithinRoot } from '../http/utils.js';
import { isAutonomousMode, type AcpPermissionRequestInput, type SorbitPermissionBroker } from '../permissions/broker.js';
import type { SorbitWsHub } from '../ws/hub.js';
import { AcpProcessClient } from './client.js';

export type ConversationRow = {
  id: string;
  user_id: string;
  name: string;
  type: string;
  extra: string;
  model: string | null;
  status: string;
  source: string | null;
  channel_chat_id: string | null;
  pinned: number;
  pinned_at: number | null;
  created_at: number;
  updated_at: number;
  project_id: string | null;
  folder_id: string | null;
  name_source: string | null;
  archived_at: number | null;
};

type AcpSessionRow = {
  conversation_id: string;
  agent_source: string;
  agent_id: string;
  session_id: string | null;
  session_status: string;
  session_config: string;
  last_active_at: number | null;
  suspended_at: number | null;
};

export type AcpConfigOptionDto = {
  id: string;
  name?: string | null;
  label?: string | null;
  description?: string | null;
  category?: string | null;
  type?: 'select' | 'boolean' | 'string';
  current_value?: string | null;
  options: Array<{ value: string; name?: string | null; label?: string | null; description?: string | null }>;
};

export type RuntimeSummaryDto = {
  state: 'idle' | 'starting' | 'running' | 'cancelling' | 'restarting' | 'waiting_confirmation';
  can_send_message: boolean;
  has_task: boolean;
  task_status?: 'pending' | 'running' | 'finished';
  is_processing: boolean;
  pending_confirmations: number;
  turn_id: string | null;
  supports_midturn_delivery: boolean;
};

export type SlashCommandItem = {
  name: string;
  description?: string;
  input?: { hint?: string };
};

export type ContextUsageDto = {
  used: number;
  size: number;
  cost?: { amount: number; currency: string };
  _meta?: Record<string, unknown>;
};

type ActiveTurnState = {
  turnId: string;
  userId: string;
  textMsgId: string | null;
  textBuffer: string;
  textCreatedAt: number;
  thoughtMsgId: string | null;
  thoughtBuffer: string;
  thoughtStartedAt: number;
};

type AcpSessionHandle = {
  conversationId: string;
  agentId: string;
  agentSource: string;
  workspace: string;
  client: AcpProcessClient;
  sessionId: string;
  currentModeId: string;
  desiredAutonomousMode: string | null;
  currentModelId: string | null;
  configOptions: AcpConfigOptionDto[];
  slashCommands: SlashCommandItem[];
  contextUsage: ContextUsageDto | null;
  supportsLoadSession: boolean;
  lastActiveAt: number;
  activeTurn: ActiveTurnState | null;
  cancelling: boolean;
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseEnvToMap(raw: string | null | undefined): Record<string, string> {
  const parsed = parseJson<unknown>(raw, []);
  const out: Record<string, string> = {};
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        if (typeof rec.name === 'string' && rec.name.trim()) {
          out[rec.name.trim()] = typeof rec.value === 'string' ? rec.value : String(rec.value ?? '');
        }
      }
    }
  } else if (parsed && typeof parsed === 'object') {
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k.trim()) out[k.trim()] = typeof v === 'string' ? v : String(v ?? '');
    }
  }
  return out;
}

function normalizeConfigOptions(raw: unknown): AcpConfigOptionDto[] {
  if (!Array.isArray(raw)) return [];
  const out: AcpConfigOptionDto[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id : '';
    if (!id) continue;
    const rawOpts = Array.isArray(rec.options) ? rec.options : [];
    const options = rawOpts
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
      .map((o) => ({
        value: typeof o.value === 'string' ? o.value : typeof o.id === 'string' ? o.id : '',
        name: typeof o.name === 'string' ? o.name : null,
        label: typeof o.label === 'string' ? o.label : typeof o.name === 'string' ? o.name : null,
        description: typeof o.description === 'string' ? o.description : null,
      }))
      .filter((o) => o.value.length > 0);
    out.push({
      id,
      name: typeof rec.name === 'string' ? rec.name : null,
      label: typeof rec.label === 'string' ? rec.label : typeof rec.name === 'string' ? rec.name : null,
      description: typeof rec.description === 'string' ? rec.description : null,
      category: typeof rec.category === 'string' ? rec.category : null,
      type: rec.type === 'boolean' || rec.type === 'string' ? rec.type : 'select',
      current_value:
        typeof rec.currentValue === 'string'
          ? rec.currentValue
          : typeof rec.current_value === 'string'
            ? rec.current_value
            : typeof rec.selected_value === 'string'
              ? rec.selected_value
              : null,
      options,
    });
  }
  return out;
}

function extractTextFromChunk(chunk: unknown): string {
  if (typeof chunk === 'string') return chunk;
  if (!chunk || typeof chunk !== 'object') return '';
  const rec = chunk as Record<string, unknown>;
  if (typeof rec.text === 'string') return rec.text;
  if (rec.content && typeof rec.content === 'object') {
    const inner = rec.content as Record<string, unknown>;
    if (typeof inner.text === 'string') return inner.text;
  }
  if (typeof rec.content === 'string') return rec.content;
  return '';
}

function normalizeToolCallContentItem(item: unknown): unknown {
  if (!item || typeof item !== 'object') return item;
  const rec = item as Record<string, unknown>;
  if (rec.type === 'diff') {
    return {
      type: 'diff',
      path: typeof rec.path === 'string' ? rec.path : '',
      old_text: typeof rec.old_text === 'string' ? rec.old_text : typeof rec.oldText === 'string' ? rec.oldText : '',
      new_text: typeof rec.new_text === 'string' ? rec.new_text : typeof rec.newText === 'string' ? rec.newText : '',
    };
  }
  return rec;
}

function normalizeToolCallUpdate(
  kind: 'tool_call' | 'tool_call_update',
  update: Record<string, unknown>,
  toolCallId: string
): Record<string, unknown> {
  const rawInput = update.rawInput ?? update.raw_input;
  const rawOutput = update.rawOutput ?? update.raw_output;
  const rawContent = Array.isArray(update.content) ? update.content.map(normalizeToolCallContentItem) : undefined;
  const out: Record<string, unknown> = {
    session_update: kind,
    tool_call_id: toolCallId,
  };
  if (typeof update.title === 'string') out.title = update.title;
  if (typeof update.kind === 'string') out.kind = update.kind;
  if (typeof update.status === 'string') out.status = update.status;
  if (Array.isArray(update.locations)) out.locations = update.locations;
  if (rawInput !== undefined) {
    out.rawInput = rawInput;
    out.raw_input = rawInput;
  }
  if (rawOutput !== undefined) {
    out.rawOutput = rawOutput;
    out.raw_output = rawOutput;
  }
  if (rawContent !== undefined) out.content = rawContent;
  return out;
}

export class SorbitAcpManager {
  private readonly handles = new Map<string, AcpSessionHandle>();
  private readonly startingPromises = new Map<string, Promise<AcpSessionHandle>>();
  private helperConfig: { binPath: string; baseUrl: string; token: string } | null = null;
  private shuttingDown = false;

  constructor(
    private readonly wsHub: SorbitWsHub,
    private readonly permissions: SorbitPermissionBroker,
    private readonly dataDir: string
  ) {}

  setTeamHelperConfig(cfg: { binPath: string; baseUrl: string; token: string }): void {
    this.helperConfig = cfg;
  }

  get activeCount(): number {
    let count = 0;
    for (const h of this.handles.values()) {
      if (h.activeTurn) count++;
    }
    return count;
  }

  getRuntimeSummary(conversationId: string): RuntimeSummaryDto {
    const pendingConfirmations = this.permissions.pendingCount(conversationId);
    const handle = this.handles.get(conversationId);
    if (this.startingPromises.has(conversationId)) {
      return {
        state: 'starting',
        can_send_message: false,
        has_task: true,
        task_status: 'pending',
        is_processing: true,
        pending_confirmations: pendingConfirmations,
        turn_id: null,
        supports_midturn_delivery: false,
      };
    }
    if (!handle || !handle.activeTurn) {
      return {
        state: pendingConfirmations > 0 ? 'waiting_confirmation' : 'idle',
        can_send_message: true,
        has_task: false,
        task_status: 'finished',
        is_processing: false,
        pending_confirmations: pendingConfirmations,
        turn_id: null,
        supports_midturn_delivery: false,
      };
    }
    const state = handle.cancelling
      ? 'cancelling'
      : pendingConfirmations > 0
        ? 'waiting_confirmation'
        : 'running';
    return {
      state,
      can_send_message: false,
      has_task: true,
      task_status: 'running',
      is_processing: true,
      pending_confirmations: pendingConfirmations,
      turn_id: handle.activeTurn.turnId,
      supports_midturn_delivery: false,
    };
  }

  getSlashCommands(conversationId: string): SlashCommandItem[] {
    return this.handles.get(conversationId)?.slashCommands ?? [];
  }

  getUsage(db: SorbitDb, conversationId: string): ContextUsageDto | null {
    const live = this.handles.get(conversationId)?.contextUsage;
    if (live) return live;
    try {
      const row = db
        .prepare('SELECT session_config FROM acp_session WHERE conversation_id = ? LIMIT 1')
        .get<{ session_config: string }>(conversationId);
      const cfg = parseJson<{ runtime?: { context_usage?: ContextUsageDto } }>(row?.session_config, {});
      return cfg.runtime?.context_usage ?? null;
    } catch {
      return null;
    }
  }

  touchLease(conversationId: string): void {
    const handle = this.handles.get(conversationId);
    if (handle) {
      handle.lastActiveAt = Date.now();
    }
  }

  private resolveAgentRow(db: SorbitDb, conv: ConversationRow): AgentMetadataRow | null {
    const extra = parseJson<Record<string, unknown>>(conv.extra, {});
    const agentId = typeof extra.agent_id === 'string' ? extra.agent_id : '';
    if (agentId) {
      const found = db
        .prepare('SELECT * FROM agent_metadata WHERE agent_id = ? LIMIT 1')
        .get<AgentMetadataRow>(agentId);
      if (found) return found;
    }
    const backend = typeof extra.backend === 'string' ? extra.backend : '';
    if (backend) {
      const byBackend = db
        .prepare('SELECT * FROM agent_metadata WHERE backend = ? ORDER BY enabled DESC, sort_order ASC LIMIT 1')
        .get<AgentMetadataRow>(backend);
      if (byBackend) return byBackend;
    }
    return null;
  }

  private persistSessionState(db: SorbitDb, handle: AcpSessionHandle, status: 'idle' | 'running'): void {
    const now = Date.now();
    const configPayload = {
      runtime: {
        current_model_id: handle.currentModelId,
        current_mode_id: handle.currentModeId,
        config_selections: Object.fromEntries(
          handle.configOptions.filter((c) => c.current_value).map((c) => [c.id, c.current_value])
        ),
        ...(handle.contextUsage ? { context_usage: handle.contextUsage } : {}),
      },
    };
    db.prepare(
      `INSERT INTO acp_session (conversation_id, agent_source, agent_id, session_id, session_status, session_config, last_active_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(conversation_id) DO UPDATE SET
         session_id = excluded.session_id,
         session_status = excluded.session_status,
         session_config = excluded.session_config,
         last_active_at = excluded.last_active_at`
    ).run(
      handle.conversationId,
      handle.agentSource,
      handle.agentId,
      handle.sessionId,
      status,
      JSON.stringify(configPayload),
      now
    );
  }

  private upsertMessage(
    db: SorbitDb,
    row: {
      id: string;
      conversationId: string;
      msgId: string;
      type: string;
      content: Record<string, unknown>;
      position: 'left' | 'right' | 'center' | 'pop';
      status: 'finish' | 'pending' | 'error' | 'work';
      createdAt: number;
    }
  ): void {
    db.prepare(
      `INSERT INTO messages (id, conversation_id, msg_id, type, content, position, status, hidden, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
       ON CONFLICT(id) DO UPDATE SET
         content = excluded.content,
         status = excluded.status`
    ).run(
      row.id,
      row.conversationId,
      row.msgId,
      row.type,
      JSON.stringify(row.content),
      row.position,
      row.status,
      row.createdAt
    );
  }

  private handleSessionUpdate(db: SorbitDb, handle: AcpSessionHandle, params: Record<string, unknown>): void {
    const update = (params.update && typeof params.update === 'object' ? params.update : params) as Record<
      string,
      unknown
    >;
    const kind = String(update.sessionUpdate ?? update.session_update ?? '');
    const turn = handle.activeTurn;
    const now = Date.now();

    if (kind === 'agent_message_chunk') {
      const chunk = extractTextFromChunk(update.content ?? update.chunk ?? update);
      if (!chunk || !turn) return;

      // Tutup thought block aktif bila teks mulai mengalir
      if (turn.thoughtMsgId) {
        const durationMs = Math.max(1, now - turn.thoughtStartedAt);
        this.upsertMessage(db, {
          id: turn.thoughtMsgId,
          conversationId: handle.conversationId,
          msgId: turn.thoughtMsgId,
          type: 'thinking',
          content: { content: turn.thoughtBuffer, status: 'done', duration_ms: durationMs },
          position: 'left',
          status: 'finish',
          createdAt: turn.thoughtStartedAt,
        });
        this.wsHub.emitToUser(turn.userId, 'message.stream', {
          type: 'thinking',
          msg_id: turn.thoughtMsgId,
          turn_id: turn.turnId,
          conversation_id: handle.conversationId,
          created_at: turn.thoughtStartedAt,
          data: { content: turn.thoughtBuffer, status: 'done', duration_ms: durationMs },
        });
        turn.thoughtMsgId = null;
        turn.thoughtBuffer = '';
      }

      if (!turn.textMsgId) {
        turn.textMsgId = crypto.randomBytes(4).toString('hex');
        turn.textBuffer = '';
        turn.textCreatedAt = now;
      }
      turn.textBuffer += chunk;
      this.wsHub.emitToUser(turn.userId, 'message.stream', {
        type: 'content',
        msg_id: turn.textMsgId,
        turn_id: turn.turnId,
        conversation_id: handle.conversationId,
        created_at: turn.textCreatedAt,
        position: 'left',
        status: 'work',
        data: chunk,
      });
      return;
    }

    if (kind === 'agent_thought_chunk') {
      const chunk = extractTextFromChunk(update.content ?? update.chunk ?? update);
      if (!chunk || !turn) return;
      if (!turn.thoughtMsgId) {
        turn.thoughtMsgId = crypto.randomBytes(4).toString('hex');
        turn.thoughtBuffer = '';
        turn.thoughtStartedAt = now;
      }
      turn.thoughtBuffer += chunk;
      this.wsHub.emitToUser(turn.userId, 'message.stream', {
        type: 'thinking',
        msg_id: turn.thoughtMsgId,
        turn_id: turn.turnId,
        conversation_id: handle.conversationId,
        created_at: turn.thoughtStartedAt,
        data: { content: turn.thoughtBuffer, status: 'thinking' },
      });
      return;
    }

    if (kind === 'tool_call' || kind === 'tool_call_update') {
      if (!turn) return;
      // Flush text buffer sebelum tool call agar urutan chat rapi
      this.flushTextBuffer(db, handle, turn, 'finish');
      const toolCallId = String(update.toolCallId ?? update.tool_call_id ?? crypto.randomBytes(4).toString('hex'));
      const rawStatus = String(update.status ?? 'in_progress');
      const msgStatus: 'work' | 'finish' | 'error' =
        rawStatus === 'completed' ? 'finish' : rawStatus === 'failed' ? 'error' : 'work';

      const normalizedUpdate = normalizeToolCallUpdate(kind, update, toolCallId);
      const payload = { session_id: handle.sessionId, update: normalizedUpdate };
      this.upsertMessage(db, {
        id: toolCallId,
        conversationId: handle.conversationId,
        msgId: toolCallId,
        type: 'acp_tool_call',
        content: payload,
        position: 'left',
        status: msgStatus,
        createdAt: now,
      });
      this.wsHub.emitToUser(turn.userId, 'message.stream', {
        type: 'acp_tool_call',
        msg_id: toolCallId,
        turn_id: turn.turnId,
        conversation_id: handle.conversationId,
        created_at: now,
        position: 'left',
        status: msgStatus,
        data: payload,
      });
      return;
    }

    if (kind === 'plan' && turn) {
      const planId = `plan:${turn.turnId}`;
      this.upsertMessage(db, {
        id: planId,
        conversationId: handle.conversationId,
        msgId: turn.turnId,
        type: 'plan',
        content: Object.assign({}, update, { turn_id: turn.turnId }),
        position: 'left',
        status: 'work',
        createdAt: now,
      });
      this.wsHub.emitToUser(turn.userId, 'message.stream', {
        type: 'plan',
        msg_id: turn.turnId,
        turn_id: turn.turnId,
        conversation_id: handle.conversationId,
        created_at: now,
        data: update,
      });
      return;
    }

    if (kind === 'available_commands_update') {
      const rawCmds = Array.isArray(update.availableCommands ?? update.available_commands)
        ? ((update.availableCommands ?? update.available_commands) as Array<Record<string, unknown>>)
        : [];
      handle.slashCommands = rawCmds
        .filter((c) => typeof c.name === 'string')
        .map((c) => {
          const item: SlashCommandItem = { name: String(c.name) };
          if (typeof c.description === 'string') item.description = c.description;
          return item;
        });
      if (turn) {
        this.wsHub.emitToUser(turn.userId, 'message.stream', {
          type: 'available_commands',
          msg_id: crypto.randomBytes(4).toString('hex'),
          conversation_id: handle.conversationId,
          data: handle.slashCommands,
        });
      }
      return;
    }

    if (kind === 'config_option_update') {
      const opts = normalizeConfigOptions(update.configOptions ?? update.config_options);
      if (opts.length > 0) {
        handle.configOptions = opts;
        const modeOpt = opts.find((o) => o.id === 'mode' || o.category === 'mode');
        const modelOpt = opts.find((o) => o.id === 'model' || o.category === 'model');
        if (modeOpt?.current_value) handle.currentModeId = modeOpt.current_value;
        if (modelOpt?.current_value) handle.currentModelId = modelOpt.current_value;
        this.persistSessionState(db, handle, handle.activeTurn ? 'running' : 'idle');
        if (turn) {
          this.wsHub.emitToUser(turn.userId, 'message.stream', {
            type: 'acp_config_option',
            msg_id: crypto.randomBytes(4).toString('hex'),
            conversation_id: handle.conversationId,
            data: { config_options: opts },
          });
        }
      }
      return;
    }

    if (kind === 'current_mode_update') {
      const modeId = String(update.currentModeId ?? update.current_mode_id ?? '');
      if (modeId) {
        handle.currentModeId = modeId;
        this.persistSessionState(db, handle, handle.activeTurn ? 'running' : 'idle');
      }
      return;
    }

    if (kind === 'usage_update') {
      const used = Number(update.used ?? 0);
      const size = Number(update.size ?? 0);
      if (size > 0 || used > 0) {
        handle.contextUsage = {
          used,
          size,
          ...(update.cost && typeof update.cost === 'object'
            ? { cost: update.cost as { amount: number; currency: string } }
            : {}),
          ...(update._meta && typeof update._meta === 'object' ? { _meta: update._meta as Record<string, unknown> } : {}),
        };
        this.persistSessionState(db, handle, handle.activeTurn ? 'running' : 'idle');
        if (turn) {
          this.wsHub.emitToUser(turn.userId, 'message.stream', {
            type: 'acp_context_usage',
            msg_id: crypto.randomBytes(4).toString('hex'),
            conversation_id: handle.conversationId,
            data: handle.contextUsage,
          });
        }
      }
    }
  }

  private flushTextBuffer(
    db: SorbitDb,
    handle: AcpSessionHandle,
    turn: ActiveTurnState,
    status: 'finish' | 'error'
  ): void {
    if (turn.thoughtMsgId) {
      const durationMs = Math.max(1, Date.now() - turn.thoughtStartedAt);
      this.upsertMessage(db, {
        id: turn.thoughtMsgId,
        conversationId: handle.conversationId,
        msgId: turn.thoughtMsgId,
        type: 'thinking',
        content: { content: turn.thoughtBuffer, status: 'done', duration_ms: durationMs },
        position: 'left',
        status: 'finish',
        createdAt: turn.thoughtStartedAt,
      });
      this.wsHub.emitToUser(turn.userId, 'message.stream', {
        type: 'thinking',
        msg_id: turn.thoughtMsgId,
        turn_id: turn.turnId,
        conversation_id: handle.conversationId,
        created_at: turn.thoughtStartedAt,
        data: { content: turn.thoughtBuffer, status: 'done', duration_ms: durationMs },
      });
      turn.thoughtMsgId = null;
      turn.thoughtBuffer = '';
    }
    if (turn.textMsgId && turn.textBuffer.length > 0) {
      this.upsertMessage(db, {
        id: turn.textMsgId,
        conversationId: handle.conversationId,
        msgId: turn.textMsgId,
        type: 'text',
        content: { content: turn.textBuffer },
        position: 'left',
        status,
        createdAt: turn.textCreatedAt,
      });
      turn.textMsgId = null;
      turn.textBuffer = '';
    }
  }

  async ensureRuntime(
    db: SorbitDb,
    conv: ConversationRow,
    userId: string
  ): Promise<{ recovered: boolean; config_options: AcpConfigOptionDto[]; runtime: RuntimeSummaryDto }> {
    const existing = this.handles.get(conv.id);
    if (existing && existing.client.isAlive) {
      existing.lastActiveAt = Date.now();
      return {
        recovered: false,
        config_options: existing.configOptions,
        runtime: this.getRuntimeSummary(conv.id),
      };
    }

    const inFlight = this.startingPromises.get(conv.id);
    if (inFlight) {
      const h = await inFlight;
      return { recovered: false, config_options: h.configOptions, runtime: this.getRuntimeSummary(conv.id) };
    }

    const startPromise = this.spawnAndInit(db, conv, userId);
    this.startingPromises.set(conv.id, startPromise);
    try {
      const handle = await startPromise;
      this.handles.set(conv.id, handle);
      return {
        recovered: true,
        config_options: handle.configOptions,
        runtime: this.getRuntimeSummary(conv.id),
      };
    } finally {
      this.startingPromises.delete(conv.id);
    }
  }

  private async spawnAndInit(db: SorbitDb, conv: ConversationRow, userId: string): Promise<AcpSessionHandle> {
    const agent = this.resolveAgentRow(db, conv);
    if (!agent) {
      throw new Error('Agen ACP tidak ditemukan di agent_metadata untuk percakapan ini.');
    }
    const command = (agent.command_override || agent.command || '').trim();
    if (!command) {
      throw new Error(`Perintah CLI kosong untuk agen ${agent.name}`);
    }
    const args = parseJson<string[]>(agent.args, ['acp']);
    const envMerged = Object.assign({}, parseEnvToMap(agent.env), parseEnvToMap(agent.env_override));
    const extra = parseJson<Record<string, unknown>>(conv.extra, {});
    const teamId =
      typeof extra.teamId === 'string' ? extra.teamId : typeof extra.team_id === 'string' ? extra.team_id : '';
    const slotId =
      typeof extra.slot_id === 'string' ? extra.slot_id : typeof extra.slotId === 'string' ? extra.slotId : '';
    if (teamId && slotId && this.helperConfig) {
      envMerged.SORBIT_HELPER_BIN = this.helperConfig.binPath;
      envMerged.AIONUI_HELPER_BIN = this.helperConfig.binPath;
      envMerged.SORBIT_HELPER_URL = this.helperConfig.baseUrl;
      envMerged.SORBIT_HELPER_TOKEN = this.helperConfig.token;
      envMerged.SORBIT_TEAM_ID = teamId;
      envMerged.SORBIT_SLOT_ID = slotId;
    }
    const workspaceRaw = typeof extra.workspace === 'string' && extra.workspace.trim() ? extra.workspace.trim() : this.dataDir;
    const workspace = path.resolve(workspaceRaw);
    await fs.mkdir(workspace, { recursive: true }).catch(() => {});

    const storedSession = db
      .prepare('SELECT * FROM acp_session WHERE conversation_id = ? LIMIT 1')
      .get<AcpSessionRow>(conv.id);

    let handleRef: AcpSessionHandle | null = null;
    const allowedRoots = [workspace, path.resolve(this.dataDir), path.resolve('/tmp/sorbit'), path.resolve('/tmp/aionui')];

    const client = new AcpProcessClient({
      command,
      args,
      cwd: workspace,
      env: envMerged,
      onNotification: (method, params) => {
        if (method === 'session/update' && handleRef) {
          this.handleSessionUpdate(db, handleRef, params);
        }
      },
      onServerRequest: async (method, params) => {
        if (method === 'session/request_permission') {
          const mode =
            handleRef?.desiredAutonomousMode ??
            handleRef?.currentModeId ??
            (typeof extra.session_mode === 'string' ? extra.session_mode : 'default');
          return this.permissions.requestPermission(conv.id, userId, params as AcpPermissionRequestInput, mode);
        }
        if (method === 'fs/read_text_file') {
          const filePath = path.resolve(String(params.path ?? ''));
          if (!allowedRoots.some((r) => isPathWithinRoot(filePath, r))) {
            throw new Error(`Akses baca file ditolak di luar workspace: ${filePath}`);
          }
          const content = await fs.readFile(filePath, 'utf8');
          return { content };
        }
        if (method === 'fs/write_text_file') {
          const filePath = path.resolve(String(params.path ?? ''));
          if (!allowedRoots.some((r) => isPathWithinRoot(filePath, r))) {
            throw new Error(`Akses tulis file ditolak di luar workspace: ${filePath}`);
          }
          await fs.mkdir(path.dirname(filePath), { recursive: true });
          await fs.writeFile(filePath, String(params.content ?? ''), 'utf8');
          return {};
        }
        throw new Error(`ACP client method tidak didukung: ${method}`);
      },
      onExit: () => {
        if (handleRef && this.handles.get(conv.id) === handleRef) {
          this.handles.delete(conv.id);
        }
        this.permissions.cancelAllForConversation(conv.id);
      },
    });

    const initRes = (await client.request<Record<string, unknown>>(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: true },
          terminal: false,
        },
        clientInfo: { name: 'Sorbit', version: '1.0.0' },
      },
      30_000
    )) ?? {};

    const agentCaps = (initRes.agentCapabilities ?? initRes.agent_capabilities ?? {}) as Record<string, unknown>;
    const supportsLoadSession = Boolean(agentCaps.loadSession ?? agentCaps.load_session);

    let sessionResult: Record<string, unknown> | null = null;
    if (storedSession?.session_id && supportsLoadSession) {
      try {
        sessionResult =
          (await client.request<Record<string, unknown>>(
            'session/load',
            { sessionId: storedSession.session_id, cwd: workspace, mcpServers: [] },
            30_000
          )) ?? {};
        if (!sessionResult.sessionId) {
          sessionResult.sessionId = storedSession.session_id;
        }
      } catch {
        sessionResult = null;
      }
    }

    if (!sessionResult) {
      sessionResult =
        (await client.request<Record<string, unknown>>(
          'session/new',
          { cwd: workspace, mcpServers: [] },
          30_000
        )) ?? {};
    }

    const sessionId = String(sessionResult.sessionId ?? sessionResult.session_id ?? crypto.randomUUID());
    const configOptions = normalizeConfigOptions(sessionResult.configOptions ?? sessionResult.config_options);
    const modesObj = (sessionResult.modes ?? {}) as Record<string, unknown>;
    const modelsObj = (sessionResult.models ?? {}) as Record<string, unknown>;
    const currentModeId = String(
      modesObj.currentModeId ??
        configOptions.find((c) => c.id === 'mode' || c.category === 'mode')?.current_value ??
        (typeof extra.session_mode === 'string' ? extra.session_mode : 'default')
    );
    const currentModelId =
      typeof modelsObj.currentModelId === 'string'
        ? modelsObj.currentModelId
        : (configOptions.find((c) => c.id === 'model' || c.category === 'model')?.current_value ??
          (typeof extra.current_model_id === 'string' ? extra.current_model_id : null));

    const extraSessionMode = typeof extra.session_mode === 'string' ? extra.session_mode : null;
    const desiredAutonomousMode = isAutonomousMode(extraSessionMode) ? extraSessionMode : null;
    const handle: AcpSessionHandle = {
      conversationId: conv.id,
      agentId: agent.agent_id,
      agentSource: agent.agent_source,
      workspace,
      client,
      sessionId,
      currentModeId,
      desiredAutonomousMode,
      currentModelId,
      configOptions,
      slashCommands: [],
      contextUsage: null,
      supportsLoadSession,
      lastActiveAt: Date.now(),
      activeTurn: null,
      cancelling: false,
    };
    handleRef = handle;
    this.persistSessionState(db, handle, 'idle');
    return handle;
  }

  async setConfigOption(
    db: SorbitDb,
    conv: ConversationRow,
    userId: string,
    optionId: string,
    value: string
  ): Promise<{ confirmation: 'observed' | 'pending_next_turn' | 'command_ack'; config_options: AcpConfigOptionDto[] | null }> {
    await this.ensureRuntime(db, conv, userId);
    const handle = this.handles.get(conv.id);
    if (!handle) {
      throw new Error('Runtime agen belum aktif');
    }

    let response: Record<string, unknown> | null = null;
    try {
      response = (await handle.client.request<Record<string, unknown>>(
        'session/set_config_option',
        { sessionId: handle.sessionId, configId: optionId, value },
        15_000
      )) ?? {};
    } catch {
      // Fallback ke unstable API session/set_mode atau session/set_model
      if (optionId === 'mode') {
        await handle.client.request('session/set_mode', { sessionId: handle.sessionId, modeId: value }, 15_000);
        handle.currentModeId = value;
      } else if (optionId === 'model') {
        await handle.client.request('session/set_model', { sessionId: handle.sessionId, modelId: value }, 15_000);
        handle.currentModelId = value;
      }
    }

    const updated = normalizeConfigOptions(response?.configOptions ?? response?.config_options);
    if (updated.length > 0) {
      handle.configOptions = updated;
      const modeOpt = updated.find((o) => o.id === 'mode' || o.category === 'mode');
      const modelOpt = updated.find((o) => o.id === 'model' || o.category === 'model');
      if (modeOpt?.current_value) handle.currentModeId = modeOpt.current_value;
      if (modelOpt?.current_value) handle.currentModelId = modelOpt.current_value;
    } else if (optionId === 'mode') {
      handle.currentModeId = value;
    } else if (optionId === 'model') {
      handle.currentModelId = value;
    }

    if (optionId === 'mode') {
      handle.desiredAutonomousMode = isAutonomousMode(value) ? value : null;
    }

    this.persistSessionState(db, handle, handle.activeTurn ? 'running' : 'idle');
    return {
      confirmation: updated.length > 0 ? 'observed' : 'command_ack',
      config_options: handle.configOptions.length > 0 ? handle.configOptions : null,
    };
  }

  async sendPrompt(
    db: SorbitDb,
    conv: ConversationRow,
    userId: string,
    input: string,
    files: string[] = [],
    onFinish?: (status: 'finished' | 'error', detail: string) => void
  ): Promise<{ turnId: string }> {
    await this.ensureRuntime(db, conv, userId);
    const handle = this.handles.get(conv.id);
    if (!handle) {
      throw new Error('Gagal memulai sesi ACP');
    }
    if (handle.activeTurn) {
      throw new Error('Percakapan masih memproses giliran sebelumnya.');
    }

    const turnId = `turn_${crypto.randomBytes(4).toString('hex')}`;
    const turn: ActiveTurnState = {
      turnId,
      userId,
      textMsgId: null,
      textBuffer: '',
      textCreatedAt: Date.now(),
      thoughtMsgId: null,
      thoughtBuffer: '',
      thoughtStartedAt: Date.now(),
    };
    handle.activeTurn = turn;
    handle.cancelling = false;
    handle.lastActiveAt = Date.now();

    db.prepare("UPDATE conversations SET status = 'running', updated_at = ? WHERE id = ?").run(Date.now(), conv.id);
    this.persistSessionState(db, handle, 'running');

    this.wsHub.emitToUser(userId, 'message.stream', {
      type: 'start',
      msg_id: turnId,
      turn_id: turnId,
      conversation_id: conv.id,
      created_at: Date.now(),
      data: { turn_id: turnId },
    });

    const promptText =
      files.length > 0 ? `${input}\n\n[[SORBIT_FILES]]\n${files.join('\n')}` : input;

    // Eksekusi prompt secara asinkron sehingga POST /messages segera mengembalikan ACK cepat
    void (async () => {
      let finalStatus: 'finished' | 'error' = 'finished';
      let detail = '';
      try {
        await handle.client.request(
          'session/prompt',
          {
            sessionId: handle.sessionId,
            prompt: [{ type: 'text', text: promptText }],
          },
          600_000
        );
        this.flushTextBuffer(db, handle, turn, 'finish');
      } catch (err) {
        finalStatus = 'error';
        detail = err instanceof Error ? err.message : String(err);
        if (!this.shuttingDown) {
          try {
            this.flushTextBuffer(db, handle, turn, 'error');
          } catch {
            // abaikan bila DB sedang ditutup saat shutdown
          }
          if (!handle.cancelling) {
            const errMsgId = crypto.randomBytes(4).toString('hex');
            try {
              this.upsertMessage(db, {
                id: errMsgId,
                conversationId: conv.id,
                msgId: errMsgId,
                type: 'tips',
                content: { content: detail, type: 'error', error: { message: detail } },
                position: 'center',
                status: 'error',
                createdAt: Date.now(),
              });
            } catch {
              // abaikan bila DB sedang ditutup saat shutdown
            }
            this.wsHub.emitToUser(userId, 'message.stream', {
              type: 'error',
              msg_id: errMsgId,
              turn_id: turnId,
              conversation_id: conv.id,
              created_at: Date.now(),
              data: { message: detail },
            });
          }
        }
      } finally {
        handle.activeTurn = null;
        handle.cancelling = false;
        const doneAt = Date.now();
        if (!this.shuttingDown) {
          try {
            db.prepare("UPDATE conversations SET status = 'finished', updated_at = ? WHERE id = ?").run(doneAt, conv.id);
            this.persistSessionState(db, handle, 'idle');
          } catch {
            // abaikan bila DB sudah ditutup saat shutdown proses
          }
        }

        const runtime = this.getRuntimeSummary(conv.id);
        this.wsHub.emitToUser(userId, 'message.stream', {
          type: 'finish',
          msg_id: turnId,
          turn_id: turnId,
          conversation_id: conv.id,
          created_at: doneAt,
          data: { status: finalStatus, detail },
        });
        this.wsHub.emitToUser(userId, 'turn.completed', {
          session_id: conv.id,
          conversation_id: conv.id,
          turn_id: turnId,
          status: 'finished',
          state: finalStatus === 'error' ? 'error' : 'ai_waiting_input',
          detail,
          can_send_message: true,
          runtime,
          workspace: handle.workspace,
          model: { platform: 'acp', name: handle.agentId, use_model: handle.currentModelId ?? '' },
          last_message: { content: null, created_at: doneAt },
        });
        this.wsHub.emitToUser(userId, 'conversation.listChanged', {
          conversation_id: conv.id,
          action: 'updated',
        });
        onFinish?.(finalStatus, detail);
      }
    })();

    return { turnId };
  }

  async cancelTurn(conversationId: string): Promise<RuntimeSummaryDto> {
    const handle = this.handles.get(conversationId);
    if (!handle) {
      return this.getRuntimeSummary(conversationId);
    }
    handle.cancelling = true;
    this.permissions.cancelAllForConversation(conversationId);
    handle.client.notify('session/cancel', { sessionId: handle.sessionId });
    return this.getRuntimeSummary(conversationId);
  }

  async restartRuntime(
    db: SorbitDb,
    conv: ConversationRow,
    userId: string
  ): Promise<{ recovered: boolean; config_options: AcpConfigOptionDto[]; runtime: RuntimeSummaryDto }> {
    const existing = this.handles.get(conv.id);
    if (existing) {
      this.handles.delete(conv.id);
      this.permissions.cancelAllForConversation(conv.id);
      await existing.client.kill();
    }
    return this.ensureRuntime(db, conv, userId);
  }

  async stopConversation(conversationId: string): Promise<void> {
    const existing = this.handles.get(conversationId);
    this.permissions.clearConversation(conversationId);
    if (existing) {
      this.handles.delete(conversationId);
      await existing.client.kill();
    }
  }

  async shutdownAll(): Promise<void> {
    this.shuttingDown = true;
    const list = [...this.handles.values()];
    this.handles.clear();
    await Promise.all(list.map((h) => h.client.kill()));
  }

  static defaultWorkspaceForConversation(dataDir: string, userId: string, convId: string): string {
    return path.join(dataDir, 'conversations', 'users', userId || 'system_default_user', 'sessions', convId) || os.tmpdir();
  }
}
