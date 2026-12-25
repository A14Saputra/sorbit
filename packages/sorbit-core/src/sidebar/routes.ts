/**
 * Router HTTP modul Sidebar Read-Model & Arsip (`@sorbit/core` Fase 3).
 *
 * Melayani:
 * - GET    /api/sidebar (?limit=...&win=...&archived=true)
 * - GET    /api/sidebar/items (?scope=...&cursor=...&limit=...&archived=true)
 * - POST   /api/sidebar/:item_type/:item_id/archive
 * - POST   /api/sidebar/:item_type/:item_id/unarchive
 * - DELETE /api/sidebar/archived
 * - DELETE /api/sidebar/archived/:item_type/:item_id
 * - POST   /api/sidebar/project/:project_id/archive
 * - POST   /api/sidebar/project/:project_id/unarchive
 * - DELETE /api/sidebar/project/:project_id (?dry_run=true)
 * - DELETE /api/sidebar/archived/project/:project_id
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ConversationRow } from '../acp/manager.js';
import type { SorbitSessionManager } from '../auth/session.js';
import {
  enrichConversationExtraAndAssistant,
  loadConversationLookups,
  type ConversationLookups,
} from '../conversations/routes.js';
import type { SorbitDb } from '../db/sqlite.js';
import { sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';
import type { SorbitWsHub } from '../ws/hub.js';

type TeamRow = {
  id: string;
  user_id: string;
  name: string;
  workspace: string | null;
  agents: string;
  created_at: number;
  updated_at: number;
  project_id: string | null;
  archived_at: number | null;
};

type ProjectRow = {
  project_id: string;
  name: string;
  kind: string;
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function serializeWireConversation(
  row: ConversationRow,
  isPinned: boolean,
  lookups?: ConversationLookups
): Record<string, unknown> {
  const rawExtra = parseJson<Record<string, unknown>>(row.extra, {});
  const { extra, assistant } = enrichConversationExtraAndAssistant(row, rawExtra, lookups);
  const model = row.model ? parseJson<Record<string, unknown> | null>(row.model, null) : undefined;
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    extra,
    ...(assistant ? { assistant } : {}),
    ...(model ? { model } : {}),
    status: row.status,
    source: row.source ?? 'aionui',
    ...(row.channel_chat_id ? { channel_chat_id: row.channel_chat_id } : {}),
    pinned: isPinned,
    ...(row.pinned_at ? { pinned_at: row.pinned_at } : {}),
    ...(row.project_id ? { project_id: row.project_id } : {}),
    created_at: row.created_at,
    modified_at: row.updated_at,
  };
}

type SidebarItemWire =
  | { type: 'conversation'; conversation: Record<string, unknown>; _sortAt: number; _id: string }
  | {
      type: 'team';
      team_id: string;
      name: string;
      updated_at: number;
      pinned: boolean;
      member_conversation_ids: string[];
      _sortAt: number;
      _id: string;
    };

function stripInternalSort(item: SidebarItemWire): Record<string, unknown> {
  if (item.type === 'conversation') {
    return { type: 'conversation', conversation: item.conversation };
  }
  return {
    type: 'team',
    team_id: item.team_id,
    name: item.name,
    updated_at: item.updated_at,
    pinned: item.pinned,
    member_conversation_ids: item.member_conversation_ids,
  };
}

function buildSidebarGroups(db: SorbitDb, userId: string, archived: boolean, limit: number) {
  const archiveClause = archived ? 'archived_at IS NOT NULL' : 'archived_at IS NULL';
  const pinnedRows = db
    .prepare("SELECT item_type, item_id FROM user_order WHERE (user_id = ? OR user_id = 'system_default_user') AND scene = 'pinned'")
    .all<{ item_type: string; item_id: string }>(userId);
  const pinnedConvIds = new Set(pinnedRows.filter((r) => r.item_type === 'conversation').map((r) => r.item_id));
  const pinnedTeamIds = new Set(pinnedRows.filter((r) => r.item_type === 'team').map((r) => r.item_id));

  const convRows = db
    .prepare(
      `SELECT * FROM conversations
       WHERE (user_id = ? OR user_id = 'system_default_user') AND ${archiveClause}
       ORDER BY updated_at DESC`
    )
    .all<ConversationRow>(userId);

  let teamRows: TeamRow[] = [];
  try {
    teamRows = db
      .prepare(
        `SELECT id, user_id, name, workspace, agents, created_at, updated_at, project_id, archived_at
         FROM teams
         WHERE (user_id = ? OR user_id = 'system_default_user') AND ${archiveClause}
         ORDER BY updated_at DESC`
      )
      .all<TeamRow>(userId);
  } catch {
    teamRows = [];
  }

  // Kumpulkan conversation_id anggota tim agar tidak tampil ganda di daftar chat mandiri
  const teamMemberConvIds = new Set<string>();
  const teamMembersByTeam = new Map<string, { ids: string[]; maxUpdated: number }>();

  for (const conv of convRows) {
    const extra = parseJson<{ teamId?: string; team_id?: string }>(conv.extra, {});
    const tid = extra.teamId || extra.team_id;
    if (tid) {
      teamMemberConvIds.add(conv.id);
      const bucket = teamMembersByTeam.get(tid) ?? { ids: [], maxUpdated: 0 };
      bucket.ids.push(conv.id);
      if (conv.updated_at > bucket.maxUpdated) bucket.maxUpdated = conv.updated_at;
      teamMembersByTeam.set(tid, bucket);
    }
  }

  const projectMap = new Map<string, ProjectRow>();
  try {
    const projs = db
      .prepare("SELECT project_id, name, kind FROM projects WHERE user_id = ? OR user_id = 'system_default_user'")
      .all<ProjectRow>(userId);
    for (const p of projs) {
      if (p.kind !== 'temp') {
        projectMap.set(p.project_id, p);
      }
    }
  } catch {
    // abaikan
  }

  const pinnedItems: SidebarItemWire[] = [];
  const projectBuckets = new Map<string, { scope: Record<string, unknown>; items: SidebarItemWire[] }>();
  const chatItems: SidebarItemWire[] = [];

  for (const team of teamRows) {
    const bucket = teamMembersByTeam.get(team.id);
    const updatedAt = Math.max(team.updated_at, bucket?.maxUpdated ?? 0);
    const isPinned = !archived && pinnedTeamIds.has(team.id);
    const item: SidebarItemWire = {
      type: 'team',
      team_id: team.id,
      name: team.name,
      updated_at: updatedAt,
      pinned: isPinned,
      member_conversation_ids: bucket?.ids ?? [],
      _sortAt: updatedAt,
      _id: team.id,
    };
    if (isPinned) {
      pinnedItems.push(item);
    } else if (team.project_id && projectMap.has(team.project_id)) {
      const proj = projectMap.get(team.project_id)!;
      const entry = projectBuckets.get(proj.project_id) ?? {
        scope: { type: 'project', project_id: proj.project_id, name: proj.name, workspace: team.workspace },
        items: [],
      };
      entry.items.push(item);
      projectBuckets.set(proj.project_id, entry);
    } else {
      chatItems.push(item);
    }
  }

  const lookups = loadConversationLookups(db, userId);

  for (const conv of convRows) {
    if (teamMemberConvIds.has(conv.id)) continue;
    const isPinned = !archived && (Boolean(conv.pinned) || pinnedConvIds.has(conv.id));
    const item: SidebarItemWire = {
      type: 'conversation',
      conversation: serializeWireConversation(conv, isPinned, lookups),
      _sortAt: conv.updated_at,
      _id: conv.id,
    };
    if (isPinned) {
      pinnedItems.push(item);
    } else if (conv.project_id && projectMap.has(conv.project_id)) {
      const proj = projectMap.get(conv.project_id)!;
      const entry = projectBuckets.get(proj.project_id) ?? {
        scope: { type: 'project', project_id: proj.project_id, name: proj.name, workspace: null },
        items: [],
      };
      entry.items.push(item);
      projectBuckets.set(proj.project_id, entry);
    } else {
      chatItems.push(item);
    }
  }

  const makeGroup = (scope: Record<string, unknown>, rawItems: SidebarItemWire[]) => {
    const sorted = rawItems.toSorted((a, b) => b._sortAt - a._sortAt);
    const slice = sorted.slice(0, limit);
    const hasMore = sorted.length > limit;
    const last = slice[slice.length - 1];
    return {
      scope,
      items: slice.map(stripInternalSort),
      has_more: hasMore,
      ...(hasMore && last ? { next_cursor: `${last._sortAt}:${last._id}` } : {}),
    };
  };

  const groups: Array<Record<string, unknown>> = [];
  if (pinnedItems.length > 0) {
    groups.push(makeGroup({ type: 'pinned' }, pinnedItems));
  }
  for (const entry of projectBuckets.values()) {
    if (entry.items.length > 0) {
      groups.push(makeGroup(entry.scope, entry.items));
    }
  }
  groups.push(makeGroup({ type: 'chats' }, chatItems));

  return { groups, has_more_groups: false, allByScope: { pinned: pinnedItems, chats: chatItems, projectBuckets } };
}

export async function handleSidebarRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager,
  wsHub: SorbitWsHub
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/sidebar')) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  // GET /api/sidebar
  if (method === 'GET' && pathname === '/api/sidebar') {
    const archived = url.searchParams.get('archived') === 'true';
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || '30') || 30));
    const { groups, has_more_groups } = buildSidebarGroups(db, authUser.id, archived, limit);
    sendOk(res, { groups, has_more_groups });
    return true;
  }

  // GET /api/sidebar/items
  if (method === 'GET' && pathname === '/api/sidebar/items') {
    const scope = url.searchParams.get('scope') || 'chats';
    const archived = url.searchParams.get('archived') === 'true';
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || '30') || 30));
    const cursor = url.searchParams.get('cursor');
    const cursorTs = cursor ? Number(cursor.split(':')[0]) : null;

    const { allByScope } = buildSidebarGroups(db, authUser.id, archived, 1000);
    let pool: SidebarItemWire[] = [];
    if (scope === 'pinned') pool = allByScope.pinned;
    else if (scope === 'chats') pool = allByScope.chats;
    else if (scope.startsWith('project:')) {
      pool = allByScope.projectBuckets.get(scope.slice('project:'.length))?.items ?? [];
    }

    const sorted = pool.toSorted((a, b) => b._sortAt - a._sortAt);
    const filtered = cursorTs !== null && Number.isFinite(cursorTs) ? sorted.filter((i) => i._sortAt < cursorTs) : sorted;
    const slice = filtered.slice(0, limit);
    const hasMore = filtered.length > limit;
    const last = slice[slice.length - 1];

    sendOk(res, {
      items: slice.map(stripInternalSort),
      has_more: hasMore,
      ...(hasMore && last ? { next_cursor: `${last._sortAt}:${last._id}` } : {}),
    });
    return true;
  }

  // POST /api/sidebar/:item_type/:item_id/(archive|unarchive)
  const archMatch = /^\/api\/sidebar\/(conversation|team)\/([^/]+)\/(archive|unarchive)$/.exec(pathname);
  if (method === 'POST' && archMatch) {
    const itemType = archMatch[1];
    const itemId = decodeURIComponent(archMatch[2]);
    const action = archMatch[3];
    const archivedVal = action === 'archive' ? Date.now() : null;
    if (itemType === 'conversation') {
      db.prepare('UPDATE conversations SET archived_at = ?, pinned = 0, updated_at = ? WHERE id = ?').run(
        archivedVal,
        Date.now(),
        itemId
      );
      wsHub.emitToUser(authUser.id, 'conversation.listChanged', { conversation_id: itemId, action });
    } else {
      db.prepare('UPDATE teams SET archived_at = ?, updated_at = ? WHERE id = ?').run(archivedVal, Date.now(), itemId);
      wsHub.emitToUser(authUser.id, 'team.listChanged', { team_id: itemId, action });
    }
    if (action === 'archive') {
      db.prepare("DELETE FROM user_order WHERE scene = 'pinned' AND item_type = ? AND item_id = ?").run(itemType, itemId);
    }
    sendOk(res, { ok: true });
    return true;
  }

  // DELETE /api/sidebar/archived
  if (method === 'DELETE' && pathname === '/api/sidebar/archived') {
    let teamsDeleted = 0;
    let convsDeleted = 0;
    db.transaction(() => {
      try {
        const resTeams = db.prepare('DELETE FROM teams WHERE archived_at IS NOT NULL').run();
        teamsDeleted = resTeams.changes;
      } catch {
        teamsDeleted = 0;
      }
      const resConvs = db.prepare('DELETE FROM conversations WHERE archived_at IS NOT NULL').run();
      convsDeleted = resConvs.changes;
    });
    wsHub.emitToUser(authUser.id, 'conversation.listChanged', { action: 'deleted' });
    sendOk(res, { teams_deleted: teamsDeleted, conversations_deleted: convsDeleted });
    return true;
  }

  // DELETE /api/sidebar/archived/:item_type/:item_id
  const delArchMatch = /^\/api\/sidebar\/archived\/(conversation|team)\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && delArchMatch) {
    const itemType = delArchMatch[1];
    const itemId = decodeURIComponent(delArchMatch[2]);
    if (itemType === 'conversation') {
      db.prepare('DELETE FROM conversations WHERE id = ? AND archived_at IS NOT NULL').run(itemId);
    } else {
      db.prepare('DELETE FROM teams WHERE id = ? AND archived_at IS NOT NULL').run(itemId);
    }
    sendOk(res, { deleted: true });
    return true;
  }

  // POST /api/sidebar/project/:project_id/(archive|unarchive)
  const projArchMatch = /^\/api\/sidebar\/project\/([^/]+)\/(archive|unarchive)$/.exec(pathname);
  if (method === 'POST' && projArchMatch) {
    const projectId = decodeURIComponent(projArchMatch[1]);
    const archivedVal = projArchMatch[2] === 'archive' ? Date.now() : null;
    db.prepare('UPDATE conversations SET archived_at = ?, updated_at = ? WHERE project_id = ?').run(
      archivedVal,
      Date.now(),
      projectId
    );
    try {
      db.prepare('UPDATE teams SET archived_at = ?, updated_at = ? WHERE project_id = ?').run(
        archivedVal,
        Date.now(),
        projectId
      );
    } catch {
      // abaikan
    }
    wsHub.emitToUser(authUser.id, 'conversation.listChanged', { action: projArchMatch[2] });
    sendOk(res, { ok: true });
    return true;
  }

  // DELETE /api/sidebar/project/:project_id (?dry_run=true)
  const delProjMatch = /^\/api\/sidebar\/project\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && delProjMatch) {
    const projectId = decodeURIComponent(delProjMatch[1]);
    const dryRun = url.searchParams.get('dry_run') === 'true';
    const convs = db
      .prepare('SELECT id, name, pinned FROM conversations WHERE project_id = ?')
      .all<{ id: string; name: string; pinned: number }>(projectId);
    let teams: Array<{ id: string; name: string }> = [];
    try {
      teams = db.prepare('SELECT id, name FROM teams WHERE project_id = ?').all<{ id: string; name: string }>(projectId);
    } catch {
      teams = [];
    }
    if (dryRun) {
      sendOk(res, {
        teams_deleted: teams.length,
        conversations_deleted: convs.length,
        items: [
          ...teams.map((t) => ({ name: t.name, pinned: false, kind: 'team' })),
          ...convs.map((c) => ({ name: c.name, pinned: Boolean(c.pinned), kind: 'conversation' })),
        ],
      });
      return true;
    }
    db.transaction(() => {
      db.prepare('DELETE FROM conversations WHERE project_id = ?').run(projectId);
      try {
        db.prepare('DELETE FROM teams WHERE project_id = ?').run(projectId);
      } catch {
        // abaikan
      }
      db.prepare('DELETE FROM project_explorer WHERE project_id = ?').run(projectId);
      db.prepare('DELETE FROM projects WHERE project_id = ?').run(projectId);
    });
    wsHub.emitToUser(authUser.id, 'conversation.listChanged', { action: 'deleted' });
    sendOk(res, { teams_deleted: teams.length, conversations_deleted: convs.length });
    return true;
  }

  return false;
}
