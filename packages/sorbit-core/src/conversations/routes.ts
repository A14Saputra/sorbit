/**
 * Router HTTP modul Conversations, Messages, Runtime, Permissions & Search (`@sorbit/core` Fase 3).
 *
 * Melayani seluruh endpoint `/api/conversations*` dan `/api/messages/search` sesuai
 * kontrak 1:1 `packages/desktop/src/common/adapter/ipcBridge.ts`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { ConversationRow, SorbitAcpManager } from '../acp/manager.js';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitCliEngine } from '../chat/sorbitCli.js';
import type { SorbitDb } from '../db/sqlite.js';
import { isPathWithinRoot, readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitPermissionBroker } from '../permissions/broker.js';
import type { SorbitCoreConfig } from '../types.js';
import type { SorbitWsHub } from '../ws/hub.js';

type MessageRow = {
  id: string;
  conversation_id: string;
  msg_id: string | null;
  type: string;
  content: string;
  position: string | null;
  status: string | null;
  hidden: number;
  created_at: number;
  backend_turn_id: string | null;
};

type ArtifactRow = {
  id: string;
  conversation_id: string;
  cron_job_id: string | null;
  kind: string;
  status: string;
  payload: string;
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

function isSorbitCliType(type: string): boolean {
  return type === 'aionrs' || type === 'sorbit-cli';
}

function serializeMessage(row: MessageRow): Record<string, unknown> {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    msg_id: row.msg_id ?? row.id,
    type: row.type,
    content: parseJson<unknown>(row.content, {}),
    ...(row.position ? { position: row.position } : {}),
    ...(row.status ? { status: row.status } : {}),
    ...(row.hidden ? { hidden: true } : {}),
    ...(row.backend_turn_id ? { backend_turn_id: row.backend_turn_id } : {}),
    created_at: row.created_at,
  };
}

export type ConversationLookups = {
  projectKindById: Map<string, string>;
  assistantById: Map<string, { id: string; name: string; avatar: string | null; backend: string }>;
  agentById: Map<string, { id: string; name: string; avatar: string | null; backend: string }>;
};

export function loadConversationLookups(db: SorbitDb, userId: string): ConversationLookups {
  const projectKindById = new Map<string, string>();
  const assistantById = new Map<string, { id: string; name: string; avatar: string | null; backend: string }>();
  const agentById = new Map<string, { id: string; name: string; avatar: string | null; backend: string }>();

  try {
    const projs = db
      .prepare("SELECT project_id, kind FROM projects WHERE user_id = ? OR user_id = 'system_default_user'")
      .all<{ project_id: string; kind: string }>(userId);
    for (const p of projs) projectKindById.set(p.project_id, p.kind);
  } catch {
    // abaikan
  }

  try {
    const agents = db
      .prepare('SELECT agent_id, name, icon, backend FROM agent_metadata')
      .all<{ agent_id: string; name: string; icon: string | null; backend: string }>();
    for (const a of agents) {
      agentById.set(a.agent_id, {
        id: `bare:${a.agent_id}`,
        name: a.name,
        avatar: a.icon,
        backend: a.backend || 'acp',
      });
    }
  } catch {
    // abaikan
  }

  try {
    const assts = db
      .prepare('SELECT assistant_id, name, avatar, agent_id FROM assistant_definitions')
      .all<{ assistant_id: string; name: string; avatar: string | null; agent_id: string }>();
    for (const a of assts) {
      const ag = agentById.get(a.agent_id);
      assistantById.set(a.assistant_id, {
        id: a.assistant_id,
        name: a.name,
        avatar: a.avatar ?? ag?.avatar ?? null,
        backend: ag?.backend ?? 'acp',
      });
    }
  } catch {
    // abaikan
  }

  return { projectKindById, assistantById, agentById };
}

export function enrichConversationExtraAndAssistant(
  row: ConversationRow,
  rawExtra: Record<string, unknown>,
  lookups?: ConversationLookups
): {
  extra: Record<string, unknown>;
  assistant?: { id: string; name: string; avatar?: string; backend: string };
} {
  const workspace = typeof rawExtra.workspace === 'string' ? rawExtra.workspace : '';
  const wsBase = workspace ? path.basename(workspace) : '';
  const projectKind = row.project_id ? lookups?.projectKindById.get(row.project_id) : undefined;
  const wsLooksTemp =
    workspace.includes('/conversations/users/') ||
    /^(?:acp|hermes|aionrs|sorbit-cli|gemini|codex|claude|custom)-temp-/i.test(wsBase);
  const isTemporary = rawExtra.is_temporary_workspace === true || projectKind === 'temp' || wsLooksTemp;
  const hasExplicitCustom = rawExtra.custom_workspace === true || rawExtra.customWorkspace === true;
  const customWorkspace =
    !isTemporary && (hasExplicitCustom || (workspace.length > 0 && projectKind === 'standard'));

  const extra = Object.assign({}, rawExtra, {
    is_temporary_workspace: isTemporary,
    custom_workspace: customWorkspace,
  });

  let assistant: { id: string; name: string; avatar?: string; backend: string } | undefined;
  if (lookups) {
    const asstId = typeof rawExtra.assistant_id === 'string' ? rawExtra.assistant_id.trim() : '';
    const agentId = typeof rawExtra.agent_id === 'string' ? rawExtra.agent_id.trim() : '';
    const found =
      (asstId ? lookups.assistantById.get(asstId) : undefined) ??
      (asstId.startsWith('bare:') ? lookups.agentById.get(asstId.slice('bare:'.length)) : undefined) ??
      (agentId ? lookups.agentById.get(agentId) : undefined);
    if (found) {
      assistant = {
        id: found.id,
        name: found.name,
        ...(found.avatar ? { avatar: found.avatar } : {}),
        backend: found.backend,
      };
    }
  }

  return { extra, assistant };
}

function serializeConversation(
  row: ConversationRow,
  acpManager: SorbitAcpManager,
  cliEngine: SorbitCliEngine,
  includeDetailCaps = false,
  lookups?: ConversationLookups
): Record<string, unknown> {
  const rawExtra = parseJson<Record<string, unknown>>(row.extra, {});
  const { extra, assistant } = enrichConversationExtraAndAssistant(row, rawExtra, lookups);
  const model = row.model ? parseJson<Record<string, unknown> | null>(row.model, null) : undefined;
  const runtime = isSorbitCliType(row.type)
    ? cliEngine.getRuntimeSummary(row.id)
    : acpManager.getRuntimeSummary(row.id);

  const out: Record<string, unknown> = {
    id: row.id,
    name: row.name,
    type: row.type,
    extra,
    ...(assistant ? { assistant } : {}),
    ...(model ? { model } : {}),
    status: runtime.is_processing ? 'running' : row.status,
    runtime,
    source: row.source ?? 'aionui',
    ...(row.channel_chat_id ? { channel_chat_id: row.channel_chat_id } : {}),
    pinned: Boolean(row.pinned),
    ...(row.pinned_at ? { pinned_at: row.pinned_at } : {}),
    ...(row.project_id ? { project_id: row.project_id } : {}),
    created_at: row.created_at,
    modified_at: row.updated_at,
  };

  if (includeDetailCaps) {
    out.fork_capability = { at_turn: true };
    out.prompt_capability = { image: true, audio: false };
  }
  return out;
}

function extractPreviewText(type: string, rawContent: string): string {
  const parsed = parseJson<Record<string, unknown>>(rawContent, {});
  if (typeof parsed.content === 'string') return parsed.content.slice(0, 240);
  if (type === 'acp_tool_call' && parsed.update && typeof parsed.update === 'object') {
    const title = (parsed.update as Record<string, unknown>).title;
    if (typeof title === 'string') return title.slice(0, 240);
  }
  return rawContent.slice(0, 240);
}

export async function handleConversationsRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager,
  wsHub: SorbitWsHub,
  acpManager: SorbitAcpManager,
  cliEngine: SorbitCliEngine,
  permissions: SorbitPermissionBroker
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/conversations') && pathname !== '/api/messages/search') {
    return false;
  }

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  // GET /api/messages/search?keyword=...&page=...&page_size=...
  if (method === 'GET' && pathname === '/api/messages/search') {
    const keyword = (url.searchParams.get('keyword') || '').trim();
    const page = Math.max(1, Number(url.searchParams.get('page') || '1') || 1);
    const pageSize = Math.max(1, Math.min(100, Number(url.searchParams.get('page_size') || '50') || 50));
    if (!keyword) {
      sendOk(res, { items: [], total: 0, has_more: false });
      return true;
    }
    const like = `%${keyword}%`;
    const totalRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE (c.user_id = ? OR c.user_id = 'system_default_user')
           AND m.hidden = 0 AND m.content LIKE ?`
      )
      .get<{ cnt: number }>(authUser.id, like);
    const total = Number(totalRow?.cnt ?? 0);
    const offset = (page - 1) * pageSize;

    const rows = db
      .prepare(
        `SELECT m.id AS m_id, m.type AS m_type, m.content AS m_content, m.created_at AS m_created_at,
                c.*
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE (c.user_id = ? OR c.user_id = 'system_default_user')
           AND m.hidden = 0 AND m.content LIKE ?
         ORDER BY m.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all<ConversationRow & { m_id: string; m_type: string; m_content: string; m_created_at: number }>(
        authUser.id,
        like,
        pageSize,
        offset
      );

    const lookups = loadConversationLookups(db, authUser.id);
    const items = rows.map((r) => ({
      message_id: r.m_id,
      message_type: r.m_type,
      message_created_at: r.m_created_at,
      preview_text: extractPreviewText(r.m_type, r.m_content),
      conversation: serializeConversation(r, acpManager, cliEngine, false, lookups),
    }));
    sendOk(res, { items, total, has_more: offset + items.length < total });
    return true;
  }

  // GET /api/conversations/active-count
  if (method === 'GET' && pathname === '/api/conversations/active-count') {
    sendOk(res, { count: acpManager.activeCount + cliEngine.activeCount });
    return true;
  }

  // GET /api/conversations
  if (method === 'GET' && pathname === '/api/conversations') {
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || '50') || 50));
    const cursor = url.searchParams.get('cursor');
    const cursorTs = cursor ? Number(cursor) : null;

    const totalRow = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM conversations WHERE (user_id = ? OR user_id = 'system_default_user') AND archived_at IS NULL"
      )
      .get<{ cnt: number }>(authUser.id);
    const total = Number(totalRow?.cnt ?? 0);

    const rows =
      cursorTs !== null && Number.isFinite(cursorTs)
        ? db
            .prepare(
              `SELECT * FROM conversations
               WHERE (user_id = ? OR user_id = 'system_default_user') AND archived_at IS NULL AND updated_at < ?
               ORDER BY updated_at DESC LIMIT ?`
            )
            .all<ConversationRow>(authUser.id, cursorTs, limit + 1)
        : db
            .prepare(
              `SELECT * FROM conversations
               WHERE (user_id = ? OR user_id = 'system_default_user') AND archived_at IS NULL
               ORDER BY updated_at DESC LIMIT ?`
            )
            .all<ConversationRow>(authUser.id, limit + 1);

    const lookups = loadConversationLookups(db, authUser.id);
    const hasMore = rows.length > limit;
    const slice = rows.slice(0, limit);
    sendOk(res, {
      items: slice.map((r) => serializeConversation(r, acpManager, cliEngine, false, lookups)),
      total,
      has_more: hasMore,
    });
    return true;
  }

  // POST /api/conversations/clone
  if (method === 'POST' && pathname === '/api/conversations/clone') {
    try {
      const body = await readJsonBody<{ conversation?: Record<string, unknown> }>(req, 256 * 1024);
      const src = body.conversation ?? {};
      const now = Date.now();
      const id = typeof src.id === 'string' && src.id.trim() ? src.id.trim() : crypto.randomBytes(4).toString('hex');
      const name = typeof src.name === 'string' && src.name.trim() ? src.name.trim() : 'Percakapan Baru';
      const type = typeof src.type === 'string' && src.type.trim() ? src.type.trim() : 'acp';
      const extra = src.extra && typeof src.extra === 'object' ? src.extra : {};
      const model = src.model && typeof src.model === 'object' ? JSON.stringify(src.model) : null;

      db.prepare(
        `INSERT INTO conversations (id, user_id, name, type, extra, model, status, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', 'aionui', ?, ?)`
      ).run(id, authUser.id, name, type, JSON.stringify(extra), model, now, now);

      const created = db.prepare('SELECT * FROM conversations WHERE id = ? LIMIT 1').get<ConversationRow>(id)!;
      wsHub.emitToUser(authUser.id, 'conversation.listChanged', { conversation_id: id, action: 'created' });
      sendOk(res, serializeConversation(created, acpManager, cliEngine, true), 201);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal menyalin percakapan', 'CLONE_FAILED');
    }
    return true;
  }

  // POST /api/conversations
  if (method === 'POST' && pathname === '/api/conversations') {
    try {
      const body = await readJsonBody<Record<string, unknown>>(req, 256 * 1024);
      const now = Date.now();
      const id =
        typeof body.id === 'string' && body.id.trim() ? body.id.trim() : crypto.randomBytes(4).toString('hex');
      const name =
        typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Percakapan Baru';
      const rawExtra =
        body.extra && typeof body.extra === 'object' && !Array.isArray(body.extra)
          ? Object.assign({}, body.extra as Record<string, unknown>)
          : {};

      // Selesaikan identitas asisten bila `assistant` dikirim
      const assistantInput =
        body.assistant && typeof body.assistant === 'object'
          ? (body.assistant as Record<string, unknown>)
          : null;
      let resolvedType = typeof body.type === 'string' && body.type.trim() ? body.type.trim() : 'acp';
      if (assistantInput && typeof assistantInput.id === 'string') {
        rawExtra.assistant_id = assistantInput.id;
        const asstRow = db
          .prepare('SELECT id, agent_id FROM assistant_definitions WHERE assistant_id = ? AND deleted_at IS NULL LIMIT 1')
          .get<{ id: string; agent_id: string }>(assistantInput.id);
        if (asstRow) {
          rawExtra.agent_id = rawExtra.agent_id ?? asstRow.agent_id;
          const agent = db
            .prepare('SELECT agent_type, agent_source, backend FROM agent_metadata WHERE agent_id = ? LIMIT 1')
            .get<{ agent_type: string; agent_source: string; backend: string | null }>(asstRow.agent_id);
          if (agent) {
            resolvedType = agent.agent_type === 'aionrs' || agent.agent_type === 'sorbit-cli' ? 'aionrs' : 'acp';
            rawExtra.agent_source = agent.agent_source;
            if (agent.backend && !rawExtra.backend) rawExtra.backend = agent.backend;
          }
        }
      }

      if (!rawExtra.workspace || typeof rawExtra.workspace !== 'string') {
        rawExtra.workspace = path.join(config.dataDir, 'conversations', 'users', authUser.id, id);
        rawExtra.is_temporary_workspace = true;
      }

      const modelJson = body.model && typeof body.model === 'object' ? JSON.stringify(body.model) : null;
      const projectId = typeof body.project_id === 'string' ? body.project_id : null;

      db.prepare(
        `INSERT INTO conversations (id, user_id, name, type, extra, model, status, source, project_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', 'aionui', ?, ?, ?)`
      ).run(id, authUser.id, name, resolvedType, JSON.stringify(rawExtra), modelJson, projectId, now, now);

      const created = db.prepare('SELECT * FROM conversations WHERE id = ? LIMIT 1').get<ConversationRow>(id)!;
      wsHub.emitToUser(authUser.id, 'conversation.listChanged', { conversation_id: id, action: 'created' });
      sendOk(res, serializeConversation(created, acpManager, cliEngine, true), 201);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal membuat percakapan', 'CREATE_FAILED');
    }
    return true;
  }

  // Rute dengan parameter :id
  const convBaseMatch = /^\/api\/conversations\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!convBaseMatch) return false;

  const convId = decodeURIComponent(convBaseMatch[1]);
  const subPath = convBaseMatch[2] || '';
  const conv = db
    .prepare("SELECT * FROM conversations WHERE id = ? AND (user_id = ? OR user_id = 'system_default_user') LIMIT 1")
    .get<ConversationRow>(convId, authUser.id);

  if (!conv) {
    sendError(res, 404, 'Percakapan tidak ditemukan', 'NOT_FOUND');
    return true;
  }

  // GET / PATCH / DELETE /api/conversations/:id
  if (subPath === '') {
    if (method === 'GET') {
      const lookups = loadConversationLookups(db, authUser.id);
      sendOk(res, serializeConversation(conv, acpManager, cliEngine, true, lookups));
      return true;
    }
    if (method === 'DELETE') {
      await acpManager.stopConversation(conv.id);
      cliEngine.cancel(conv.id);
      db.transaction(() => {
        db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(conv.id);
        db.prepare('DELETE FROM acp_session WHERE conversation_id = ?').run(conv.id);
        db.prepare('DELETE FROM conversation_artifacts WHERE conversation_id = ?').run(conv.id);
        db.prepare('DELETE FROM conversations WHERE id = ?').run(conv.id);
      });
      wsHub.emitToUser(authUser.id, 'conversation.listChanged', { conversation_id: conv.id, action: 'deleted' });
      sendOk(res, true);
      return true;
    }
    if (method === 'PATCH' || method === 'PUT') {
      try {
        const body = await readJsonBody<Record<string, unknown>>(req, 256 * 1024);
        const now = Date.now();
        const nextName = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : conv.name;
        const nextNameSource = typeof body.name_source === 'string' ? body.name_source : conv.name_source;
        const nextStatus = typeof body.status === 'string' ? body.status : conv.status;
        const nextPinned = typeof body.pinned === 'boolean' ? (body.pinned ? 1 : 0) : conv.pinned;
        const nextPinnedAt = typeof body.pinned === 'boolean' ? (body.pinned ? now : null) : conv.pinned_at;
        const nextModel = body.model !== undefined ? JSON.stringify(body.model) : conv.model;

        let nextExtra = conv.extra;
        if (body.extra && typeof body.extra === 'object') {
          const prev = parseJson<Record<string, unknown>>(conv.extra, {});
          const merged = body.merge_extra === false ? body.extra : Object.assign({}, prev, body.extra);
          nextExtra = JSON.stringify(merged);
        }

        db.prepare(
          `UPDATE conversations SET name = ?, name_source = ?, extra = ?, model = ?, status = ?, pinned = ?, pinned_at = ?, updated_at = ?
           WHERE id = ?`
        ).run(nextName, nextNameSource, nextExtra, nextModel, nextStatus, nextPinned, nextPinnedAt, now, conv.id);

        wsHub.emitToUser(authUser.id, 'conversation.listChanged', { conversation_id: conv.id, action: 'updated' });
        sendOk(res, true);
      } catch (err) {
        sendError(res, 400, err instanceof Error ? err.message : 'Gagal memperbarui percakapan', 'UPDATE_FAILED');
      }
      return true;
    }
  }

  // GET /api/conversations/:id/associated
  if (method === 'GET' && subPath === '/associated') {
    const extra = parseJson<{ workspace?: string }>(conv.extra, {});
    if (!extra.workspace) {
      sendOk(res, []);
      return true;
    }
    const rows = db
      .prepare(
        `SELECT * FROM conversations
         WHERE (user_id = ? OR user_id = 'system_default_user') AND id != ? AND archived_at IS NULL
         ORDER BY updated_at DESC LIMIT 30`
      )
      .all<ConversationRow>(authUser.id, conv.id)
      .filter((r) => parseJson<{ workspace?: string }>(r.extra, {}).workspace === extra.workspace);
    sendOk(res, rows.map((r) => serializeConversation(r, acpManager, cliEngine, false)));
    return true;
  }

  // POST /api/conversations/:id/runtime/ensure
  if (method === 'POST' && subPath === '/runtime/ensure') {
    if (isSorbitCliType(conv.type)) {
      sendOk(res, { recovered: false, config_options: [], runtime: cliEngine.getRuntimeSummary(conv.id) });
      return true;
    }
    try {
      const result = await acpManager.ensureRuntime(db, conv, authUser.id);
      sendOk(res, result);
    } catch (err) {
      sendError(res, 500, err instanceof Error ? err.message : 'Gagal memulai runtime agen', 'RUNTIME_ENSURE_FAILED');
    }
    return true;
  }

  // POST /api/conversations/:id/runtime/restart
  if (method === 'POST' && subPath === '/runtime/restart') {
    if (isSorbitCliType(conv.type)) {
      cliEngine.cancel(conv.id);
      sendOk(res, { recovered: true, config_options: [], runtime: cliEngine.getRuntimeSummary(conv.id) });
      return true;
    }
    try {
      const result = await acpManager.restartRuntime(db, conv, authUser.id);
      sendOk(res, result);
    } catch (err) {
      sendError(res, 500, err instanceof Error ? err.message : 'Gagal me-restart runtime agen', 'RUNTIME_RESTART_FAILED');
    }
    return true;
  }

  // POST /api/conversations/:id/active-lease
  if (method === 'POST' && subPath === '/active-lease') {
    acpManager.touchLease(conv.id);
    sendOk(res, { ok: true });
    return true;
  }

  // POST /api/conversations/:id/cancel
  if (method === 'POST' && subPath === '/cancel') {
    const runtime = isSorbitCliType(conv.type)
      ? cliEngine.cancel(conv.id)
      : await acpManager.cancelTurn(conv.id);
    sendOk(res, { runtime });
    return true;
  }

  // POST /api/conversations/:id/reset
  if (method === 'POST' && subPath === '/reset') {
    await acpManager.stopConversation(conv.id);
    cliEngine.cancel(conv.id);
    db.prepare('DELETE FROM acp_session WHERE conversation_id = ?').run(conv.id);
    sendOk(res, { reset: true });
    return true;
  }

  // POST /api/conversations/:id/fork
  if (method === 'POST' && subPath === '/fork') {
    try {
      const body = await readJsonBody<{ message_id?: string }>(req, 32 * 1024);
      const anchorId = (body.message_id || '').trim();
      const anchor = anchorId
        ? db
            .prepare('SELECT created_at FROM messages WHERE conversation_id = ? AND (id = ? OR msg_id = ?) LIMIT 1')
            .get<{ created_at: number }>(conv.id, anchorId, anchorId)
        : null;
      const cutoff = anchor?.created_at ?? Date.now();
      const newId = crypto.randomBytes(4).toString('hex');
      const now = Date.now();
      const extra = Object.assign({}, parseJson<Record<string, unknown>>(conv.extra, {}), {
        fork: { parent_conversation_id: conv.id, parent_message_id: anchorId },
      });

      const toCopy = db
        .prepare('SELECT * FROM messages WHERE conversation_id = ? AND created_at <= ? ORDER BY created_at ASC')
        .all<MessageRow>(conv.id, cutoff);

      db.transaction(() => {
        db.prepare(
          `INSERT INTO conversations (id, user_id, name, type, extra, model, status, source, project_id, folder_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'finished', ?, ?, ?, ?, ?)`
        ).run(
          newId,
          authUser.id,
          `${conv.name} (Cabang)`,
          conv.type,
          JSON.stringify(extra),
          conv.model,
          conv.source ?? 'aionui',
          conv.project_id,
          conv.folder_id,
          now,
          now
        );
        const ins = db.prepare(
          `INSERT INTO messages (id, conversation_id, msg_id, type, content, position, status, hidden, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const m of toCopy) {
          const mid = crypto.randomBytes(4).toString('hex');
          ins.run(mid, newId, mid, m.type, m.content, m.position, m.status, m.hidden, m.created_at);
        }
      });

      const forked = db.prepare('SELECT * FROM conversations WHERE id = ? LIMIT 1').get<ConversationRow>(newId)!;
      wsHub.emitToUser(authUser.id, 'conversation.listChanged', { conversation_id: newId, action: 'created' });
      sendOk(res, serializeConversation(forked, acpManager, cliEngine, true), 201);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal membuat cabang percakapan', 'FORK_FAILED');
    }
    return true;
  }

  // GET /api/conversations/:id/slash-commands
  if (method === 'GET' && subPath === '/slash-commands') {
    sendOk(res, acpManager.getSlashCommands(conv.id));
    return true;
  }

  // GET /api/conversations/:id/usage
  if (method === 'GET' && subPath === '/usage') {
    sendOk(res, acpManager.getUsage(db, conv.id));
    return true;
  }

  // PUT /api/conversations/:id/config-options/:option_id
  const optMatch = /^\/config-options\/([^/]+)$/.exec(subPath);
  if (method === 'PUT' && optMatch) {
    const optionId = decodeURIComponent(optMatch[1]);
    try {
      const body = await readJsonBody<{ value?: string }>(req, 16 * 1024);
      const value = typeof body.value === 'string' ? body.value : '';
      const result = await acpManager.setConfigOption(db, conv, authUser.id, optionId, value);
      sendOk(res, result);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal mengubah opsi agen', 'CONFIG_OPTION_FAILED');
    }
    return true;
  }

  // GET /api/conversations/:id/confirmations
  if (method === 'GET' && subPath === '/confirmations') {
    sendOk(res, permissions.listPending(conv.id));
    return true;
  }

  // POST /api/conversations/:id/confirmations/:call_id/confirm
  const confirmMatch = /^\/confirmations\/([^/]+)\/confirm$/.exec(subPath);
  if (method === 'POST' && confirmMatch) {
    const callId = decodeURIComponent(confirmMatch[1]);
    try {
      const body = await readJsonBody<{ data?: unknown; always_allow?: boolean }>(req, 16 * 1024);
      const optionId = typeof body.data === 'string' ? body.data : String(body.data ?? 'allow_once');
      const ok = permissions.confirm(conv.id, callId, optionId, Boolean(body.always_allow));
      if (!ok) {
        sendError(res, 404, 'Permintaan konfirmasi tidak ditemukan atau sudah selesai', 'CONFIRMATION_NOT_FOUND');
        return true;
      }
      sendOk(res, { confirmed: true });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal memproses konfirmasi', 'CONFIRM_FAILED');
    }
    return true;
  }

  // GET /api/conversations/:id/approvals/check
  if (method === 'GET' && subPath === '/approvals/check') {
    const action = url.searchParams.get('action') || '';
    const commandType = url.searchParams.get('command_type') || undefined;
    sendOk(res, { approved: permissions.isApproved(conv.id, action, commandType) });
    return true;
  }

  // GET /api/conversations/:id/workspace
  if (method === 'GET' && subPath === '/workspace') {
    const extra = parseJson<{ workspace?: string }>(conv.extra, {});
    const workspace = extra.workspace ? path.resolve(extra.workspace) : path.resolve(config.dataDir);
    const rel = (url.searchParams.get('path') || '').replace(/^\/+/, '');
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    const target = path.resolve(workspace, rel);
    if (!isPathWithinRoot(target, workspace)) {
      sendError(res, 403, 'Akses path workspace ditolak', 'PATH_FORBIDDEN');
      return true;
    }
    try {
      const entries = await fs.readdir(target, { withFileTypes: true });
      const items = entries
        .filter((e) => !search || e.name.toLowerCase().includes(search))
        .map((e) => ({ name: e.name, type: e.isDirectory() ? 'directory' : 'file' }))
        .toSorted((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1));
      sendOk(res, items);
    } catch {
      sendOk(res, []);
    }
    return true;
  }

  // GET /api/conversations/:id/artifacts & PATCH /api/conversations/:id/artifacts/:aid
  if (method === 'GET' && subPath === '/artifacts') {
    const rows = db
      .prepare('SELECT * FROM conversation_artifacts WHERE conversation_id = ? ORDER BY created_at DESC')
      .all<ArtifactRow>(conv.id);
    sendOk(
      res,
      rows.map((r) => {
        const item: Record<string, unknown> = {
          id: r.id,
          conversation_id: r.conversation_id,
          kind: r.kind,
          status: r.status,
          payload: parseJson<Record<string, unknown>>(r.payload, {}),
          created_at: r.created_at,
          updated_at: r.updated_at,
        };
        if (r.cron_job_id) item.cron_job_id = r.cron_job_id;
        return item;
      })
    );
    return true;
  }
  const artMatch = /^\/artifacts\/([^/]+)$/.exec(subPath);
  if (method === 'PATCH' && artMatch) {
    const artId = decodeURIComponent(artMatch[1]);
    try {
      const body = await readJsonBody<{ status?: string }>(req, 16 * 1024);
      const now = Date.now();
      db.prepare('UPDATE conversation_artifacts SET status = ?, updated_at = ? WHERE id = ? AND conversation_id = ?').run(
        body.status || 'dismissed',
        now,
        artId,
        conv.id
      );
      const updated = db
        .prepare('SELECT * FROM conversation_artifacts WHERE id = ? LIMIT 1')
        .get<ArtifactRow>(artId);
      sendOk(
        res,
        updated
          ? {
              id: updated.id,
              conversation_id: updated.conversation_id,
              kind: updated.kind,
              status: updated.status,
              payload: parseJson<Record<string, unknown>>(updated.payload, {}),
              created_at: updated.created_at,
              updated_at: updated.updated_at,
            }
          : { id: artId }
      );
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal memperbarui artefak', 'ARTIFACT_UPDATE_FAILED');
    }
    return true;
  }

  // GET /api/conversations/:id/messages/latest?type=...
  if (method === 'GET' && subPath === '/messages/latest') {
    const type = url.searchParams.get('type') || '';
    const row = db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? AND type = ? ORDER BY created_at DESC LIMIT 1')
      .get<MessageRow>(conv.id, type);
    sendOk(res, row ? serializeMessage(row) : null);
    return true;
  }

  // GET /api/conversations/:id/messages/:msg_id
  const singleMsgMatch = /^\/messages\/([^/]+)$/.exec(subPath);
  if (method === 'GET' && singleMsgMatch) {
    const msgId = decodeURIComponent(singleMsgMatch[1]);
    const row = db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? AND (id = ? OR msg_id = ?) LIMIT 1')
      .get<MessageRow>(conv.id, msgId, msgId);
    if (!row) {
      sendError(res, 404, 'Pesan tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    sendOk(res, serializeMessage(row));
    return true;
  }

  // GET /api/conversations/:id/messages (cursor pagination)
  if (method === 'GET' && subPath === '/messages') {
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || '50') || 50));
    const before = url.searchParams.get('before');
    const after = url.searchParams.get('after');
    const beforeTs = before ? Number(before.split(':')[0]) : null;
    const afterTs = after ? Number(after.split(':')[0]) : null;

    let rows: MessageRow[];
    let hasMoreBefore = false;
    let hasMoreAfter = false;

    if (afterTs !== null && Number.isFinite(afterTs)) {
      const fetched = db
        .prepare('SELECT * FROM messages WHERE conversation_id = ? AND created_at > ? ORDER BY created_at ASC LIMIT ?')
        .all<MessageRow>(conv.id, afterTs, limit + 1);
      hasMoreAfter = fetched.length > limit;
      rows = fetched.slice(0, limit);
      hasMoreBefore = true;
    } else if (beforeTs !== null && Number.isFinite(beforeTs)) {
      const fetched = db
        .prepare('SELECT * FROM messages WHERE conversation_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?')
        .all<MessageRow>(conv.id, beforeTs, limit + 1);
      hasMoreBefore = fetched.length > limit;
      rows = fetched.slice(0, limit).toReversed();
      hasMoreAfter = true;
    } else {
      const fetched = db
        .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?')
        .all<MessageRow>(conv.id, limit + 1);
      hasMoreBefore = fetched.length > limit;
      rows = fetched.slice(0, limit).toReversed();
    }

    const oldest = rows[0];
    const newest = rows[rows.length - 1];
    sendOk(res, {
      items: rows.map(serializeMessage),
      oldest_cursor: oldest ? `${oldest.created_at}:${oldest.id}` : null,
      newest_cursor: newest ? `${newest.created_at}:${newest.id}` : null,
      has_more_before: hasMoreBefore,
      has_more_after: hasMoreAfter,
    });
    return true;
  }

  // POST /api/conversations/:id/messages (kirim pesan user → streaming ACP atau Sorbit CLI!)
  if (method === 'POST' && subPath === '/messages') {
    try {
      const body = await readJsonBody<{
        content?: string;
        input?: string;
        files?: string[];
        loading_id?: string;
      }>(req, 2 * 1024 * 1024);

      const content = typeof body.content === 'string' ? body.content : typeof body.input === 'string' ? body.input : '';
      const files = Array.isArray(body.files) ? body.files.filter((f): f is string => typeof f === 'string') : [];
      if (!content.trim() && files.length === 0) {
        sendError(res, 400, 'Isi pesan tidak boleh kosong', 'EMPTY_MESSAGE');
        return true;
      }

      const now = Date.now();
      const userMsgId = crypto.randomBytes(4).toString('hex');
      const storedContent = files.length > 0 ? `${content}\n\n[[SORBIT_FILES]]\n${files.join('\n')}` : content;

      db.prepare(
        `INSERT INTO messages (id, conversation_id, msg_id, type, content, position, status, hidden, created_at)
         VALUES (?, ?, ?, 'text', ?, 'right', 'finish', 0, ?)`
      ).run(userMsgId, conv.id, userMsgId, JSON.stringify({ content: storedContent }), now);

      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conv.id);

      wsHub.emitToUser(authUser.id, 'message.userCreated', {
        conversation_id: conv.id,
        msg_id: userMsgId,
        ...(body.loading_id ? { client_msg_id: body.loading_id } : {}),
        content: storedContent,
        position: 'right',
        status: 'finish',
        hidden: false,
        created_at: now,
      });

      const result = isSorbitCliType(conv.type)
        ? await cliEngine.sendPrompt(db, conv, authUser.id)
        : await acpManager.sendPrompt(db, conv, authUser.id, content, files);

      sendOk(res, {
        msg_id: userMsgId,
        turn_id: result.turnId,
        status: 'accepted',
      });
    } catch (err) {
      sendError(res, 500, err instanceof Error ? err.message : 'Gagal mengirim pesan ke agen', 'SEND_MESSAGE_FAILED');
    }
    return true;
  }

  return false;
}
