/**
 * Migrator & Verifikator Integritas Database Sorbit (`aionui-backend.db` -> `sorbit.db`).
 *
 * Fitur:
 * - Mode `dryRun: true` (Fase 0): mengaudit seluruh tabel & jumlah baris sumber tanpa menulis apa pun.
 * - Mode `dryRun: false` (uji migrasi / Cutover Fase 6): menyalin atomik ke file target sementara,
 *   mencatat metadata `sorbit_migrations`, opsional menormalkan identitas merek (`aionrs` -> `sorbit-cli`,
 *   `aionui-assistant` -> `sorbit-butler`, `Aion CLI` -> `Sorbit CLI`), lalu memverifikasi kecocokan
 *   jumlah baris 100% di setiap tabel sebelum rename atomik ke `targetPath`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { openSorbitDb, type SorbitDb } from './sqlite.js';

export type TableAuditRow = {
  table: string;
  sourceRows: number;
  targetRows?: number;
  matched: boolean;
};

export type MigrationReport = {
  mode: 'dry-run' | 'migrate';
  sourcePath: string;
  targetPath: string;
  tableCount: number;
  totalSourceRows: number;
  totalTargetRows: number;
  allMatched: boolean;
  rebrandedIdentities: boolean;
  tables: TableAuditRow[];
  verifiedAt: number;
};

export type MigrateDbOptions = {
  sourcePath: string;
  targetPath: string;
  dryRun?: boolean;
  /** Hanya diaktifkan saat cutover penuh Fase 6 (ketika biner lama tidak lagi mengakses DB). */
  rebrandInternalIds?: boolean;
  overwrite?: boolean;
};

function listUserTables(db: SorbitDb): string[] {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC"
    )
    .all<{ name: string }>();
  return rows.map((r) => r.name);
}

function countTableRows(db: SorbitDb, table: string): number {
  const safeName = table.replace(/"/g, '""');
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM "${safeName}"`).get<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

function applyCutoverIdentityRebrand(db: SorbitDb): void {
  const tables = new Set(listUserTables(db));
  db.transaction(() => {
    if (tables.has('agent_metadata')) {
      db.prepare("UPDATE agent_metadata SET name = 'Sorbit CLI' WHERE lower(trim(name)) = 'aion cli'").run();
      db.prepare("UPDATE agent_metadata SET agent_type = 'sorbit-cli' WHERE agent_type = 'aionrs'").run();
      db.prepare("UPDATE agent_metadata SET backend = 'sorbit-cli' WHERE backend = 'aionrs'").run();
      db.prepare(
        "UPDATE agent_metadata SET icon = '/pwa/icon-192.png' WHERE icon LIKE '%/logos/brand/aion.svg%'"
      ).run();
    }
    if (tables.has('assistant_definitions')) {
      db.prepare("UPDATE assistant_definitions SET name = 'Sorbit CLI' WHERE lower(trim(name)) = 'aion cli'").run();
      db.prepare(
        "UPDATE assistant_definitions SET assistant_id = 'sorbit-butler', source_ref = 'sorbit-butler' WHERE assistant_id = 'aionui-assistant'"
      ).run();
    }
    if (tables.has('conversations')) {
      db.prepare("UPDATE conversations SET type = 'sorbit-cli' WHERE type = 'aionrs'").run();
    }
    if (tables.has('skills')) {
      db.prepare(
        "UPDATE skills SET description = REPLACE(description, 'bundled aioncore CLI', 'bundled Sorbit backend CLI') WHERE description LIKE '%bundled aioncore CLI%'"
      ).run();
    }
  });
}

/**
 * Menjalankan audit dry-run atau migrasi terverifikasi dari `sourcePath` ke `targetPath`.
 */
export function migrateSorbitDatabase(opts: MigrateDbOptions): MigrationReport {
  const sourcePath = path.resolve(opts.sourcePath);
  const targetPath = path.resolve(opts.targetPath);
  const dryRun = opts.dryRun !== false;

  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Database sumber tidak ditemukan: ${sourcePath}`);
  }

  const srcDb = openSorbitDb(sourcePath, { readonly: true });
  try {
    const srcTables = listUserTables(srcDb);
    const srcCounts = new Map<string, number>();
    let totalSourceRows = 0;

    for (const table of srcTables) {
      const cnt = countTableRows(srcDb, table);
      srcCounts.set(table, cnt);
      totalSourceRows += cnt;
    }

    if (dryRun) {
      const tables: TableAuditRow[] = srcTables.map((table) => ({
        table,
        sourceRows: srcCounts.get(table) ?? 0,
        matched: true,
      }));
      return {
        mode: 'dry-run',
        sourcePath,
        targetPath,
        tableCount: srcTables.length,
        totalSourceRows,
        totalTargetRows: totalSourceRows,
        allMatched: true,
        rebrandedIdentities: false,
        tables,
        verifiedAt: Date.now(),
      };
    }

    if (sourcePath === targetPath) {
      throw new Error('sourcePath dan targetPath tidak boleh sama saat migrasi');
    }
    if (fs.existsSync(targetPath) && !opts.overwrite) {
      throw new Error(`Target database sudah ada: ${targetPath} (gunakan overwrite: true bila disengaja)`);
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const tmpTarget = `${targetPath}.mig-${process.pid}-${Date.now()}.tmp`;

    // Gunakan VACUUM INTO dari sumber read-only untuk menghasilkan salinan SQLite konsisten
    // yang bersih dari WAL/SHM walau sumber sedang dipakai live.
    const escapedTmp = tmpTarget.replace(/'/g, "''");
    srcDb.exec(`VACUUM INTO '${escapedTmp}';`);

    const dstDb = openSorbitDb(tmpTarget, { readonly: false, create: false });
    try {
      if (opts.rebrandInternalIds) {
        applyCutoverIdentityRebrand(dstDb);
      }

      // Verifikasi 100% kecocokan jumlah baris seluruh tabel sumber SEBELUM mencatat metadata migrasi
      const tables: TableAuditRow[] = [];
      let totalTargetRows = 0;
      let allMatched = true;

      for (const table of srcTables) {
        const expected = srcCounts.get(table) ?? 0;
        const actual = countTableRows(dstDb, table);
        totalTargetRows += actual;
        const matched = expected === actual;
        if (!matched) allMatched = false;
        tables.push({ table, sourceRows: expected, targetRows: actual, matched });
      }

      if (!allMatched) {
        dstDb.close();
        fs.rmSync(tmpTarget, { force: true });
        throw new Error('Verifikasi migrasi gagal: jumlah baris target tidak cocok dengan sumber');
      }

      // Catat jejak migrasi ke tabel sorbit_migrations setelah seluruh tabel terverifikasi 100%
      dstDb.exec(`
        CREATE TABLE IF NOT EXISTS sorbit_migrations (
          version INTEGER PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          applied_at INTEGER NOT NULL
        );
      `);
      dstDb
        .prepare('INSERT OR REPLACE INTO sorbit_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(1, opts.rebrandInternalIds ? 'cutover-sorbit-core-v1' : 'snapshot-sorbit-core-v1', Date.now());

      // Checkpoint WAL agar target file tunggal bersih sebelum rename atomik
      dstDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      dstDb.close();

      fs.renameSync(tmpTarget, targetPath);
      fs.rmSync(`${tmpTarget}-wal`, { force: true });
      fs.rmSync(`${tmpTarget}-shm`, { force: true });

      return {
        mode: 'migrate',
        sourcePath,
        targetPath,
        tableCount: srcTables.length,
        totalSourceRows,
        totalTargetRows,
        allMatched: true,
        rebrandedIdentities: opts.rebrandInternalIds === true,
        tables,
        verifiedAt: Date.now(),
      };
    } catch (err) {
      try {
        dstDb.close();
      } catch {
        // abaikan error penutupan
      }
      fs.rmSync(tmpTarget, { force: true });
      fs.rmSync(`${tmpTarget}-wal`, { force: true });
      fs.rmSync(`${tmpTarget}-shm`, { force: true });
      throw err;
    }
  } finally {
    srcDb.close();
  }
}
