/**
 * Router HTTP modul Skills & Rules (`@sorbit/core` Fase 2).
 *
 * Melayani seluruh `/api/skills/*`:
 * - GET    /api/skills
 * - GET    /api/skills/paths
 * - GET    /api/skills/import-limits
 * - GET    /api/skills/import-history
 * - GET    /api/skills/detect-paths
 * - GET    /api/skills/external-paths
 * - POST   /api/skills/external-paths
 * - DELETE /api/skills/external-paths?path=...
 * - POST   /api/skills/info
 * - POST   /api/skills/builtin-rule
 * - POST   /api/skills/builtin-skill
 * - POST   /api/skills/assistant-rule/read
 * - POST   /api/skills/assistant-rule/write
 * - DELETE /api/skills/assistant-rule/:assistant_id
 * - POST   /api/skills/scan | detect-external | import | materialize-for-agent | market/enable | market/disable
 * - DELETE /api/skills/:skill_name
 */

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readAssistantRuleContent, writeAssistantRuleContent } from '../assistants/routes.js';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { isPathWithinRoot, readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;

type SkillListItem = {
  name: string;
  description: string;
  location: string;
  relative_location: string;
  is_auto_inject: boolean;
  is_custom: boolean;
  source: 'builtin' | 'custom' | 'extension' | 'cron';
};

export function resolveSkillsDirs(dataDir: string, explicitBuiltinDir?: string): {
  userSkillsDir: string;
  builtinSkillsDir: string;
} {
  const builtin =
    explicitBuiltinDir ||
    process.env.SORBIT_BUILTIN_SKILLS_PATH ||
    process.env.AIONUI_BUILTIN_SKILLS_PATH ||
    path.join(dataDir, 'builtin-skills');
  return {
    userSkillsDir: path.join(dataDir, 'skills'),
    builtinSkillsDir: path.resolve(builtin),
  };
}

export function parseSkillFrontmatter(markdown: string, fallbackName: string): { name: string; description: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  if (!match) {
    return { name: fallbackName, description: '' };
  }
  const block = match[1];
  const nameMatch = /^name:\s*['"]?([^'"\r\n]+)['"]?\s*$/m.exec(block);
  const name = nameMatch?.[1]?.trim() || fallbackName;

  let description = '';
  const multiDesc = /^description:\s*[>|]-?[ \t]*\r?\n((?:[ \t]+[^\r\n]+\r?\n?)+)/m.exec(block);
  if (multiDesc?.[1]) {
    description = multiDesc[1]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join(' ');
  } else {
    const singleDesc = /^description:\s*['"]?([^'"\r\n]+)['"]?\s*$/m.exec(block);
    if (singleDesc?.[1] && !/^[>|]-?$/.test(singleDesc[1].trim())) {
      description = singleDesc[1].trim();
    }
  }
  return { name, description };
}

function scanSkillDir(baseDir: string, source: 'builtin' | 'custom'): SkillListItem[] {
  if (!fsSync.existsSync(baseDir)) return [];
  const items: SkillListItem[] = [];

  const visit = (dir: string, depth: number) => {
    if (depth > 3) return;
    let entries: fsSync.Dirent[];
    try {
      entries = fsSync.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const hasSkillMd = entries.some((e) => e.isFile() && e.name === 'SKILL.md');
    if (hasSkillMd) {
      const skillFile = path.join(dir, 'SKILL.md');
      try {
        const md = fsSync.readFileSync(skillFile, 'utf8');
        const { name, description } = parseSkillFrontmatter(md, path.basename(dir));
        const rel = path.relative(baseDir, skillFile).split(path.sep).join('/');
        items.push({
          name,
          description,
          location: skillFile,
          relative_location: rel,
          is_auto_inject: rel.startsWith('auto-inject/'),
          is_custom: source === 'custom',
          source,
        });
      } catch {
        // lewati berkas yang gagal dibaca
      }
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      visit(path.join(dir, entry.name), depth + 1);
    }
  };

  visit(baseDir, 0);
  return items;
}

function externalPathsFile(dataDir: string): string {
  return path.join(dataDir, 'skill-external-paths.json');
}

function loadCustomExternalPaths(dataDir: string): Array<{ name: string; path: string }> {
  try {
    const f = externalPathsFile(dataDir);
    if (!fsSync.existsSync(f)) return [];
    const parsed = JSON.parse(fsSync.readFileSync(f, 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as Array<{ name: string; path: string }>) : [];
  } catch {
    return [];
  }
}

function saveCustomExternalPaths(dataDir: string, list: Array<{ name: string; path: string }>): void {
  fsSync.mkdirSync(dataDir, { recursive: true });
  const f = externalPathsFile(dataDir);
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  fsSync.writeFileSync(tmp, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  fsSync.renameSync(tmp, f);
}

export async function handleSkillsRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/skills')) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  const { userSkillsDir, builtinSkillsDir } = resolveSkillsDirs(config.dataDir, config.builtinSkillsDir);

  // GET /api/skills
  if (method === 'GET' && pathname === '/api/skills') {
    const builtin = scanSkillDir(builtinSkillsDir, 'builtin');
    const custom = scanSkillDir(userSkillsDir, 'custom');
    const byName = new Map<string, SkillListItem>();
    for (const item of builtin) byName.set(item.name, item);
    for (const item of custom) byName.set(item.name, item);
    const list = [...byName.values()].toSorted((a, b) => a.name.localeCompare(b.name));
    sendOk(res, list);
    return true;
  }

  // GET /api/skills/paths
  if (method === 'GET' && pathname === '/api/skills/paths') {
    sendOk(res, {
      user_skills_dir: userSkillsDir,
      builtin_skills_dir: builtinSkillsDir,
    });
    return true;
  }

  // GET /api/skills/import-limits
  if (method === 'GET' && pathname === '/api/skills/import-limits') {
    sendOk(res, {
      max_file_bytes: MAX_FILE_BYTES,
      max_total_bytes: MAX_TOTAL_BYTES,
    });
    return true;
  }

  // GET /api/skills/import-history
  if (method === 'GET' && pathname === '/api/skills/import-history') {
    try {
      const rows = db
        .prepare('SELECT * FROM skill_import_records ORDER BY created_at DESC LIMIT 100')
        .all<Record<string, unknown>>();
      sendOk(res, rows);
    } catch {
      sendOk(res, []);
    }
    return true;
  }

  // GET /api/skills/detect-paths
  if (method === 'GET' && pathname === '/api/skills/detect-paths') {
    const home = os.homedir();
    const candidates = [
      { name: 'Sorbit Skills', path: userSkillsDir },
      { name: 'Claude Skills', path: path.join(home, '.claude', 'skills') },
      { name: 'Codex Skills', path: path.join(home, '.codex', 'skills') },
      { name: 'Hermes Skills', path: path.join(home, '.hermes', 'skills') },
    ].filter((c) => fsSync.existsSync(c.path));
    sendOk(res, candidates);
    return true;
  }

  // GET / POST / DELETE /api/skills/external-paths
  if (pathname === '/api/skills/external-paths') {
    if (method === 'GET') {
      sendOk(res, loadCustomExternalPaths(config.dataDir));
      return true;
    }
    if (method === 'POST') {
      try {
        const body = await readJsonBody<{ name?: string; path?: string }>(req, 32 * 1024);
        const p = typeof body.path === 'string' ? path.resolve(body.path.trim()) : '';
        if (!p) {
          sendError(res, 400, 'Path wajib diisi', 'INVALID_PARAMS');
          return true;
        }
        const current = loadCustomExternalPaths(config.dataDir).filter((x) => x.path !== p);
        current.push({ name: body.name?.trim() || path.basename(p), path: p });
        saveCustomExternalPaths(config.dataDir, current);
        sendOk(res, { saved: true });
      } catch (err) {
        sendError(res, 400, err instanceof Error ? err.message : 'Gagal menyimpan path eksternal', 'INVALID_BODY');
      }
      return true;
    }
    if (method === 'DELETE') {
      const target = url.searchParams.get('path') || '';
      const current = loadCustomExternalPaths(config.dataDir).filter((x) => x.path !== target);
      saveCustomExternalPaths(config.dataDir, current);
      sendOk(res, { deleted: true });
      return true;
    }
  }

  // POST /api/skills/info
  if (method === 'POST' && pathname === '/api/skills/info') {
    try {
      const body = await readJsonBody<{ skill_path?: string }>(req, 32 * 1024);
      const rawPath = typeof body.skill_path === 'string' ? path.resolve(body.skill_path) : '';
      const insideAllowed =
        isPathWithinRoot(rawPath, path.resolve(config.dataDir)) ||
        isPathWithinRoot(rawPath, builtinSkillsDir) ||
        isPathWithinRoot(rawPath, userSkillsDir);
      if (!rawPath || !insideAllowed) {
        sendError(res, 403, 'Path skill tidak diizinkan', 'PATH_FORBIDDEN');
        return true;
      }
      const skillFile = rawPath.endsWith('SKILL.md') ? rawPath : path.join(rawPath, 'SKILL.md');
      const md = await fs.readFile(skillFile, 'utf8');
      sendOk(res, parseSkillFrontmatter(md, path.basename(path.dirname(skillFile))));
    } catch {
      sendError(res, 404, 'SKILL.md tidak ditemukan', 'NOT_FOUND');
    }
    return true;
  }

  // POST /api/skills/builtin-rule
  if (method === 'POST' && pathname === '/api/skills/builtin-rule') {
    try {
      const body = await readJsonBody<{ file_name?: string }>(req, 16 * 1024);
      const fileName = typeof body.file_name === 'string' ? body.file_name.trim() : '';
      const rulesRoot = path.join(config.dataDir, 'builtin-assistants', 'rules');
      const target = path.resolve(rulesRoot, fileName);
      if (!fileName || !isPathWithinRoot(target, rulesRoot)) {
        sendError(res, 403, 'Path rule tidak diizinkan', 'PATH_FORBIDDEN');
        return true;
      }
      sendOk(res, await fs.readFile(target, 'utf8'));
    } catch {
      sendOk(res, '');
    }
    return true;
  }

  // POST /api/skills/builtin-skill
  if (method === 'POST' && pathname === '/api/skills/builtin-skill') {
    try {
      const body = await readJsonBody<{ file_name?: string }>(req, 16 * 1024);
      const fileName = typeof body.file_name === 'string' ? body.file_name.trim() : '';
      const target = path.resolve(builtinSkillsDir, fileName);
      if (!fileName || !isPathWithinRoot(target, builtinSkillsDir)) {
        sendError(res, 403, 'Path skill tidak diizinkan', 'PATH_FORBIDDEN');
        return true;
      }
      sendOk(res, await fs.readFile(target, 'utf8'));
    } catch {
      sendOk(res, '');
    }
    return true;
  }

  // POST /api/skills/assistant-rule/read
  if (method === 'POST' && pathname === '/api/skills/assistant-rule/read') {
    try {
      const body = await readJsonBody<{ assistant_id?: string; locale?: string }>(req, 32 * 1024);
      const assistantId = typeof body.assistant_id === 'string' ? body.assistant_id.trim() : '';
      if (!assistantId) {
        sendOk(res, '');
        return true;
      }
      const def = db
        .prepare('SELECT assistant_id, rule_resource_ref FROM assistant_definitions WHERE assistant_id = ? AND deleted_at IS NULL LIMIT 1')
        .get<{ assistant_id: string; rule_resource_ref: string | null }>(assistantId);
      const content = await readAssistantRuleContent(
        config.dataDir,
        def ?? { assistant_id: assistantId, rule_resource_ref: null },
        body.locale
      );
      sendOk(res, content);
    } catch {
      sendOk(res, '');
    }
    return true;
  }

  // POST /api/skills/assistant-rule/write
  if (method === 'POST' && pathname === '/api/skills/assistant-rule/write') {
    try {
      const body = await readJsonBody<{ assistant_id?: string; content?: string; locale?: string }>(req, 512 * 1024);
      const assistantId = typeof body.assistant_id === 'string' ? body.assistant_id.trim() : '';
      if (!assistantId) {
        sendError(res, 400, 'assistant_id wajib diisi', 'INVALID_PARAMS');
        return true;
      }
      const ref = await writeAssistantRuleContent(
        config.dataDir,
        assistantId,
        typeof body.content === 'string' ? body.content : '',
        body.locale
      );
      db.prepare('UPDATE assistant_definitions SET rule_resource_ref = ?, updated_at = ? WHERE assistant_id = ?').run(
        ref,
        Date.now(),
        assistantId
      );
      sendOk(res, { saved: true, ref });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal menulis aturan asisten', 'WRITE_FAILED');
    }
    return true;
  }

  // DELETE /api/skills/assistant-rule/:assistant_id
  const delRuleMatch = /^\/api\/skills\/assistant-rule\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && delRuleMatch) {
    const assistantId = decodeURIComponent(delRuleMatch[1]);
    const safeId = assistantId.replace(/[^a-zA-Z0-9._-]/g, '_');
    const rulesDir = path.join(config.dataDir, 'assistants', 'rules');
    try {
      const entries = await fs.readdir(rulesDir);
      await Promise.all(
        entries
          .filter((name) => name === `${safeId}.md` || name.startsWith(`${safeId}.`))
          .map((name) => fs.rm(path.join(rulesDir, name), { force: true }))
      );
    } catch {
      // direktori belum ada
    }
    sendOk(res, { deleted: true });
    return true;
  }

  // POST /api/skills/scan | detect-external | materialize-for-agent | market/*
  if (method === 'POST' && pathname === '/api/skills/scan') {
    sendOk(res, scanSkillDir(userSkillsDir, 'custom'));
    return true;
  }
  if ((method === 'GET' || method === 'POST') && pathname === '/api/skills/detect-external') {
    const external = loadCustomExternalPaths(config.dataDir).map((entry) => ({
      name: entry.name,
      path: entry.path,
      source: 'custom',
      skills: scanSkillDir(entry.path, 'custom').map((s) => ({
        name: s.name,
        description: s.description,
        path: s.location,
      })),
    }));
    sendOk(res, external);
    return true;
  }
  if (method === 'POST' && (pathname === '/api/skills/materialize-for-agent' || pathname === '/api/skills/market/enable' || pathname === '/api/skills/market/disable')) {
    sendOk(res, { ok: true });
    return true;
  }

  // DELETE /api/skills/:skill_name
  const delSkillMatch = /^\/api\/skills\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && delSkillMatch) {
    const skillName = decodeURIComponent(delSkillMatch[1]);
    if (!skillName || skillName.includes('/') || skillName.includes('..')) {
      sendError(res, 400, 'Nama skill tidak valid', 'INVALID_PARAMS');
      return true;
    }
    const targetDir = path.resolve(userSkillsDir, skillName);
    if (!isPathWithinRoot(targetDir, userSkillsDir)) {
      sendError(res, 403, 'Akses path skill ditolak', 'PATH_FORBIDDEN');
      return true;
    }
    if (!fsSync.existsSync(targetDir)) {
      sendError(res, 403, 'Hanya skill kustom yang dapat dihapus', 'FORBIDDEN');
      return true;
    }
    await fs.rm(targetDir, { recursive: true, force: true });
    try {
      db.prepare("UPDATE skills SET deleted_at = ?, updated_at = ? WHERE name = ? AND source = 'user'").run(
        Date.now(),
        Date.now(),
        skillName
      );
    } catch {
      // abaikan bila baris tidak ada di DB
    }
    sendOk(res, { deleted: true });
    return true;
  }

  return false;
}
