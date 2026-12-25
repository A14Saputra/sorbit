/**
 * Orkestrator Tim Multi-Agen, Mailbox, Papan Tugas & RPC Helper (`@sorbit/core` Fase 4).
 *
 * Melayani seluruh `/api/teams/*` (sesuai kontrak `teamMapper.ts` & `teamTypes.ts`)
 * serta `/api/internal/team-helper` untuk CLI `sorbit-helper` (pengganti `$AIONUI_HELPER_BIN`).
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ConversationRow, SorbitAcpManager } from '../acp/manager.js';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitPermissionBroker } from '../permissions/broker.js';
import type { SorbitCoreConfig } from '../types.js';
import type { SorbitWsHub } from '../ws/hub.js';

type TeamAgentRecord = {
  slot_id: string;
  name: string;
  role: 'lead' | 'leader' | 'teammate';
  conversation_id: string;
  backend?: string;
  model?: string;
  assistant_id?: string;
  icon?: string;
  cli_path?: string;
};

type TeamDbRow = {
  id: string;
  user_id: string;
  name: string;
  workspace: string;
  workspace_mode: string;
  agents: string;
  lead_agent_id: string | null;
  session_mode: string | null;
  agents_version: string;
  created_at: number;
  updated_at: number;
  project_id: string | null;
  folder_id: string | null;
  archived_at: number | null;
};

type MailboxDbRow = {
  id: string;
  team_id: string;
  to_agent_id: string;
  from_agent_id: string;
  type: string;
  content: string;
  summary: string | null;
  files: string | null;
  read: number;
  created_at: number;
};

type TaskDbRow = {
  id: string;
  team_id: string;
  subject: string;
  description: string | null;
  status: string;
  owner: string | null;
  blocked_by: string;
  blocks: string;
  metadata: string | null;
  created_at: number;
  updated_at: number;
};

type TeamRunTrack = {
  teamRunId: string;
  targetSlotId: string;
  targetRole: 'lead' | 'teammate';
  status: 'accepted' | 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed';
  startedAt: number;
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function serializeMailboxRow(row: MailboxDbRow) {
  return {
    id: row.id,
    team_id: row.team_id,
    from_agent_id: row.from_agent_id,
    to_agent_id: row.to_agent_id,
    msg_type: row.type,
    content: row.content,
    ...(row.summary ? { summary: row.summary } : {}),
    files: parseJson<string[]>(row.files, []),
    read: Boolean(row.read),
    created_at: row.created_at,
  };
}

function serializeTaskRow(row: TaskDbRow) {
  return {
    id: row.id,
    team_id: row.team_id,
    subject: row.subject,
    ...(row.description ? { description: row.description } : {}),
    status: row.status,
    ...(row.owner ? { owner: row.owner } : {}),
    blocked_by: parseJson<string[]>(row.blocked_by, []),
    blocks: parseJson<string[]>(row.blocks, []),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export class SorbitTeamOrchestrator {
  readonly helperToken: string = crypto.randomBytes(24).toString('hex');
  private readonly activeRunByTeam = new Map<string, TeamRunTrack>();

  constructor(
    private readonly wsHub: SorbitWsHub,
    private readonly acpManager: SorbitAcpManager,
    private readonly permissions: SorbitPermissionBroker
  ) {}

  private buildSlotWork(team: TeamDbRow, agent: TeamAgentRecord) {
    const rt = this.acpManager.getRuntimeSummary(agent.conversation_id);
    const run = this.activeRunByTeam.get(team.id);
    const isLead = agent.role === 'lead' || agent.role === 'leader' || agent.slot_id === team.lead_agent_id;
    const state = rt.is_processing ? 'running' : 'idle';
    return {
      slot_id: agent.slot_id,
      role: isLead ? ('lead' as const) : ('teammate' as const),
      state,
      queued_foreground_count: 0,
      queued_background_count: 0,
      active_turn_id: rt.turn_id,
      active_turn_started_at_ms: rt.is_processing && run ? run.startedAt : null,
      active_turn_elapsed_ms: rt.is_processing && run ? Date.now() - run.startedAt : null,
      active_turn_slow: false,
      active_turn_slow_threshold_ms: 600_000,
      blocked_reason: null as string | null,
      team_run_id: (run?.teamRunId ?? null) as string | null,
    };
  }

  serializeAssistantMember(team: TeamDbRow, agent: TeamAgentRecord) {
    const rt = this.acpManager.getRuntimeSummary(agent.conversation_id);
    const pendingConfirms = this.permissions.pendingCount(agent.conversation_id);
    const isLead = agent.role === 'lead' || agent.role === 'leader' || agent.slot_id === team.lead_agent_id;
    const status = rt.is_processing ? 'working' : 'idle';
    const availability = isLead ? 'leader_not_targetable' : rt.is_processing ? 'busy' : 'ready';

    return {
      slot_id: agent.slot_id,
      conversation_id: agent.conversation_id,
      role: isLead ? 'lead' : 'teammate',
      backend: agent.backend || 'acp',
      assistant_backend: agent.backend || 'acp',
      ...(agent.icon ? { icon: agent.icon } : {}),
      name: agent.name,
      assistant_name: agent.name,
      status,
      ...(agent.cli_path ? { cli_path: agent.cli_path } : {}),
      ...(agent.assistant_id ? { assistant_id: agent.assistant_id } : {}),
      ...(agent.model ? { model: agent.model } : {}),
      pending_confirmations: pendingConfirms,
      context_reset: {
        supported: !isLead,
        availability,
      },
    };
  }

  serializeTeam(row: TeamDbRow) {
    const rawAgents = parseJson<TeamAgentRecord[]>(row.agents, []);
    const assistants = rawAgents.map((a) => this.serializeAssistantMember(row, a));
    const leadId = row.lead_agent_id || rawAgents.find((a) => a.role === 'lead' || a.role === 'leader')?.slot_id || rawAgents[0]?.slot_id || '';
    return {
      id: row.id,
      user_id: row.user_id,
      name: row.name,
      workspace: row.workspace,
      workspace_mode: row.workspace_mode || 'shared',
      leader_assistant_id: leadId,
      leader_agent_id: leadId,
      assistants,
      agents: assistants,
      ...(row.session_mode ? { session_mode: row.session_mode } : {}),
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  buildRunEvent(team: TeamDbRow, run: TeamRunTrack, source: 'user_message' | 'system_lifecycle' = 'user_message') {
    const rawAgents = parseJson<TeamAgentRecord[]>(team.agents, []);
    return {
      team_id: team.id,
      team_run_id: run.teamRunId,
      source,
      has_user_intervention: source === 'user_message',
      target_slot_id: run.targetSlotId,
      target_role: run.targetRole,
      status: run.status,
      queued_intent_count: 0,
      starting_batch_count: 0,
      running_batch_count: run.status === 'running' ? 1 : 0,
      active_enqueue_lease_count: 0,
      slot_work: rawAgents.map((a) => this.buildSlotWork(team, a)),
    };
  }

  createMemberConversation(
    db: SorbitDb,
    teamId: string,
    userId: string,
    workspace: string,
    member: { slot_id: string; name: string; role: 'lead' | 'teammate'; assistant_id?: string; model?: string; backend?: string }
  ): string {
    const convId = crypto.randomBytes(4).toString('hex');
    const now = Date.now();
    let agentId = '';
    let agentSource = 'custom';
    let backend = member.backend || 'acp';

    if (member.assistant_id) {
      const def = db
        .prepare('SELECT agent_id FROM assistant_definitions WHERE assistant_id = ? AND deleted_at IS NULL LIMIT 1')
        .get<{ agent_id: string }>(member.assistant_id);
      if (def) {
        agentId = def.agent_id;
        const ag = db
          .prepare('SELECT agent_source, backend FROM agent_metadata WHERE agent_id = ? LIMIT 1')
          .get<{ agent_source: string; backend: string | null }>(def.agent_id);
        if (ag) {
          agentSource = ag.agent_source;
          if (ag.backend) backend = ag.backend;
        }
      }
    }

    const extra = {
      teamId,
      slot_id: member.slot_id,
      role: member.role,
      backend,
      session_mode: 'default',
      workspace,
      ...(member.assistant_id ? { assistant_id: member.assistant_id } : {}),
      ...(agentId ? { agent_id: agentId, agent_source: agentSource } : {}),
      ...(member.model ? { current_model_id: member.model } : {}),
    };

    db.prepare(
      `INSERT INTO conversations (id, user_id, name, type, extra, status, source, created_at, updated_at)
       VALUES (?, ?, ?, 'acp', ?, 'finished', 'aionui', ?, ?)`
    ).run(convId, userId, `${member.name} (${teamId.slice(0, 6)})`, JSON.stringify(extra), now, now);

    return convId;
  }

  enqueueMailboxAndWake(
    db: SorbitDb,
    team: TeamDbRow,
    userId: string,
    fromSlotId: string,
    toSlotId: string,
    content: string,
    files: string[] = [],
    msgType: 'message' | 'idle_notification' | 'shutdown_request' = 'message'
  ) {
    const agents = parseJson<TeamAgentRecord[]>(team.agents, []);
    const target = agents.find((a) => a.slot_id === toSlotId);
    if (!target) {
      throw new Error(`Anggota tim dengan slot_id '${toSlotId}' tidak ditemukan.`);
    }
    const now = Date.now();
    const messageId = crypto.randomUUID();

    db.prepare(
      `INSERT INTO mailbox (id, team_id, to_agent_id, from_agent_id, type, content, files, read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(messageId, team.id, toSlotId, fromSlotId, msgType, content, JSON.stringify(files), now);

    db.prepare('UPDATE teams SET updated_at = ? WHERE id = ?').run(now, team.id);

    const mailboxDto = {
      id: messageId,
      team_id: team.id,
      from_agent_id: fromSlotId,
      to_agent_id: toSlotId,
      msg_type: msgType,
      content,
      files,
      read: false,
      created_at: now,
    };
    this.wsHub.emitToUser(userId, 'team.mailboxChanged', {
      team_id: team.id,
      message: mailboxDto,
      change: 'created',
    });

    const isLead = target.role === 'lead' || target.role === 'leader' || target.slot_id === team.lead_agent_id;
    const run: TeamRunTrack = {
      teamRunId: crypto.randomUUID(),
      targetSlotId: target.slot_id,
      targetRole: isLead ? 'lead' : 'teammate',
      status: 'accepted',
      startedAt: now,
    };
    this.activeRunByTeam.set(team.id, run);
    const runEvent = this.buildRunEvent(team, run, fromSlotId === 'user' ? 'user_message' : 'system_lifecycle');
    this.wsHub.emitToUser(userId, 'team.runAccepted', runEvent);

    // Dispatch pesan ke percakapan target bila percakapan & agen tersedia
    const conv = db
      .prepare('SELECT * FROM conversations WHERE id = ? LIMIT 1')
      .get<ConversationRow>(target.conversation_id);
    if (conv) {
      const userMsgId = crypto.randomBytes(4).toString('hex');
      const visibleContent = fromSlotId === 'user' ? content : `Dari anggota tim (${fromSlotId}):\n${content}`;
      const promptText = `## New Messages\n\n- From \`${fromSlotId}\` [${msgType}]: ${content}`;
      db.prepare(
        `INSERT INTO messages (id, conversation_id, msg_id, type, content, position, status, hidden, created_at)
         VALUES (?, ?, ?, 'text', ?, 'right', 'finish', 0, ?)`
      ).run(userMsgId, conv.id, userMsgId, JSON.stringify({ content: visibleContent }), now);
      this.wsHub.emitToUser(userId, 'message.userCreated', {
        conversation_id: conv.id,
        msg_id: userMsgId,
        content: visibleContent,
        position: 'right',
        status: 'finish',
        hidden: false,
        created_at: now,
      });

      const emitSlotState = (state: 'running' | 'idle') => {
        const slotWork = this.buildSlotWork(team, target);
        slotWork.state = state;
        this.wsHub.emitToUser(userId, 'team.slotWorkChanged', {
          team_id: team.id,
          slot_id: target.slot_id,
          slot_work: slotWork,
        });
      };

      void this.acpManager
        .sendPrompt(db, conv, userId, promptText, files, (finalStatus) => {
          run.status = finalStatus === 'error' ? 'failed' : 'completed';
          this.wsHub.emitToUser(
            userId,
            finalStatus === 'error' ? 'team.runFailed' : 'team.runCompleted',
            this.buildRunEvent(team, run)
          );
          this.wsHub.emitToUser(userId, 'team.agentStatusChanged', {
            team_id: team.id,
            slot_id: target.slot_id,
            status: 'idle',
          });
          emitSlotState('idle');
        })
        .then(() => {
          run.status = 'running';
          this.wsHub.emitToUser(userId, 'team.runStarted', this.buildRunEvent(team, run));
          this.wsHub.emitToUser(userId, 'team.agentStatusChanged', {
            team_id: team.id,
            slot_id: target.slot_id,
            status: 'working',
          });
          emitSlotState('running');
        })
        .catch(() => {
          run.status = 'failed';
          this.wsHub.emitToUser(userId, 'team.runFailed', this.buildRunEvent(team, run));
          this.wsHub.emitToUser(userId, 'team.agentStatusChanged', {
            team_id: team.id,
            slot_id: target.slot_id,
            status: 'idle',
          });
          emitSlotState('idle');
        });
    }

    return {
      enqueue_status: 'accepted' as const,
      message_id: messageId,
      run: runEvent,
    };
  }

  async handleHelperRpc(req: IncomingMessage, res: ServerResponse, db: SorbitDb): Promise<void> {
    const token = String(req.headers['x-sorbit-helper-token'] ?? '');
    if (!token || token !== this.helperToken) {
      sendError(res, 401, 'Token helper tim tidak sah', 'UNAUTHORIZED');
      return;
    }

    try {
      const body = await readJsonBody<{
        command?: string;
        team_id?: string;
        slot_id?: string;
        args?: Record<string, unknown>;
      }>(req, 256 * 1024);

      const teamId = (body.team_id || '').trim();
      const slotId = (body.slot_id || '').trim();
      const command = (body.command || '').trim();
      const args = body.args && typeof body.args === 'object' ? body.args : {};

      const team = db.prepare('SELECT * FROM teams WHERE id = ? LIMIT 1').get<TeamDbRow>(teamId);
      if (!team) {
        sendError(res, 404, 'Tim tidak ditemukan', 'TEAM_NOT_FOUND');
        return;
      }

      if (command === 'members') {
        const agents = parseJson<TeamAgentRecord[]>(team.agents, []);
        sendOk(res, {
          team_id: team.id,
          team_name: team.name,
          members: agents.map((a) => this.serializeAssistantMember(team, a)),
        });
        return;
      }

      if (command === 'read-messages') {
        const rows = db
          .prepare('SELECT * FROM mailbox WHERE team_id = ? AND to_agent_id = ? AND read = 0 ORDER BY created_at ASC LIMIT 50')
          .all<MailboxDbRow>(team.id, slotId);
        if (rows.length > 0) {
          db.prepare('UPDATE mailbox SET read = 1 WHERE team_id = ? AND to_agent_id = ? AND read = 0').run(team.id, slotId);
        }
        sendOk(res, {
          messages: rows.map((r) => ({
            message_id: r.id,
            from_slot: r.from_agent_id,
            type: r.type,
            content: r.content,
            content_truncated: false,
            files: parseJson<string[]>(r.files, []),
            created_at: r.created_at,
          })),
          returned_count: rows.length,
          total_unread_count: rows.length,
          has_more: false,
          next_since_message_id: null,
        });
        return;
      }

      if (command === 'send-message') {
        const to = String(args.to ?? '').trim();
        const message = String(args.message ?? '').trim();
        if (!to || !message) {
          sendError(res, 400, 'Field `to` dan `message` wajib diisi', 'INVALID_PARAMS');
          return;
        }
        const ack = this.enqueueMailboxAndWake(db, team, team.user_id, slotId || 'teammate', to, message);
        sendOk(res, { team_run_id: ack.run.team_run_id, message_id: ack.message_id });
        return;
      }

      if (command === 'task-list') {
        const rows = db
          .prepare("SELECT * FROM team_tasks WHERE team_id = ? AND status != 'deleted' ORDER BY updated_at DESC LIMIT 100")
          .all<TaskDbRow>(team.id);
        sendOk(res, { tasks: rows.map(serializeTaskRow) });
        return;
      }

      if (command === 'task-create') {
        const subject = String(args.subject ?? '').trim();
        if (!subject) {
          sendError(res, 400, 'Field `subject` wajib diisi', 'INVALID_PARAMS');
          return;
        }
        const id = crypto.randomUUID();
        const now = Date.now();
        const owner = typeof args.owner === 'string' && args.owner.trim() ? args.owner.trim() : slotId || null;
        const blockedBy = Array.isArray(args.blocked_by) ? args.blocked_by : [];
        db.prepare(
          `INSERT INTO team_tasks (id, team_id, subject, description, status, owner, blocked_by, blocks, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'pending', ?, ?, '[]', ?, ?)`
        ).run(id, team.id, subject, typeof args.description === 'string' ? args.description : null, owner, JSON.stringify(blockedBy), now, now);
        const created = db.prepare('SELECT * FROM team_tasks WHERE id = ? LIMIT 1').get<TaskDbRow>(id)!;
        const dto = serializeTaskRow(created);
        this.wsHub.emitToUser(team.user_id, 'team.taskChanged', {
          team_id: team.id,
          task_id: id,
          action: 'created',
          change: 'created',
          task: dto,
        });
        sendOk(res, dto, 201);
        return;
      }

      if (command === 'task-update') {
        const taskId = String(args.task_id ?? args.id ?? '').trim();
        const existing = db
          .prepare('SELECT * FROM team_tasks WHERE id = ? AND team_id = ? LIMIT 1')
          .get<TaskDbRow>(taskId, team.id);
        if (!existing) {
          sendError(res, 404, 'Tugas tim tidak ditemukan', 'TASK_NOT_FOUND');
          return;
        }
        const now = Date.now();
        db.prepare(
          `UPDATE team_tasks SET status = ?, owner = ?, subject = ?, description = ?, updated_at = ? WHERE id = ?`
        ).run(
          typeof args.status === 'string' ? args.status : existing.status,
          typeof args.owner === 'string' ? args.owner : existing.owner,
          typeof args.subject === 'string' ? args.subject : existing.subject,
          typeof args.description === 'string' ? args.description : existing.description,
          now,
          existing.id
        );
        const updated = db.prepare('SELECT * FROM team_tasks WHERE id = ? LIMIT 1').get<TaskDbRow>(existing.id)!;
        const dto = serializeTaskRow(updated);
        this.wsHub.emitToUser(team.user_id, 'team.taskChanged', {
          team_id: team.id,
          task_id: existing.id,
          action: 'updated',
          change: 'updated',
          task: dto,
        });
        sendOk(res, dto);
        return;
      }

      sendError(res, 400, `Perintah helper tidak dikenal: ${command}`, 'UNKNOWN_COMMAND');
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal menjalankan helper tim', 'HELPER_ERROR');
    }
  }
}

export async function handleTeamsRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager,
  wsHub: SorbitWsHub,
  acpManager: SorbitAcpManager,
  orchestrator: SorbitTeamOrchestrator
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;

  if (method === 'POST' && pathname === '/api/internal/team-helper') {
    await orchestrator.handleHelperRpc(req, res, db);
    return true;
  }

  if (!pathname.startsWith('/api/teams')) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  // GET /api/teams
  if (method === 'GET' && pathname === '/api/teams') {
    const rows = db
      .prepare(
        "SELECT * FROM teams WHERE (user_id = ? OR user_id = 'system_default_user') AND archived_at IS NULL ORDER BY updated_at DESC"
      )
      .all<TeamDbRow>(authUser.id);
    sendOk(res, rows.map((r) => orchestrator.serializeTeam(r)));
    return true;
  }

  // POST /api/teams
  if (method === 'POST' && pathname === '/api/teams') {
    try {
      const body = await readJsonBody<{
        name?: string;
        workspace?: string;
        workspace_mode?: string;
        agents?: Array<{ name?: string; role?: string; assistant_id?: string; model?: string; backend?: string }>;
      }>(req, 256 * 1024);
      const id = crypto.randomUUID();
      const now = Date.now();
      const name = (body.name || '').trim() || 'Tim Baru';
      const workspace = (body.workspace || '').trim() || config.dataDir;
      const workspaceMode = body.workspace_mode === 'isolated' ? 'isolated' : 'shared';

      const builtAgents: TeamAgentRecord[] = [];
      let leadSlotId: string | null = null;
      for (const a of Array.isArray(body.agents) ? body.agents : []) {
        const slotId = crypto.randomUUID();
        const role: 'lead' | 'teammate' = a.role === 'lead' || a.role === 'leader' ? 'lead' : 'teammate';
        if (role === 'lead' && !leadSlotId) leadSlotId = slotId;
        const convId = orchestrator.createMemberConversation(db, id, authUser.id, workspace, {
          slot_id: slotId,
          name: a.name?.trim() || 'Anggota',
          role,
          assistant_id: a.assistant_id,
          model: a.model,
          backend: a.backend,
        });
        builtAgents.push({
          slot_id: slotId,
          name: a.name?.trim() || 'Anggota',
          role,
          conversation_id: convId,
          backend: a.backend || 'acp',
          ...(a.assistant_id ? { assistant_id: a.assistant_id } : {}),
          ...(a.model ? { model: a.model } : {}),
        });
      }
      if (!leadSlotId && builtAgents[0]) {
        builtAgents[0].role = 'lead';
        leadSlotId = builtAgents[0].slot_id;
      }

      db.prepare(
        `INSERT INTO teams (id, user_id, name, workspace, workspace_mode, agents, lead_agent_id, session_mode, agents_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'default', '1.0.0', ?, ?)`
      ).run(id, authUser.id, name, workspace, workspaceMode, JSON.stringify(builtAgents), leadSlotId, now, now);

      const created = db.prepare('SELECT * FROM teams WHERE id = ? LIMIT 1').get<TeamDbRow>(id)!;
      wsHub.emitToUser(authUser.id, 'team.created', { team_id: id, team_name: name });
      wsHub.emitToUser(authUser.id, 'team.listChanged', { team_id: id, action: 'created' });
      sendOk(res, orchestrator.serializeTeam(created), 201);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal membuat tim', 'TEAM_CREATE_FAILED');
    }
    return true;
  }

  // Rute dengan parameter :team_id
  const baseMatch = /^\/api\/teams\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!baseMatch) return false;
  const teamId = decodeURIComponent(baseMatch[1]);
  const sub = baseMatch[2] || '';

  const team = db
    .prepare("SELECT * FROM teams WHERE id = ? AND (user_id = ? OR user_id = 'system_default_user') LIMIT 1")
    .get<TeamDbRow>(teamId, authUser.id);
  if (!team) {
    sendError(res, 404, 'Tim tidak ditemukan', 'NOT_FOUND');
    return true;
  }

  // GET / DELETE /api/teams/:id
  if (sub === '') {
    if (method === 'GET') {
      sendOk(res, orchestrator.serializeTeam(team));
      return true;
    }
    if (method === 'DELETE') {
      const agents = parseJson<TeamAgentRecord[]>(team.agents, []);
      await Promise.all(agents.map((a) => acpManager.stopConversation(a.conversation_id)));
      db.transaction(() => {
        db.prepare('DELETE FROM mailbox WHERE team_id = ?').run(team.id);
        db.prepare('DELETE FROM team_tasks WHERE team_id = ?').run(team.id);
        for (const a of agents) {
          db.prepare('DELETE FROM conversations WHERE id = ?').run(a.conversation_id);
        }
        db.prepare('DELETE FROM teams WHERE id = ?').run(team.id);
      });
      wsHub.emitToUser(authUser.id, 'team.removed', { team_id: team.id });
      wsHub.emitToUser(authUser.id, 'team.listChanged', { team_id: team.id, action: 'removed' });
      sendOk(res, { deleted: true });
      return true;
    }
  }

  // PATCH /api/teams/:id/name
  if (method === 'PATCH' && sub === '/name') {
    const body = await readJsonBody<{ name?: string }>(req, 16 * 1024);
    const nextName = (body.name || '').trim();
    if (!nextName) {
      sendError(res, 400, 'Nama tim wajib diisi', 'INVALID_PARAMS');
      return true;
    }
    db.prepare('UPDATE teams SET name = ?, updated_at = ? WHERE id = ?').run(nextName, Date.now(), team.id);
    wsHub.emitToUser(authUser.id, 'team.renamed', { team_id: team.id, team_name: nextName });
    wsHub.emitToUser(authUser.id, 'team.listChanged', { team_id: team.id, action: 'renamed' });
    sendOk(res, { renamed: true });
    return true;
  }

  // POST/DELETE /api/teams/:id/session & POST /api/teams/:id/session-mode & active-lease
  if (sub === '/session') {
    if (method === 'POST') {
      wsHub.emitToUser(authUser.id, 'team.sessionStatusChanged', { team_id: team.id, status: 'ready' });
      sendOk(res, { status: 'ready' });
      return true;
    }
    if (method === 'DELETE') {
      const agents = parseJson<TeamAgentRecord[]>(team.agents, []);
      await Promise.all(agents.map((a) => acpManager.stopConversation(a.conversation_id)));
      wsHub.emitToUser(authUser.id, 'team.sessionStatusChanged', { team_id: team.id, status: 'stopped' });
      sendOk(res, { status: 'stopped' });
      return true;
    }
  }
  if (method === 'POST' && sub === '/session-mode') {
    const body = await readJsonBody<{ mode?: string }>(req, 16 * 1024);
    db.prepare('UPDATE teams SET session_mode = ?, updated_at = ? WHERE id = ?').run(
      body.mode || 'default',
      Date.now(),
      team.id
    );
    sendOk(res, { mode: body.mode || 'default' });
    return true;
  }
  if (method === 'POST' && sub === '/active-lease') {
    const agents = parseJson<TeamAgentRecord[]>(team.agents, []);
    for (const a of agents) acpManager.touchLease(a.conversation_id);
    sendOk(res, { ok: true });
    return true;
  }

  // GET /api/teams/:id/run-state
  if (method === 'GET' && sub === '/run-state') {
    const agents = parseJson<TeamAgentRecord[]>(team.agents, []);
    const serialized = orchestrator.serializeTeam(team);
    sendOk(res, {
      session_generation: 'sorbit-core',
      active_run: null,
      slot_work: agents.map((a) => {
        const mem = serialized.assistants.find((x) => x.slot_id === a.slot_id);
        return {
          slot_id: a.slot_id,
          role: mem?.role === 'lead' ? 'lead' : 'teammate',
          state: mem?.status === 'working' ? 'running' : 'idle',
          queued_foreground_count: 0,
          queued_background_count: 0,
          active_turn_id: null as string | null,
          active_turn_started_at_ms: null as number | null,
          active_turn_elapsed_ms: null as number | null,
          active_turn_slow: false,
          active_turn_slow_threshold_ms: 600_000,
          blocked_reason: null as string | null,
          team_run_id: null as string | null,
        };
      }),
    });
    return true;
  }

  // GET /api/teams/:id/mailbox
  if (method === 'GET' && sub === '/mailbox') {
    const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit') || '200') || 200));
    const rows = db
      .prepare('SELECT * FROM mailbox WHERE team_id = ? ORDER BY created_at DESC LIMIT ?')
      .all<MailboxDbRow>(team.id, limit);
    sendOk(res, rows.map(serializeMailboxRow));
    return true;
  }

  // GET /api/teams/:id/tasks
  if (method === 'GET' && sub === '/tasks') {
    const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit') || '100') || 100));
    const rows = db
      .prepare("SELECT * FROM team_tasks WHERE team_id = ? AND status != 'deleted' ORDER BY updated_at DESC LIMIT ?")
      .all<TaskDbRow>(team.id, limit);
    sendOk(res, rows.map(serializeTaskRow));
    return true;
  }

  // GET /api/teams/:id/activity
  if (method === 'GET' && sub === '/activity') {
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || '50') || 50));
    const kind = url.searchParams.get('kind') || 'all';
    const items: Array<{ kind: 'message' | 'task'; created_at: number; id: string; message?: unknown; task?: unknown }> = [];

    if (kind === 'all' || kind === 'message') {
      const msgs = db
        .prepare('SELECT * FROM mailbox WHERE team_id = ? ORDER BY created_at DESC LIMIT ?')
        .all<MailboxDbRow>(team.id, limit);
      for (const m of msgs) {
        items.push({ kind: 'message', created_at: m.created_at, id: m.id, message: serializeMailboxRow(m) });
      }
    }
    if (kind === 'all' || kind === 'task') {
      const tasks = db
        .prepare("SELECT * FROM team_tasks WHERE team_id = ? AND status != 'deleted' ORDER BY updated_at DESC LIMIT ?")
        .all<TaskDbRow>(team.id, limit);
      for (const t of tasks) {
        items.push({ kind: 'task', created_at: t.updated_at, id: t.id, task: serializeTaskRow(t) });
      }
    }
    const sorted = items.toSorted((a, b) => b.created_at - a.created_at).slice(0, limit);
    sendOk(res, { items: sorted, has_more: false });
    return true;
  }

  // POST /api/teams/:id/agents (tambah anggota baru)
  if (method === 'POST' && sub === '/agents') {
    try {
      const body = await readJsonBody<{ assistant?: Record<string, unknown> }>(req, 64 * 1024);
      const a = body.assistant ?? {};
      const slotId = crypto.randomUUID();
      const name = typeof a.name === 'string' && a.name.trim() ? a.name.trim() : 'Anggota Baru';
      const assistantId = typeof a.assistant_id === 'string' ? a.assistant_id : undefined;
      const model = typeof a.model === 'string' ? a.model : undefined;
      const convId = orchestrator.createMemberConversation(db, team.id, authUser.id, team.workspace, {
        slot_id: slotId,
        name,
        role: 'teammate',
        assistant_id: assistantId,
        model,
      });
      const rec: TeamAgentRecord = {
        slot_id: slotId,
        name,
        role: 'teammate',
        conversation_id: convId,
        backend: 'acp',
        ...(assistantId ? { assistant_id: assistantId } : {}),
        ...(model ? { model } : {}),
      };
      const agents = parseJson<TeamAgentRecord[]>(team.agents, []);
      agents.push(rec);
      db.prepare('UPDATE teams SET agents = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(agents),
        Date.now(),
        team.id
      );
      const dto = orchestrator.serializeAssistantMember(team, rec);
      wsHub.emitToUser(authUser.id, 'team.agentSpawned', { team_id: team.id, assistant: dto, agent: dto });
      wsHub.emitToUser(authUser.id, 'team.listChanged', { team_id: team.id, action: 'agent_added' });
      sendOk(res, dto, 201);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal menambah anggota tim', 'ADD_AGENT_FAILED');
    }
    return true;
  }

  // POST /api/teams/:id/messages (kirim pesan ke leader tim)
  if (method === 'POST' && sub === '/messages') {
    try {
      const body = await readJsonBody<{ content?: string; files?: Array<string | { path?: string }> }>(req, 512 * 1024);
      const agents = parseJson<TeamAgentRecord[]>(team.agents, []);
      const leadId = team.lead_agent_id || agents[0]?.slot_id || '';
      const filePaths = (body.files ?? [])
        .map((f) => (typeof f === 'string' ? f : typeof f?.path === 'string' ? f.path : ''))
        .filter(Boolean);
      const ack = orchestrator.enqueueMailboxAndWake(
        db,
        team,
        authUser.id,
        'user',
        leadId,
        String(body.content ?? ''),
        filePaths
      );
      sendOk(res, ack);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal mengirim pesan tim', 'TEAM_SEND_FAILED');
    }
    return true;
  }

  // Rute per anggota: /agents/:slot_id/*
  const slotMatch = /^\/agents\/([^/]+)(\/.*)?$/.exec(sub);
  if (slotMatch) {
    const slotId = decodeURIComponent(slotMatch[1]);
    const slotSub = slotMatch[2] || '';
    const agents = parseJson<TeamAgentRecord[]>(team.agents, []);
    const member = agents.find((a) => a.slot_id === slotId);
    if (!member) {
      sendError(res, 404, 'Anggota tim tidak ditemukan', 'SLOT_NOT_FOUND');
      return true;
    }

    if (method === 'DELETE' && slotSub === '') {
      await acpManager.stopConversation(member.conversation_id);
      const next = agents.filter((a) => a.slot_id !== slotId);
      db.prepare('UPDATE teams SET agents = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), Date.now(), team.id);
      wsHub.emitToUser(authUser.id, 'team.agentRemoved', { team_id: team.id, slot_id: slotId });
      wsHub.emitToUser(authUser.id, 'team.listChanged', { team_id: team.id, action: 'agent_removed' });
      sendOk(res, { removed: true });
      return true;
    }

    if (method === 'PATCH' && slotSub === '/name') {
      const body = await readJsonBody<{ name?: string }>(req, 16 * 1024);
      const nextName = (body.name || '').trim();
      if (nextName) {
        member.name = nextName;
        db.prepare('UPDATE teams SET agents = ?, updated_at = ? WHERE id = ?').run(
          JSON.stringify(agents),
          Date.now(),
          team.id
        );
        wsHub.emitToUser(authUser.id, 'team.agentRenamed', { team_id: team.id, slot_id: slotId, name: nextName });
      }
      sendOk(res, { ok: true });
      return true;
    }

    if (method === 'PATCH' && slotSub === '/model') {
      const body = await readJsonBody<{ model_id?: string }>(req, 16 * 1024);
      if (typeof body.model_id === 'string') {
        member.model = body.model_id;
        db.prepare('UPDATE teams SET agents = ?, updated_at = ? WHERE id = ?').run(
          JSON.stringify(agents),
          Date.now(),
          team.id
        );
      }
      sendOk(res, { ok: true });
      return true;
    }

    if (method === 'POST' && slotSub === '/messages') {
      const body = await readJsonBody<{ content?: string; files?: Array<string | { path?: string }> }>(req, 512 * 1024);
      const filePaths = (body.files ?? [])
        .map((f) => (typeof f === 'string' ? f : typeof f?.path === 'string' ? f.path : ''))
        .filter(Boolean);
      const ack = orchestrator.enqueueMailboxAndWake(
        db,
        team,
        authUser.id,
        'user',
        slotId,
        String(body.content ?? ''),
        filePaths
      );
      sendOk(res, ack);
      return true;
    }

    if (method === 'POST' && (slotSub === '/attach' || slotSub === '/runtime/restart')) {
      const conv = db
        .prepare('SELECT * FROM conversations WHERE id = ? LIMIT 1')
        .get<ConversationRow>(member.conversation_id);
      if (conv) {
        if (slotSub === '/runtime/restart') {
          await acpManager.restartRuntime(db, conv, authUser.id);
        } else {
          await acpManager.ensureRuntime(db, conv, authUser.id);
        }
      }
      wsHub.emitToUser(authUser.id, 'team.agentRuntimeStatusChanged', {
        team_id: team.id,
        slot_id: slotId,
        conversation_id: member.conversation_id,
        status: 'ready',
      });
      sendOk(res, { status: 'ready' });
      return true;
    }

    if (method === 'POST' && slotSub === '/context/reset') {
      await acpManager.stopConversation(member.conversation_id);
      db.prepare('DELETE FROM acp_session WHERE conversation_id = ?').run(member.conversation_id);
      const unread = db
        .prepare('SELECT COUNT(*) AS cnt FROM mailbox WHERE team_id = ? AND to_agent_id = ? AND read = 0')
        .get<{ cnt: number }>(team.id, slotId);
      sendOk(res, {
        reset_status: 'completed',
        runtime_status: 'ready',
        preserved_unread_count: Number(unread?.cnt ?? 0),
      });
      return true;
    }

    if (method === 'POST' && slotSub === '/interrupt') {
      await acpManager.cancelTurn(member.conversation_id);
      const body = await readJsonBody<{ message?: string }>(req, 256 * 1024);
      const ack = orchestrator.enqueueMailboxAndWake(
        db,
        team,
        authUser.id,
        'user',
        slotId,
        String(body.message ?? '')
      );
      sendOk(res, {
        outcome: 'interrupted',
        message_id: ack.message_id,
        target: ack.run.slot_work.find((s) => s.slot_id === slotId) ?? ack.run.slot_work[0],
      });
      return true;
    }
  }

  // Config options percakapan anggota tim: /conversations/:conv_id/config-options(/:opt_id)?
  const convOptMatch = /^\/conversations\/([^/]+)\/config-options(?:\/([^/]+))?$/.exec(sub);
  if (convOptMatch) {
    const convId = decodeURIComponent(convOptMatch[1]);
    const optId = convOptMatch[2] ? decodeURIComponent(convOptMatch[2]) : null;
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ? LIMIT 1').get<ConversationRow>(convId);
    if (!conv) {
      sendError(res, 404, 'Percakapan anggota tim tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    if (method === 'GET' && !optId) {
      const rt = await acpManager
        .ensureRuntime(db, conv, authUser.id)
        .catch(() => ({ config_options: [] as unknown[] }));
      sendOk(res, { config_options: rt.config_options });
      return true;
    }
    if (method === 'PUT' && optId) {
      const body = await readJsonBody<{ value?: string }>(req, 16 * 1024);
      const result = await acpManager.setConfigOption(db, conv, authUser.id, optId, String(body.value ?? ''));
      sendOk(res, result);
      return true;
    }
  }

  // Cancel / pause run tim
  if (method === 'POST' && sub.startsWith('/runs/')) {
    const agents = parseJson<TeamAgentRecord[]>(team.agents, []);
    await Promise.all(agents.map((a) => acpManager.cancelTurn(a.conversation_id)));
    sendOk(res, { ok: true });
    return true;
  }

  return false;
}
