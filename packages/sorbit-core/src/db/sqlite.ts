/**
 * Lapisan SQLite dual-runtime untuk `@sorbit/core`:
 * - Di runtime produksi Bun: memakai `bun:sqlite` bawaan (cepat, nol kompilasi).
 * - Di runtime uji Vitest/Node 22+: memakai `node:sqlite` (`DatabaseSync`) bawaan (nol native addon).
 *
 * Selalu mengaktifkan WAL mode dan `busy_timeout = 10000` agar aman bila
 * database dibaca/tulis bersama selama masa transisi Strangler Fig (Fase 1-5).
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export type SqliteParam = string | number | bigint | Uint8Array | null;

export interface SorbitStatement {
  get<T = Record<string, unknown>>(...params: SqliteParam[]): T | undefined;
  all<T = Record<string, unknown>>(...params: SqliteParam[]): T[];
  run(...params: SqliteParam[]): { changes: number; lastInsertRowid: number | bigint };
}

export interface SorbitDb {
  readonly filePath: string;
  readonly readonly: boolean;
  prepare(sql: string): SorbitStatement;
  exec(sql: string): void;
  transaction<T>(fn: () => T): T;
  close(): void;
}

type OpenDbOptions = {
  readonly?: boolean;
  create?: boolean;
};

const nodeRequire = createRequire(import.meta.url);

function isBunRuntime(): boolean {
  return typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined';
}

type RawStatement = {
  get(...params: SqliteParam[]): unknown;
  all(...params: SqliteParam[]): unknown[];
  run(...params: SqliteParam[]): { changes?: number; lastInsertRowid?: number | bigint } | undefined;
};

type RawBunDb = {
  query(sql: string): RawStatement;
  exec(sql: string): void;
  transaction<T>(fn: () => T): () => T;
  close(): void;
};

type RawNodeSqliteDb = {
  prepare(sql: string): RawStatement;
  exec(sql: string): void;
  close(): void;
};

function toPlainRow<T>(row: unknown): T | undefined {
  if (row === null || row === undefined) return undefined;
  if (typeof row === 'object') return Object.assign({}, row) as T;
  return row as T;
}

function wrapBunDb(rawDb: RawBunDb, filePath: string, readonly: boolean): SorbitDb {
  return {
    filePath,
    readonly,
    prepare(sql: string): SorbitStatement {
      const stmt = rawDb.query(sql);
      return {
        get<T = Record<string, unknown>>(...params: SqliteParam[]): T | undefined {
          return toPlainRow<T>(stmt.get(...params));
        },
        all<T = Record<string, unknown>>(...params: SqliteParam[]): T[] {
          return stmt.all(...params).map((r) => toPlainRow<T>(r) as T);
        },
        run(...params: SqliteParam[]): { changes: number; lastInsertRowid: number | bigint } {
          const info = stmt.run(...params);
          return {
            changes: info?.changes ?? 0,
            lastInsertRowid: info?.lastInsertRowid ?? 0,
          };
        },
      };
    },
    exec(sql: string): void {
      rawDb.exec(sql);
    },
    transaction<T>(fn: () => T): T {
      const tx = rawDb.transaction(fn);
      return tx();
    },
    close(): void {
      rawDb.close();
    },
  };
}

function wrapNodeSqliteDb(rawDb: RawNodeSqliteDb, filePath: string, readonly: boolean): SorbitDb {
  return {
    filePath,
    readonly,
    prepare(sql: string): SorbitStatement {
      const stmt = rawDb.prepare(sql);
      return {
        get<T = Record<string, unknown>>(...params: SqliteParam[]): T | undefined {
          return toPlainRow<T>(stmt.get(...params));
        },
        all<T = Record<string, unknown>>(...params: SqliteParam[]): T[] {
          return stmt.all(...params).map((r) => toPlainRow<T>(r) as T);
        },
        run(...params: SqliteParam[]): { changes: number; lastInsertRowid: number | bigint } {
          const info = stmt.run(...params);
          return {
            changes: info?.changes ?? 0,
            lastInsertRowid: info?.lastInsertRowid ?? 0,
          };
        },
      };
    },
    exec(sql: string): void {
      rawDb.exec(sql);
    },
    transaction<T>(fn: () => T): T {
      rawDb.exec('BEGIN IMMEDIATE');
      try {
        const result = fn();
        rawDb.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          rawDb.exec('ROLLBACK');
        } catch {
          // abaikan jika transaksi sudah batal
        }
        throw err;
      }
    },
    close(): void {
      rawDb.close();
    },
  };
}

/**
 * Menentukan path DB aktif:
 * 1. `explicitPath` bila diberikan.
 * 2. `<dataDir>/sorbit.db` bila sudah ada (pasca Cutover Fase 6 atau instalasi baru murni).
 * 3. `<dataDir>/aionui-backend.db` bila ada (masa transisi Fase 0-5 berbagi sumber kebenaran tunggal).
 * 4. Default `<dataDir>/sorbit.db`.
 */
export function resolveActiveDbPath(dataDir: string, explicitPath?: string): string {
  if (explicitPath) return path.resolve(explicitPath);
  const sorbitDb = path.join(dataDir, 'sorbit.db');
  if (fs.existsSync(sorbitDb)) return sorbitDb;
  const legacyDb = path.join(dataDir, 'aionui-backend.db');
  if (fs.existsSync(legacyDb)) return legacyDb;
  return sorbitDb;
}

export function openSorbitDb(filePath: string, opts: OpenDbOptions = {}): SorbitDb {
  const readonly = opts.readonly === true;
  if (!readonly && filePath !== ':memory:') {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  let db: SorbitDb;
  if (isBunRuntime()) {
    const bunSqlite = nodeRequire('bun:sqlite') as { Database: new (p: string, o?: Record<string, unknown>) => RawBunDb };
    const raw = new bunSqlite.Database(filePath, {
      readonly,
      create: opts.create ?? !readonly,
    });
    db = wrapBunDb(raw, filePath, readonly);
  } else {
    const nodeSqlite = nodeRequire('node:sqlite') as {
      DatabaseSync: new (p: string, o?: Record<string, unknown>) => RawNodeSqliteDb;
    };
    const raw = new nodeSqlite.DatabaseSync(filePath, {
      readOnly: readonly,
      open: true,
    });
    db = wrapNodeSqliteDb(raw, filePath, readonly);
  }

  db.exec('PRAGMA busy_timeout = 10000;');
  if (!readonly) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
  }
  return db;
}

/**
 * Memastikan tabel minimal Fase 0+1 tersedia (berguna untuk instalasi baru `sorbit.db`
 * maupun pengujian terisolasi tanpa menyentuh tabel existing pada DB produksi).
 */
export function ensureCoreFase1Schema(db: SorbitDb): void {
  if (db.readonly) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS sorbit_migrations (
      version INTEGER PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY NOT NULL,
      user_type TEXT NOT NULL DEFAULT 'local',
      external_user_id TEXT,
      username TEXT,
      email TEXT,
      password_hash TEXT,
      avatar_path TEXT,
      jwt_secret TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      session_generation INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_login INTEGER,
      adopted_by TEXT,
      adopted_at INTEGER,
      encryption_secret TEXT
    );

    CREATE TABLE IF NOT EXISTS client_preferences (
      user_id TEXT NOT NULL DEFAULT 'system_default_user',
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, key)
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      user_id TEXT PRIMARY KEY NOT NULL,
      language TEXT NOT NULL DEFAULT 'id-ID',
      notification_enabled INTEGER NOT NULL DEFAULT 1,
      cron_notification_enabled INTEGER NOT NULL DEFAULT 0,
      command_queue_enabled INTEGER NOT NULL DEFAULT 0,
      save_upload_to_workspace INTEGER NOT NULL DEFAULT 0,
      cross_session_message_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      user_id TEXT NOT NULL DEFAULT 'system_default_user',
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folder_id TEXT NOT NULL,
      resource_uri TEXT NOT NULL,
      resource_canonical TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_explorer (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pe_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL DEFAULT 'system_default_user',
      folder_id TEXT NOT NULL,
      role TEXT NOT NULL,
      display_name TEXT,
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}
