import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { bersihkanCacheSesi } from './cadangan.js';
import { layaniNotifikasiApi, NOTIFIKASI_API_PREFIX, validasiWebhookUrl } from './notifikasi.js';

describe('notifikasi API (/notifikasi-api/*)', () => {
  let tmpData: string;
  let authServer: http.Server;
  let authPort: number;
  let apiServer: http.Server;
  let apiPort: number;
  const fetchSpy = vi.fn();

  beforeAll(async () => {
    tmpData = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-notif-test-'));

    authServer = http.createServer((req, res) => {
      if (req.url === '/api/auth/user' && req.headers.cookie?.includes('aionui-session=ok')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ success: true }));
        return;
      }
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ success: false }));
    });
    await new Promise<void>((r) => authServer.listen(0, '127.0.0.1', () => r()));
    authPort = (authServer.address() as { port: number }).port;

    apiServer = http.createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname.startsWith(NOTIFIKASI_API_PREFIX)) {
        void layaniNotifikasiApi(req, res, url, authPort, tmpData, fetchSpy as unknown as typeof fetch);
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => apiServer.listen(0, '127.0.0.1', () => r()));
    apiPort = (apiServer.address() as { port: number }).port;
  });

  afterAll(async () => {
    bersihkanCacheSesi();
    await new Promise<void>((r) => apiServer.close(() => r()));
    await new Promise<void>((r) => authServer.close(() => r()));
    await fs.rm(tmpData, { recursive: true, force: true });
  });

  it('menolak webhook non-HTTPS dan jaringan privat (anti-SSRF)', () => {
    expect(validasiWebhookUrl('http://example.com/hook')).toBe(false);
    expect(validasiWebhookUrl('https://127.0.0.1/hook')).toBe(false);
    expect(validasiWebhookUrl('https://192.168.1.5/hook')).toBe(false);
    expect(validasiWebhookUrl('https://hooks.example.com/sorbit')).toBe(true);
  });

  it('menolak akses tanpa login (401)', async () => {
    const res = await fetch(`http://127.0.0.1:${apiPort}/notifikasi-api/status`);
    expect(res.status).toBe(401);
  });

  it('menyimpan token ter-mask dan mengirim tes Telegram', async () => {
    fetchSpy.mockResolvedValue({ ok: true, status: 200 });

    const saveRes = await fetch(`http://127.0.0.1:${apiPort}/notifikasi-api/simpan`, {
      method: 'POST',
      headers: { cookie: 'aionui-session=ok', 'content-type': 'application/json' },
      body: JSON.stringify({
        aktif: true,
        telegramToken: '123456:ABCDEF-SECRET-TOKEN',
        telegramChatId: '987654321',
      }),
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as { adaTelegram: boolean; tokenMask: string };
    expect(saved.adaTelegram).toBe(true);
    expect(saved.tokenMask).not.toContain('SECRET');

    const sendRes = await fetch(`http://127.0.0.1:${apiPort}/notifikasi-api/kirim`, {
      method: 'POST',
      headers: { cookie: 'aionui-session=ok', 'content-type': 'application/json' },
      body: JSON.stringify({ judul: 'Uji Sorbit', pesan: 'Halo Bos', uji: true }),
    });
    expect(sendRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain('https://api.telegram.org/bot123456:ABCDEF-SECRET-TOKEN/sendMessage');
  });

  it('mencatat notifikasi ke antrean APK (/notifikasi-api/antrean) dan memfilter berdasarkan since', async () => {
    const q1 = await fetch(`http://127.0.0.1:${apiPort}/notifikasi-api/kirim`, {
      method: 'POST',
      headers: { cookie: 'aionui-session=ok', 'content-type': 'application/json' },
      body: JSON.stringify({
        judul: 'Briefing Pagi',
        pesan: 'Ringkasan hari ini siap dibaca.',
        rute: '/#/guid',
        hanyaAntrean: true,
      }),
    });
    expect(q1.status).toBe(200);
    const d1 = (await q1.json()) as { ok: boolean; antreanId: number };
    expect(d1.ok).toBe(true);
    expect(d1.antreanId).toBeGreaterThan(0);

    const listAll = await fetch(`http://127.0.0.1:${apiPort}/notifikasi-api/antrean`, {
      headers: { cookie: 'aionui-session=ok' },
    });
    expect(listAll.status).toBe(200);
    const allData = (await listAll.json()) as {
      ok: boolean;
      latestId: number;
      items: Array<{ id: number; judul: string; rute?: string }>;
    };
    expect(allData.ok).toBe(true);
    expect(allData.latestId).toBe(d1.antreanId);
    expect(allData.items.some((it) => it.judul === 'Briefing Pagi' && it.rute === '/#/guid')).toBe(true);

    const listSince = await fetch(`http://127.0.0.1:${apiPort}/notifikasi-api/antrean?since=${d1.antreanId}`, {
      headers: { cookie: 'aionui-session=ok' },
    });
    const sinceData = (await listSince.json()) as { items: unknown[] };
    expect(sinceData.items).toHaveLength(0);
  });
});
