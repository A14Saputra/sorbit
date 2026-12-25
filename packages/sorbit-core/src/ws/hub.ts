/**
 * Hub WebSocket RFC 6455 asli tanpa dependensi eksternal (`@sorbit/core` Fase 3).
 *
 * Melayani `/ws`:
 * - Handshake `101 Switching Protocols` dengan validasi cookie sesi `sorbit-session` / fallback.
 * - Jika belum login, mengirim frame `realtime.error` (`REALTIME_AUTH_MISSING`) agar frontend
 *   melakukan silent refresh / redirect login persis seperti kontrak `browser.ts`.
 * - Heartbeat aplikasi `{"name":"ping"}` setiap 25 detik (dibalas `pong` oleh klien).
 * - Broadcast event real-time (`message.stream`, `message.userCreated`, `turn.completed`,
 *   `conversation.listChanged`, `confirmation.remove`, dll.) per `userId` atau ke semua klien.
 */

import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import type { SorbitCoreConfig } from '../types.js';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const HEARTBEAT_MS = 25_000;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;

export type WsClientMessageHandler = (userId: string, name: string, data: unknown) => void;

type WsClient = {
  id: string;
  userId: string;
  socket: Duplex;
  buffer: Buffer;
  closed: boolean;
  lastPongAt: number;
};

export function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function encodeTextFrame(text: string): Buffer {
  return encodeWsFrame(0x1, Buffer.from(text, 'utf8'));
}

function encodeCloseFrame(code = 1000): Buffer {
  const buf = Buffer.alloc(2);
  buf.writeUInt16BE(code, 0);
  return encodeWsFrame(0x8, buf);
}

type DecodedFrame = {
  opcode: number;
  payload: Buffer;
  bytesConsumed: number;
};

export function tryDecodeWsFrame(buf: Buffer): DecodedFrame | null {
  if (buf.length < 2) return null;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let payloadLen = buf[1] & 0x7f;
  let offset = 2;

  if (payloadLen === 126) {
    if (buf.length < 4) return null;
    payloadLen = buf.readUInt16BE(2);
    offset = 4;
  } else if (payloadLen === 127) {
    if (buf.length < 10) return null;
    const bigLen = buf.readBigUInt64BE(2);
    if (bigLen > BigInt(MAX_FRAME_BYTES)) {
      throw new Error('WS_FRAME_TOO_LARGE');
    }
    payloadLen = Number(bigLen);
    offset = 10;
  }

  if (payloadLen > MAX_FRAME_BYTES) {
    throw new Error('WS_FRAME_TOO_LARGE');
  }

  const maskLen = masked ? 4 : 0;
  const totalLen = offset + maskLen + payloadLen;
  if (buf.length < totalLen) return null;

  const payload = Buffer.allocUnsafe(payloadLen);
  if (masked) {
    const maskKey = buf.subarray(offset, offset + 4);
    const dataStart = offset + 4;
    for (let i = 0; i < payloadLen; i++) {
      payload[i] = buf[dataStart + i] ^ maskKey[i & 3];
    }
  } else {
    buf.copy(payload, 0, offset, offset + payloadLen);
  }

  return { opcode, payload, bytesConsumed: totalLen };
}

export class SorbitWsHub {
  private readonly clients = new Set<WsClient>();
  private readonly handlers = new Set<WsClientMessageHandler>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  get connectionCount(): number {
    return this.clients.size;
  }

  onClientMessage(handler: WsClientMessageHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  private ensureHeartbeat(): void {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      const now = Date.now();
      const pingPayload = encodeTextFrame(JSON.stringify({ name: 'ping', data: { timestamp: now } }));
      for (const client of this.clients) {
        if (client.closed || client.socket.destroyed) {
          this.removeClient(client);
          continue;
        }
        try {
          client.socket.write(pingPayload);
        } catch {
          this.removeClient(client);
        }
      }
      if (this.clients.size === 0 && this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
    }, HEARTBEAT_MS);
    if (typeof this.heartbeatTimer.unref === 'function') {
      this.heartbeatTimer.unref();
    }
  }

  private removeClient(client: WsClient): void {
    if (client.closed) return;
    client.closed = true;
    this.clients.delete(client);
    if (!client.socket.destroyed) {
      try {
        client.socket.end();
      } catch {
        client.socket.destroy();
      }
    }
  }

  async handleRawUpgrade(
    socket: Duplex,
    initialBytes: Buffer,
    db: SorbitDb,
    config: SorbitCoreConfig,
    sessions: SorbitSessionManager
  ): Promise<void> {
    const sepIdx = initialBytes.indexOf('\r\n\r\n');
    const headerBlock = (sepIdx >= 0 ? initialBytes.subarray(0, sepIdx) : initialBytes).toString('latin1');
    const head = sepIdx >= 0 ? initialBytes.subarray(sepIdx + 4) : Buffer.alloc(0);
    const lines = headerBlock.split('\r\n');
    const reqLine = lines[0] || 'GET /ws HTTP/1.1';
    const urlPart = reqLine.split(' ')[1] || '/ws';
    const headers: Record<string, string> = {};
    for (const line of lines.slice(1)) {
      const colon = line.indexOf(':');
      if (colon <= 0) continue;
      const key = line.slice(0, colon).trim().toLowerCase();
      const val = line.slice(colon + 1).trim();
      headers[key] = headers[key] ? `${headers[key]}; ${val}` : val;
    }
    const fakeReq = {
      url: urlPart,
      method: 'GET',
      headers,
      socket,
    } as unknown as IncomingMessage;
    await this.handleUpgrade(fakeReq, socket, head, db, config, sessions);
  }

  async handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    db: SorbitDb,
    config: SorbitCoreConfig,
    sessions: SorbitSessionManager
  ): Promise<void> {
    const wsKey = req.headers['sec-websocket-key'];
    if (typeof wsKey !== 'string' || !wsKey.trim()) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\nMissing Sec-WebSocket-Key');
      return;
    }

    const accept = crypto.createHash('sha1').update(`${wsKey.trim()}${WS_GUID}`).digest('base64');
    const handshake = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n');
    socket.write(handshake);

    const authUser = await sessions.authenticateRequest(req, db, config);
    if (!authUser) {
      const errFrame = encodeTextFrame(
        JSON.stringify({
          name: 'realtime.error',
          data: {
            code: 'REALTIME_AUTH_MISSING',
            message: 'Sesi autentikasi WebSocket tidak valid atau kedaluwarsa.',
            recoverable: false,
          },
        })
      );
      try {
        socket.write(errFrame);
        socket.write(encodeCloseFrame(4001));
      } catch {
        // abaikan error penutupan
      }
      socket.end();
      return;
    }

    const client: WsClient = {
      id: crypto.randomUUID(),
      userId: authUser.id,
      socket,
      buffer: head.length > 0 ? Buffer.from(head) : Buffer.alloc(0),
      closed: false,
      lastPongAt: Date.now(),
    };
    this.clients.add(client);
    this.ensureHeartbeat();

    const processBuffer = () => {
      try {
        while (!client.closed) {
          const frame = tryDecodeWsFrame(client.buffer);
          if (!frame) break;
          client.buffer = client.buffer.subarray(frame.bytesConsumed);

          if (frame.opcode === 0x8) {
            // Close frame
            try {
              client.socket.write(encodeCloseFrame(1000));
            } catch {
              // abaikan
            }
            this.removeClient(client);
            return;
          }
          if (frame.opcode === 0x9) {
            // Protocol ping -> balas pong
            client.socket.write(encodeWsFrame(0xa, frame.payload));
            continue;
          }
          if (frame.opcode === 0xa) {
            client.lastPongAt = Date.now();
            continue;
          }
          if (frame.opcode === 0x1) {
            const text = frame.payload.toString('utf8');
            try {
              const parsed = JSON.parse(text) as { name?: unknown; data?: unknown };
              if (typeof parsed.name === 'string') {
                if (parsed.name === 'pong') {
                  client.lastPongAt = Date.now();
                } else if (parsed.name === 'ping') {
                  client.socket.write(encodeTextFrame(JSON.stringify({ name: 'pong', data: { timestamp: Date.now() } })));
                } else {
                  for (const fn of this.handlers) {
                    try {
                      fn(client.userId, parsed.name, parsed.data);
                    } catch {
                      // isolasi handler error
                    }
                  }
                }
              }
            } catch {
              // abaikan JSON tidak valid
            }
          }
        }
      } catch {
        this.removeClient(client);
      }
    };

    socket.on('data', (chunk: Buffer) => {
      if (client.closed) return;
      client.buffer = client.buffer.length > 0 ? Buffer.concat([client.buffer, chunk]) : chunk;
      processBuffer();
    });
    socket.on('close', () => this.removeClient(client));
    socket.on('error', () => this.removeClient(client));

    if (client.buffer.length > 0) {
      processBuffer();
    }
  }

  emitToUser(userId: string, name: string, data: unknown): void {
    if (this.clients.size === 0) return;
    const frame = encodeTextFrame(JSON.stringify({ name, data }));
    for (const client of this.clients) {
      if (client.closed || client.socket.destroyed) {
        this.removeClient(client);
        continue;
      }
      if (client.userId === userId || userId === 'system_default_user' || client.userId === 'system_default_user') {
        try {
          client.socket.write(frame);
        } catch {
          this.removeClient(client);
        }
      }
    }
  }

  emitAll(name: string, data: unknown): void {
    if (this.clients.size === 0) return;
    const frame = encodeTextFrame(JSON.stringify({ name, data }));
    for (const client of this.clients) {
      if (client.closed || client.socket.destroyed) {
        this.removeClient(client);
        continue;
      }
      try {
        client.socket.write(frame);
      } catch {
        this.removeClient(client);
      }
    }
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of Array.from(this.clients)) {
      try {
        client.socket.write(encodeCloseFrame(1001));
      } catch {
        // abaikan
      }
      this.removeClient(client);
    }
  }
}
