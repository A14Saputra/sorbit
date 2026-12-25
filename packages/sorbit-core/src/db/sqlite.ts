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
  const legacyDb = path.join(dataDir, 'aionui-backend.db');

  // Cegah split-brain saat rollback ke mode transisi parsial:
  // bila SORBIT_STANDALONE tidak aktif tetapi SORBIT_CORE_MODULES parsial (bukan 'all') dan DB lama ada,
  // tetap pakai DB lama agar berbagi sumber kebenaran tunggal.
  const standalone = ['1', 'true', 'yes', 'on'].includes((process.env.SORBIT_STANDALONE ?? '').trim().toLowerCase());
  const rawMods = (process.env.SORBIT_CORE_MODULES ?? '').trim().toLowerCase();
  const isPartialTransition = !standalone && rawMods.length > 0 && rawMods !== 'all' && rawMods !== '*';
  if (isPartialTransition && fs.existsSync(legacyDb)) {
    return legacyDb;
  }

  if (fs.existsSync(sorbitDb)) return sorbitDb;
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

    CREATE TABLE IF NOT EXISTS agent_metadata (
      id TEXT PRIMARY KEY NOT NULL,
      agent_id TEXT NOT NULL,
      user_id TEXT,
      icon TEXT,
      name TEXT NOT NULL,
      name_i18n TEXT,
      description TEXT,
      description_i18n TEXT,
      backend TEXT,
      agent_type TEXT NOT NULL,
      agent_source TEXT NOT NULL,
      agent_source_info TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      command TEXT,
      args TEXT,
      env TEXT,
      native_skills_dirs TEXT,
      behavior_policy TEXT,
      yolo_id TEXT,
      agent_capabilities TEXT,
      auth_methods TEXT,
      config_options TEXT,
      available_modes TEXT,
      available_models TEXT,
      available_commands TEXT,
      sort_order INTEGER NOT NULL DEFAULT 1000,
      last_check_status TEXT,
      last_check_kind TEXT,
      last_check_error_code TEXT,
      last_check_error_message TEXT,
      last_check_guidance TEXT,
      last_check_latency_ms INTEGER,
      last_check_at INTEGER,
      last_success_at INTEGER,
      last_failure_at INTEGER,
      command_override TEXT,
      env_override TEXT,
      skill_delivery TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assistant_definitions (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT,
      assistant_id TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'user',
      owner_type TEXT NOT NULL DEFAULT 'user',
      source_ref TEXT,
      name TEXT NOT NULL,
      name_i18n TEXT NOT NULL DEFAULT '{}',
      description TEXT,
      description_i18n TEXT NOT NULL DEFAULT '{}',
      avatar_type TEXT NOT NULL DEFAULT 'none',
      avatar_value TEXT,
      agent_id TEXT NOT NULL,
      rule_resource_type TEXT NOT NULL DEFAULT 'user_file',
      rule_resource_ref TEXT,
      recommended_prompts TEXT NOT NULL DEFAULT '[]',
      recommended_prompts_i18n TEXT NOT NULL DEFAULT '{}',
      default_model_mode TEXT NOT NULL DEFAULT 'auto',
      default_model_value TEXT,
      default_permission_mode TEXT NOT NULL DEFAULT 'auto',
      default_permission_value TEXT,
      default_thought_level_mode TEXT NOT NULL DEFAULT 'auto',
      default_thought_level_value TEXT,
      default_skills_mode TEXT NOT NULL DEFAULT 'auto',
      default_skill_ids TEXT NOT NULL DEFAULT '[]',
      custom_skill_names TEXT NOT NULL DEFAULT '[]',
      default_disabled_builtin_skill_ids TEXT NOT NULL DEFAULT '[]',
      default_mcps_mode TEXT NOT NULL DEFAULT 'auto',
      default_mcp_ids TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS assistant_overlays (
      user_id TEXT NOT NULL DEFAULT 'system_default_user',
      assistant_definition_id TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      agent_id_override TEXT,
      last_used_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, assistant_definition_id)
    );

    CREATE TABLE IF NOT EXISTS assistant_preferences (
      user_id TEXT NOT NULL DEFAULT 'system_default_user',
      assistant_definition_id TEXT NOT NULL,
      last_model_id TEXT,
      last_permission_value TEXT,
      last_thought_level_value TEXT,
      last_skill_ids TEXT NOT NULL DEFAULT '[]',
      last_disabled_builtin_skill_ids TEXT NOT NULL DEFAULT '[]',
      last_mcp_ids TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, assistant_definition_id)
    );

    CREATE TABLE IF NOT EXISTS skills (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT,
      name TEXT NOT NULL,
      description TEXT,
      path TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'user',
      enabled INTEGER NOT NULL DEFAULT 1,
      deleted_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS skill_import_records (
      id TEXT PRIMARY KEY NOT NULL,
      operation_id TEXT NOT NULL,
      source_label TEXT NOT NULL,
      source_path TEXT,
      source_name TEXT NOT NULL,
      skill_id TEXT,
      skill_name TEXT,
      status TEXT NOT NULL,
      error_code TEXT,
      error_path TEXT,
      actual_bytes INTEGER,
      limit_bytes INTEGER,
      line INTEGER,
      column INTEGER,
      created_at INTEGER NOT NULL,
      user_id TEXT NOT NULL DEFAULT 'system_default_user'
    );

    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY NOT NULL,
      platform TEXT NOT NULL,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_key_encrypted TEXT NOT NULL,
      models TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1,
      capabilities TEXT NOT NULL DEFAULT '[]',
      context_limit INTEGER,
      model_protocols TEXT,
      model_enabled TEXT,
      model_health TEXT,
      bedrock_config TEXT,
      is_full_url INTEGER NOT NULL DEFAULT 0,
      model_settings TEXT NOT NULL DEFAULT '{}',
      user_id TEXT NOT NULL DEFAULT 'system_default_user',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      extra TEXT NOT NULL DEFAULT '{}',
      model TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      source TEXT,
      channel_chat_id TEXT,
      pinned INTEGER NOT NULL DEFAULT 0,
      pinned_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      project_id TEXT,
      folder_id TEXT,
      name_source TEXT,
      archived_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY NOT NULL,
      conversation_id TEXT NOT NULL,
      msg_id TEXT,
      type TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '{}',
      position TEXT,
      status TEXT,
      hidden INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      backend_turn_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at);

    CREATE TABLE IF NOT EXISTS acp_session (
      conversation_id TEXT PRIMARY KEY,
      agent_source TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      session_id TEXT,
      session_status TEXT NOT NULL DEFAULT 'idle',
      session_config TEXT NOT NULL DEFAULT '{}',
      last_active_at INTEGER,
      suspended_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS conversation_assistant_snapshots (
      conversation_id TEXT PRIMARY KEY,
      assistant_definition_id TEXT NOT NULL,
      assistant_id TEXT NOT NULL,
      assistant_source TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      rules_content TEXT NOT NULL DEFAULT '',
      default_model_mode TEXT NOT NULL DEFAULT 'auto',
      resolved_model_id TEXT,
      default_permission_mode TEXT NOT NULL DEFAULT 'auto',
      resolved_permission_value TEXT,
      default_skills_mode TEXT NOT NULL DEFAULT 'auto',
      resolved_skill_ids TEXT NOT NULL DEFAULT '[]',
      resolved_disabled_builtin_skill_ids TEXT NOT NULL DEFAULT '[]',
      default_mcps_mode TEXT NOT NULL DEFAULT 'auto',
      resolved_mcp_ids TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      default_thought_level_mode TEXT NOT NULL DEFAULT 'auto',
      resolved_thought_level_value TEXT
    );

    CREATE TABLE IF NOT EXISTS conversation_artifacts (
      id TEXT PRIMARY KEY NOT NULL,
      conversation_id TEXT NOT NULL,
      cron_job_id TEXT,
      kind TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      payload TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_order (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL DEFAULT 'system_default_user',
      scene TEXT NOT NULL,
      item_type TEXT NOT NULL,
      item_id TEXT NOT NULL,
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL DEFAULT 'system_default_user',
      name TEXT NOT NULL,
      workspace TEXT NOT NULL DEFAULT '',
      workspace_mode TEXT NOT NULL DEFAULT 'shared',
      agents TEXT NOT NULL DEFAULT '[]',
      lead_agent_id TEXT,
      session_mode TEXT,
      agents_version TEXT NOT NULL DEFAULT '1.0.0',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      project_id TEXT,
      folder_id TEXT,
      archived_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS mailbox (
      id TEXT PRIMARY KEY NOT NULL,
      team_id TEXT NOT NULL,
      to_agent_id TEXT NOT NULL,
      from_agent_id TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'message',
      content TEXT NOT NULL,
      summary TEXT,
      files TEXT,
      read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mailbox_team_to ON mailbox(team_id, to_agent_id, read);

    CREATE TABLE IF NOT EXISTS team_tasks (
      id TEXT PRIMARY KEY NOT NULL,
      team_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      description TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      owner TEXT,
      blocked_by TEXT NOT NULL DEFAULT '[]',
      blocks TEXT NOT NULL DEFAULT '[]',
      metadata TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_team_tasks_team ON team_tasks(team_id, updated_at);

    CREATE TABLE IF NOT EXISTS cron_jobs (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      schedule_kind TEXT NOT NULL,
      schedule_value TEXT NOT NULL,
      schedule_tz TEXT,
      schedule_description TEXT,
      payload_message TEXT NOT NULL,
      execution_mode TEXT NOT NULL DEFAULT 'existing',
      agent_config TEXT,
      conversation_id TEXT NOT NULL,
      conversation_title TEXT,
      created_by TEXT NOT NULL DEFAULT 'user',
      skill_content TEXT,
      description TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      next_run_at INTEGER,
      last_run_at INTEGER,
      last_status TEXT,
      last_error TEXT,
      run_count INTEGER NOT NULL DEFAULT 0,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      queue_enabled INTEGER NOT NULL DEFAULT 0,
      user_id TEXT NOT NULL DEFAULT 'system_default_user'
    );

    CREATE TABLE IF NOT EXISTS cron_job_runs (
      id TEXT PRIMARY KEY NOT NULL,
      job_id TEXT NOT NULL,
      scheduled_at INTEGER NOT NULL,
      status TEXT NOT NULL,
      owner_id TEXT,
      lease_until INTEGER,
      conversation_id TEXT,
      error TEXT,
      started_at INTEGER,
      finished_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mcp_servers (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL DEFAULT 'system_default_user',
      name TEXT NOT NULL,
      description TEXT,
      enabled INTEGER NOT NULL DEFAULT 0,
      transport_type TEXT NOT NULL,
      transport_config TEXT NOT NULL,
      tools TEXT,
      last_test_status TEXT NOT NULL DEFAULT 'disconnected',
      last_connected INTEGER,
      original_json TEXT,
      builtin INTEGER NOT NULL DEFAULT 0,
      deleted_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}
