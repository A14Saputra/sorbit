/**
 * Router Strangler Fig `@sorbit/core` (Fase 0 + Fase 1 + Fase 2).
 *
 * Merutekan permintaan HTTP ke modul `@sorbit/core` yang diaktifkan lewat
 * `SORBIT_CORE_MODULES` (atau `config.enabledModules`). Modul yang belum
 * diaktifkan otomatis mengembalikan `false` agar `static-server` meneruskannya
 * ke backend transisi tanpa gangguan.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAgentsRoutes } from './agents/routes.js';
import { handleAssistantsRoutes } from './assistants/routes.js';
import { handleAuthRoutes } from './auth/routes.js';
import { SorbitSessionManager } from './auth/session.js';
import { ensureCoreFase1Schema, openSorbitDb, resolveActiveDbPath, type SorbitDb } from './db/sqlite.js';
import { handleExtensionsRoutes } from './extensions/routes.js';
import { handleFsAndShellRoutes } from './fs/routes.js';
import { handleProvidersRoutes } from './providers/routes.js';
import { handleSettingsRoutes } from './settings/routes.js';
import { handleSkillsRoutes } from './skills/routes.js';
import { handleFase2StubRoutes } from './stubs/routes.js';
import {
  ALL_FASE1_MODULES,
  ALL_FASE2_MODULES,
  ALL_IMPLEMENTED_MODULES,
  type SorbitAuthUser,
  type SorbitCoreConfig,
  type SorbitCoreModule,
} from './types.js';

const FASE1_FS_PATHS = new Set([
  '/api/fs/dir',
  '/api/fs/list',
  '/api/fs/read',
  '/api/fs/write',
  '/api/fs/metadata',
  '/api/fs/image-base64',
  '/api/fs/content',
  '/api/fs/content/metadata',
  '/api/fs/copy',
]);

const FASE1_SHELL_PATHS = new Set([
  '/api/shell/check-tool-installed',
  '/api/shell/open-file',
  '/api/shell/show-item-in-folder',
  '/api/shell/open-external',
  '/api/shell/open-folder-with',
]);

const VALID_MODULES = new Set<string>(ALL_IMPLEMENTED_MODULES);

export function parseSorbitCoreModules(raw: string | undefined): Set<SorbitCoreModule> {
  const result = new Set<SorbitCoreModule>();
  if (!raw) return result;
  for (const token of raw.split(',')) {
    const clean = token.trim().toLowerCase();
    if (!clean) continue;
    if (clean === 'all' || clean === '*') {
      for (const mod of ALL_IMPLEMENTED_MODULES) result.add(mod);
      continue;
    }
    if (clean === 'fase1') {
      for (const mod of ALL_FASE1_MODULES) result.add(mod);
      continue;
    }
    if (clean === 'fase2') {
      for (const mod of ALL_FASE2_MODULES) result.add(mod);
      continue;
    }
    if (VALID_MODULES.has(clean)) {
      result.add(clean as SorbitCoreModule);
    }
  }
  return result;
}

export type SorbitCoreRouter = {
  readonly enabledModules: ReadonlySet<SorbitCoreModule>;
  readonly dbPath: string;
  shouldHandle(url: URL): boolean;
  handleRequest(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
  authenticateRequest(req: IncomingMessage): Promise<SorbitAuthUser | null>;
  clearAuthCache(): void;
  close(): void;
};

export function createSorbitCoreRouter(config: SorbitCoreConfig): SorbitCoreRouter {
  const enabledModules = config.enabledModules ?? parseSorbitCoreModules(process.env.SORBIT_CORE_MODULES);
  const dbPath = resolveActiveDbPath(config.dataDir, config.dbPath);
  const sessions = new SorbitSessionManager();

  let db: SorbitDb | null = null;
  const getDb = (): SorbitDb => {
    if (!db) {
      db = openSorbitDb(dbPath, { readonly: false, create: true });
      ensureCoreFase1Schema(db);
    }
    return db;
  };

  const matchRoute = (pathname: string) => {
    const isCoreStatus = pathname === '/api/sorbit-core/status';
    const maybeAuth =
      enabledModules.has('auth') &&
      (pathname === '/login' ||
        pathname === '/logout' ||
        pathname.startsWith('/api/auth/') ||
        pathname.startsWith('/api/webui/'));
    const maybeSettings =
      isCoreStatus ||
      (enabledModules.has('settings') && (pathname === '/api/settings' || pathname === '/api/settings/client')) ||
      (enabledModules.has('system') &&
        (pathname === '/api/system/info' || pathname === '/api/system/current-user'));
    const maybeFs =
      (enabledModules.has('fs') && FASE1_FS_PATHS.has(pathname)) ||
      (enabledModules.has('shell') && FASE1_SHELL_PATHS.has(pathname));
    const maybeAgents =
      enabledModules.has('agents') && pathname.startsWith('/api/agents') && !pathname.endsWith('/avatar');
    const maybeAssistants =
      enabledModules.has('assistants') && pathname.startsWith('/api/assistants') && !pathname.endsWith('/avatar');
    const maybeSkills =
      enabledModules.has('skills') && pathname.startsWith('/api/skills') && pathname !== '/api/skills/import';
    const maybeProviders = enabledModules.has('providers') && pathname.startsWith('/api/providers');
    const maybeExtensions = enabledModules.has('extensions') && pathname.startsWith('/api/extensions');
    const maybeStubs =
      enabledModules.has('stubs') &&
      (pathname.startsWith('/api/channel') ||
        pathname.startsWith('/api/remote-agents') ||
        pathname.startsWith('/api/hub') ||
        pathname === '/api/google/subscription-status' ||
        pathname === '/api/bedrock/test-connection');
    return {
      any:
        maybeAuth ||
        maybeSettings ||
        maybeFs ||
        maybeAgents ||
        maybeAssistants ||
        maybeSkills ||
        maybeProviders ||
        maybeExtensions ||
        maybeStubs,
      maybeAuth,
      maybeSettings,
      maybeFs,
      maybeAgents,
      maybeAssistants,
      maybeSkills,
      maybeProviders,
      maybeExtensions,
      maybeStubs,
    };
  };

  return {
    enabledModules,
    dbPath,
    shouldHandle(url: URL): boolean {
      return matchRoute(url.pathname).any;
    },
    async handleRequest(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
      const m = matchRoute(url.pathname);
      if (!m.any) {
        return false;
      }

      const activeDb = getDb();

      if (m.maybeAuth && (await handleAuthRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeSettings && (await handleSettingsRoutes(req, res, url, activeDb, config, sessions, enabledModules)))
        return true;
      if (m.maybeFs && (await handleFsAndShellRoutes(req, res, url, activeDb, config, sessions, enabledModules)))
        return true;
      if (m.maybeAgents && (await handleAgentsRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeAssistants && (await handleAssistantsRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeSkills && (await handleSkillsRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeProviders && (await handleProvidersRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeExtensions && (await handleExtensionsRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeStubs && (await handleFase2StubRoutes(req, res, url, activeDb, config, sessions))) return true;

      return false;
    },
    async authenticateRequest(req: IncomingMessage): Promise<SorbitAuthUser | null> {
      return sessions.authenticateRequest(req, getDb(), config);
    },
    clearAuthCache(): void {
      sessions.clearFallbackCache();
    },
    close(): void {
      if (db) {
        db.close();
        db = null;
      }
    },
  };
}
