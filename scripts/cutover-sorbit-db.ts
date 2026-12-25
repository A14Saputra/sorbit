#!/usr/bin/env bun
/**
 * cutover-sorbit-db.ts — Alat Migrasi & Cutover Database Fase 6 (`aionui-backend.db` -> `sorbit.db`).
 *
 * Pemakaian:
 *   bun run scripts/cutover-sorbit-db.ts --dry-run   # Uji verifikasi 100% baris tanpa mengubah DB
 *   bun run scripts/cutover-sorbit-db.ts --apply     # Jalankan migrasi atomik VACUUM INTO + verifikasi
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { migrateSorbitDatabase } from '@sorbit/core';

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const rebrand = !args.includes('--no-rebrand');
  const dataDir = path.resolve(process.env.SORBIT_DATA_DIR || path.join(os.homedir(), '.sorbit'));
  const sourcePath = path.join(dataDir, 'aionui-backend.db');
  const targetPath = path.join(dataDir, 'sorbit.db');

  console.log(`[cutover-sorbit-db] mode    : ${apply ? 'APPLY (migrasi atomik)' : 'DRY-RUN (baca saja)'}`);
  console.log(`[cutover-sorbit-db] sumber  : ${sourcePath}`);
  console.log(`[cutover-sorbit-db] tujuan  : ${targetPath}`);
  console.log(`[cutover-sorbit-db] rebrand : ${rebrand}`);

  if (apply) {
    try {
      await fs.access(targetPath);
      const backupPath = `${targetPath}.bak-${Date.now()}`;
      await fs.copyFile(targetPath, backupPath);
      console.log(`[cutover-sorbit-db] cadangan sorbit.db lama: ${backupPath}`);
    } catch {
      // belum ada sorbit.db sebelumnya
    }
  }

  const report = migrateSorbitDatabase({
    sourcePath,
    targetPath,
    dryRun: !apply,
    rebrandInternalIds: rebrand,
  });

  console.log(`[cutover-sorbit-db] tabel   : ${report.tables.length}`);
  console.log(`[cutover-sorbit-db] baris   : sumber=${report.totalSourceRows}, target=${report.totalTargetRows}`);
  console.log(`[cutover-sorbit-db] cocok   : ${report.allMatched ? '100% COCOK' : 'ADA SELISIH!'}`);
  if (!report.allMatched) {
    for (const row of report.tables.filter((t) => !t.matched)) {
      console.error(`  SELISIH ${row.table}: src=${row.sourceCount} dst=${row.targetCount}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[cutover-sorbit-db] GAGAL:', err instanceof Error ? err.message : err);
  process.exit(1);
});
