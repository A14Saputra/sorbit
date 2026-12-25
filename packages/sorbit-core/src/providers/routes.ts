/**
 * Router HTTP modul Providers LLM (`@sorbit/core` Fase 2).
 *
 * Melayani:
 * - GET    /api/providers
 * - POST   /api/providers
 * - PUT    /api/providers/:id
 * - DELETE /api/providers/:id
 * - PUT    /api/providers/:id/models
 * - POST   /api/providers/fetch-models
 * - POST   /api/providers/detect-protocol
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SorbitSessionManager } from '../auth/session.js';
import type { SorbitDb } from '../db/sqlite.js';
import { readJsonBody, sendError, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';
import { decryptProviderSecret, encryptProviderSecret } from './crypto.js';

type ProviderRow = {
  id: string;
  platform: string;
  name: string;
  base_url: string;
  api_key_encrypted: string;
  models: string;
  enabled: number;
  capabilities: string;
  context_limit: number | null;
  model_protocols: string | null;
  model_enabled: string | null;
  model_health: string | null;
  bedrock_config: string | null;
  is_full_url: number;
  model_settings: string;
  created_at: number;
  updated_at: number;
};

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function serializeProvider(row: ProviderRow, dataDir: string) {
  return {
    id: row.id,
    platform: row.platform,
    name: row.name,
    base_url: row.base_url,
    api_key: decryptProviderSecret(row.api_key_encrypted, dataDir),
    models: parseJsonSafe<string[]>(row.models, []),
    enabled: Boolean(row.enabled),
    capabilities: parseJsonSafe<string[]>(row.capabilities, []),
    ...(row.context_limit !== null ? { context_limit: row.context_limit } : {}),
    ...(row.model_protocols ? { model_protocols: parseJsonSafe<Record<string, unknown>>(row.model_protocols, {}) } : {}),
    ...(row.model_enabled ? { model_enabled: parseJsonSafe<Record<string, boolean>>(row.model_enabled, {}) } : {}),
    model_health: parseJsonSafe<Record<string, unknown>>(row.model_health, {}),
    ...(row.bedrock_config ? { bedrock_config: parseJsonSafe<Record<string, unknown>>(row.bedrock_config, {}) } : {}),
    model_settings: parseJsonSafe<Record<string, unknown>>(row.model_settings, {}),
    is_full_url: Boolean(row.is_full_url),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function normalizeOpenAiModelsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.endsWith('/models')) return trimmed;
  if (trimmed.endsWith('/v1') || trimmed.endsWith('/v1beta')) return `${trimmed}/models`;
  return `${trimmed}/v1/models`;
}

async function fetchModelsFromEndpoint(baseUrl: string, apiKey: string, platform?: string): Promise<string[]> {
  const lower = (platform || '').toLowerCase();
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return [];

  // Gemini native endpoint
  if (lower.includes('gemini') || trimmed.includes('generativelanguage.googleapis.com')) {
    const url = `${trimmed.replace(/\/v1beta$/, '')}/v1beta/models?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { models?: Array<{ name?: string }> };
    return (body.models ?? [])
      .map((m) => (m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
  }

  // OpenAI-compatible / Anthropic /models
  const headers: Record<string, string> = { accept: 'application/json' };
  if (lower.includes('anthropic') || trimmed.includes('anthropic.com')) {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }
  const url = normalizeOpenAiModelsUrl(trimmed);
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as { data?: Array<{ id?: string }> };
  return (body.data ?? []).map((m) => m.id || '').filter(Boolean);
}

export async function handleProvidersRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/providers')) return false;

  const authUser = await sessions.authenticateRequest(req, db, config);
  if (!authUser) {
    sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
    return true;
  }

  // GET /api/providers
  if (method === 'GET' && pathname === '/api/providers') {
    const rows = db
      .prepare('SELECT * FROM providers WHERE user_id = ? OR user_id = ? ORDER BY created_at ASC')
      .all<ProviderRow>(authUser.id, 'system_default_user');
    sendOk(
      res,
      rows.map((r) => serializeProvider(r, config.dataDir))
    );
    return true;
  }

  // POST /api/providers/fetch-models
  if (method === 'POST' && pathname === '/api/providers/fetch-models') {
    try {
      const body = await readJsonBody<{ base_url?: string; baseUrl?: string; api_key?: string; apiKey?: string; platform?: string }>(
        req,
        64 * 1024
      );
      const baseUrl = body.base_url || body.baseUrl || '';
      const apiKey = body.api_key || body.apiKey || '';
      const models = await fetchModelsFromEndpoint(baseUrl, apiKey, body.platform);
      sendOk(res, { models });
    } catch (err) {
      sendError(res, 502, err instanceof Error ? err.message : 'Gagal mengambil daftar model', 'FETCH_MODELS_FAILED');
    }
    return true;
  }

  // POST /api/providers/detect-protocol
  if (method === 'POST' && pathname === '/api/providers/detect-protocol') {
    try {
      const body = await readJsonBody<{ base_url?: string; baseUrl?: string; api_key?: string; apiKey?: string }>(
        req,
        64 * 1024
      );
      const baseUrl = (body.base_url || body.baseUrl || '').trim();
      const apiKey = body.api_key || body.apiKey || '';
      const lower = baseUrl.toLowerCase();
      let protocol: 'openai' | 'anthropic' | 'gemini' = 'openai';
      if (lower.includes('anthropic')) protocol = 'anthropic';
      else if (lower.includes('googleapis') || lower.includes('gemini')) protocol = 'gemini';

      let models: string[] = [];
      try {
        models = await fetchModelsFromEndpoint(baseUrl, apiKey, protocol);
      } catch {
        // deteksi heuristik tetap mengembalikan protokol walau endpoint /models dibatasi
      }
      sendOk(res, {
        success: true,
        protocol,
        confidence: models.length > 0 ? 'high' : 'medium',
        models,
      });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal mendeteksi protokol', 'DETECT_PROTOCOL_FAILED');
    }
    return true;
  }

  // POST /api/providers
  if (method === 'POST' && pathname === '/api/providers') {
    try {
      const body = await readJsonBody<Record<string, unknown>>(req, 256 * 1024);
      const id =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim()
          : `prov_${crypto.randomBytes(8).toString('hex')}`;
      const now = Date.now();
      const apiKeyPlain = typeof body.api_key === 'string' ? body.api_key : typeof body.apiKey === 'string' ? body.apiKey : '';
      const encrypted = encryptProviderSecret(apiKeyPlain, config.dataDir);
      const platform = typeof body.platform === 'string' && body.platform.trim() ? body.platform.trim() : 'custom';
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Provider Baru';
      const baseUrl = typeof body.base_url === 'string' ? body.base_url : typeof body.baseUrl === 'string' ? body.baseUrl : '';
      const models = Array.isArray(body.models) ? body.models : [];
      const capabilities = Array.isArray(body.capabilities) ? body.capabilities : [];
      const enabled = body.enabled === false ? 0 : 1;
      const isFullUrl = body.is_full_url === true || body.isFullUrl === true ? 1 : 0;
      const modelSettings = body.model_settings && typeof body.model_settings === 'object' ? body.model_settings : {};

      db.prepare(
        `INSERT INTO providers (
          id, platform, name, base_url, api_key_encrypted, models, enabled, capabilities,
          context_limit, model_protocols, model_enabled, model_health, bedrock_config,
          is_full_url, model_settings, user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        platform,
        name,
        baseUrl,
        encrypted,
        JSON.stringify(models),
        enabled,
        JSON.stringify(capabilities),
        typeof body.context_limit === 'number' ? body.context_limit : null,
        body.model_protocols ? JSON.stringify(body.model_protocols) : null,
        body.model_enabled ? JSON.stringify(body.model_enabled) : null,
        body.model_health ? JSON.stringify(body.model_health) : '{}',
        body.bedrock_config ? JSON.stringify(body.bedrock_config) : null,
        isFullUrl,
        JSON.stringify(modelSettings),
        authUser.id,
        now,
        now
      );

      const created = db.prepare('SELECT * FROM providers WHERE id = ? LIMIT 1').get<ProviderRow>(id);
      sendOk(res, created ? serializeProvider(created, config.dataDir) : { id }, 201);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal membuat provider', 'PROVIDER_CREATE_FAILED');
    }
    return true;
  }

  // POST & PUT /api/providers/:id/models
  const modelsMatch = /^\/api\/providers\/([^/]+)\/models$/.exec(pathname);
  if (modelsMatch && (method === 'PUT' || method === 'POST')) {
    const id = decodeURIComponent(modelsMatch[1]);
    const existing = db.prepare('SELECT * FROM providers WHERE id = ? LIMIT 1').get<ProviderRow>(id);
    if (!existing) {
      sendError(res, 404, 'Provider tidak ditemukan', 'NOT_FOUND');
      return true;
    }
    if (method === 'POST') {
      try {
        const apiKey = decryptProviderSecret(existing.api_key_encrypted, config.dataDir);
        const models = await fetchModelsFromEndpoint(existing.base_url, apiKey, existing.platform);
        sendOk(res, { models });
      } catch (err) {
        sendError(res, 502, err instanceof Error ? err.message : 'Gagal mengambil daftar model provider', 'FETCH_MODELS_FAILED');
      }
      return true;
    }
    try {
      const body = await readJsonBody<{ models?: string[] }>(req, 256 * 1024);
      const models = Array.isArray(body.models) ? body.models : [];
      db.prepare('UPDATE providers SET models = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(models),
        Date.now(),
        id
      );
      const updated = db.prepare('SELECT * FROM providers WHERE id = ? LIMIT 1').get<ProviderRow>(id);
      sendOk(res, updated ? serializeProvider(updated, config.dataDir) : { id });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Gagal memperbarui model provider', 'PROVIDER_UPDATE_FAILED');
    }
    return true;
  }

  // PUT & DELETE /api/providers/:id
  const idMatch = /^\/api\/providers\/([^/]+)$/.exec(pathname);
  if (idMatch) {
    const id = decodeURIComponent(idMatch[1]);
    const existing = db.prepare('SELECT * FROM providers WHERE id = ? LIMIT 1').get<ProviderRow>(id);
    if (!existing) {
      sendError(res, 404, 'Provider tidak ditemukan', 'NOT_FOUND');
      return true;
    }

    if (method === 'DELETE') {
      db.prepare('DELETE FROM providers WHERE id = ?').run(id);
      sendOk(res, { deleted: true });
      return true;
    }

    if (method === 'PUT' || method === 'PATCH') {
      try {
        const body = await readJsonBody<Record<string, unknown>>(req, 256 * 1024);
        const now = Date.now();
        const apiKeyProvided =
          typeof body.api_key === 'string'
            ? body.api_key
            : typeof body.apiKey === 'string'
              ? body.apiKey
              : undefined;
        const nextEncrypted =
          apiKeyProvided !== undefined
            ? encryptProviderSecret(apiKeyProvided, config.dataDir)
            : existing.api_key_encrypted;

        db.prepare(
          `UPDATE providers SET
            platform = ?, name = ?, base_url = ?, api_key_encrypted = ?,
            models = ?, enabled = ?, capabilities = ?, context_limit = ?,
            model_protocols = ?, model_enabled = ?, model_health = ?,
            bedrock_config = ?, is_full_url = ?, model_settings = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          typeof body.platform === 'string' ? body.platform : existing.platform,
          typeof body.name === 'string' ? body.name : existing.name,
          typeof body.base_url === 'string'
            ? body.base_url
            : typeof body.baseUrl === 'string'
              ? body.baseUrl
              : existing.base_url,
          nextEncrypted,
          Array.isArray(body.models) ? JSON.stringify(body.models) : existing.models,
          typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : existing.enabled,
          Array.isArray(body.capabilities) ? JSON.stringify(body.capabilities) : existing.capabilities,
          typeof body.context_limit === 'number' ? body.context_limit : existing.context_limit,
          body.model_protocols !== undefined ? JSON.stringify(body.model_protocols) : existing.model_protocols,
          body.model_enabled !== undefined ? JSON.stringify(body.model_enabled) : existing.model_enabled,
          body.model_health !== undefined ? JSON.stringify(body.model_health) : existing.model_health,
          body.bedrock_config !== undefined ? JSON.stringify(body.bedrock_config) : existing.bedrock_config,
          typeof body.is_full_url === 'boolean'
            ? body.is_full_url
              ? 1
              : 0
            : typeof body.isFullUrl === 'boolean'
              ? body.isFullUrl
                ? 1
                : 0
              : existing.is_full_url,
          body.model_settings && typeof body.model_settings === 'object'
            ? JSON.stringify(body.model_settings)
            : existing.model_settings,
          now,
          id
        );
        const updated = db.prepare('SELECT * FROM providers WHERE id = ? LIMIT 1').get<ProviderRow>(id);
        sendOk(res, updated ? serializeProvider(updated, config.dataDir) : { id });
      } catch (err) {
        sendError(res, 400, err instanceof Error ? err.message : 'Gagal mengubah provider', 'PROVIDER_UPDATE_FAILED');
      }
      return true;
    }
  }

  return false;
}
