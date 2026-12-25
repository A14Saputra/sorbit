/**
 * Penjadwal Tugas Terjadwal (Cron) Native & Router HTTP (`@sorbit/core` Fase 5).
 *
 * Melayani seluruh `/api/cron/jobs*` sesuai kontrak `ICronJob` (`ipcBridge.ts`),
 * lengkap dengan evaluator jadwal (`at`, `every`, 5-field `cron` zona Asia/Jakarta)
 * serta penjadwal latar belakang ringan yang dapat mengeksekusi tugas langsung
 * ke `SorbitAcpManager` / `SorbitCliEngine`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { ConversationRow, SorbitAcpManager } from '../acp/manager.js';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitCliEngine } from '../chat/sorbitCli.js';
import type { SorbitDb } from '../db/sqlite.js';
import { readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitPermissionBroker } from '../permissions/broker.js';
import type { SorbitCoreConfig } from '../types.js';
import type { SorbitWsHub } from '../ws/hub.js';

type CronJobRow = {
  id: string;
  name: string;
  enabled: number;
  schedule_kind: 'at' | 'every' | 'cron';
  schedule_value: string;
  schedule_tz: string | null;
  schedule_description: string | null;
  payload_message: string;
  execution_mode: 'existing' | 'new_conversation';
  agent_config: string | null;
  conversation_id: string;
  conversation_title: string | null;
  created_by: 'user' | 'agent';
  skill_content: string | null;
  description: string | null;
  created_at: number;
  updated_at: number;
  next_run_at: number | null;
  last_run_at: number | null;
  last_status: 'ok' | 'error' | 'skipped' | 'missed' | null;
  last_error: string | null;
  run_count: number;
  retry_count: number;
  max_retries: number;
  queue_enabled: number;
  user_id: string;
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function matchCronField(expr: string, value: number): boolean {
  const trimmed = expr.trim();
  if (trimmed === '*') return true;
  for (const part of trimmed.split(',')) {
    const clean = part.trim();
    if (!clean) continue;
    if (clean.startsWith('*/')) {
      const step = Number(clean.slice(2));
      if (Number.isFinite(step) && step > 0 && value % step === 0) return true;
    } else if (clean.includes('-')) {
      const [startS, endS] = clean.split('-');
      const start = Number(startS);
      const end = Number(endS);
      if (Number.isFinite(start) && Number.isFinite(end) && value >= start && value <= end) return true;
    } else if (Number(clean) === value) {
      return true;
    }
  }
  return false;
}

export function computeNextRunAt(
  kind: 'at' | 'every' | 'cron',
  value: string,
  tz: string | null,
  fromMs = Date.now()
): number | null {
  if (kind === 'at') {
    const ts = Number(value);
    if (!Number.isFinite(ts)) return null;
    return ts > fromMs ? ts : null;
  }
  if (kind === 'every') {
    const ms = Number(value);
    if (!Number.isFinite(ms) || ms <= 0) return null;
    return fromMs + ms;
  }

  // Standard 5-field cron: min hour dom month dow
  const fields = value.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minF, hourF, domF, monF, dowF] = fields;
  const timeZone = tz || 'Asia/Jakarta';
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
      hour: 'numeric',
      minute: 'numeric',
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      hour12: false,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
      hour: 'numeric',
      minute: 'numeric',
    });
  }
  const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

  // Pindai menit demi menit hingga 14 hari ke depan (maks 20.160 iterasi — < 5ms)
  const startMin = Math.floor(fromMs / 60_000) * 60_000 + 60_000;
  for (let i = 0; i < 14 * 24 * 60; i++) {
    const candidate = startMin + i * 60_000;
    const parts = formatter.formatToParts(new Date(candidate));
    const getNum = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const wdStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
    const minute = getNum('minute');
    const hour = getNum('hour') % 24;
    const dom = getNum('day');
    const mon = getNum('month');
    const dow = dowMap[wdStr] ?? 0;

    if (
      matchCronField(minF, minute) &&
      matchCronField(hourF, hour) &&
      matchCronField(domF, dom) &&
      matchCronField(monF, mon) &&
      matchCronField(dowF, dow)
    ) {
      return candidate;
    }
  }
  return null;
}

function serializeCronJob(row: CronJobRow) {
  const schedule: Record<string, unknown> = {
    kind: row.schedule_kind,
    ...(row.schedule_description ? { description: row.schedule_description } : {}),
  };
  if (row.schedule_kind === 'cron') {
    schedule.expr = row.schedule_value;
    if (row.schedule_tz) schedule.tz = row.schedule_tz;
  } else if (row.schedule_kind === 'every') {
    schedule.everyMs = Number(row.schedule_value) || 60_000;
  } else {
    schedule.atMs = Number(row.schedule_value) || row.created_at;
  }

  const agentConfig = row.agent_config ? parseJson<Record<string, unknown> | null>(row.agent_config, null) : undefined;
  return {
    id: row.id,
    name: row.name,
    ...(row.description ? { description: row.description } : {}),
    enabled: Boolean(row.enabled),
    schedule,
    target: {
      payload: { kind: 'message', text: row.payload_message },
      execution_mode: row.execution_mode || 'existing',
    },
    metadata: {
      conversation_id: row.conversation_id,
      ...(row.conversation_title ? { conversation_title: row.conversation_title } : {}),
      agent_type: 'acp',
      created_by: row.created_by || 'user',
      created_at: row.created_at,
      updated_at: row.updated_at,
      ...(agentConfig ? { agent_config: agentConfig } : {}),
    },
    state: {
      ...(row.next_run_at ? { next_run_at_ms: row.next_run_at } : {}),
      ...(row.last_run_at ? { last_run_at_ms: row.last_run_at } : {}),
      ...(row.last_status ? { last_status: row.last_status } : {}),
      ...(row.last_error ? { last_error: row.last_error } : {}),
      run_count: row.run_count,
      retry_count: row.retry_count,
      max_retries: row.max_retries,
      queue_enabled: Boolean(row.queue_enabled),
    },
  };
}

export class SorbitCronScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly getDb: () => SorbitDb,
    private readonly wsHub: SorbitWsHub,
    private readonly acpManager: SorbitAcpManager,
    private readonly cliEngine: SorbitCliEngine,
    private readonly permissions?: SorbitPermissionBroker,
    private readonly dataDir?: string
  ) {}

  private async isAutonomousEnabled(jobId: string): Promise<boolean> {
    if (!this.dataDir) return true;
    try {
      const raw = await fs.readFile(path.join(this.dataDir, 'cron-otonom.json'), 'utf8');
      const parsed = JSON.parse(raw) as { disabledJobIds?: unknown };
      if (Array.isArray(parsed.disabledJobIds) && parsed.disabledJobIds.includes(jobId)) {
        return false;
      }
    } catch {
      // default aktif bila berkas belum ada
    }
    return true;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, 30_000);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async executeJob(db: SorbitDb, job: CronJobRow): Promise<{ conversation_id: string }> {
    const now = Date.now();
    const runId = `cron_run_${crypto.randomUUID()}`;
    const targetConvId = job.conversation_id;

    db.prepare(
      `INSERT INTO cron_job_runs (id, job_id, scheduled_at, status, conversation_id, started_at, created_at, updated_at)
       VALUES (?, ?, ?, 'running', ?, ?, ?, ?)`
    ).run(runId, job.id, now, targetConvId, now, now, now);

    const conv = db.prepare('SELECT * FROM conversations WHERE id = ? LIMIT 1').get<ConversationRow>(targetConvId);
    let status: 'ok' | 'error' = 'ok';
    let errText: string | null = null;

    if (conv) {
      const msgId = crypto.randomBytes(4).toString('hex');
      const promptText = job.skill_content ? `${job.skill_content}\n\n${job.payload_message}` : job.payload_message;
      db.prepare(
        `INSERT INTO messages (id, conversation_id, msg_id, type, content, position, status, hidden, created_at)
         VALUES (?, ?, ?, 'text', ?, 'right', 'finish', 0, ?)`
      ).run(msgId, conv.id, msgId, JSON.stringify({ content: promptText }), now);
      const autoApprove = await this.isAutonomousEnabled(job.id);
      if (autoApprove) this.permissions?.setAutonomous(conv.id, true);
      try {
        if (conv.type === 'aionrs' || conv.type === 'sorbit-cli') {
          await this.cliEngine.sendPrompt(db, conv, job.user_id);
        } else {
          await this.acpManager.sendPrompt(db, conv, job.user_id, promptText);
        }
      } catch (err) {
        status = 'error';
        errText = err instanceof Error ? err.message : String(err);
      } finally {
        if (autoApprove) this.permissions?.setAutonomous(conv.id, false);
      }
    } else {
      status = 'error';
      errText = `Percakapan target '${targetConvId}' tidak ditemukan.`;
    }

    const doneAt = Date.now();
    const nextRun = job.enabled ? computeNextRunAt(job.schedule_kind, job.schedule_value, job.schedule_tz, doneAt) : null;
    db.prepare('UPDATE cron_job_runs SET status = ?, error = ?, finished_at = ?, updated_at = ? WHERE id = ?').run(
      status,
      errText,
      doneAt,
      doneAt,
      runId
    );
    db.prepare(
      `UPDATE cron_jobs SET last_run_at = ?, last_status = ?, last_error = ?, run_count = run_count + 1, next_run_at = ?, updated_at = ? WHERE id = ?`
    ).run(doneAt, status, errText, nextRun, doneAt, job.id);

    const updated = db.prepare('SELECT * FROM cron_jobs WHERE id = ? LIMIT 1').get<CronJobRow>(job.id);
    if (updated) {
      this.wsHub.emitToUser(job.user_id, 'cron.job-updated', serializeCronJob(updated));
    }
    return { conversation_id: targetConvId };
  }

  private async tick(): Promise<void> {
    try {
      const db = this.getDb();
      const now = Date.now();
      const due = db
        .prepare('SELECT * FROM cron_jobs WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?')
        .all<CronJobRow>(now);
      await Promise.all(due.map((job) => this.executeJob(db, job)));
    } catch {
      // Abaikan error sementara pada tick penjadwal
    }
  }
}

export async function handleCronRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager,
  wsHub: SorbitWsHub,
  scheduler: SorbitCronScheduler
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/cron/jobs')) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  // GET /api/cron/jobs (?conversation_id=...)
  if (method === 'GET' && pathname === '/api/cron/jobs') {
    const convId = url.searchParams.get('conversation_id');
    const rows = convId
      ? db
          .prepare('SELECT * FROM cron_jobs WHERE conversation_id = ? ORDER BY created_at DESC')
          .all<CronJobRow>(convId)
      : db
          .prepare("SELECT * FROM cron_jobs WHERE user_id = ? OR user_id = 'system_default_user' ORDER BY created_at DESC")
          .all<CronJobRow>(authUser.id);
    sendOk(res, rows.map(serializeCronJob));
    return true;
  }

  // POST /api/cron/jobs
  if (method === 'POST' && pathname === '/api/cron/jobs') {
    try {
      const body = await readJsonBody<Record<string, unknown>>(req, 256 * 1024);
      const id = `cron_${crypto.randomUUID()}`;
      const now = Date.now();
      const schedule = (body.schedule && typeof body.schedule === 'object' ? body.schedule : {}) as Record<string, unknown>;
      const kind: 'at' | 'every' | 'cron' =
        schedule.kind === 'at' || schedule.kind === 'every' ? schedule.kind : 'cron';
      const rawVal =
        kind === 'cron'
          ? String(schedule.expr ?? '0 9 * * *')
          : kind === 'every'
            ? String(schedule.everyMs ?? 3_600_000)
            : String(schedule.atMs ?? now + 60_000);
      const tz = typeof schedule.tz === 'string' ? schedule.tz : 'Asia/Jakarta';
      const enabled = body.enabled === false ? 0 : 1;
      const nextRun = enabled ? computeNextRunAt(kind, rawVal, tz, now) : null;
      const payloadMsg =
        typeof body.message === 'string'
          ? body.message
          : typeof (body.target as { payload?: { text?: string } } | undefined)?.payload?.text === 'string'
            ? String((body.target as { payload: { text: string } }).payload.text)
            : '';

      db.prepare(
        `INSERT INTO cron_jobs (
          id, name, enabled, schedule_kind, schedule_value, schedule_tz, schedule_description,
          payload_message, execution_mode, agent_config, conversation_id, conversation_title,
          created_by, description, created_at, updated_at, next_run_at, user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Tugas Terjadwal',
        enabled,
        kind,
        rawVal,
        tz,
        typeof schedule.description === 'string' ? schedule.description : null,
        payloadMsg,
        body.execution_mode === 'new_conversation' ? 'new_conversation' : 'existing',
        body.agent_config ? JSON.stringify(body.agent_config) : null,
        typeof body.conversation_id === 'string' ? body.conversation_id : '',
        typeof body.conversation_title === 'string' ? body.conversation_title : null,
        body.created_by === 'agent' ? 'agent' : 'user',
        typeof body.description === 'string' ? body.description : null,
        now,
        now,
        nextRun,
        authUser.id
      );

      const created = db.prepare('SELECT * FROM cron_jobs WHERE id = ? LIMIT 1').get<CronJobRow>(id)!;
      const dto = serializeCronJob(created);
      wsHub.emitToUser(authUser.id, 'cron.job-created', dto);
      sendOk(res, dto, 201);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal membuat tugas terjadwal', 'CRON_CREATE_FAILED');
    }
    return true;
  }

  // Rute dengan parameter :job_id
  const match = /^\/api\/cron\/jobs\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!match) return false;
  const jobId = decodeURIComponent(match[1]);
  const sub = match[2] || '';

  const job = db.prepare('SELECT * FROM cron_jobs WHERE id = ? LIMIT 1').get<CronJobRow>(jobId);
  if (!job) {
    sendError(res, 404, 'Tugas terjadwal tidak ditemukan', 'NOT_FOUND');
    return true;
  }

  // GET / PUT / DELETE /api/cron/jobs/:id
  if (sub === '') {
    if (method === 'GET') {
      sendOk(res, serializeCronJob(job));
      return true;
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM cron_jobs WHERE id = ?').run(job.id);
      wsHub.emitToUser(authUser.id, 'cron.job-removed', { jobId: job.id });
      sendOk(res, { deleted: true });
      return true;
    }
    if (method === 'PUT' || method === 'PATCH') {
      try {
        const body = await readJsonBody<Record<string, unknown>>(req, 256 * 1024);
        const now = Date.now();
        const nextEnabled = typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : job.enabled;
        const schedule = body.schedule && typeof body.schedule === 'object' ? (body.schedule as Record<string, unknown>) : null;
        const nextKind: 'at' | 'every' | 'cron' =
          schedule?.kind === 'at' || schedule?.kind === 'every' || schedule?.kind === 'cron'
            ? schedule.kind
            : job.schedule_kind;
        const nextVal = schedule
          ? nextKind === 'cron'
            ? String(schedule.expr ?? job.schedule_value)
            : nextKind === 'every'
              ? String(schedule.everyMs ?? job.schedule_value)
              : String(schedule.atMs ?? job.schedule_value)
          : job.schedule_value;
        const nextTz = typeof schedule?.tz === 'string' ? schedule.tz : job.schedule_tz;
        const nextRun = nextEnabled ? computeNextRunAt(nextKind, nextVal, nextTz, now) : null;

        db.prepare(
          `UPDATE cron_jobs SET
            name = ?, description = ?, enabled = ?, schedule_kind = ?, schedule_value = ?,
            schedule_tz = ?, payload_message = ?, execution_mode = ?, agent_config = ?,
            next_run_at = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          typeof body.name === 'string' && body.name.trim() ? body.name.trim() : job.name,
          typeof body.description === 'string' ? body.description : job.description,
          nextEnabled,
          nextKind,
          nextVal,
          nextTz,
          typeof body.message === 'string' ? body.message : job.payload_message,
          body.execution_mode === 'new_conversation' || body.execution_mode === 'existing'
            ? body.execution_mode
            : job.execution_mode,
          body.agent_config !== undefined ? JSON.stringify(body.agent_config) : job.agent_config,
          nextRun,
          now,
          job.id
        );
        const updated = db.prepare('SELECT * FROM cron_jobs WHERE id = ? LIMIT 1').get<CronJobRow>(job.id)!;
        const dto = serializeCronJob(updated);
        wsHub.emitToUser(authUser.id, 'cron.job-updated', dto);
        sendOk(res, dto);
      } catch (err) {
        sendError(res, 400, err instanceof Error ? err.message : 'Gagal memperbarui jadwal', 'CRON_UPDATE_FAILED');
      }
      return true;
    }
  }

  // POST /api/cron/jobs/:id/run
  if (method === 'POST' && sub === '/run') {
    const resRun = await scheduler.executeJob(db, job);
    sendOk(res, resRun);
    return true;
  }

  // GET /api/cron/jobs/:id/conversations
  if (method === 'GET' && sub === '/conversations') {
    const rows = db
      .prepare('SELECT * FROM conversations WHERE id = ? OR extra LIKE ? ORDER BY updated_at DESC LIMIT 30')
      .all<ConversationRow>(job.conversation_id, `%${job.id}%`);
    sendOk(
      res,
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        extra: parseJson<Record<string, unknown>>(r.extra, {}),
        status: r.status,
        created_at: r.created_at,
        modified_at: r.updated_at,
      }))
    );
    return true;
  }

  // GET / POST / DELETE /api/cron/jobs/:id/skill
  if (sub === '/skill') {
    if (method === 'GET') {
      sendOk(res, { has_skill: Boolean(job.skill_content && job.skill_content.trim().length > 0) });
      return true;
    }
    if (method === 'POST') {
      const body = await readJsonBody<{ content?: string }>(req, 256 * 1024);
      db.prepare('UPDATE cron_jobs SET skill_content = ?, updated_at = ? WHERE id = ?').run(
        typeof body.content === 'string' ? body.content : '',
        Date.now(),
        job.id
      );
      sendOk(res, { saved: true });
      return true;
    }
    if (method === 'DELETE') {
      db.prepare('UPDATE cron_jobs SET skill_content = NULL, updated_at = ? WHERE id = ?').run(Date.now(), job.id);
      sendOk(res, { deleted: true });
      return true;
    }
  }

  return false;
}
