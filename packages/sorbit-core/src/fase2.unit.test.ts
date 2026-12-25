import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from './auth/password.js';
import { ensureCoreFase1Schema, openSorbitDb } from './db/sqlite.js';
import { createSorbitCoreRouter, parseSorbitCoreModules } from './router.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

async function setupFase2Server() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-core-f2-'));
  const dbPath = path.join(dir, 'sorbit.db');
  const extDir = path.join(dir, 'extensions');
  const builtinSkillsDir = path.join(dir, 'builtin-skills');
  const userSkillsDir = path.join(dir, 'skills');

  // Ekstensi 1: memakai manifest baru sorbit-extension.json
  await fs.mkdir(path.join(extDir, 'brankas', 'settings'), { recursive: true });
  await fs.writeFile(
    path.join(extDir, 'brankas', 'sorbit-extension.json'),
    JSON.stringify({
      name: 'brankas',
      displayName: 'Brankas',
      version: '3.0.0',
      description: 'Brankas terenkripsi Sorbit',
      contributes: {
        settingsTabs: [
          { id: 'brankas', name: 'Brankas', entryPoint: 'settings/muat.html', icon: 'brankas.svg', order: 20 },
        ],
      },
    })
  );
  await fs.writeFile(path.join(extDir, 'brankas', 'brankas.svg'), '<svg></svg>');
  await fs.writeFile(path.join(extDir, 'brankas', 'settings', 'muat.html'), '<h1>Brankas</h1>');

  // Ekstensi 2: fallback aion-extension.json
  await fs.mkdir(path.join(extDir, 'peramban'), { recursive: true });
  await fs.writeFile(
    path.join(extDir, 'peramban', 'aion-extension.json'),
    JSON.stringify({
      name: 'peramban',
      displayName: 'Peramban Bos',
      version: '1.0.0',
      description: 'Peramban remote',
    })
  );

  // Skills: 1 builtin + 1 custom
  await fs.mkdir(path.join(builtinSkillsDir, 'auto-inject', 'core-skill'), { recursive: true });
  await fs.writeFile(
    path.join(builtinSkillsDir, 'auto-inject', 'core-skill', 'SKILL.md'),
    '---\nname: core-skill\ndescription: Skill bawaan inti Sorbit\n---\n# Panduan\n'
  );
  await fs.mkdir(path.join(userSkillsDir, 'viral-skill'), { recursive: true });
  await fs.writeFile(
    path.join(userSkillsDir, 'viral-skill', 'SKILL.md'),
    '---\nname: viral-skill\ndescription: >-\n  Skill kustom viral\n  untuk pengujian\n---\n# Viral\n'
  );

  const db = openSorbitDb(dbPath);
  ensureCoreFase1Schema(db);
  const now = Date.now();
  const pwHash = await hashPassword('SandiFase2!');
  db.prepare(
    "INSERT INTO users (id, user_type, username, password_hash, status, session_generation, created_at, updated_at) VALUES ('system_default_user', 'local', 'admin', ?, 'active', 0, ?, ?)"
  ).run(pwHash, now, now);
  db.prepare(
    `INSERT INTO agent_metadata (
      id, agent_id, icon, name, agent_type, agent_source, enabled, sort_order, created_at, updated_at
    ) VALUES ('632f31d2', '632f31d2', '/api/assets/logos/brand/aion.svg', 'Aion CLI', 'aionrs', 'internal', 1, 10, ?, ?)`
  ).run(now, now);
  db.prepare(
    `INSERT INTO assistant_definitions (
      id, assistant_id, source, owner_type, name, agent_id, rule_resource_type,
      default_model_mode, default_permission_mode, default_thought_level_mode,
      default_skills_mode, default_mcps_mode, created_at, updated_at
    ) VALUES ('asst-builtin', 'sorbit-butler', 'builtin', 'system', 'Sorbit Butler', '632f31d2', 'user_file', 'auto', 'auto', 'auto', 'auto', 'auto', ?, ?)`
  ).run(now, now);
  db.prepare(
    `INSERT INTO assistant_preferences (
      user_id, assistant_definition_id, last_model_id, last_permission_value,
      last_skill_ids, last_disabled_builtin_skill_ids, last_mcp_ids,
      last_thought_level_value, created_at, updated_at
    ) VALUES ('system_default_user', 'asst-builtin', 'openai/gpt-5', 'ask', '["core-skill"]', '[]', '[]', 'medium', ?, ?)`
  ).run(now, now);
  db.close();

  const router = createSorbitCoreRouter({
    dataDir: dir,
    dbPath,
    extensionsDir: extDir,
    builtinSkillsDir,
    enabledModules: parseSorbitCoreModules('all'),
  });

  const server = http.createServer(async (req, res) => {
    const handled = await router.handleRequest(req, res, new URL(req.url || '/', 'http://127.0.0.1'));
    if (!handled) res.writeHead(404).end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  // Login sekali untuk mendapatkan cookie sorbit-session
  const loginRes = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'SandiFase2!' }),
  });
  const accessCookie = loginRes.headers.getSetCookie().find((c) => c.startsWith('sorbit-session='))?.split(';')[0] ?? '';

  cleanups.push(async () => {
    router.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(dir, { recursive: true, force: true });
  });

  return { baseUrl, dbPath, authHeaders: { cookie: accessCookie, 'content-type': 'application/json' } };
}

describe('Modul Fase 2 @sorbit/core (Extensions, Providers, Agents, Assistants, Skills, Stubs)', () => {
  it('memuat ekstensi sorbit-extension.json + fallback aion-extension.json, menyajikan aset aman & toggle status', async () => {
    const { baseUrl, authHeaders } = await setupFase2Server();

    const listRes = (await (await fetch(`${baseUrl}/api/extensions`, { headers: authHeaders })).json()) as {
      data: Array<{ name: string; manifest_file: string; enabled: boolean }>;
    };
    expect(listRes.data.map((e) => [e.name, e.manifest_file])).toEqual([
      ['brankas', 'sorbit-extension.json'],
      ['peramban', 'aion-extension.json'],
    ]);

    const tabsRes = (await (await fetch(`${baseUrl}/api/extensions/settings-tabs`, { headers: authHeaders })).json()) as {
      data: Array<{ id: string; url: string }>;
    };
    expect(tabsRes.data).toHaveLength(1);
    expect(tabsRes.data[0]?.id).toBe('ext-brankas-brankas');

    // Aset HTML ekstensi dapat diakses; path traversal wajib 403
    const htmlRes = await fetch(`${baseUrl}/api/extensions/brankas/assets/settings/muat.html`, { headers: authHeaders });
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain('Brankas');

    const traversal = await fetch(`${baseUrl}/api/extensions/brankas/assets/..%2F..%2Fsorbit.db`, {
      headers: authHeaders,
    });
    expect(traversal.status).toBe(403);

    // Nonaktifkan ekstensi -> hilang dari settings-tabs
    expect(
      (
        await fetch(`${baseUrl}/api/extensions/disable`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ name: 'brankas' }),
        })
      ).status
    ).toBe(200);
    const tabsAfter = (await (
      await fetch(`${baseUrl}/api/extensions/settings-tabs`, { headers: authHeaders })
    ).json()) as { data: unknown[] };
    expect(tabsAfter.data).toHaveLength(0);

    // Agent activity snapshot wajib sesuai kontrak IExtensionAgentActivitySnapshot
    const activityRes = (await (
      await fetch(`${baseUrl}/api/extensions/agent-activity`, { headers: authHeaders })
    ).json()) as { data: { generatedAt: number; totalConversations: number; runningConversations: number; agents: unknown[] } };
    expect(typeof activityRes.data.generatedAt).toBe('number');
    expect(Array.isArray(activityRes.data.agents)).toBe(true);
  });

  it('mengelola Providers dengan enkripsi AES-256-GCM sorbit:v1:, CRUD Agents/HealthCheck, Assistants & Skills', async () => {
    const { baseUrl, dbPath, authHeaders } = await setupFase2Server();

    // 1. Providers: simpan terenkripsi di DB, dekripsi saat GET
    const createProv = await fetch(`${baseUrl}/api/providers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Sorbit OpenAI',
        platform: 'openai',
        base_url: 'https://api.openai.com/v1',
        api_key: 'sk-uji-rahasia-999',
        models: ['gpt-5'],
      }),
    });
    expect(createProv.status).toBe(201);
    const provBody = (await createProv.json()) as { data: { id: string; api_key: string; models: string[] } };
    expect(provBody.data.api_key).toBe('sk-uji-rahasia-999');

    // Verifikasi ciphertext di SQLite memakai prefix sorbit:v1: (tidak plaintext)
    const dbCheck = openSorbitDb(dbPath, { readonly: true });
    const rawRow = dbCheck
      .prepare('SELECT api_key_encrypted FROM providers WHERE id = ?')
      .get<{ api_key_encrypted: string }>(provBody.data.id);
    dbCheck.close();
    expect(rawRow?.api_key_encrypted.startsWith('sorbit:v1:')).toBe(true);
    expect(rawRow?.api_key_encrypted).not.toContain('sk-uji-rahasia-999');

    // Update models & delete
    expect(
      (
        await fetch(`${baseUrl}/api/providers/${provBody.data.id}/models`, {
          method: 'PUT',
          headers: authHeaders,
          body: JSON.stringify({ models: ['gpt-5', 'gpt-5-mini'] }),
        })
      ).status
    ).toBe(200);

    // 2. Agents: normalisasi Sorbit CLI + logo, buat agen custom `sh`, health-check -> online, & kontrak ManagedAgent
    const mgmt = (await (await fetch(`${baseUrl}/api/agents/management`, { headers: authHeaders })).json()) as {
      data: Array<{
        id: string;
        name: string;
        icon?: string;
        available: boolean;
        installed: boolean;
        team_capable: boolean;
        has_command_override: boolean;
        env_override_key_count: number;
      }>;
    };
    const cli = mgmt.data.find((a) => a.id === '632f31d2');
    expect(cli?.name).toBe('Sorbit CLI');
    expect(cli?.icon).toBe('/pwa/icon-192.png');
    expect(cli?.available).toBe(true);
    expect(cli?.installed).toBe(true);
    expect(cli?.team_capable).toBe(true);
    expect(cli?.has_command_override).toBe(false);
    expect(cli?.env_override_key_count).toBe(0);

    const customAgentRes = await fetch(`${baseUrl}/api/agents/custom`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Agen Uji Shell', command: 'sh', args: [] }),
    });
    expect(customAgentRes.status).toBe(201);
    const customAgent = (await customAgentRes.json()) as { data: { id: string; installed: boolean; env?: unknown[] } };
    expect(customAgent.data.installed).toBe(true);
    expect(Array.isArray(customAgent.data.env)).toBe(true);

    // Overrides: env_override sebagai array dan PUT mengembalikan ManagedAgent lengkap
    const putOverride = (await (
      await fetch(`${baseUrl}/api/agents/${customAgent.data.id}/overrides`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ command_override: 'sh', env_override: [{ name: 'FOO', value: 'bar' }] }),
      })
    ).json()) as { data: { id: string; has_command_override: boolean; env_override_key_count: number } };
    expect(putOverride.data.id).toBe(customAgent.data.id);
    expect(putOverride.data.has_command_override).toBe(true);
    expect(putOverride.data.env_override_key_count).toBe(1);

    const getOverride = (await (
      await fetch(`${baseUrl}/api/agents/${customAgent.data.id}/overrides`, { headers: authHeaders })
    ).json()) as { data: { command_override?: string; env_override: Array<{ name: string; value: string }> } };
    expect(getOverride.data.command_override).toBe('sh');
    expect(getOverride.data.env_override).toEqual([{ name: 'FOO', value: 'bar' }]);

    const hcRes = (await (
      await fetch(`${baseUrl}/api/agents/${customAgent.data.id}/health-check`, { method: 'POST', headers: authHeaders })
    ).json()) as { data: { status: string; last_check_status?: string; last_check_latency_ms?: number } };
    expect(hcRes.data.status).toBe('online');
    expect(hcRes.data.last_check_status).toBe('online');
    expect(typeof hcRes.data.last_check_latency_ms).toBe('number');

    // Hapus agen bawaan harus ditolak 403; hapus agen kustom 200
    expect(
      (await fetch(`${baseUrl}/api/agents/custom/632f31d2`, { method: 'DELETE', headers: authHeaders })).status
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/agents/custom/${customAgent.data.id}`, { method: 'DELETE', headers: authHeaders }))
        .status
    ).toBe(200);

    // 3. Assistants: kontrak penuh Assistant + AssistantDetail (termasuk preferences & prompts.recommended!)
    const listAsst = (await (await fetch(`${baseUrl}/api/assistants`, { headers: authHeaders })).json()) as {
      data: Array<{ id: string; name_i18n: Record<string, string>; enabled_skills: string[]; prompts: string[] }>;
    };
    const butlerSummary = listAsst.data.find((a) => a.id === 'sorbit-butler');
    expect(butlerSummary?.name_i18n).toEqual({});
    expect(Array.isArray(butlerSummary?.enabled_skills)).toBe(true);
    expect(Array.isArray(butlerSummary?.prompts)).toBe(true);

    const butlerDetail = (await (
      await fetch(`${baseUrl}/api/assistants/sorbit-butler`, { headers: authHeaders })
    ).json()) as {
      data: {
        id: string;
        prompts: { recommended: string[]; recommended_i18n: Record<string, string[]> };
        defaults: { skills: { mode: string; value: string[] }; mcps: { mode: string; value: string[] } };
        preferences: {
          last_model_id?: string;
          last_permission_value?: string;
          last_thought_level_value?: string;
          last_skill_ids: string[];
          last_disabled_builtin_skill_ids: string[];
          last_mcp_ids: string[];
        };
      };
    };
    expect(butlerDetail.data.preferences).toBeDefined();
    expect(butlerDetail.data.preferences.last_model_id).toBe('openai/gpt-5');
    expect(butlerDetail.data.preferences.last_permission_value).toBe('ask');
    expect(butlerDetail.data.preferences.last_thought_level_value).toBe('medium');
    expect(butlerDetail.data.preferences.last_skill_ids).toEqual(['core-skill']);
    expect(Array.isArray(butlerDetail.data.preferences.last_disabled_builtin_skill_ids)).toBe(true);
    expect(Array.isArray(butlerDetail.data.preferences.last_mcp_ids)).toBe(true);
    expect(Array.isArray(butlerDetail.data.prompts.recommended)).toBe(true);
    expect(Array.isArray(butlerDetail.data.defaults.skills.value)).toBe(true);

    const createAsst = await fetch(`${baseUrl}/api/assistants`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        profile: { name: 'Asisten Riset', description: 'Analis data' },
        engine: { agent_id: '632f31d2' },
        rules: { content: '# Aturan Riset\nSelalu cek sumber.' },
      }),
    });
    expect(createAsst.status).toBe(201);
    const asstData = (await createAsst.json()) as {
      data: { id: string; rules: { content: string }; preferences: { last_skill_ids: string[] } };
    };
    expect(asstData.data.rules.content).toContain('Aturan Riset');
    expect(Array.isArray(asstData.data.preferences.last_skill_ids)).toBe(true);

    const stateRes = await fetch(`${baseUrl}/api/assistants/${asstData.data.id}/state`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ enabled: false, sort_order: 5 }),
    });
    expect(stateRes.status).toBe(200);
    const stateBody = (await stateRes.json()) as { data: { id: string; enabled: boolean; sort_order: number; name: string } };
    expect(stateBody.data.enabled).toBe(false);
    expect(stateBody.data.sort_order).toBe(5);
    expect(stateBody.data.name).toBe('Asisten Riset');
    expect(
      (await fetch(`${baseUrl}/api/assistants/sorbit-butler`, { method: 'DELETE', headers: authHeaders })).status
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/assistants/${asstData.data.id}`, { method: 'DELETE', headers: authHeaders })).status
    ).toBe(200);

    // 4. Skills: list builtin + custom, GET detect-external, hapus custom (tolak hapus builtin 403)
    const skillsRes = (await (await fetch(`${baseUrl}/api/skills`, { headers: authHeaders })).json()) as {
      data: Array<{ name: string; description: string; is_auto_inject: boolean; is_custom: boolean }>;
    };
    expect(skillsRes.data.map((s) => s.name)).toEqual(['core-skill', 'viral-skill']);
    expect(skillsRes.data.find((s) => s.name === 'viral-skill')?.description).toBe('Skill kustom viral untuk pengujian');

    const detectExtRes = await fetch(`${baseUrl}/api/skills/detect-external`, { headers: authHeaders });
    expect(detectExtRes.status).toBe(200);
    expect(Array.isArray(((await detectExtRes.json()) as { data: unknown[] }).data)).toBe(true);

    expect(
      (await fetch(`${baseUrl}/api/skills/core-skill`, { method: 'DELETE', headers: authHeaders })).status
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/skills/viral-skill`, { method: 'DELETE', headers: authHeaders })).status
    ).toBe(200);

    // 5. Stubs kompatibel (wajib auth)
    expect((await fetch(`${baseUrl}/api/channel/plugins`)).status).toBe(401);
    const chRes = (await (await fetch(`${baseUrl}/api/channel/plugins`, { headers: authHeaders })).json()) as {
      data: unknown[];
    };
    expect(chRes.data.length).toBeGreaterThanOrEqual(3);
  });
});
