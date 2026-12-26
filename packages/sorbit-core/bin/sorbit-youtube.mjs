#!/usr/bin/env bun
/**
 * sorbit-youtube — CLI Resmi Analisis Video YouTube via Google Gemini API untuk semua agen Sorbit.
 *
 * Pemakaian:
 *   sorbit-youtube <url_youtube> [--mode ringkas|tutorial|transkrip|tanya] [--tanya "..."] [--model gemini-2.5-flash] [--segar] [--json]
 */

import os from 'node:os';
import path from 'node:path';
import { analisisVideoYouTube, cekStatusKunciGemini } from '../../web-host/src/youtube.js';

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  console.log(
    'Pemakaian: sorbit-youtube <url_youtube> [--mode ringkas|tutorial|transkrip|tanya] [--tanya "..."] [--model gemini-2.5-flash] [--segar] [--json]'
  );
  process.exit(0);
}

const getFlag = (name) => {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : undefined;
};

const url = args.find((a) => !a.startsWith('--')) || '';
const mode = getFlag('--mode') || 'tutorial';
const pertanyaan = getFlag('--tanya') || '';
const model = getFlag('--model') || 'gemini-2.5-flash';
const paksaSegar = args.includes('--segar');
const asJson = args.includes('--json');
const dataDir = path.resolve(process.env.SORBIT_DATA_DIR || path.join(os.homedir(), '.sorbit'));

if (args.includes('--status')) {
  const { status } = cekStatusKunciGemini(dataDir);
  console.log(JSON.stringify(status, null, 2));
  process.exit(status.siap ? 0 : 1);
}

try {
  const { entry, dariCache } = await analisisVideoYouTube({
    url,
    mode,
    pertanyaan,
    model,
    paksaSegar,
    dataDir,
  });
  if (asJson) {
    console.log(JSON.stringify({ ok: true, dariCache, entry }, null, 2));
  } else {
    console.log(`# ${entry.title}`);
    console.log(`Channel : ${entry.authorName}`);
    console.log(`Sumber  : ${entry.canonicalUrl}`);
    console.log(`Mode    : ${entry.mode} (${entry.model}${dariCache ? ', dari cache' : ''})`);
    console.log('');
    console.log(entry.hasil);
  }
} catch (err) {
  console.error('[sorbit-youtube] GAGAL:', err instanceof Error ? err.message : String(err));
  process.exit(1);
}
