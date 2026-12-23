/**
 * Router Strangler Fig `@sorbit/core` (Fase 0 + Fase 1).
 *
 * Merutekan permintaan HTTP ke modul `@sorbit/core` yang diaktifkan lewat
 * `SORBIT_CORE_MODULES` (atau `config.enabledModules`). Modul yang belum
 * diaktifkan otomatis mengembalikan `false` agar `static-server` meneruskannya
 * ke backend transisi tanpa gangguan.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAuthRoutes } from './auth/routes.js';
import { SorbitSessionManager } from './auth/session.js';
import { ensureCoreFase1Schema, openSorbitDb, resolveActiveDbPath, type SorbitDb } from './db/sqlite.js';
import { handleFsAndShellRoutes } from './fs/routes.js';
import { handleSettingsRoutes } from './settings/routes.js';
import { ALL_FASE1_MODULES, type SorbitAuthUser, type SorbitCoreConfig, type SorbitCoreModule } from './types.js';

const VALID_MODULES = new Set<string>(ALL_FASE1_MODULES);

export function parseSorbitCoreModules(raw: string | undefined): Set<SorbitCoreModule> {
  const result = new Set<SorbitCoreModule>();
  if (!raw) return result;
  for (const token of raw.split(',')) {
    const clean = token.trim().toLowerCase();
    if (!clean) continue;
    if (clean === 'all' || clean === 'fase1' || clean === '*') {
      for (const mod of ALL_FASE1_MODULES) result.add(mod);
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

  return {
    enabledModules,
    dbPath,
    async handleRequest(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
      const pathname = url.pathname;
      const isCoreStatus = pathname === '/api/sorbit-core/status';
      if (enabledModules.size === 0 && !isCoreStatus) {
        return false;
      }

      // Cek apakah route termasuk kandidat Fase 1 sebelum membuka DB secara lazy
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
        (enabledModules.has('fs') && pathname.startsWith('/api/fs/') && !pathname.startsWith('/api/fs/watch')) ||
        (enabledModules.has('shell') && pathname.startsWith('/api/shell/'));

      if (!maybeAuth && !maybeSettings && !maybeFs) {
        return false;
      }

      const activeDb = getDb();

      if (maybeAuth && (await handleAuthRoutes(req, res, url, activeDb, config, sessions))) {
        return true;
      }
      if (maybeSettings && (await handleSettingsRoutes(req, res, url, activeDb, config, sessions, enabledModules))) {
        return true;
      }
      if (maybeFs && (await handleFsAndShellRoutes(req, res, url, activeDb, config, sessions, enabledModules))) {
        return true;
      }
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
