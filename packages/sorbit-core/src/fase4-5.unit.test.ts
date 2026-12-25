import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from './auth/password.js';
import { computeNextRunAt } from './cron/routes.js';
import { ensureCoreFase1Schema, openSorbitDb } from './db/sqlite.js';
import { createSorbitCoreRouter, parseSorbitCoreModules } from './router.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

function runHelper(
  helperPath: string,
  args: string[],
  stdinJson: Record<string, unknown>,
  env: Record<string, string>
): Promise<{ stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [helperPath, ...args], { env: Object.assign({}, process.env, env) }, (err, stdout, stderr) => {
      if (err) reject(new Error(`helper gagal: ${stderr || err.message}`));
      else resolve({ stdout });
    });
    child.stdin?.end(JSON.stringify(stdinJson));
  });
}

async function setupFase45Server() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-core-f45-'));
  const dbPath = path.join(dir, 'sorbit.db');

  // Mock stdio MCP server untuk menguji POST /api/mcp/test-connection
  const mockMcpPath = path.join(dir, 'mock-mcp.mjs');
  await fs.writeFile(
    mockMcpPath,
    `import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mock-mcp', version: '1.0' } } }) + '\\n');
  } else if (msg.method === 'tools/list') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'halo_tool', description: 'Alat uji MCP' }] } }) + '\\n');
  }
});
`,
    'utf8'
  );

  const db = openSorbitDb(dbPath);
  ensureCoreFase1Schema(db);
  const now = Date.now();
  const pwHash = await hashPassword('SandiFase45!');
  db.prepare(
    "INSERT INTO users (id, user_type, username, password_hash, status, session_generation, created_at, updated_at) VALUES ('system_default_user', 'local', 'admin', ?, 'active', 0, ?, ?)"
  ).run(pwHash, now, now);
  db.close();

  const router = createSorbitCoreRouter({
    dataDir: dir,
    dbPath,
    enabledModules: parseSorbitCoreModules('all'),
  });

  const server = http.createServer(async (req, res) => {
    const handled = await router.handleRequest(req, res, new URL(req.url || '/', 'http://127.0.0.1'));
    if (!handled) res.writeHead(404).end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const loginRes = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'SandiFase45!' }),
  });
  const accessCookie = loginRes.headers.getSetCookie().find((c) => c.startsWith('sorbit-session='))?.split(';')[0] ?? '';

  cleanups.push(async () => {
    router.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(dir, { recursive: true, force: true });
  });

  return {
    dir,
    baseUrl,
    mockMcpPath,
    helperToken: router.teamOrchestrator.helperToken,
    authHeaders: { cookie: accessCookie, 'content-type': 'application/json' },
  };
}

describe('Modul Fase 4 + Fase 5 @sorbit/core (Teams, sorbit-helper, Cron, MCP, Office)', () => {
  it('mengelola Tim Multi-Agen, mailbox, papan tugas, & CLI sorbit-helper.mjs secara end-to-end', async () => {
    const { dir, baseUrl, helperToken, authHeaders } = await setupFase45Server();

    const createTeam = await fetch(`${baseUrl}/api/teams`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Tim Uji Sorbit',
        workspace: dir,
        agents: [
          { name: 'Leader Uji', role: 'lead' },
          { name: 'Rekan Uji', role: 'teammate' },
        ],
      }),
    });
    expect(createTeam.status).toBe(201);
    const team = ((await createTeam.json()) as {
      data: {
        id: string;
        leader_assistant_id: string;
        assistants: Array<{ slot_id: string; role: string; context_reset: { supported: boolean; availability: string } }>;
      };
    }).data;
    expect(team.assistants).toHaveLength(2);
    expect(team.assistants[0]?.context_reset.availability).toBe('leader_not_targetable');
    expect(team.assistants[1]?.context_reset.availability).toBe('ready');

    const leadSlot = team.assistants[0]!.slot_id;
    const mateSlot = team.assistants[1]!.slot_id;

    // Uji token helper salah -> wajib ditolak 401
    expect(
      (
        await fetch(`${baseUrl}/api/internal/team-helper`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sorbit-helper-token': 'salah' },
          body: JSON.stringify({ command: 'members', team_id: team.id }),
        })
      ).status
    ).toBe(401);

    // Uji CLI `sorbit-helper.mjs` asli
    const helperPath = path.resolve(process.cwd(), 'packages/sorbit-core/bin/sorbit-helper.mjs');
    const helperEnv = {
      SORBIT_HELPER_URL: `${baseUrl}/api/internal/team-helper`,
      SORBIT_HELPER_TOKEN: helperToken,
      SORBIT_TEAM_ID: team.id,
      SORBIT_SLOT_ID: mateSlot,
    };

    const membersOut = JSON.parse((await runHelper(helperPath, ['team', 'members'], {}, helperEnv)).stdout) as {
      data: { members: unknown[] };
    };
    expect(membersOut.data.members).toHaveLength(2);

    const taskCreate = JSON.parse(
      (await runHelper(helperPath, ['team', 'task', 'create'], { subject: 'Selesaikan Fase 4' }, helperEnv)).stdout
    ) as { data: { id: string; status: string } };
    expect(taskCreate.data.status).toBe('pending');

    const taskUpd = JSON.parse(
      (await runHelper(helperPath, ['team', 'task', 'update'], { task_id: taskCreate.data.id, status: 'completed' }, helperEnv)).stdout
    ) as { data: { status: string } };
    expect(taskUpd.data.status).toBe('completed');

    // Kirim pesan dari teammate ke leader via helper, lalu leader membacanya via helper
    await runHelper(helperPath, ['team', 'send-message'], { to: leadSlot, message: 'Lapor Leader, Fase 4 beres!' }, helperEnv);
    const leadInbox = JSON.parse(
      (
        await runHelper(
          helperPath,
          ['team', 'read-messages'],
          {},
          Object.assign({}, helperEnv, { SORBIT_SLOT_ID: leadSlot })
        )
      ).stdout
    ) as { data: { messages: Array<{ content: string; from_slot: string }> } };
    expect(leadInbox.data.messages).toHaveLength(1);
    expect(leadInbox.data.messages[0]?.content).toContain('Fase 4 beres');

    // Cek unified activity feed
    const activity = (await (
      await fetch(`${baseUrl}/api/teams/${team.id}/activity`, { headers: authHeaders })
    ).json()) as { data: { items: Array<{ kind: string }> } };
    expect(activity.data.items.some((i) => i.kind === 'message')).toBe(true);
    expect(activity.data.items.some((i) => i.kind === 'task')).toBe(true);
  });

  it('menjalankan Cron Native (evaluator + CRUD + skill + runNow), MCP stdio probe & Office convert', async () => {
    const { dir, baseUrl, mockMcpPath, authHeaders } = await setupFase45Server();

    // 1. Evaluator jadwal cron
    const nextCron = computeNextRunAt('cron', '*/15 * * * *', 'Asia/Jakarta');
    expect(nextCron).not.toBeNull();
    expect(nextCron!).toBeGreaterThan(Date.now());
    expect(computeNextRunAt('every', '60000', null)).toBeGreaterThan(Date.now());

    // 2. CRUD Cron + Skill
    const createJob = await fetch(`${baseUrl}/api/cron/jobs`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Briefing Pagi Uji',
        schedule: { kind: 'cron', expr: '30 7 * * *', tz: 'Asia/Jakarta' },
        message: 'Ringkas status server',
        conversation_id: 'conv-missing-ok',
      }),
    });
    expect(createJob.status).toBe(201);
    const job = ((await createJob.json()) as { data: { id: string; state: { next_run_at_ms?: number } } }).data;
    expect(job.state.next_run_at_ms).toBeGreaterThan(Date.now());

    expect(
      (
        await fetch(`${baseUrl}/api/cron/jobs/${job.id}/skill`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ content: '# Skill Cron' }),
        })
      ).status
    ).toBe(200);
    const hasSkill = (await (
      await fetch(`${baseUrl}/api/cron/jobs/${job.id}/skill`, { headers: authHeaders })
    ).json()) as { data: { has_skill: boolean } };
    expect(hasSkill.data.has_skill).toBe(true);

    // Run now & delete
    expect((await fetch(`${baseUrl}/api/cron/jobs/${job.id}/run`, { method: 'POST', headers: authHeaders })).status).toBe(200);
    expect((await fetch(`${baseUrl}/api/cron/jobs/${job.id}`, { method: 'DELETE', headers: authHeaders })).status).toBe(200);

    // 3. MCP CRUD + toggle + probe stdio asli
    const createMcp = await fetch(`${baseUrl}/api/mcp/servers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Mock MCP Stdio',
        transport: { type: 'stdio', command: process.execPath, args: [mockMcpPath] },
      }),
    });
    expect(createMcp.status).toBe(201);
    const mcp = ((await createMcp.json()) as { data: { id: string; enabled: boolean } }).data;

    const testMcp = (await (
      await fetch(`${baseUrl}/api/mcp/test-connection`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          id: mcp.id,
          transport: { type: 'stdio', command: process.execPath, args: [mockMcpPath] },
        }),
      })
    ).json()) as { data: { success: boolean; tools?: Array<{ name: string }> } };
    expect(testMcp.data.success).toBe(true);
    expect(testMcp.data.tools?.[0]?.name).toBe('halo_tool');

    const toggled = (await (
      await fetch(`${baseUrl}/api/mcp/servers/${mcp.id}/toggle`, { method: 'POST', headers: authHeaders })
    ).json()) as { data: { enabled: boolean } };
    expect(toggled.data.enabled).toBe(!mcp.enabled);

    // 4. Office document convert + preview start/stop
    const mdFile = path.join(dir, 'dokumen.md');
    await fs.writeFile(mdFile, '# Laporan Sorbit', 'utf8');
    const convDoc = (await (
      await fetch(`${baseUrl}/api/document/convert`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ file_path: mdFile, to: 'markdown' }),
      })
    ).json()) as { data: { result: { success: boolean; data: string } } };
    expect(convDoc.data.result.success).toBe(true);
    expect(convDoc.data.result.data).toContain('Laporan Sorbit');

    expect(
      (
        await fetch(`${baseUrl}/api/ppt-preview/start`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ file_path: mdFile }),
        })
      ).status
    ).toBe(200);
  });
});
