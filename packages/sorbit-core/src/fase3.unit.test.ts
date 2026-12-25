import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from './auth/password.js';
import { ensureCoreFase1Schema, openSorbitDb } from './db/sqlite.js';
import { createSorbitCoreRouter, parseSorbitCoreModules } from './router.js';
import { tryDecodeWsFrame } from './ws/hub.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

/** Klien WebSocket RFC 6455 minimalis untuk pengujian di Node/Vitest tanpa dependensi luar. */
function connectRawWs(port: number, cookie?: string) {
  return new Promise<{
    events: Array<{ name: string; data: unknown }>;
    waitForEvent: (predicate: (ev: { name: string; data: unknown }) => boolean, timeoutMs?: number) => Promise<{ name: string; data: unknown }>;
    sendJson: (obj: Record<string, unknown>) => void;
    close: () => void;
  }>((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      const headers = [
        'GET /ws HTTP/1.1',
        `Host: 127.0.0.1:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        ...(cookie ? [`Cookie: ${cookie}`] : []),
        '',
        '',
      ].join('\r\n');
      socket.write(headers);
    });

    let upgraded = false;
    let buf = Buffer.alloc(0);
    const events: Array<{ name: string; data: unknown }> = [];
    const waiters: Array<{
      predicate: (ev: { name: string; data: unknown }) => boolean;
      resolve: (ev: { name: string; data: unknown }) => void;
      timer: ReturnType<typeof setTimeout>;
    }> = [];

    const pushEvent = (ev: { name: string; data: unknown }) => {
      events.push(ev);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].predicate(ev)) {
          const w = waiters.splice(i, 1)[0];
          clearTimeout(w.timer);
          w.resolve(ev);
        }
      }
    };

    const sendMaskedText = (text: string) => {
      const payload = Buffer.from(text, 'utf8');
      const mask = crypto.randomBytes(4);
      const masked = Buffer.allocUnsafe(payload.length);
      for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
      const header = Buffer.alloc(payload.length < 126 ? 2 : 4);
      header[0] = 0x81;
      if (payload.length < 126) {
        header[1] = 0x80 | payload.length;
      } else {
        header[1] = 0x80 | 126;
        header.writeUInt16BE(payload.length, 2);
      }
      socket.write(Buffer.concat([header, mask, masked]));
    };

    const parseFrames = () => {
      for (;;) {
        const frame = tryDecodeWsFrame(buf);
        if (!frame) break;
        buf = buf.subarray(frame.bytesConsumed);
        if (frame.opcode === 0x1) {
          try {
            const parsed = JSON.parse(frame.payload.toString('utf8')) as { name: string; data: unknown };
            pushEvent(parsed);
          } catch {
            // abaikan
          }
        }
      }
    };

    socket.on('data', (chunk: Buffer) => {
      buf = buf.length > 0 ? Buffer.concat([buf, chunk]) : chunk;
      if (!upgraded) {
        const sep = buf.indexOf('\r\n\r\n');
        if (sep < 0) return;
        const headText = buf.subarray(0, sep).toString('latin1');
        buf = buf.subarray(sep + 4);
        if (!headText.startsWith('HTTP/1.1 101')) {
          reject(new Error(`Handshake WS gagal: ${headText}`));
          socket.destroy();
          return;
        }
        upgraded = true;
        resolve({
          events,
          waitForEvent(predicate, timeoutMs = 8000) {
            const existing = events.find(predicate);
            if (existing) return Promise.resolve(existing);
            return new Promise((res, rej) => {
              const timer = setTimeout(() => {
                rej(new Error(`Timeout menunggu event WS (${events.map((e) => e.name).join(', ')})`));
              }, timeoutMs);
              waiters.push({ predicate, resolve: res, timer });
            });
          },
          sendJson(obj) {
            sendMaskedText(JSON.stringify(obj));
          },
          close() {
            socket.destroy();
          },
        });
      }
      parseFrames();
    });

    socket.on('error', (err) => {
      if (!upgraded) reject(err);
    });
  });
}

async function createMockAcpScript(dir: string): Promise<string> {
  const scriptPath = path.join(dir, 'mock-acp.mjs');
  await fs.writeFile(
    scriptPath,
    `import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const pending = new Map();
let reqId = 100;
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');

rl.on('line', async (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id && !msg.method) {
    const fn = pending.get(msg.id);
    if (fn) { pending.delete(msg.id); fn(msg.result); }
    return;
  }
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
    return;
  }
  if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: 'sess-mock-1',
        modes: { currentModeId: 'default' },
        configOptions: [{ id: 'mode', name: 'Mode', type: 'select', currentValue: 'default', options: [{ value: 'default', name: 'Default' }, { value: 'yolo', name: 'YOLO' }] }],
      },
    });
    return;
  }
  if (msg.method === 'session/set_config_option') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        configOptions: [{ id: 'mode', name: 'Mode', type: 'select', currentValue: msg.params.value, options: [{ value: 'default', name: 'Default' }, { value: 'yolo', name: 'YOLO' }] }],
      },
    });
    return;
  }
  if (msg.method === 'session/prompt') {
    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Memeriksa permintaan...' } } } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'tool_call', toolCallId: 'tc-1', title: 'Jalankan ls', kind: 'execute', status: 'in_progress' } } });

    // Minta konfirmasi izin ke Sorbit Core
    const permId = ++reqId;
    const permResult = await new Promise((resolve) => {
      pending.set(permId, resolve);
      send({
        jsonrpc: '2.0',
        id: permId,
        method: 'session/request_permission',
        params: {
          sessionId: 'sess-mock-1',
          toolCall: { toolCallId: 'tc-1', title: 'Jalankan ls', kind: 'execute', rawInput: { command: 'ls -la' } },
          options: [
            { optionId: 'allow_once', name: 'Izinkan Sekali', kind: 'allow_once' },
            { optionId: 'allow_always', name: 'Selalu Izinkan', kind: 'allow_always' },
            { optionId: 'reject_once', name: 'Tolak', kind: 'reject_once' },
          ],
        },
      });
    });

    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-1', title: 'Jalankan ls', kind: 'execute', status: 'completed' } } });
    const chosen = permResult?.outcome?.optionId ?? 'unknown';
    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Selesai dengan izin: ' + chosen } } } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'usage_update', used: 1234, size: 128000 } } });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`,
    'utf8'
  );
  return scriptPath;
}

async function setupFase3Server() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-core-f3-'));
  const dbPath = path.join(dir, 'sorbit.db');
  const workspaceDir = path.join(dir, 'workspace');
  await fs.mkdir(workspaceDir, { recursive: true });
  await fs.writeFile(path.join(workspaceDir, 'halo.txt'), 'isi workspace', 'utf8');
  const mockAcpPath = await createMockAcpScript(dir);

  const db = openSorbitDb(dbPath);
  ensureCoreFase1Schema(db);
  const now = Date.now();
  const pwHash = await hashPassword('SandiFase3!');
  db.prepare(
    "INSERT INTO users (id, user_type, username, password_hash, status, session_generation, created_at, updated_at) VALUES ('system_default_user', 'local', 'admin', ?, 'active', 0, ?, ?)"
  ).run(pwHash, now, now);
  db.prepare(
    `INSERT INTO agent_metadata (
      id, agent_id, name, agent_type, agent_source, enabled, command, args, env, sort_order, created_at, updated_at
    ) VALUES ('mock-acp', 'mock-acp', 'Mock ACP Agent', 'acp', 'custom', 1, ?, ?, '[]', 10, ?, ?)`
  ).run(process.execPath, JSON.stringify([mockAcpPath]), now, now);
  db.prepare(
    "INSERT INTO folders (folder_id, resource_uri, resource_canonical, created_at, updated_at) VALUES ('folder-1', ?, ?, ?, ?)"
  ).run(`file://${workspaceDir}`, `file://${workspaceDir}`, now, now);
  db.prepare(
    "INSERT INTO projects (project_id, user_id, name, kind, created_at, updated_at) VALUES ('proj-1', 'system_default_user', 'Proyek Uji', 'standard', ?, ?)"
  ).run(now, now);
  db.prepare(
    "INSERT INTO project_explorer (pe_id, project_id, owner_user_id, folder_id, role, order_index, created_at, updated_at) VALUES ('pe-ws-1', 'proj-1', 'system_default_user', 'folder-1', 'workspace', 0, ?, ?)"
  ).run(now, now);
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
  server.on('upgrade', (req, socket, head) => {
    void router.handleUpgrade(req, socket, head);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const loginRes = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'SandiFase3!' }),
  });
  const accessCookie = loginRes.headers.getSetCookie().find((c) => c.startsWith('sorbit-session='))?.split(';')[0] ?? '';

  cleanups.push(async () => {
    router.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(dir, { recursive: true, force: true });
  });

  return { dir, workspaceDir, port, baseUrl, accessCookie, authHeaders: { cookie: accessCookie, 'content-type': 'application/json' } };
}

describe('Modul Fase 3 @sorbit/core (WS, ACP, Permissions, Sorbit CLI, Conversations, Projects, Sidebar, Upload)', () => {
  it('menolak WS tanpa sesi, menjalankan ACP end-to-end dengan streaming, izin interaktif, fork & search', async () => {
    const { port, baseUrl, accessCookie, authHeaders, workspaceDir } = await setupFase3Server();

    // 1. WS tanpa cookie wajib mengirim realtime.error REALTIME_AUTH_MISSING
    const unauthWs = await connectRawWs(port);
    const errEv = await unauthWs.waitForEvent((e) => e.name === 'realtime.error');
    expect((errEv.data as { code?: string }).code).toBe('REALTIME_AUTH_MISSING');
    unauthWs.close();

    // 2. WS terautentikasi + ping/pong
    const ws = await connectRawWs(port, accessCookie);
    cleanups.push(async () => ws.close());
    ws.sendJson({ name: 'ping', data: {} });
    const pong = await ws.waitForEvent((e) => e.name === 'pong');
    expect(pong.name).toBe('pong');

    // 3. Buat percakapan ACP, pastikan runtime, ubah mode via config-option
    const createRes = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Uji Chat ACP',
        type: 'acp',
        project_id: 'proj-1',
        extra: { agent_id: 'mock-acp', workspace: workspaceDir },
      }),
    });
    expect(createRes.status).toBe(201);
    const conv = ((await createRes.json()) as { data: { id: string } }).data;

    const ensureRes = (await (
      await fetch(`${baseUrl}/api/conversations/${conv.id}/runtime/ensure`, { method: 'POST', headers: authHeaders })
    ).json()) as { data: { recovered: boolean; config_options: Array<{ id: string }> } };
    expect(ensureRes.data.recovered).toBe(true);
    expect(ensureRes.data.config_options[0]?.id).toBe('mode');

    const optRes = (await (
      await fetch(`${baseUrl}/api/conversations/${conv.id}/config-options/mode`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ value: 'default' }),
      })
    ).json()) as { data: { confirmation: string } };
    expect(optRes.data.confirmation).toBe('observed');

    // 4. Kirim pesan -> tunggu kartu izin `acp_permission` -> konfirmasi `allow_always` -> tunggu `turn.completed`
    const sendRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/messages`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ content: 'Tolong cek direktori', loading_id: 'client-1' }),
    });
    expect(sendRes.status).toBe(200);

    const permEv = await ws.waitForEvent(
      (e) => e.name === 'message.stream' && (e.data as { type?: string }).type === 'acp_permission'
    );
    const permData = (permEv.data as {
      data: {
        session_id: string;
        call_id: string;
        tool_call: { tool_call_id: string; title: string };
        options: Array<{ option_id: string; name: string; kind: string }>;
      };
    }).data;
    expect(permData.call_id).toBe('tc-1');
    expect(permData.tool_call.tool_call_id).toBe('tc-1');
    expect(permData.options.map((o) => o.option_id)).toContain('allow_always');

    const pendingList = (await (
      await fetch(`${baseUrl}/api/conversations/${conv.id}/confirmations`, { headers: authHeaders })
    ).json()) as { data: Array<{ call_id: string }> };
    expect(pendingList.data.map((p) => p.call_id)).toEqual(['tc-1']);

    const confirmRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/confirmations/tc-1/confirm`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ data: 'allow_always', always_allow: true }),
    });
    expect(confirmRes.status).toBe(200);

    await ws.waitForEvent((e) => e.name === 'confirmation.remove');
    await ws.waitForEvent((e) => e.name === 'turn.completed');

    // Cek approval memory + riwayat pesan + usage + search + fork
    const approvalCheck = (await (
      await fetch(`${baseUrl}/api/conversations/${conv.id}/approvals/check?action=execute&command_type=ls`, {
        headers: authHeaders,
      })
    ).json()) as { data: { approved: boolean } };
    expect(approvalCheck.data.approved).toBe(true);

    const msgsPage = (await (
      await fetch(`${baseUrl}/api/conversations/${conv.id}/messages`, { headers: authHeaders })
    ).json()) as {
      data: { items: Array<{ type: string; content: { content?: string; update?: { tool_call_id?: string; session_update?: string } } }> };
    };
    const types = msgsPage.data.items.map((m) => m.type);
    expect(types).toContain('text');
    expect(types).toContain('thinking');
    expect(types).toContain('acp_tool_call');
    const toolRow = msgsPage.data.items.find((m) => m.type === 'acp_tool_call');
    expect(toolRow?.content.update?.tool_call_id).toBe('tc-1');
    expect(toolRow?.content.update?.session_update).toBe('tool_call_update');
    const finalReply = msgsPage.data.items.findLast((m) => m.type === 'text');
    expect(finalReply?.content.content).toContain('Selesai dengan izin: allow_always');

    const usageRes = (await (
      await fetch(`${baseUrl}/api/conversations/${conv.id}/usage`, { headers: authHeaders })
    ).json()) as { data: { used: number; size: number } };
    expect(usageRes.data.used).toBe(1234);

    const searchRes = (await (
      await fetch(`${baseUrl}/api/messages/search?keyword=allow_always`, { headers: authHeaders })
    ).json()) as { data: { items: Array<{ preview_text: string }>; total: number } };
    expect(searchRes.data.total).toBe(1);
    expect(searchRes.data.items[0]?.preview_text).toContain('allow_always');

    const forkRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/fork`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    expect(forkRes.status).toBe(201);
  });

  it('menjalankan streaming Sorbit CLI (OpenAI SSE), upload multipart, Projects Explorer & Sidebar arsip', async () => {
    const { port, baseUrl, accessCookie, authHeaders, dir, workspaceDir } = await setupFase3Server();

    // Mock OpenAI SSE server
    const sseServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"Halo "}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"Bos dari Sorbit CLI!"}}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
    await new Promise<void>((resolve) => sseServer.listen(0, '127.0.0.1', () => resolve()));
    const ssePort = (sseServer.address() as { port: number }).port;
    cleanups.push(async () => new Promise<void>((resolve) => sseServer.close(() => resolve())));

    const ws = await connectRawWs(port, accessCookie);
    cleanups.push(async () => ws.close());

    // Daftarkan provider terenkripsi & buat chat Sorbit CLI (aionrs)
    const provRes = await fetch(`${baseUrl}/api/providers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Mock OpenAI',
        platform: 'openai',
        base_url: `http://127.0.0.1:${ssePort}/v1`,
        api_key: 'sk-mock-cli',
        models: ['sorbit-mini'],
      }),
    });
    const prov = ((await provRes.json()) as { data: { id: string } }).data;

    const cliConvRes = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Chat Sorbit CLI',
        type: 'aionrs',
        model: { provider_id: prov.id, model: 'sorbit-mini' },
      }),
    });
    const cliConv = ((await cliConvRes.json()) as { data: { id: string } }).data;

    await fetch(`${baseUrl}/api/conversations/${cliConv.id}/messages`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ content: 'Tes Sorbit CLI' }),
    });
    await ws.waitForEvent((e) => e.name === 'turn.completed' && (e.data as { session_id?: string }).session_id === cliConv.id);

    const cliMsgs = (await (
      await fetch(`${baseUrl}/api/conversations/${cliConv.id}/messages`, { headers: authHeaders })
    ).json()) as { data: { items: Array<{ content: { content?: string } }> } };
    expect(cliMsgs.data.items.at(-1)?.content.content).toBe('Halo Bos dari Sorbit CLI!');

    // Multipart upload ke /api/fs/upload
    const form = new FormData();
    form.append('file', new Blob(['isi lampiran uji'], { type: 'text/plain' }), 'lampiran.txt');
    form.append('conversation_id', cliConv.id);
    const upRes = await fetch(`${baseUrl}/api/fs/upload`, {
      method: 'POST',
      headers: { cookie: accessCookie },
      body: form,
    });
    expect(upRes.status).toBe(200);
    const savedPath = ((await upRes.json()) as { data: string }).data;
    expect(await fs.readFile(savedPath, 'utf8')).toBe('isi lampiran uji');
    await fs.rm(path.dirname(savedPath), { recursive: true, force: true });

    // Projects Explorer: get, attach folder, resolve-ref, duplicate 409, detach 204
    const extraDir = path.join(dir, 'extra-folder');
    await fs.mkdir(extraDir, { recursive: true });
    const projRes = (await (await fetch(`${baseUrl}/api/projects/proj-1`, { headers: authHeaders })).json()) as {
      data: { explorer: { workspace_pe_id: string; entries: unknown[] } };
    };
    expect(projRes.data.explorer.workspace_pe_id).toBe('pe-ws-1');

    const attachRes = await fetch(`${baseUrl}/api/projects/proj-1/folders`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ uri: `file://${extraDir}`, display_name: 'Ekstra' }),
    });
    expect(attachRes.status).toBe(201);
    const attached = ((await attachRes.json()) as { data: { pe_id: string } }).data;

    // Duplicate 409
    expect(
      (
        await fetch(`${baseUrl}/api/projects/proj-1/folders`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ uri: `file://${extraDir}` }),
        })
      ).status
    ).toBe(409);

    // Resolve-ref upgrade local path -> project ref
    const resolveRes = (await (
      await fetch(`${baseUrl}/api/projects/proj-1/resolve-ref`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ file: { kind: 'local', path: path.join(workspaceDir, 'halo.txt') } }),
      })
    ).json()) as { data: { upgraded: boolean; file: { kind: string; pe_id: string; relative_path: string } } };
    expect(resolveRes.data.upgraded).toBe(true);
    expect(resolveRes.data.file.relative_path).toBe('halo.txt');

    // Workspace immutable 403, attached removable 204
    expect((await fetch(`${baseUrl}/api/projects/proj-1/folders/pe-ws-1`, { method: 'DELETE', headers: authHeaders })).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/projects/proj-1/folders/${attached.pe_id}`, { method: 'DELETE', headers: authHeaders })).status).toBe(204);

    // Sidebar + archive/unarchive
    const sb = (await (await fetch(`${baseUrl}/api/sidebar`, { headers: authHeaders })).json()) as {
      data: { groups: Array<{ scope: { type: string }; items: unknown[] }> };
    };
    expect(sb.data.groups.some((g) => g.scope.type === 'chats')).toBe(true);
    expect(
      (await fetch(`${baseUrl}/api/sidebar/conversation/${cliConv.id}/archive`, { method: 'POST', headers: authHeaders })).status
    ).toBe(200);
    const sbArch = (await (await fetch(`${baseUrl}/api/sidebar?archived=true`, { headers: authHeaders })).json()) as {
      data: { groups: Array<{ items: unknown[] }> };
    };
    expect(sbArch.data.groups.flatMap((g) => g.items).length).toBeGreaterThanOrEqual(1);
    expect(
      (await fetch(`${baseUrl}/api/sidebar/conversation/${cliConv.id}/unarchive`, { method: 'POST', headers: authHeaders })).status
    ).toBe(200);
  });
});
