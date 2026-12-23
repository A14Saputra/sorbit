import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { migrateSorbitDatabase } from './migrator.js';
import { ensureCoreFase1Schema, openSorbitDb, resolveActiveDbPath } from './sqlite.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-core-mig-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('SQLite adapter & Sorbit DB Migrator (Fase 0)', () => {
  it('memilih sorbit.db jika ada, fallback ke aionui-backend.db selama masa transisi', async () => {
    const dir = await makeTempDir();
    expect(resolveActiveDbPath(dir)).toBe(path.join(dir, 'sorbit.db'));

    await fs.writeFile(path.join(dir, 'aionui-backend.db'), '');
    expect(resolveActiveDbPath(dir)).toBe(path.join(dir, 'aionui-backend.db'));

    await fs.writeFile(path.join(dir, 'sorbit.db'), '');
    expect(resolveActiveDbPath(dir)).toBe(path.join(dir, 'sorbit.db'));
  });

  it('menjalankan dry-run dan migrasi penuh 100% baris dengan opsi rebrand identitas internal', async () => {
    const dir = await makeTempDir();
    const srcPath = path.join(dir, 'aionui-backend.db');
    const dstPath = path.join(dir, 'sorbit.db');

    const src = openSorbitDb(srcPath);
    ensureCoreFase1Schema(src);
    src.exec(`
      CREATE TABLE agent_metadata (agent_id TEXT PRIMARY KEY, name TEXT, agent_type TEXT, backend TEXT, icon TEXT);
      CREATE TABLE assistant_definitions (id TEXT PRIMARY KEY, assistant_id TEXT, source_ref TEXT, name TEXT);
      CREATE TABLE conversations (id TEXT PRIMARY KEY, type TEXT, name TEXT);
      CREATE TABLE skills (id TEXT PRIMARY KEY, name TEXT, description TEXT);
    `);
    const now = Date.now();
    src
      .prepare(
        "INSERT INTO users (id, user_type, username, password_hash, status, session_generation, created_at, updated_at) VALUES ('system_default_user', 'local', 'admin', '$2b$12$test', 'active', 0, ?, ?)"
      )
      .run(now, now);
    src
      .prepare(
        "INSERT INTO agent_metadata VALUES ('632f31d2', 'Aion CLI', 'aionrs', 'aionrs', '/api/assets/logos/brand/aion.svg')"
      )
      .run();
    src
      .prepare(
        "INSERT INTO assistant_definitions VALUES ('asst-1', 'aionui-assistant', 'aionui-assistant', 'Sorbit Butler')"
      )
      .run();
    src.prepare("INSERT INTO conversations VALUES ('conv-1', 'aionrs', 'Halo')").run();
    src
      .prepare("INSERT INTO skills VALUES ('sk-1', 'cfg', 'Configure Sorbit with bundled aioncore CLI')")
      .run();
    src.close();

    // 1. Dry-run tidak membuat file target
    const dryReport = migrateSorbitDatabase({ sourcePath: srcPath, targetPath: dstPath, dryRun: true });
    expect(dryReport.mode).toBe('dry-run');
    expect(dryReport.allMatched).toBe(true);
    expect(dryReport.totalSourceRows).toBe(5);

    // 2. Migrasi penuh dengan rebrand identitas internal (simulasi cutover Fase 6)
    const migReport = migrateSorbitDatabase({
      sourcePath: srcPath,
      targetPath: dstPath,
      dryRun: false,
      rebrandInternalIds: true,
    });
    expect(migReport.mode).toBe('migrate');
    expect(migReport.allMatched).toBe(true);
    expect(migReport.totalTargetRows).toBe(migReport.totalSourceRows);
    expect(migReport.rebrandedIdentities).toBe(true);

    const dst = openSorbitDb(dstPath, { readonly: true });
    try {
      const agent = dst.prepare("SELECT * FROM agent_metadata WHERE agent_id = '632f31d2'").get<{
        name: string;
        agent_type: string;
        backend: string;
        icon: string;
      }>();
      expect(agent).toEqual({
        agent_id: '632f31d2',
        name: 'Sorbit CLI',
        agent_type: 'sorbit-cli',
        backend: 'sorbit-cli',
        icon: '/pwa/icon-192.png',
      });

      const asst = dst
        .prepare("SELECT assistant_id, source_ref FROM assistant_definitions WHERE id = 'asst-1'")
        .get<{ assistant_id: string; source_ref: string }>();
      expect(asst).toEqual({ assistant_id: 'sorbit-butler', source_ref: 'sorbit-butler' });

      const conv = dst.prepare("SELECT type FROM conversations WHERE id = 'conv-1'").get<{ type: string }>();
      expect(conv?.type).toBe('sorbit-cli');

      const skill = dst.prepare("SELECT description FROM skills WHERE id = 'sk-1'").get<{ description: string }>();
      expect(skill?.description).toBe('Configure Sorbit with bundled Sorbit backend CLI');

      const migRow = dst
        .prepare('SELECT version, name FROM sorbit_migrations WHERE version = 1')
        .get<{ version: number; name: string }>();
      expect(migRow).toEqual({ version: 1, name: 'cutover-sorbit-core-v1' });
    } finally {
      dst.close();
    }
  });
});
