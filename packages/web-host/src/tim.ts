/**
 * Ganti pemimpin tim (WebUI).
 *
 * POST /tim-api/ganti-ketua  {team_id, slot_id}
 * Mengubah siapa lead tim di database Sorbit: kolom teams.lead_agent_id dan
 * peran 'lead'/'teammate' di dalam JSON kolom agents. Wajib sudah login.
 * Perubahan config ini baru dipakai saat team run berikutnya (runtime menyimpan
 * roster tim di memori saat tim dibuat).
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { sudahMasuk } from './cadangan.js';

const execFileAsync = promisify(execFile);

export const TIM_API_PREFIX = '/tim-api/';
function resolveTimDbPath(dataDir: string): string {
  const sorbitDb = path.join(dataDir, 'sorbit.db');
  return fs.existsSync(sorbitDb) ? sorbitDb : path.join(dataDir, 'aionui-backend.db');
}

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

function bacaBadanJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let total = '';
    req.on('data', (c) => {
      total += c;
      if (total.length > 10_000) {
        reject(new Error('TERLALU_BESAR'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(total || '{}'));
      } catch {
        reject(new Error('BADAN_BURUK'));
      }
    });
    req.on('error', reject);
  });
}

/** Ganti lead tim di DB; true bila berhasil, false bila tim tidak ditemukan. */
export async function gantiKetua(dataDir: string, teamId: string, slotId: string): Promise<boolean> {
  const db = resolveTimDbPath(dataDir);
  const skrip = [
    'import sqlite3, json, sys',
    'db, team_id, slot = sys.argv[1], sys.argv[2], sys.argv[3]',
    'con = sqlite3.connect(db, timeout=10)',
    'cur = con.cursor()',
    'row = cur.execute("SELECT agents FROM teams WHERE id=?", (team_id,)).fetchone()',
    'if row is None:',
    '    sys.exit(3)',
    'agents = json.loads(row[0])',
    'for a in agents:',
    '    a["role"] = "lead" if a.get("slot_id") == slot else "teammate"',
    'cur.execute("UPDATE teams SET lead_agent_id=?, agents=? WHERE id=?", (slot, json.dumps(agents), team_id))',
    'con.commit()',
    'con.close()',
  ].join('\n');
  try {
    await execFileAsync('python3', ['-c', skrip, db, teamId, slotId]);
    return true;
  } catch (e) {
    if ((e as { code?: number }).code === 3) return false;
    throw e;
  }
}

export async function layaniTimApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  dataDir: string
): Promise<void> {
  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { error: 'PERLU_MASUK' });
    return;
  }
  const aksi = url.pathname.slice(TIM_API_PREFIX.length);
  if (req.method === 'POST' && aksi === 'ganti-ketua') {
    try {
      const badan = await bacaBadanJson(req);
      const teamId = String(badan.team_id ?? '');
      const slotId = String(badan.slot_id ?? '');
      if (!teamId || !slotId) {
        kirimJson(res, 400, { error: 'PARAM_KURANG' });
        return;
      }
      const ok = await gantiKetua(dataDir, teamId, slotId);
      kirimJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'TIM_TIDAK_DITEMUKAN' });
    } catch (e) {
      kirimJson(res, 500, { error: 'GAGAL', detail: String((e as Error).message ?? e) });
    }
    return;
  }
  kirimJson(res, 404, { error: 'TIDAK_ADA' });
}
