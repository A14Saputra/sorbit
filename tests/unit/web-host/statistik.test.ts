import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startStaticServer, type StaticServerHandle } from '../../../packages/web-host/src/static-server.js';
import {
  bacaStatistikStore,
  bangunRingkasanStatistik,
  catatPemakaianServer,
  simpanStatistikStore,
  emptyStatistikStore,
} from '../../../packages/web-host/src/statistik.js';

const execFileAsync = promisify(execFile);

async function buatDbFixture(dataDir: string, nowMs: number): Promise<void> {
  const dbPath = path.join(dataDir, 'aionui-backend.db');
  const script = `
import json, sqlite3, sys
db, now_ms = sys.argv[1], int(sys.argv[2])
con = sqlite3.connect(db)
con.executescript("""
CREATE TABLE agent_metadata (
  agent_id TEXT, name TEXT, enabled INTEGER, sort_order INTEGER,
  last_check_status TEXT, last_check_latency_ms INTEGER, last_success_at INTEGER, last_failure_at INTEGER
);
CREATE TABLE conversations (id TEXT, name TEXT, extra TEXT, updated_at INTEGER);
CREATE TABLE messages (conversation_id TEXT, type TEXT, created_at INTEGER);
CREATE TABLE cron_jobs (
  id TEXT, name TEXT, enabled INTEGER, schedule_description TEXT,
  last_status TEXT, last_error TEXT, run_count INTEGER, last_run_at INTEGER, next_run_at INTEGER, updated_at INTEGER
);
CREATE TABLE cron_job_runs (job_id TEXT, status TEXT, started_at INTEGER, finished_at INTEGER);
""")
con.execute("INSERT INTO agent_metadata VALUES ('ag1','Antigravity (Pro)',1,1,'online',42,?,NULL)", (now_ms,))
con.execute("INSERT INTO agent_metadata VALUES ('ag2','Raka',1,2,'offline',0,NULL,?)", (now_ms - 10000,))
extra_json = json.dumps({"assistant_id": "bare:ag1", "current_model_id": "gemini-4-neon"})
con.execute("INSERT INTO conversations VALUES ('c1','Perbaikan Sorbit',?,?)", (extra_json, now_ms))
con.execute("INSERT INTO messages VALUES ('c1','text',?)", (now_ms - 1000,))
con.execute("INSERT INTO messages VALUES ('c1','acp_tool_call',?)", (now_ms - 500,))
con.execute("INSERT INTO messages VALUES ('c1','acp_tool_call',?)", (now_ms - 400,))
con.execute("INSERT INTO cron_jobs VALUES ('j1','Pindai Freelance',1,'Tiap 08:00 WIB','ok','',3,?,?,?)", (now_ms - 3600000, now_ms + 3600000, now_ms))
con.execute("INSERT INTO cron_job_runs VALUES ('j1','ok',?,?)", (now_ms - 3605000, now_ms - 3600000))
con.execute("INSERT INTO cron_job_runs VALUES ('j1','error',?,?)", (now_ms - 90000000, now_ms - 89990000))
con.commit()
con.close()
`;
  await execFileAsync('python3', ['-c', script, dbPath, String(nowMs)]);
}

describe('statistik.ts & /statistik-api/*', () => {
  let dataDir = '';
  let staticDir = '';
  let handle: StaticServerHandle | null = null;
  let stopBackend: (() => Promise<void>) | null = null;

  beforeEach(async () => {
    dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-stat-data-'));
    staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-stat-static-'));
    await fs.writeFile(path.join(staticDir, 'index.html'), '<!doctype html><title>sorbit</title>');
  });

  afterEach(async () => {
    if (handle) {
      await handle.stop();
      handle = null;
    }
    if (stopBackend) {
      await stopBackend();
      stopBackend = null;
    }
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(staticDir, { recursive: true, force: true });
  });

  it('mencatat delta token, mencegah duplikasi dedupKey, dan memicu peringatan kuota tepat 1x per periode', async () => {
    const now = Date.now();
    const initial = emptyStatistikStore();
    initial.batas.dailyTokens = 1000;
    initial.batas.notifAktif = true;
    await simpanStatistikStore(dataDir, initial);

    const r1 = await catatPemakaianServer(
      dataDir,
      {
        conversationId: 'c1',
        name: 'Chat Utama',
        agentName: 'Antigravity (Pro)',
        modelId: 'gemini-4-neon',
        input: 700,
        output: 500,
        cost: 0.12,
        currency: 'USD',
        dedupKey: 'k-1',
      },
      now,
      { kirimNotif: false }
    );
    expect(r1.recorded).toBe(true);
    expect(r1.alerts).toHaveLength(1);
    expect(r1.alerts[0]).toContain('Token hari ini');

    // Frame duplikat dengan dedupKey sama tidak dihitung dua kali
    const rDup = await catatPemakaianServer(
      dataDir,
      {
        conversationId: 'c1',
        input: 700,
        output: 500,
        dedupKey: 'k-1',
      },
      now,
      { kirimNotif: false }
    );
    expect(rDup.recorded).toBe(false);

    // Frame baru di hari sama tetap tercatat, tapi peringatan tidak spam kedua kalinya
    const r2 = await catatPemakaianServer(
      dataDir,
      {
        conversationId: 'c1',
        input: 200,
        output: 100,
        dedupKey: 'k-2',
      },
      now,
      { kirimNotif: false }
    );
    expect(r2.recorded).toBe(true);
    expect(r2.alerts).toHaveLength(0);

    const store = await bacaStatistikStore(dataDir);
    expect(store.convs.c1.total.tokens).toBe(1500);
    expect(store.models['gemini-4-neon'].tokens).toBe(1200);
  });

  it('menggabungkan statistik DB read-only (agen, cron, pesan/alat) + token terukur & mewajibkan login HTTP', async () => {
    const now = Date.now();
    await buatDbFixture(dataDir, now);
    await catatPemakaianServer(
      dataDir,
      {
        conversationId: 'c1',
        name: 'Perbaikan Sorbit',
        agentName: 'Antigravity (Pro)',
        modelId: 'gemini-4-neon',
        input: 4000,
        output: 1000,
        cost: 0.25,
        dedupKey: 'f-1',
      },
      now,
      { kirimNotif: false }
    );

    const ringkas = await bangunRingkasanStatistik(
      dataDir,
      14,
      { totalAutoApproved: 7, recentApprovals: [] },
      now
    );
    expect(ringkas.ok).toBe(true);
    expect(ringkas.token.hariIni.tokens).toBe(5000);
    expect(ringkas.aktivitas7Hari.pesan).toBe(1);
    expect(ringkas.aktivitas7Hari.langkahAlat).toBe(2);
    expect(ringkas.agen.online).toBe(1);
    expect(ringkas.agen.total).toBe(2);
    expect(ringkas.cron.totalAutoIzin).toBe(7);
    expect(ringkas.cron.tingkatSuksesPersen).toBe(50);
    expect(ringkas.topPercakapan[0].id).toBe('c1');
    expect(ringkas.topPercakapan[0].tokens).toBe(5000);

    // Uji HTTP /statistik-api/* lewat static-server
    const backend = http.createServer((req, res) => {
      if (req.url === '/api/auth/user') {
        const ok = req.headers.cookie?.includes('aionui-session=sah');
        res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
        res.end(JSON.stringify(ok ? { user: 'bos' } : { error: 'unauth' }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => backend.listen(0, '127.0.0.1', () => r()));
    stopBackend = () => new Promise<void>((r) => backend.close(() => r()));
    const port = (backend.address() as AddressInfo).port;

    handle = await startStaticServer({ staticDir, backendPort: port, port: 0, dataDir });

    // Tanpa sesi → 401
    const rNoAuth = await fetch(`${handle.localUrl}/statistik-api/ringkasan`);
    expect(rNoAuth.status).toBe(401);

    // Dengan sesi sah → 200 & atur batas tersimpan
    const rBatas = await fetch(`${handle.localUrl}/statistik-api/batas`, {
      method: 'POST',
      headers: { cookie: 'aionui-session=sah', 'content-type': 'application/json' },
      body: JSON.stringify({ dailyTokens: 250000, monthlyTokens: 2000000, notifAktif: true }),
    });
    expect(rBatas.status).toBe(200);

    const rOk = await fetch(`${handle.localUrl}/statistik-api/ringkasan?hari=7`, {
      headers: { cookie: 'aionui-session=sah' },
    });
    expect(rOk.status).toBe(200);
    const body = (await rOk.json()) as { hari: number; token: { batas: { dailyTokens: number } } };
    expect(body.hari).toBe(7);
    expect(body.token.batas.dailyTokens).toBe(250000);
  });
});
