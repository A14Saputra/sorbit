import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { startStaticServer, type StaticServerHandle } from './static-server.js';

async function mkRendererFixture(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-static-'));
  await fs.writeFile(path.join(dir, 'index.html'), '<!doctype html><title>root</title>');
  await fs.mkdir(path.join(dir, 'assets'));
  await fs.writeFile(path.join(dir, 'assets', 'main.js'), 'console.log("hi")');
  return dir;
}

async function startMockBackend(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<{ port: number; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe('static-server', () => {
  let handle: StaticServerHandle | null = null;
  let stopBackend: (() => Promise<void>) | null = null;
  let staticDir = '';

  beforeEach(async () => {
    staticDir = await mkRendererFixture();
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
    await fs.rm(staticDir, { recursive: true, force: true });
  });

  it('serves static index.html at /', async () => {
    const backend = await startMockBackend((_req, res) => res.end('nope'));
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });
    const r = await fetch(`${handle.localUrl}/`);
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).toContain('<title>root</title>');
  });

  it('SPA fallback: /chat/123 returns index.html', async () => {
    const backend = await startMockBackend((_req, res) => res.end('nope'));
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });
    const r = await fetch(`${handle.localUrl}/chat/123`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('<title>root</title>');
  });

  it('static asset /assets/main.js served', async () => {
    const backend = await startMockBackend((_req, res) => res.end('nope'));
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });
    const r = await fetch(`${handle.localUrl}/assets/main.js`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('hi');
  });

  it('/api/* reverse-proxies to backend', async () => {
    const backend = await startMockBackend((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ path: req.url, method: req.method }));
    });
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });
    const r = await fetch(`${handle.localUrl}/api/anything`);
    expect(r.status).toBe(200);
    const json = (await r.json()) as { path: string };
    expect(json.path).toBe('/api/anything');
  });

  it('/login reverse-proxies to backend (no local handler)', async () => {
    const backend = await startMockBackend((req, res) => {
      if (req.url === '/login' && req.method === 'POST') {
        res.writeHead(200, {
          'content-type': 'application/json',
          'set-cookie': 'aionui-session=backend-token; Path=/; HttpOnly',
        });
        res.end(JSON.stringify({ success: true, proxied: true }));
        return;
      }
      res.writeHead(404).end();
    });
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    const r = await fetch(`${handle.localUrl}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'anything' }),
    });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toMatch(/aionui-session=backend-token/);
    const json = (await r.json()) as { proxied: boolean };
    expect(json.proxied).toBe(true);
  });

  it('/api/auth/user reverse-proxies to backend (no local handler)', async () => {
    const backend = await startMockBackend((req, res) => {
      if (req.url === '/api/auth/user' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ success: true, user: { username: 'from-backend', id: 'from-backend' } }));
        return;
      }
      res.writeHead(404).end();
    });
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    const r = await fetch(`${handle.localUrl}/api/auth/user`);
    expect(r.status).toBe(200);
    const json = (await r.json()) as { user: { username: string } };
    expect(json.user.username).toBe('from-backend');
  });

  it('/logout reverse-proxies to backend (no local handler)', async () => {
    const backend = await startMockBackend((req, res) => {
      if (req.url === '/logout' && req.method === 'POST') {
        res.writeHead(200, {
          'content-type': 'application/json',
          'set-cookie': 'aionui-session=; Path=/; Max-Age=0',
        });
        res.end(JSON.stringify({ success: true, proxied: true }));
        return;
      }
      res.writeHead(404).end();
    });
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    const r = await fetch(`${handle.localUrl}/logout`, { method: 'POST' });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toMatch(/Max-Age=0/);
  });

  it('/api proxy returns 502 when backend unreachable', async () => {
    // allocate a port then free it
    const placeholder = await startMockBackend((_req, res) => res.end());
    const freePort = placeholder.port;
    await placeholder.close();

    handle = await startStaticServer({ staticDir, backendPort: freePort, port: 0 });
    const r = await fetch(`${handle.localUrl}/api/anything`);
    expect(r.status).toBe(502);
  });

  it('/ws WebSocket upgrade is spliced to backend and 101 is relayed', async () => {
    // Mock backend that accepts any WebSocket upgrade and replies with 101.
    // We don't run a real ws protocol — just verify the upgrade response makes
    // it back through the TCP-splice proxy. This is the exact regression path
    // that bun 1.3's http-compat upgrade handler broke.
    const { createHash } = await import('node:crypto');
    const net = await import('node:net');
    const httpMod = await import('node:http');
    const backendServer = httpMod.createServer();
    backendServer.on('upgrade', (req, socket) => {
      const wsKey = (req.headers['sec-websocket-key'] as string) || '';
      const accept = createHash('sha1')
        .update(wsKey + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\n');
      socket.write('Upgrade: websocket\r\n');
      socket.write('Connection: Upgrade\r\n');
      socket.write(`Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
      // Send a single 0-length WS text frame as a liveness marker then close.
      socket.write(Buffer.from([0x81, 0x00]));
      socket.end();
    });
    await new Promise<void>((r) => backendServer.listen(0, '127.0.0.1', () => r()));
    stopBackend = () => new Promise<void>((r) => backendServer.close(() => r()));
    const backendPort = (backendServer.address() as { port: number }).port;

    handle = await startStaticServer({ staticDir, backendPort, port: 0 });

    // Speak raw HTTP/1.1 upgrade over a TCP socket against the public listener.
    const { port: publicPort } = handle;
    const status: string = await new Promise((resolve, reject) => {
      const sock = net.connect({ host: '127.0.0.1', port: publicPort }, () => {
        sock.write(
          'GET /ws HTTP/1.1\r\n' +
            `Host: 127.0.0.1:${publicPort}\r\n` +
            'Upgrade: websocket\r\n' +
            'Connection: Upgrade\r\n' +
            'Sec-WebSocket-Version: 13\r\n' +
            'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
            '\r\n'
        );
      });
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        const headEnd = buf.indexOf('\r\n\r\n');
        if (headEnd >= 0) {
          const firstLine = buf.slice(0, buf.indexOf(0x0a)).toString('ascii');
          sock.destroy();
          resolve(firstLine.trim());
        }
      });
      sock.on('error', reject);
      setTimeout(() => {
        sock.destroy();
        reject(new Error('timeout waiting for 101'));
      }, 3000).unref();
    });
    expect(status).toMatch(/HTTP\/1\.1 101/i);
  });

  it('/api/stt/stream WebSocket upgrade is spliced to backend and 101 is relayed', async () => {
    // Same as /ws test but for STT streaming endpoint.
    const { createHash } = await import('node:crypto');
    const net = await import('node:net');
    const httpMod = await import('node:http');
    const backendServer = httpMod.createServer();
    backendServer.on('upgrade', (req, socket) => {
      const wsKey = (req.headers['sec-websocket-key'] as string) || '';
      const accept = createHash('sha1')
        .update(wsKey + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\n');
      socket.write('Upgrade: websocket\r\n');
      socket.write('Connection: Upgrade\r\n');
      socket.write(`Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
      socket.write(Buffer.from([0x81, 0x00]));
      socket.end();
    });
    await new Promise<void>((r) => backendServer.listen(0, '127.0.0.1', () => r()));
    stopBackend = () => new Promise<void>((r) => backendServer.close(() => r()));
    const backendPort = (backendServer.address() as { port: number }).port;

    handle = await startStaticServer({ staticDir, backendPort, port: 0 });

    const { port: publicPort } = handle;
    const status: string = await new Promise((resolve, reject) => {
      const sock = net.connect({ host: '127.0.0.1', port: publicPort }, () => {
        sock.write(
          'GET /api/stt/stream HTTP/1.1\r\n' +
            `Host: 127.0.0.1:${publicPort}\r\n` +
            'Upgrade: websocket\r\n' +
            'Connection: Upgrade\r\n' +
            'Sec-WebSocket-Version: 13\r\n' +
            'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
            '\r\n'
        );
      });
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        const headEnd = buf.indexOf('\r\n\r\n');
        if (headEnd >= 0) {
          const firstLine = buf.slice(0, buf.indexOf(0x0a)).toString('ascii');
          sock.destroy();
          resolve(firstLine.trim());
        }
      });
      sock.on('error', reject);
      setTimeout(() => {
        sock.destroy();
        reject(new Error('timeout waiting for 101'));
      }, 3000).unref();
    });
    expect(status).toMatch(/HTTP\/1\.1 101/i);
  });

  it('/api/stt/stream with query params is spliced to backend', async () => {
    const { createHash } = await import('node:crypto');
    const net = await import('node:net');
    const httpMod = await import('node:http');
    const backendServer = httpMod.createServer();
    backendServer.on('upgrade', (req, socket) => {
      const wsKey = (req.headers['sec-websocket-key'] as string) || '';
      const accept = createHash('sha1')
        .update(wsKey + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\n');
      socket.write('Upgrade: websocket\r\n');
      socket.write('Connection: Upgrade\r\n');
      socket.write(`Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
      socket.write(Buffer.from([0x81, 0x00]));
      socket.end();
    });
    await new Promise<void>((r) => backendServer.listen(0, '127.0.0.1', () => r()));
    stopBackend = () => new Promise<void>((r) => backendServer.close(() => r()));
    const backendPort = (backendServer.address() as { port: number }).port;

    handle = await startStaticServer({ staticDir, backendPort, port: 0 });

    const { port: publicPort } = handle;
    const status: string = await new Promise((resolve, reject) => {
      const sock = net.connect({ host: '127.0.0.1', port: publicPort }, () => {
        sock.write(
          'GET /api/stt/stream?lang=en&model=default HTTP/1.1\r\n' +
            `Host: 127.0.0.1:${publicPort}\r\n` +
            'Upgrade: websocket\r\n' +
            'Connection: Upgrade\r\n' +
            'Sec-WebSocket-Version: 13\r\n' +
            'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
            '\r\n'
        );
      });
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        const headEnd = buf.indexOf('\r\n\r\n');
        if (headEnd >= 0) {
          const firstLine = buf.slice(0, buf.indexOf(0x0a)).toString('ascii');
          sock.destroy();
          resolve(firstLine.trim());
        }
      });
      sock.on('error', reject);
      setTimeout(() => {
        sock.destroy();
        reject(new Error('timeout waiting for 101'));
      }, 3000).unref();
    });
    expect(status).toMatch(/HTTP\/1\.1 101/i);
  });

  it('POST body with a large payload is fully forwarded to backend (no byte drop during splice)', async () => {
    // Regression for #4058: WebUI uploads hang forever at 100%. When the routing
    // decision fired on the first chunk, the pre-router removed its 'data'
    // listener but left the socket in flowing mode; body bytes arriving before
    // the async `client.pipe(upstream)` was wired had no consumer and were
    // silently dropped. The backend then waited forever for the missing bytes,
    // so the browser upload sat at 100% and never returned. A body large enough
    // to span multiple TCP segments reproduces the race deterministically.
    const BODY_LEN = 512 * 1024; // 512 KB — spans several TCP segments

    const backend = await startMockBackend((req, res) => {
      let received = 0;
      req.on('data', (chunk: Buffer) => {
        received += chunk.length;
      });
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ received }));
      });
    });
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    const { port: publicPort } = handle;
    const body = Buffer.alloc(BODY_LEN, 0x61); // 512 KB of 'a'

    const received: number = await new Promise((resolve, reject) => {
      const request = http.request(
        {
          host: '127.0.0.1',
          port: publicPort,
          method: 'POST',
          path: '/api/fs/upload',
          headers: {
            'content-type': 'application/octet-stream',
            'content-length': BODY_LEN,
          },
        },
        (res) => {
          let raw = '';
          res.setEncoding('utf8');
          res.on('data', (c) => {
            raw += c;
          });
          res.on('end', () => {
            try {
              resolve((JSON.parse(raw) as { received: number }).received);
            } catch (e) {
              reject(e as Error);
            }
          });
        }
      );
      request.on('error', reject);
      request.setTimeout(5000, () => {
        request.destroy(new Error('timeout: backend never received the full body (bytes dropped in splice)'));
      });
      request.end(body);
    });

    expect(received).toBe(BODY_LEN);
  });

  it('network URL populated only when allowRemote=true', async () => {
    const backend = await startMockBackend((_req, res) => res.end('nope'));
    stopBackend = backend.close;
    const h1 = await startStaticServer({
      staticDir,
      backendPort: backend.port,
      port: 0,
      allowRemote: false,
    });
    expect(h1.networkUrl).toBeUndefined();
    await h1.stop();

    const h2 = await startStaticServer({
      staticDir,
      backendPort: backend.port,
      port: 0,
      allowRemote: true,
    });
    // may still be undefined on CI machines without a LAN interface
    expect(typeof h2.networkUrl === 'string' || h2.networkUrl === undefined).toBe(true);
    await h2.stop();
  });

  it('mewajibkan login pada /peramban HTTP dan WebSocket /peramban/websockify', async () => {
    const net = await import('node:net');
    const backend = await startMockBackend((req, res) => {
      if (req.url === '/api/auth/user') {
        const ok = req.headers.cookie?.includes('aionui-session=sah');
        res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
        res.end(JSON.stringify(ok ? { user: 'bos' } : { error: 'unauthorized' }));
        return;
      }
      res.writeHead(404).end();
    });
    stopBackend = backend.close;

    const perambanMock = await startMockBackend((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(`peramban:${req.url}`);
    });
    const perambanWs = net.createServer((sock) => {
      sock.once('data', () => {
        sock.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
      });
    });
    await new Promise<void>((r) => perambanWs.listen(0, '127.0.0.1', () => r()));
    const wsPort = (perambanWs.address() as AddressInfo).port;

    try {
      handle = await startStaticServer({
        staticDir,
        backendPort: backend.port,
        perambanPort: perambanMock.port,
        port: 0,
      });

      // Tanpa sesi: JSON API → 401, HTML → redirect /login
      const rApiNoAuth = await fetch(`${handle.localUrl}/peramban/vnc.html`, { redirect: 'manual' });
      expect(rApiNoAuth.status).toBe(401);

      const rHtmlNoAuth = await fetch(`${handle.localUrl}/peramban`, {
        headers: { accept: 'text/html' },
        redirect: 'manual',
      });
      expect(rHtmlNoAuth.status).toBe(302);
      expect(rHtmlNoAuth.headers.get('location')).toBe('/login');

      // Dengan sesi sah → diteruskan ke peramban
      const rAuth = await fetch(`${handle.localUrl}/peramban/vnc.html`, {
        headers: { cookie: 'aionui-session=sah' },
      });
      expect(rAuth.status).toBe(200);
      expect(await rAuth.text()).toBe('peramban:/vnc.html');

      await handle.stop();
      handle = await startStaticServer({
        staticDir,
        backendPort: backend.port,
        perambanPort: wsPort,
        port: 0,
      });

      // Uji raw TCP WebSocket upgrade /peramban/websockify tanpa cookie → 401
      const kirimWs = (cookieLine: string) =>
        new Promise<string>((resolve, reject) => {
          const s = net.connect({ host: '127.0.0.1', port: handle!.port });
          let out = '';
          s.on('connect', () => {
            s.write(
              `GET /peramban/websockify HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n${cookieLine}\r\n`
            );
          });
          s.on('data', (c) => {
            out += c.toString('utf8');
            if (out.includes('\r\n\r\n')) {
              s.destroy();
              resolve(out);
            }
          });
          s.on('end', () => resolve(out));
          s.on('error', reject);
        });

      const wsNoAuth = await kirimWs('');
      expect(wsNoAuth).toContain('HTTP/1.1 401');

      const wsWithAuth = await kirimWs('Cookie: aionui-session=sah\r\n');
      expect(wsWithAuth).toContain('HTTP/1.1 101');
    } finally {
      await perambanMock.close();
      await new Promise<void>((r) => perambanWs.close(() => r()));
    }
  });

  it('menyatukan dan men-cache cek sesi /peramban agar tidak memicu 429 dan dibersihkan saat logout', async () => {
    let authCalls = 0;
    let sesiAktif = true;
    const backend = await startMockBackend((req, res) => {
      if (req.url === '/api/auth/user') {
        authCalls += 1;
        const ok = sesiAktif && req.headers.cookie?.includes('aionui-session=burst');
        setTimeout(() => {
          res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
          res.end(ok ? '{"user":"bos"}' : '{"error":"unauth"}');
        }, 15);
        return;
      }
      if (req.url === '/logout') {
        sesiAktif = false;
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
        return;
      }
      res.writeHead(404).end();
    });
    stopBackend = backend.close;

    const perambanMock = await startMockBackend((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' }).end(`ok:${req.url}`);
    });

    try {
      handle = await startStaticServer({
        staticDir,
        backendPort: backend.port,
        perambanPort: perambanMock.port,
        port: 0,
      });

      // 25 permintaan paralel dengan sesi yang sama harus hanya memanggil /api/auth/user sekali
      const hasil = await Promise.all(
        Array.from({ length: 25 }, (_, i) =>
          fetch(`${handle!.localUrl}/peramban/asset-${i}.js`, {
            headers: { cookie: 'aionui-session=burst' },
          })
        )
      );
      expect(hasil.every((r) => r.status === 200)).toBe(true);
      expect(authCalls).toBe(1);

      // Permintaan susulan masih memakai cache
      const rLanjut = await fetch(`${handle.localUrl}/peramban/lanjut.js`, {
        headers: { cookie: 'aionui-session=burst' },
      });
      expect(rLanjut.status).toBe(200);
      expect(authCalls).toBe(1);

      // Setelah /logout, cache langsung dibersihkan dan sesi lama ditolak
      const rOut = await fetch(`${handle.localUrl}/logout`, { method: 'POST' });
      expect(rOut.status).toBe(200);
      const rPascaOut = await fetch(`${handle.localUrl}/peramban/pasca.js`, {
        headers: { cookie: 'aionui-session=burst' },
      });
      expect(rPascaOut.status).toBe(401);
      expect(authCalls).toBe(2);
    } finally {
      await perambanMock.close();
    }
  });

  it('menyajikan aset JS dengan Brotli/gzip async, ETag 304, dan melewati kompresi PNG', async () => {
    const zlib = await import('node:zlib');
    const besarJs = `const pesan = "${'sorbit-cepat-di-hp-'.repeat(200)}"; console.log(pesan);`;
    await fs.writeFile(path.join(staticDir, 'assets', 'bundle-besar.js'), besarJs);
    await fs.writeFile(path.join(staticDir, 'assets', 'ikon.png'), Buffer.alloc(1024, 0x89));

    const backend = await startMockBackend((_req, res) => res.end('ok'));
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    const reqMentah = (urlPath: string, headers: Record<string, string>) =>
      new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
        const req = http.request(
          { hostname: '127.0.0.1', port: handle!.port, path: urlPath, method: 'GET', headers },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
          }
        );
        req.on('error', reject);
        req.end();
      });

    const rBr = await reqMentah('/assets/bundle-besar.js', { 'accept-encoding': 'br, gzip' });
    expect(rBr.status).toBe(200);
    expect(rBr.headers['content-encoding']).toBe('br');
    expect(rBr.body.length).toBeLessThan(besarJs.length);
    expect(zlib.brotliDecompressSync(rBr.body).toString('utf8')).toBe(besarJs);
    expect(typeof rBr.headers.etag).toBe('string');

    const r304 = await reqMentah('/assets/bundle-besar.js', {
      'accept-encoding': 'br, gzip',
      'if-none-match': String(rBr.headers.etag),
    });
    expect(r304.status).toBe(304);
    expect(r304.body.length).toBe(0);

    const rGz = await reqMentah('/assets/bundle-besar.js', { 'accept-encoding': 'gzip' });
    expect(rGz.status).toBe(200);
    expect(rGz.headers['content-encoding']).toBe('gzip');
    expect(zlib.gunzipSync(rGz.body).toString('utf8')).toBe(besarJs);

    const rPng = await reqMentah('/assets/ikon.png', { 'accept-encoding': 'br, gzip' });
    expect(rPng.status).toBe(200);
    expect(rPng.headers['content-encoding']).toBeUndefined();
    expect(rPng.body.length).toBe(1024);
  });

  it('menolak /brankas-api/* tanpa sesi login (401)', async () => {
    const backend = await startMockBackend((req, res) => {
      if (req.url === '/api/auth/user') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ success: false }));
        return;
      }
      res.end('ok');
    });
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    const r = await fetch(`${handle.localUrl}/brankas-api/status`);
    expect(r.status).toBe(401);
  });

  it('mengembalikan 404 murni untuk /assets/* hilang dan memasang no-store pada index.html, sw.js, manifest, serta rute SPA', async () => {
    await fs.writeFile(path.join(staticDir, 'sw.js'), 'self.addEventListener("fetch", () => {});');
    await fs.writeFile(path.join(staticDir, 'manifest.webmanifest'), '{"name":"Sorbit"}');
    await fs.mkdir(path.join(staticDir, 'pwa'), { recursive: true });
    await fs.writeFile(path.join(staticDir, 'pwa', 'icon-192.png'), Buffer.alloc(64, 0x89));

    const backend = await startMockBackend((_req, res) => res.end('ok'));
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    // Aset ber-hash yang sudah dihapus setelah build baru WAJIB 404 (bukan 200 text/html!)
    const rMissing = await fetch(`${handle.localUrl}/assets/index-LAMA9999.js`);
    expect(rMissing.status).toBe(404);
    expect(rMissing.headers.get('content-type') || '').not.toContain('text/html');
    expect(rMissing.headers.get('cache-control')).toContain('no-store');

    // Path traversal mentah di /assets/ (via http.request agar tidak dinormalisasi oleh WHATWG URL) juga ditolak 404
    const travStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { hostname: '127.0.0.1', port: handle!.port, path: '/assets/%2e%2e/index.html', method: 'GET' },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.end();
    });
    expect(travStatus).toBe(404);

    // Shell SPA (/, /index.html, /sw.js, /manifest.webmanifest, /chat/abc) wajib no-store
    const shellResponses = await Promise.all(
      ['/', '/index.html', '/sw.js', '/manifest.webmanifest', '/chat/abc'].map((p) => fetch(`${handle!.localUrl}${p}`))
    );
    for (const res of shellResponses) {
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate');
    }

    // Ikon statis tetap disajikan normal (200) tanpa header no-store
    const rIcon = await fetch(`${handle.localUrl}/pwa/icon-192.png`);
    expect(rIcon.status).toBe(200);
    expect(rIcon.headers.get('cache-control') || '').not.toContain('no-store');
  });
});
