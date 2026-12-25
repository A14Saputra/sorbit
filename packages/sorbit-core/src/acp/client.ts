/**
 * Klien JSON-RPC 2.0 ACP (Agent Client Protocol) berbasis stdio (`@sorbit/core` Fase 3).
 *
 * Menjalankan biner agen CLI (`agy acp`, `hermes acp`, atau agen kustom), berbicara lewat
 * NDJSON stdin/stdout, menangani respons request keluar, notifikasi `session/update`,
 * serta permintaan balik dari agen seperti `session/request_permission` dan `fs/*`.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export type JsonRpcNotificationHandler = (method: string, params: Record<string, unknown>) => void;
export type JsonRpcRequestHandler = (method: string, params: Record<string, unknown>) => Promise<unknown>;

type PendingRpc = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type AcpSpawnOptions = {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  onNotification?: JsonRpcNotificationHandler;
  onServerRequest?: JsonRpcRequestHandler;
  onExit?: (code: number | null, signal: NodeJS.Signals | null, stderrTail: string) => void;
};

export class AcpProcessClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, PendingRpc>();
  private nextId = 1;
  private stdoutBuf = '';
  private stderrLines: string[] = [];
  private exited = false;

  constructor(private readonly opts: AcpSpawnOptions) {
    const mergedEnv: NodeJS.ProcessEnv = Object.assign({}, process.env, opts.env ?? {});
    this.child = spawn(opts.command, opts.args, {
      cwd: opts.cwd,
      env: mergedEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => {
      this.stdoutBuf += chunk;
      let nl = this.stdoutBuf.indexOf('\n');
      while (nl >= 0) {
        const line = this.stdoutBuf.slice(0, nl).trim();
        this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
        if (line.length > 0) {
          this.handleLine(line);
        }
        nl = this.stdoutBuf.indexOf('\n');
      }
    });

    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk: string) => {
      const lines = chunk.split(/\r?\n/).filter(Boolean);
      this.stderrLines.push(...lines);
      if (this.stderrLines.length > 40) {
        this.stderrLines = this.stderrLines.slice(-40);
      }
    });

    this.child.on('error', (err) => {
      this.failAllPending(new Error(`Gagal menjalankan agen ACP (${opts.command}): ${err.message}`));
    });

    this.child.on('exit', (code, signal) => {
      this.exited = true;
      const tail = this.stderrLines.slice(-10).join('\n');
      this.failAllPending(new Error(`Proses agen ACP berhenti (code=${code ?? 'null'}, signal=${signal ?? 'null'})`));
      opts.onExit?.(code, signal, tail);
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get isAlive(): boolean {
    return !this.exited && this.child.exitCode === null && !this.child.killed;
  }

  get stderrTail(): string {
    return this.stderrLines.slice(-15).join('\n');
  }

  private failAllPending(err: Error): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(err);
    }
  }

  private writeJson(payload: Record<string, unknown>): void {
    if (!this.isAlive || this.child.stdin.destroyed) {
      throw new Error('Proses agen ACP sudah tidak aktif');
    }
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private handleLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      const parsed = JSON.parse(line) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      msg = parsed as Record<string, unknown>;
    } catch {
      // Abaikan output non-JSON (mis. banner CLI)
      return;
    }

    const hasId = msg.id !== undefined && msg.id !== null;
    const hasMethod = typeof msg.method === 'string';

    // 1. Respons atas request keluar kita
    if (hasId && !hasMethod) {
      const numId = typeof msg.id === 'number' ? msg.id : Number(msg.id);
      const pending = this.pending.get(numId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(numId);
      if (msg.error && typeof msg.error === 'object') {
        const errObj = msg.error as { code?: number; message?: string };
        pending.reject(new Error(`ACP RPC error (${errObj.code ?? -1}): ${errObj.message ?? 'Unknown error'}`));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    // 2. Request balik dari agen ACP (mis. session/request_permission)
    if (hasId && hasMethod) {
      const reqId = msg.id;
      const method = msg.method as string;
      const params =
        msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)
          ? (msg.params as Record<string, unknown>)
          : {};
      if (!this.opts.onServerRequest) {
        this.safeReplyError(reqId, -32601, `Method not handled: ${method}`);
        return;
      }
      void this.opts
        .onServerRequest(method, params)
        .then((result) => {
          if (this.isAlive) {
            this.writeJson({ jsonrpc: '2.0', id: reqId, result });
          }
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          this.safeReplyError(reqId, -32000, message);
        });
      return;
    }

    // 3. Notifikasi dari agen ACP (mis. session/update)
    if (hasMethod) {
      const method = msg.method as string;
      const params =
        msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)
          ? (msg.params as Record<string, unknown>)
          : {};
      try {
        this.opts.onNotification?.(method, params);
      } catch {
        // Isolasi error notifikasi
      }
    }
  }

  private safeReplyError(id: unknown, code: number, message: string): void {
    try {
      if (this.isAlive) {
        this.writeJson({ jsonrpc: '2.0', id, error: { code, message } });
      }
    } catch {
      // abaikan
    }
  }

  request<T = unknown>(method: string, params: Record<string, unknown>, timeoutMs = 120_000): Promise<T> {
    if (!this.isAlive) {
      return Promise.reject(new Error(`Proses agen ACP tidak berjalan saat memanggil ${method}`));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout menunggu respons ACP untuk ${method} (${timeoutMs}ms)`));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      this.pending.set(id, {
        resolve: resolve as (val: unknown) => void,
        reject,
        timer,
      });

      try {
        this.writeJson({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  notify(method: string, params: Record<string, unknown>): void {
    if (!this.isAlive) return;
    try {
      this.writeJson({ jsonrpc: '2.0', method, params });
    } catch {
      // abaikan
    }
  }

  async kill(): Promise<void> {
    if (this.exited) return;
    this.exited = true;
    this.failAllPending(new Error('Proses agen ACP dihentikan'));
    try {
      this.child.kill('SIGTERM');
    } catch {
      return;
    }
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        try {
          this.child.kill('SIGKILL');
        } catch {
          // sudah mati
        }
        resolve();
      }, 2000);
      if (typeof killTimer.unref === 'function') killTimer.unref();
      this.child.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
    });
  }
}
