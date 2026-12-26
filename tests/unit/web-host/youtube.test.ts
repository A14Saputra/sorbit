import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  analisisVideoYouTube,
  cekStatusKunciGemini,
  layaniYoutubeApi,
  parseYouTubeUrl,
  simpanHasilKeCatatan,
  simpanKunciGemini,
  YOUTUBE_API_PREFIX,
} from '../../../packages/web-host/src/youtube.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-youtube-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('Layanan Bedah YouTube Resmi via Gemini API (/youtube-api/*)', () => {
  it('memvalidasi & menormalisasi seluruh format URL YouTube serta menolak URL non-YouTube (anti-SSRF)', () => {
    expect(parseYouTubeUrl('https://youtu.be/k-iMXcSt9AM?si=3BnIYK1ZNkevBmbm')).toEqual({
      videoId: 'k-iMXcSt9AM',
      canonicalUrl: 'https://www.youtube.com/watch?v=k-iMXcSt9AM',
    });
    expect(parseYouTubeUrl('https://www.youtube.com/watch?v=k-iMXcSt9AM&t=42s')).toEqual({
      videoId: 'k-iMXcSt9AM',
      canonicalUrl: 'https://www.youtube.com/watch?v=k-iMXcSt9AM',
    });
    expect(parseYouTubeUrl('https://youtube.com/shorts/k-iMXcSt9AM')).toEqual({
      videoId: 'k-iMXcSt9AM',
      canonicalUrl: 'https://www.youtube.com/watch?v=k-iMXcSt9AM',
    });
    expect(parseYouTubeUrl('https://m.youtube.com/live/k-iMXcSt9AM')).toEqual({
      videoId: 'k-iMXcSt9AM',
      canonicalUrl: 'https://www.youtube.com/watch?v=k-iMXcSt9AM',
    });

    // Tolak skema non-http, host lokal/SSRF, dan videoId tidak valid
    expect(parseYouTubeUrl('http://127.0.0.1:8788/watch?v=k-iMXcSt9AM')).toBeNull();
    expect(parseYouTubeUrl('https://evil-youtube.com/watch?v=k-iMXcSt9AM')).toBeNull();
    expect(parseYouTubeUrl('file:///etc/passwd')).toBeNull();
    expect(parseYouTubeUrl('https://youtu.be/short')).toBeNull();
  });

  it('menyimpan kunci terenkripsi sorbit:v1:, memanggil Gemini fileData.fileUri, memakai cache, dan menyimpan ke Catatan', async () => {
    const dataDir = await makeTempDir();
    const vaultDir = await makeTempDir();
    let geminiCalls = 0;

    const mockFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('generativelanguage.googleapis.com/v1beta/models?pageSize=1')) {
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        expect(hdrs['x-goog-api-key']).toBe('AIzaSyTestKeyValid1234567890');
        return new Response(JSON.stringify({ models: [] }), { status: 200 });
      }
      if (url.startsWith('https://www.youtube.com/oembed')) {
        return new Response(
          JSON.stringify({
            title: 'Cara Mendapatkan Model GPT Secara Gratis',
            author_name: 'Alvin Jauhari',
            author_url: 'https://www.youtube.com/@malvinjauhari',
            thumbnail_url: 'https://i.ytimg.com/vi/k-iMXcSt9AM/hqdefault.jpg',
          }),
          { status: 200 }
        );
      }
      if (url.includes(':generateContent')) {
        geminiCalls += 1;
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        expect(hdrs['x-goog-api-key']).toBe('AIzaSyTestKeyValid1234567890');
        expect(url).not.toContain('AIzaSyTestKeyValid1234567890');
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          contents: Array<{ parts: Array<{ fileData?: { fileUri?: string }; text?: string }> }>;
        };
        expect(body.contents[0].parts[0].fileData?.fileUri).toBe('https://www.youtube.com/watch?v=k-iMXcSt9AM');
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: '## Ringkasan\n- [00:15] Penjelasan cara akses model GPT gratis via router.' }],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const savedKeyStatus = await simpanKunciGemini(dataDir, 'AIzaSyTestKeyValid1234567890', mockFetch);
    expect(savedKeyStatus.siap).toBe(true);
    expect(savedKeyStatus.maskedKey).toBe('AIza••••7890');

    const check = cekStatusKunciGemini(dataDir);
    expect(check.status.siap).toBe(true);
    expect(check.plainKey).toBe('AIzaSyTestKeyValid1234567890');

    // Panggilan pertama ke Gemini
    const res1 = await analisisVideoYouTube({
      url: 'https://youtu.be/k-iMXcSt9AM',
      mode: 'tutorial',
      dataDir,
      fetchFn: mockFetch,
    });
    expect(res1.dariCache).toBe(false);
    expect(res1.entry.title).toBe('Cara Mendapatkan Model GPT Secara Gratis');
    expect(res1.entry.hasil).toContain('[00:15]');
    expect(geminiCalls).toBe(1);

    // Panggilan kedua memakai cache (0 panggilan API tambahan)
    const res2 = await analisisVideoYouTube({
      url: 'https://www.youtube.com/watch?v=k-iMXcSt9AM',
      mode: 'tutorial',
      dataDir,
      fetchFn: mockFetch,
    });
    expect(res2.dariCache).toBe(true);
    expect(geminiCalls).toBe(1);

    // Simpan ke vault Catatan
    const savedNote = await simpanHasilKeCatatan(vaultDir, res1.entry);
    expect(savedNote.pathRelatif).toBe('40-Referensi/YouTube - Cara Mendapatkan Model GPT Secara Gratis.md');
    const md = await fs.readFile(path.join(vaultDir, savedNote.pathRelatif), 'utf8');
    expect(md).toContain('#youtube');
    expect(md).toContain('https://www.youtube.com/watch?v=k-iMXcSt9AM');
  });

  it('menolak permintaan HTTP tanpa sesi (401) dan melayani /youtube-api/status saat sudah login (200)', async () => {
    const dataDir = await makeTempDir();
    const vaultDir = await makeTempDir();

    const authStub = http.createServer((req, res) => {
      if (req.url === '/api/auth/user' && req.headers.cookie?.includes('sorbit-session=sah')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ success: true }));
      } else {
        res.writeHead(401).end();
      }
    });
    await new Promise<void>((r) => authStub.listen(0, '127.0.0.1', () => r()));
    const authPort = (authStub.address() as { port: number }).port;

    const apiServer = http.createServer(async (req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      if (parsed.pathname.startsWith(YOUTUBE_API_PREFIX)) {
        await layaniYoutubeApi(req, res, parsed, authPort, dataDir, vaultDir);
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => apiServer.listen(0, '127.0.0.1', () => r()));
    const apiPort = (apiServer.address() as { port: number }).port;

    try {
      const unauth = await fetch(`http://127.0.0.1:${apiPort}/youtube-api/status`);
      expect(unauth.status).toBe(401);

      const auth = await fetch(`http://127.0.0.1:${apiPort}/youtube-api/status`, {
        headers: { cookie: 'sorbit-session=sah' },
      });
      expect(auth.status).toBe(200);
      const body = (await auth.json()) as { ok: boolean; models: unknown[] };
      expect(body.ok).toBe(true);
      expect(body.models.length).toBeGreaterThanOrEqual(2);
    } finally {
      apiServer.close();
      authStub.close();
    }
  });
});
