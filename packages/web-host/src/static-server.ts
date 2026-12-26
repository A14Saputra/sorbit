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
import { promisify } from 'node:util';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';
import { createSorbitCoreRouter, type SorbitCoreModule } from '@sorbit/core';
import { bersihkanCacheSesi, CADANGAN_API_PREFIX, layaniCadanganApi, sudahMasuk, sudahMasukHeader } from './cadangan.js';
import { BERKAS_API_PREFIX, layaniBerkasApi } from './berkas.js';
import {
  CRON_OTONOM_API_PREFIX,
  layaniCronOtonomApi,
  mulaiDaemonCronOtonom,
} from './cronAutoApprove.js';
import { INBOX_API_PREFIX, layaniInboxApi } from './inbox.js';
import { CATATAN_API, defaultCatatanVault, layaniCatatanApi } from './memori.js';
import { layaniNotifikasiApi, NOTIFIKASI_API_PREFIX } from './notifikasi.js';
import { layaniOtomatisasiApi, OTOMATISASI_API_PREFIX } from './otomatisasi.js';
import { layaniRollbackApi, ROLLBACK_API_PREFIX } from './rollback.js';
import { layaniStatistikApi, STATISTIK_API_PREFIX } from './statistik.js';
import { layaniTugasApi, TUGAS_API_PREFIX } from './tugas.js';
import { TIM_API_PREFIX, layaniTimApi } from './tim.js';
import { layaniYoutubeApi, YOUTUBE_API_PREFIX } from './youtube.js';

const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);

export type StaticServerOptions = {
  staticDir: string;
  backendPort: number;
  port?: number;
  allowRemote?: boolean;
  dataDir?: string;
  catatanVault?: string;
  perambanPort?: number;
  sorbitCoreModules?: ReadonlySet<SorbitCoreModule>;
  sorbitCoreDbPath?: string;
};

// Cache LRU terkompresi (br/gzip) untuk aset ber-hash (/assets/*).
const MAX_CACHE_ASET = 80;
const cacheAset = new Map<string, Buffer>();
const EKSTENSI_KOMPRES = new Set(['.js', '.mjs', '.css', '.json', '.svg', '.map', '.html', '.txt', '.wasm']);
// Aset statis ringan di luar /assets/ (ikon PWA, wallpaper, font) yang aman di-cache sebentar.
// Selain ekstensi ini (/, /index.html, /sw.js, /manifest.webmanifest, dan rute SPA), wajib no-store
// agar Android WebView & browser tidak pernah menyimpan shell HTML lama.
const EKSTENSI_STATIS_CACHE = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.svg',
  '.woff',
  '.woff2',
  '.ttf',
]);

type EncodingAset = 'br' | 'gzip' | 'identity';

function terimaEncoding(header: string, nama: 'br' | 'gzip'): boolean {
  const re = new RegExp(`(?:^|,)\\s*${nama}(?:\\s*;\\s*q=([0-9.]+))?`, 'i');
  const m = header.match(re);
  if (!m) return false;
  return m[1] === undefined || Number.parseFloat(m[1]) > 0;
}

function pilihEncoding(acceptEncoding: string, dapatKompres: boolean): EncodingAset {
  if (!dapatKompres || !acceptEncoding) return 'identity';
  if (terimaEncoding(acceptEncoding, 'br')) return 'br';
  if (terimaEncoding(acceptEncoding, 'gzip')) return 'gzip';
  return 'identity';
}

function ambilCacheAset(kunci: string): Buffer | undefined {
  const ada = cacheAset.get(kunci);
  if (!ada) return undefined;
  cacheAset.delete(kunci);
  cacheAset.set(kunci, ada);
  return ada;
}

function simpanCacheAset(kunci: string, isi: Buffer): void {
  if (cacheAset.has(kunci)) {
    cacheAset.delete(kunci);
  } else if (cacheAset.size >= MAX_CACHE_ASET) {
    const tertua = cacheAset.keys().next().value;
    if (tertua !== undefined) cacheAset.delete(tertua);
  }
  cacheAset.set(kunci, isi);
}

const TIPE_ASET: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

function tipeAset(berkas: string): string {
  return TIPE_ASET[path.extname(berkas).toLowerCase()] ?? 'application/octet-stream';
}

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

// /peramban/* — sesi Chromium milik Bos (noVNC), untuk halaman yang butuh login.
const PERAMBAN_PREFIX = '/peramban/';
const PERAMBAN_PORT = Number(process.env.PERAMBAN_PORT || 6082);


// Max bytes we peek before forcing a routing decision. An HTTP request-line
// on its own is typically < 100 bytes; a full header block is < 2 KB (we allow
// up to 8 KB when reading Cookie/Authorization for authenticated /peramban WS).
const PEEK_LIMIT_BYTES = 8192;

function ekstrakHeaderMentah(buf: Buffer): { cookie?: string; authorization?: string } {
  const sepIdx = buf.indexOf('\r\n\r\n');
  const kepala = (sepIdx >= 0 ? buf.slice(0, sepIdx) : buf).toString('latin1');
  let cookie: string | undefined;
  let authorization: string | undefined;
  for (const baris of kepala.split('\r\n').slice(1)) {
    const titik = baris.indexOf(':');
    if (titik <= 0) continue;
    const nama = baris.slice(0, titik).trim().toLowerCase();
    const nilai = baris.slice(titik + 1).trim();
    if (nama === 'cookie') cookie = cookie ? `${cookie}; ${nilai}` : nilai;
    else if (nama === 'authorization') authorization = nilai;
  }
  return { cookie, authorization };
}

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
function peekWsRoute(buf: Buffer): 'ws' | 'stt' | 'peramban' | false | null {
  const newlineIdx = buf.indexOf(0x0a); // \n
  if (newlineIdx < 0) return null;
  const firstLine = buf.slice(0, newlineIdx).toString('ascii');
  if (/^GET\s+\/ws(?:\?[^\s]*)?\s+HTTP\/1\.[01]\r?$/.test(firstLine)) return 'ws';
  if (/^GET\s+\/api\/stt\/stream(?:\?[^\s]*)?\s+HTTP\/1\.[01]\r?$/.test(firstLine)) return 'stt';
  if (/^GET\s+\/peramban\/websockify\/?(?:\?[^\s]*)?\s+HTTP\/1\.[01]\r?$/.test(firstLine)) return 'peramban';
  return false;
}

export async function startStaticServer(opts: StaticServerOptions): Promise<StaticServerHandle> {
  const port = opts.port ?? DEFAULT_PORT;
  const perambanPort = opts.perambanPort ?? PERAMBAN_PORT;
  const resolvedDataDir =
    opts.dataDir || process.env.SORBIT_DATA_DIR || process.env.AIONUI_DATA_DIR || path.join(os.homedir(), '.sorbit');
  const sorbitCore = createSorbitCoreRouter({
    dataDir: resolvedDataDir,
    dbPath: opts.sorbitCoreDbPath,
    enabledModules: opts.sorbitCoreModules,
    fallbackBackendPort: opts.backendPort > 0 ? opts.backendPort : undefined,
    dirs: {
      cacheDir: resolvedDataDir,
      workDir: resolvedDataDir,
      logDir: path.join(resolvedDataDir, 'logs'),
    },
  });
  let internalPort = 0;
  const resolveAuthBackendPort = (): number =>
    sorbitCore.enabledModules.has('auth') || opts.backendPort <= 0 ? internalPort : opts.backendPort;
  const cronAutoApproveDaemon = mulaiDaemonCronOtonom({
    backendPort: opts.backendPort > 0 ? opts.backendPort : port,
    dataDir: resolvedDataDir,
  });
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
      if (req.url === '/logout' || req.url.startsWith('/logout?') || req.url.startsWith('/api/auth/logout')) {
        bersihkanCacheSesi();
        sorbitCore.clearAuthCache();
      }
      // Sajikan aset /api/assets/* langsung dari bundel lokal (`api-assets/`) agar 0% bergantung biner lama.
      if ((req.method === 'GET' || req.method === 'HEAD') && req.url.startsWith('/api/assets/')) {
        const cleanRel = decodeURIComponent(req.url.split('?')[0].slice('/api/assets/'.length));
        if (cleanRel === 'logos/brand/aion.svg') {
          try {
            const sorbitIconPath = path.join(opts.staticDir, 'pwa', 'icon-192.png');
            const buf = await fs.readFile(sorbitIconPath);
            res.writeHead(200, {
              'content-type': 'image/png',
              'content-length': String(buf.length),
              'cache-control': 'public, max-age=3600',
            });
            res.end(req.method === 'HEAD' ? undefined : buf);
            return;
          } catch {
            // fallback
          }
        }
        const apiAssetsRoot = path.resolve(opts.staticDir, 'api-assets');
        const assetFile = path.resolve(apiAssetsRoot, cleanRel);
        if (assetFile.startsWith(apiAssetsRoot + path.sep)) {
          try {
            const buf = await fs.readFile(assetFile);
            res.writeHead(200, {
              'content-type': tipeAset(assetFile),
              'content-length': String(buf.length),
              'cache-control': 'public, max-age=86400',
            });
            res.end(req.method === 'HEAD' ? undefined : buf);
            return;
          } catch {
            // Lanjutkan fallback ke backend jika belum ada di disk lokal
          }
        }
      }

      if (req.url.startsWith('/api/') || req.url.startsWith('/api?') || req.url === '/login' || req.url === '/logout') {
        const parsedApiUrl = new URL(req.url, 'http://127.0.0.1');
        if (sorbitCore.shouldHandle(parsedApiUrl)) {
          if (await sorbitCore.handleRequest(req, res, parsedApiUrl)) {
            return;
          }
        }
        forwardToBackend(req, res, opts.backendPort);
        return;
      }

      // /brankas-api/* — layanan Brankas lokal (vault terenkripsi milik Bos), wajib sudah masuk Sorbit.
      const authPort = resolveAuthBackendPort();
      if (req.url.startsWith(BRANKAS_PREFIX)) {
        if (!(await sudahMasuk(req, authPort))) {
          res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' }).end(
            JSON.stringify({ error: 'PERLU_MASUK' })
          );
          return;
        }
        forwardToBackend(req, res, BRANKAS_PORT);
        return;
      }

      // /berkas-api/* — info & unduh berkas hasil kerja agen dengan 1 ketuk (wajib sudah masuk).
      if (req.url.startsWith(BERKAS_API_PREFIX)) {
        await layaniBerkasApi(req, res, new URL(req.url, 'http://127.0.0.1'), authPort);
        return;
      }

      // /rollback-api/* — Undo/kembalikan perubahan berkas 1-ketuk dari giliran agen (wajib sudah masuk).
      if (req.url.startsWith(ROLLBACK_API_PREFIX)) {
        await layaniRollbackApi(req, res, new URL(req.url, 'http://127.0.0.1'), authPort);
        return;
      }

      // /cron-otonom-api/* — status & pengaturan auto-izin otonom khusus tugas terjadwal (wajib sudah masuk).
      if (req.url.startsWith(CRON_OTONOM_API_PREFIX)) {
        await layaniCronOtonomApi(
          req,
          res,
          new URL(req.url, 'http://127.0.0.1'),
          authPort,
          resolvedDataDir,
          cronAutoApproveDaemon.getStats
        );
        return;
      }

      // /statistik-api/* — dasbor token, batas kuota lintas perangkat, & performa agen/cron (wajib sudah masuk).
      if (req.url.startsWith(STATISTIK_API_PREFIX)) {
        await layaniStatistikApi(
          req,
          res,
          new URL(req.url, 'http://127.0.0.1'),
          authPort,
          resolvedDataDir,
          cronAutoApproveDaemon.getStats
        );
        return;
      }

      // /youtube-api/* — analisis & bedah video YouTube resmi via Google Gemini API (wajib sudah masuk).
      if (req.url.startsWith(YOUTUBE_API_PREFIX)) {
        const vaultDir = opts.catatanVault || defaultCatatanVault();
        await layaniYoutubeApi(req, res, new URL(req.url, 'http://127.0.0.1'), authPort, resolvedDataDir, vaultDir);
        return;
      }

      // /notifikasi-api/* — notifikasi proaktif Telegram / Webhook (wajib sudah masuk).
      if (req.url.startsWith(NOTIFIKASI_API_PREFIX)) {
        await layaniNotifikasiApi(req, res, new URL(req.url, 'http://127.0.0.1'), authPort, resolvedDataDir);
        return;
      }

      // /inbox-api/* — ringkasan harian agen (Agent Inbox: proyek freelance + usulan memori, wajib sudah masuk).
      if (req.url.startsWith(INBOX_API_PREFIX)) {
        const vaultDir = opts.catatanVault || defaultCatatanVault();
        await layaniInboxApi(req, res, new URL(req.url, 'http://127.0.0.1'), authPort, vaultDir);
        return;
      }

      // /otomatisasi-api/* — status & tombol jalankan sekarang untuk otomatisasi Sorbit (wajib sudah masuk).
      if (req.url.startsWith(OTOMATISASI_API_PREFIX)) {
        const vaultDir = opts.catatanVault || defaultCatatanVault();
        await layaniOtomatisasiApi(req, res, new URL(req.url, 'http://127.0.0.1'), authPort, {
          vaultDir,
        });
        return;
      }

      // /tugas-api/* — papan tugas & fokus harian Bos yang tersinkron ke memori vault (wajib sudah masuk).
      if (req.url.startsWith(TUGAS_API_PREFIX)) {
        const vaultDir = opts.catatanVault || defaultCatatanVault();
        await layaniTugasApi(req, res, new URL(req.url, 'http://127.0.0.1'), authPort, vaultDir);
        return;
      }

      // /catatan-api/* — daftar, baca, cari, simpan, dan konteks memori vault catatan (wajib sudah masuk).
      if (req.url.startsWith(CATATAN_API)) {
        const vaultDir = opts.catatanVault || defaultCatatanVault();
        await layaniCatatanApi(req, res, new URL(req.url, 'http://127.0.0.1'), authPort, vaultDir);
        return;
      }

      // /cadangan-api/* — cadangkan dan pulihkan data Sorbit (wajib sudah masuk).
      if (req.url.startsWith(CADANGAN_API_PREFIX)) {
        await layaniCadanganApi(req, res, new URL(req.url, 'http://127.0.0.1'), authPort, resolvedDataDir);
        return;
      }

      // /tim-api/* — ganti pemimpin tim (wajib sudah masuk).
      if (req.url.startsWith(TIM_API_PREFIX)) {
        await layaniTimApi(req, res, new URL(req.url, 'http://127.0.0.1'), authPort, resolvedDataDir);
        return;
      }

      // /peramban/* — Chromium milik Bos (noVNC), wajib sudah login Sorbit.
      if (req.url === '/peramban' || req.url.startsWith(PERAMBAN_PREFIX)) {
        if (!(await sudahMasuk(req, authPort))) {
          const accept = String(req.headers.accept ?? '');
          if (accept.includes('text/html')) {
            res.writeHead(302, { location: '/login' }).end();
          } else {
            res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' }).end(
              JSON.stringify({ error: 'PERLU_MASUK' })
            );
          }
          return;
        }
        if (req.url === '/peramban') {
          res.writeHead(302, { location: '/peramban/vnc.html?autoconnect=true&resize=scale&path=peramban/websockify' }).end();
          return;
        }
        forwardToLocalPort(req, res, perambanPort, req.url.slice(PERAMBAN_PREFIX.length - 1));
        return;
      }

      // Aset ber-hash: kompresi asinkron Brotli/gzip + LRU cache + ETag agar muat di HP cepat & hemat kuota.
      if ((req.method === 'GET' || req.method === 'HEAD') && req.url.startsWith('/assets/')) {
        let relatif = '';
        try {
          relatif = decodeURIComponent(req.url.split('?')[0].slice('/assets/'.length));
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'BAD_ASSET_PATH' }));
          return;
        }
        const akar = path.resolve(opts.staticDir);
        const akarAset = path.resolve(akar, 'assets');
        const berkas = path.resolve(akarAset, relatif);
        if (berkas.startsWith(akarAset + path.sep)) {
          try {
            const st = await fs.stat(berkas);
            if (!st.isFile()) throw new Error('NOT_FILE');
            const ekstensi = path.extname(berkas).toLowerCase();
            const dapatKompres = EKSTENSI_KOMPRES.has(ekstensi) && st.size >= 512;
            const encoding = pilihEncoding(String(req.headers['accept-encoding'] ?? ''), dapatKompres);
            const etag = `W/"${st.size}-${Math.trunc(st.mtimeMs)}-${encoding}"`;

            const kepalaDasar: Record<string, string | number> = {
              'content-type': tipeAset(berkas),
              'cache-control': 'public, max-age=31536000, immutable',
              etag,
              vary: 'accept-encoding',
            };
            if (encoding !== 'identity') kepalaDasar['content-encoding'] = encoding;

            const ifNoneMatch = String(req.headers['if-none-match'] ?? '');
            if (ifNoneMatch === etag || ifNoneMatch.split(',').some((t) => t.trim() === etag)) {
              res.writeHead(304, kepalaDasar);
              res.end();
              return;
            }

            let badan: Buffer;
            if (encoding === 'identity') {
              badan = await fs.readFile(berkas);
            } else {
              const kunci = `${berkas}:${st.size}:${Math.trunc(st.mtimeMs)}:${encoding}`;
              const tersimpan = ambilCacheAset(kunci);
              if (tersimpan) {
                badan = tersimpan;
              } else {
                const mentah = await fs.readFile(berkas);
                badan =
                  encoding === 'br'
                    ? await brotliAsync(mentah, {
                        params: {
                          [zlibConstants.BROTLI_PARAM_QUALITY]: 6,
                          [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
                        },
                      })
                    : await gzipAsync(mentah, { level: 6 });
                simpanCacheAset(kunci, badan);
              }
            }

            kepalaDasar['content-length'] = badan.length;
            res.writeHead(200, kepalaDasar);
            res.end(req.method === 'HEAD' ? undefined : badan);
            return;
          } catch {
            // Aset ber-hash yang hilang HARUS menjawab 404 murni (bukan index.html 200 text/html),
            // supaya Android WebView / browser langsung mengenali bundel lama sudah usang.
          }
        }
        res.writeHead(404, {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-cache, no-store, must-revalidate',
        });
        res.end(req.method === 'HEAD' ? undefined : 'Asset not found');
        return;
      }

      // Cegah WebView & browser menyimpan cache index.html, sw.js, manifest, dan rute SPA.
      const urlPath = (req.url.split('?')[0] || '/').toLowerCase();
      const ekstensiPath = path.extname(urlPath);
      const adalahShellNoStore =
        urlPath === '/' ||
        urlPath === '/index.html' ||
        urlPath === '/sw.js' ||
        urlPath === '/manifest.webmanifest' ||
        !EKSTENSI_STATIS_CACHE.has(ekstensiPath);
      if (adalahShellNoStore) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }
      // Pemulihan cache ponsel: sekali buka dengan ?reset=1 untuk membuang SW & Cache Storage lama.
      if (new URL(req.url, 'http://localhost').searchParams.get('reset') === '1') {
        res.setHeader('Clear-Site-Data', '"cache", "storage"');
      }

      // static files + SPA fallback
      await serveHandler(req, res, {
        public: opts.staticDir,
        rewrites: [{ source: '**', destination: '/index.html' }],
      });
    } catch {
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
  const boundInternalPort = (http_server.address() as { port: number } | null)?.port;
  if (!boundInternalPort) {
    throw new Error('internal HTTP server failed to bind to a port');
  }
  internalPort = boundInternalPort;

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
      if (decision === 'peramban') {
        // Tunggu sampai blok header lengkap (\r\n\r\n) agar Cookie sesi bisa diverifikasi.
        if (peeked.indexOf('\r\n\r\n') < 0 && peeked.length < PEEK_LIMIT_BYTES) return;
        cleanup();
        client.pause();
        const { cookie, authorization } = ekstrakHeaderMentah(peeked);
        void sudahMasukHeader(cookie, authorization, resolveAuthBackendPort()).then((sah) => {
          if (client.destroyed) return;
          if (!sah) {
            client.end('HTTP/1.1 401 Unauthorized\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nPERLU_MASUK');
            return;
          }
          spliceToTcpEndpoint(client, perambanPort, peeked);
        });
        return;
      }
      if (decision === 'ws' && sorbitCore.shouldHandleWs()) {
        // Tunggu sampai blok header lengkap (\r\n\r\n) agar Sec-WebSocket-Key & Cookie utuh.
        if (peeked.indexOf('\r\n\r\n') < 0 && peeked.length < PEEK_LIMIT_BYTES) return;
        cleanup();
        void sorbitCore.handleRawWsUpgrade(client, peeked);
        return;
      }
      cleanup();
      const target = decision === 'ws' || decision === 'stt' ? opts.backendPort : internalPort;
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
  sorbitCore.setPublicPort(actualPort);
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
        cronAutoApproveDaemon.stop();
        sorbitCore.close();
        http_server.closeAllConnections?.();
        tcp_server.close(() => {
          http_server.close(() => resolve());
        });
      }),
  };
}

export async function stopStaticServer(handle: StaticServerHandle): Promise<void> {
  await handle.stop();
}
