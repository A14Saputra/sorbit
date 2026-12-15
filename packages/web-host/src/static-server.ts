/**
 * WebUI static server.
 *
 * Serves out/renderer/ as the SPA and reverse-proxies /api/*, /ws, /api/stt/stream,
 * /login and /logout to aioncore. All auth goes to backend's aionui-auth crate;
 * /login and /logout are aionui-auth's top-level paths, the rest live under
 * /api/auth/*. /ws and /api/stt/stream are WebSocket/stream upgrades spliced at
 * TCP level; /api/stt/stream is the STT streaming endpoint.
 *
 * Two extra loopback services are bridged on the same origin:
 *   /brankas-api/*  → Brankas vault (default 8799), path kept as-is
 *   /catatan-api/*  → markdown vault milik Bos (dibaca/ditulis halaman Catatan)
 *   /peramban/*     → noVNC front-end for Bos' Chromium session (default 6082), prefix stripped
 *
 * Design: Node native http + serve-handler. No Express. No business routes.
 */

import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import net, { type Socket } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import serveHandler from 'serve-handler';
import { CADANGAN_API_PREFIX, layaniCadanganApi } from './cadangan.js';

export type StaticServerOptions = {
  staticDir: string;
  backendPort: number;
  port?: number;
  allowRemote?: boolean;
  dataDir?: string;
};

export type StaticServerHandle = {
  port: number;
  url: string;
  localUrl: string;
  networkUrl?: string;
  lanIP?: string;
  stop: () => Promise<void>;
};

const DEFAULT_PORT = 25808;

// Ranges that are non-internal IPv4 yet never a reachable LAN address, so we
// must never advertise them as the WebUI access URL even when they are the only
// non-loopback interface present:
//   169.254.0.0/16  link-local / APIPA (host got no DHCP lease)
//   198.18.0.0/15   RFC 2544 benchmarking range — handed out by utility tunnels
//                   such as Cloudflare WARP; this is the address that showed up
//                   on a multi-NIC machine instead of the real LAN IP.
const isUnreachableLanRange = (addr: string): boolean => addr.startsWith('169.254.') || /^198\.(18|19)\./.test(addr);

// Rank candidate LAN addresses by how likely they are the network the user
// actually reaches the desktop on. Lower is better. Private (RFC 1918) home /
// office ranges win over anything else; 192.168/16 is the most common LAN, then
// the 172.16/12 block, then 10/8 (frequently carved up by VPNs / corp routing).
const rankLanCandidate = (addr: string): number => {
  if (addr.startsWith('192.168.')) return 0;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) return 1;
  if (addr.startsWith('10.')) return 2;
  return 3;
};

// Pick the best LAN IPv4 to advertise. Pure over the interface map so it can be
// unit-tested against real multi-NIC layouts. Iterating and returning the first
// non-internal hit (the old behavior) picks whatever the OS lists first, which
// on a multi-NIC box can be a VPN / benchmark adapter rather than the LAN.
export function pickLanIP(nets: ReturnType<typeof networkInterfaces>): string | null {
  const candidates: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      if (isUnreachableLanRange(iface.address)) continue;
      candidates.push(iface.address);
    }
  }
  // Stable sort keeps OS interface order among equally-ranked addresses (e.g. a
  // physical NIC listed before a VPN when both are 10/8).
  candidates.sort((a, b) => rankLanCandidate(a) - rankLanCandidate(b));
  return candidates[0] ?? null;
}

function getLanIP(): string | null {
  return pickLanIP(networkInterfaces());
}

function forwardToBackend(req: IncomingMessage, res: ServerResponse, backendPort: number): void {
  forwardToLocalPort(req, res, backendPort);
}

/**
 * Reverse-proxy one request to a loopback HTTP service. `pathOverride` replaces
 * the request path when the public prefix must be stripped (e.g. `/catatan/x`
 * is served by a local service that only knows `/x`).
 */
function forwardToLocalPort(req: IncomingMessage, res: ServerResponse, port: number, pathOverride?: string): void {
  const options: http.RequestOptions = {
    hostname: '127.0.0.1',
    port,
    path: pathOverride ?? req.url,
    method: req.method,
    headers: { ...req.headers, host: `127.0.0.1:${port}` },
  };
  const proxy = http.request(options, (proxyRes) => {
    res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
    proxyRes.pipe(res);
  });
  proxy.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'BACKEND_UNREACHABLE' }));
    } else {
      res.destroy();
    }
  });
  req.pipe(proxy);
}

// Brankas (vault pribadi Bos) berjalan sebagai layanan lokal terpisah. Prefix
// /brankas-api/ diteruskan apa adanya ke layanan itu; tidak menyentuh aioncore.
const BRANKAS_PREFIX = '/brankas-api/';
const BRANKAS_PORT = Number(process.env.BRANKAS_PORT || 8799);

// Vault catatan (berkas .md) dibaca dan ditulis langsung oleh halaman Catatan
// di Sorbit. Tidak ada layanan terpisah: cukup tiga jalur di bawah /catatan-api/.
const CATATAN_API = '/catatan-api/';
const CATATAN_VAULT = process.env.CATATAN_VAULT || path.join(os.homedir(), 'catatan-bos');
const CATATAN_MAX_BYTES = 2 * 1024 * 1024;

/** Ubah jalur relatif dari klien menjadi jalur absolut, atau null bila keluar vault. */
function catatanPath(rel: string): string | null {
  const abs = path.resolve(CATATAN_VAULT, rel);
  return abs === CATATAN_VAULT || abs.startsWith(CATATAN_VAULT + path.sep) ? abs : null;
}

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

function bacaBadan(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const potongan: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > CATATAN_MAX_BYTES) {
        reject(new Error('TERLALU_BESAR'));
        req.destroy();
        return;
      }
      potongan.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(potongan).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * /catatan-api/daftar            → semua berkas .md (jalur relatif + waktu ubah)
 * /catatan-api/isi?path=<rel>    → isi satu berkas
 * /catatan-api/simpan            → { path, isi } menulis satu berkas
 */
async function layaniCatatanApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const aksi = url.pathname.slice(CATATAN_API.length);

  if (aksi === 'daftar' && req.method === 'GET') {
    const hasil: { path: string; diubah: number }[] = [];
    const jelajah = async (rel: string): Promise<void> => {
      const isi = await fs.readdir(path.join(CATATAN_VAULT, rel), { withFileTypes: true });
      for (const e of isi) {
        if (e.name.startsWith('.')) continue;
        const anak = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await jelajah(anak);
        else if (e.name.endsWith('.md')) {
          const st = await fs.stat(path.join(CATATAN_VAULT, anak));
          hasil.push({ path: anak, diubah: st.mtimeMs });
        }
      }
    };
    try {
      await jelajah('');
    } catch {
      kirimJson(res, 500, { error: 'VAULT_TIDAK_TERBACA' });
      return;
    }
    kirimJson(res, 200, hasil.sort((a, b) => b.diubah - a.diubah));
    return;
  }

  if (aksi === 'isi' && req.method === 'GET') {
    const abs = catatanPath(url.searchParams.get('path') || '');
    if (!abs) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }
    try {
      kirimJson(res, 200, { isi: await fs.readFile(abs, 'utf8') });
    } catch {
      kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
    }
    return;
  }

  if (aksi === 'simpan' && req.method === 'POST') {
    const badan = JSON.parse(await bacaBadan(req)) as { path?: string; isi?: string };
    const abs = catatanPath(badan.path || '');
    if (!abs || typeof badan.isi !== 'string' || !abs.endsWith('.md')) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, badan.isi, 'utf8');
    kirimJson(res, 200, { ok: true });
    return;
  }

  kirimJson(res, 404, { error: 'AKSI_TIDAK_DIKENAL' });
}

// /peramban/* — sesi Chromium milik Bos (noVNC), untuk halaman yang butuh login.
const PERAMBAN_PREFIX = '/peramban/';
const PERAMBAN_PORT = Number(process.env.PERAMBAN_PORT || 6082);


// Max bytes we peek before forcing a routing decision. An HTTP request-line
// on its own is typically < 100 bytes; a full header block is < 2 KB. If we
// haven't seen a newline after 4 KB the client is sending something weird —
// hand it to the internal HTTP server and let it return 400.
const PEEK_LIMIT_BYTES = 4096;

/**
 * Splice `client` to a TCP endpoint on `targetPort`. Any bytes already read
 * from `client` during peek are replayed to the upstream as the first write,
 * so the endpoint sees the full HTTP request as-sent.
 */
function spliceToTcpEndpoint(client: Socket, targetPort: number, initialBytes: Buffer): void {
  client.setNoDelay(true);
  client.setKeepAlive(true);
  client.setTimeout(0);
  // The peek phase left `client` in flowing mode (it had a 'data' listener),
  // but that listener is now removed and the real consumer — `client.pipe(upstream)`
  // — is only wired inside the async 'connect' handler below. Pause here so any
  // body bytes arriving in the gap are buffered by the socket instead of being
  // dropped for lack of a consumer; `pipe()` resumes the socket once connected.
  // Without this, large/buffered uploads (e.g. reverse-proxied POST bodies that
  // span multiple TCP segments) lose their tail bytes and the backend hangs
  // forever waiting for the missing Content-Length (issue #4058).
  client.pause();
  const upstream = net.connect({ host: '127.0.0.1', port: targetPort });
  upstream.setNoDelay(true);
  upstream.setKeepAlive(true);
  upstream.once('connect', () => {
    if (initialBytes.length > 0) upstream.write(initialBytes);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  const tearDown = (): void => {
    client.destroy();
    upstream.destroy();
  };
  upstream.on('error', tearDown);
  client.on('error', tearDown);
  upstream.on('close', tearDown);
  client.on('close', tearDown);
}

/**
 * Decide routing from the first chunk of an incoming HTTP connection:
 *  - `true`  → `GET /ws[...] HTTP/1.x` or `GET /api/stt/stream[...] HTTP/1.x` (WebSocket/stream upgrades), splice to backend
 *  - `false` → any other HTTP method / path, hand to internal HTTP server
 *  - `null`  → need more bytes (no CRLF yet)
 *
 * We only check the request-line; `Upgrade: websocket` is not strictly
 * required — the backend will reject a non-upgrade GET on these paths on its own.
 * Keeping the rule simple means we can decide after the first ~50 bytes
 * instead of waiting for the full header block.
 */
function peekWsRoute(buf: Buffer): 'backend' | 'peramban' | false | null {
  const newlineIdx = buf.indexOf(0x0a); // \n
  if (newlineIdx < 0) return null;
  const firstLine = buf.slice(0, newlineIdx).toString('ascii');
  if (/^GET\s+\/(?:ws|api\/stt\/stream)(?:\?[^\s]*)?\s+HTTP\/1\.[01]\r?$/.test(firstLine)) return 'backend';
  if (/^GET\s+\/peramban\/websockify\/?(?:\?[^\s]*)?\s+HTTP\/1\.[01]\r?$/.test(firstLine)) return 'peramban';
  return false;
}

export async function startStaticServer(opts: StaticServerOptions): Promise<StaticServerHandle> {
  const port = opts.port ?? DEFAULT_PORT;
  const allowRemote = opts.allowRemote === true;
  const host = allowRemote ? '0.0.0.0' : '127.0.0.1';

  // The HTTP server listens only on loopback — user traffic hits the outer
  // net.Server first. We route to this server for everything except WS
  // upgrades and STT stream upgrades, which go straight to the backend via a raw TCP splice.
  //
  // Why two listeners instead of using `http.Server`'s native `upgrade` event:
  // bun 1.3's http-compat layer does not faithfully forward writes on the
  // socket delivered to the `upgrade` handler, so the backend's 101 response
  // never reaches the browser (see #2824). Making the outer listener pure
  // TCP avoids touching that code path on both bun and node.
  const http_server: Server = http.createServer(async (req, res) => {
    try {
      if (!req.url || !req.method) {
        res.writeHead(400).end();
        return;
      }

      // /api/* — reverse proxy to backend (includes /api/auth/*).
      // /login and /logout are aionui-auth's top-level auth endpoints: proxy them too
      // so WebUI browser clients reach the backend without a path-rewrite.
      if (req.url.startsWith('/api/') || req.url.startsWith('/api?') || req.url === '/login' || req.url === '/logout') {
        forwardToBackend(req, res, opts.backendPort);
        return;
      }

      // /brankas-api/* — layanan Brankas lokal (vault terenkripsi milik Bos).
      if (req.url.startsWith(BRANKAS_PREFIX)) {
        forwardToBackend(req, res, BRANKAS_PORT);
        return;
      }

      // /catatan-api/* — daftar, baca, dan simpan berkas .md di vault catatan.
      if (req.url.startsWith(CATATAN_API)) {
        await layaniCatatanApi(req, res, new URL(req.url, 'http://127.0.0.1'));
        return;
      }

      // /cadangan-api/* — cadangkan dan pulihkan data Sorbit (wajib sudah masuk).
      if (req.url.startsWith(CADANGAN_API_PREFIX)) {
        const dataDir =
          opts.dataDir || process.env.AIONUI_DATA_DIR || path.join(os.homedir(), '.aionui-web');
        await layaniCadanganApi(req, res, new URL(req.url, 'http://127.0.0.1'), opts.backendPort, dataDir);
        return;
      }

      // /peramban/* — Chromium milik Bos (noVNC). Prefix dipotong seperti /catatan.
      if (req.url === '/peramban') {
        res.writeHead(302, { location: '/peramban/vnc.html?autoconnect=true&resize=scale&path=peramban/websockify' }).end();
        return;
      }
      if (req.url.startsWith(PERAMBAN_PREFIX)) {
        forwardToLocalPort(req, res, PERAMBAN_PORT, req.url.slice(PERAMBAN_PREFIX.length - 1));
        return;
      }

      // static files + SPA fallback
      await serveHandler(req, res, {
        public: opts.staticDir,
        rewrites: [{ source: '**', destination: '/index.html' }],
      });
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'INTERNAL_ERROR' }));
      } else {
        res.destroy();
      }
    }
  });

  // Internal HTTP server — 127.0.0.1 ephemeral port, never visible to the user.
  await new Promise<void>((resolve, reject) => {
    http_server.once('error', reject);
    http_server.listen(0, '127.0.0.1', () => {
      http_server.off('error', reject);
      resolve();
    });
  });
  const internalPort = (http_server.address() as { port: number } | null)?.port;
  if (!internalPort) {
    throw new Error('internal HTTP server failed to bind to a port');
  }

  // User-facing listener: inspect the first line of every TCP connection and
  // route to either the backend (for /ws and /api/stt/stream upgrades) or the internal HTTP
  // server (everything else). Both routes use raw TCP splice — no reliance
  // on http.Server's upgrade event.
  const tcp_server = net.createServer((client: Socket) => {
    let peeked = Buffer.alloc(0);
    let settled = false;
    const cleanup = (): void => {
      if (settled) return;
      settled = true;
      client.removeListener('data', onData);
      client.removeListener('error', onEarlyError);
      client.removeListener('end', onEarlyEnd);
    };
    const onData = (chunk: Buffer): void => {
      peeked = Buffer.concat([peeked, chunk]);
      const decision = peekWsRoute(peeked);
      if (decision === null && peeked.length < PEEK_LIMIT_BYTES) return;
      cleanup();
      const target =
        decision === 'backend'
          ? opts.backendPort
          : decision === 'peramban'
            ? PERAMBAN_PORT
            : internalPort;
      spliceToTcpEndpoint(client, target, peeked);
    };
    const onEarlyError = (): void => {
      cleanup();
      client.destroy();
    };
    const onEarlyEnd = (): void => {
      // Client closed before we saw a request line — nothing to route.
      cleanup();
      client.destroy();
    };
    client.on('data', onData);
    client.on('error', onEarlyError);
    client.on('end', onEarlyEnd);
  });

  await new Promise<void>((resolve, reject) => {
    tcp_server.once('error', reject);
    tcp_server.listen(port, host, () => {
      tcp_server.off('error', reject);
      resolve();
    });
  });

  const actualPort = (tcp_server.address() as { port: number } | null)?.port ?? port;
  const lanIP = allowRemote ? (getLanIP() ?? undefined) : undefined;
  const localUrl = `http://127.0.0.1:${actualPort}`;
  const networkUrl = lanIP ? `http://${lanIP}:${actualPort}` : undefined;

  return {
    port: actualPort,
    url: networkUrl ?? localUrl,
    localUrl,
    networkUrl,
    lanIP,
    stop: () =>
      new Promise<void>((resolve) => {
        tcp_server.close(() => {
          http_server.close(() => resolve());
        });
      }),
  };
}

export async function stopStaticServer(handle: StaticServerHandle): Promise<void> {
  await handle.stop();
}
