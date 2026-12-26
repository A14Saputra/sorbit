/**
 * Router Strangler Fig `@sorbit/core` (Fase 0 + Fase 1 + Fase 2 + Fase 3 + Fase 4 + Fase 5).
 *
 * Merutekan seluruh permintaan HTTP & WebSocket `/ws` ke modul `@sorbit/core`
 * yang diaktifkan lewat `SORBIT_CORE_MODULES` (atau `config.enabledModules`).
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { SorbitAcpManager } from './acp/manager.js';
import { handleAgentsRoutes } from './agents/routes.js';
import { handleAssistantsRoutes } from './assistants/routes.js';
import { handleAuthRoutes } from './auth/routes.js';
import { SorbitSessionManager } from './auth/session.js';
import { SorbitCliEngine } from './chat/sorbitCli.js';
import { handleConversationsRoutes } from './conversations/routes.js';
import { handleCronRoutes, SorbitCronScheduler } from './cron/routes.js';
import { ensureCoreFase1Schema, openSorbitDb, resolveActiveDbPath, type SorbitDb } from './db/sqlite.js';
import { handleExtensionsRoutes } from './extensions/routes.js';
import { handleFsAndShellRoutes } from './fs/routes.js';
import { handleMcpRoutes } from './mcp/routes.js';
import { handleOfficeRoutes } from './office/routes.js';
import { SorbitPermissionBroker } from './permissions/broker.js';
import { handleProjectsRoutes } from './projects/routes.js';
import { handleProvidersRoutes } from './providers/routes.js';
import { handleSettingsRoutes } from './settings/routes.js';
import { handleSidebarRoutes } from './sidebar/routes.js';
import { handleSkillsRoutes } from './skills/routes.js';
import { handleFase2StubRoutes } from './stubs/routes.js';
import { handleTeamsRoutes, SorbitTeamOrchestrator } from './teams/routes.js';
import {
  ALL_FASE1_MODULES,
  ALL_FASE2_MODULES,
  ALL_FASE3_MODULES,
  ALL_FASE4_MODULES,
  ALL_FASE5_MODULES,
  ALL_IMPLEMENTED_MODULES,
  type SorbitAuthUser,
  type SorbitCoreConfig,
  type SorbitCoreModule,
} from './types.js';
import { handleUploadRoutes } from './upload/routes.js';
import { SorbitWsHub } from './ws/hub.js';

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
    if (clean === 'fase3') {
      for (const mod of ALL_FASE3_MODULES) result.add(mod);
      continue;
    }
    if (clean === 'fase4') {
      for (const mod of ALL_FASE4_MODULES) result.add(mod);
      continue;
    }
    if (clean === 'fase5') {
      for (const mod of ALL_FASE5_MODULES) result.add(mod);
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
  readonly wsHub: SorbitWsHub;
  readonly acpManager: SorbitAcpManager;
  readonly cliEngine: SorbitCliEngine;
  readonly permissions: SorbitPermissionBroker;
  readonly teamOrchestrator: SorbitTeamOrchestrator;
  readonly cronScheduler: SorbitCronScheduler;
  shouldHandle(url: URL): boolean;
  shouldHandleWs(): boolean;
  handleRequest(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>;
  handleRawWsUpgrade(socket: Duplex, initialBytes: Buffer): Promise<void>;
  authenticateRequest(req: IncomingMessage): Promise<SorbitAuthUser | null>;
  setPublicPort(port: number): void;
  clearAuthCache(): void;
  close(): void;
};

export function createSorbitCoreRouter(config: SorbitCoreConfig): SorbitCoreRouter {
  const enabledModules = config.enabledModules ?? parseSorbitCoreModules(process.env.SORBIT_CORE_MODULES);
  const dbPath = resolveActiveDbPath(config.dataDir, config.dbPath);
  const sessions = new SorbitSessionManager();
  const wsHub = new SorbitWsHub();
  const permissions = new SorbitPermissionBroker(wsHub);
  const acpManager = new SorbitAcpManager(wsHub, permissions, config.dataDir);
  const cliEngine = new SorbitCliEngine(wsHub, config.dataDir);
  const teamOrchestrator = new SorbitTeamOrchestrator(wsHub, acpManager, permissions);
  const helperBinPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../bin/sorbit-helper.mjs');

  let db: SorbitDb | null = null;
  const getDb = (): SorbitDb => {
    if (!db) {
      db = openSorbitDb(dbPath, { readonly: false, create: true });
      ensureCoreFase1Schema(db);
    }
    return db;
  };

  const cronScheduler = new SorbitCronScheduler(getDb, wsHub, acpManager, cliEngine, permissions, config.dataDir);
  if (enabledModules.has('cron')) {
    cronScheduler.start();
  }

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
    const maybeUpload = enabledModules.has('upload') && pathname === '/api/fs/upload';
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
    const maybeConversations =
      enabledModules.has('conversations') &&
      (pathname.startsWith('/api/conversations') || pathname === '/api/messages/search');
    const maybeProjects = enabledModules.has('projects') && pathname.startsWith('/api/projects/');
    const maybeSidebar = enabledModules.has('sidebar') && pathname.startsWith('/api/sidebar');
    const maybeTeams =
      enabledModules.has('teams') &&
      (pathname.startsWith('/api/teams') || pathname === '/api/internal/team-helper');
    const maybeCron = enabledModules.has('cron') && pathname.startsWith('/api/cron/jobs');
    const maybeMcp = enabledModules.has('mcp') && pathname.startsWith('/api/mcp/');
    const maybeOffice =
      enabledModules.has('office') &&
      (pathname === '/api/document/convert' ||
        pathname.startsWith('/api/ppt-preview/') ||
        pathname.startsWith('/api/word-preview/') ||
        pathname.startsWith('/api/excel-preview/'));

    return {
      any:
        maybeAuth ||
        maybeSettings ||
        maybeFs ||
        maybeUpload ||
        maybeAgents ||
        maybeAssistants ||
        maybeSkills ||
        maybeProviders ||
        maybeExtensions ||
        maybeStubs ||
        maybeConversations ||
        maybeProjects ||
        maybeSidebar ||
        maybeTeams ||
        maybeCron ||
        maybeMcp ||
        maybeOffice,
      maybeAuth,
      maybeSettings,
      maybeFs,
      maybeUpload,
      maybeAgents,
      maybeAssistants,
      maybeSkills,
      maybeProviders,
      maybeExtensions,
      maybeStubs,
      maybeConversations,
      maybeProjects,
      maybeSidebar,
      maybeTeams,
      maybeCron,
      maybeMcp,
      maybeOffice,
    };
  };

  return {
    enabledModules,
    dbPath,
    wsHub,
    acpManager,
    cliEngine,
    permissions,
    teamOrchestrator,
    cronScheduler,
    shouldHandle(url: URL): boolean {
      return matchRoute(url.pathname).any;
    },
    shouldHandleWs(): boolean {
      return enabledModules.has('ws');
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
      if (m.maybeUpload && (await handleUploadRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeAgents && (await handleAgentsRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeAssistants && (await handleAssistantsRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeSkills && (await handleSkillsRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeProviders && (await handleProvidersRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeExtensions && (await handleExtensionsRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeStubs && (await handleFase2StubRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (
        m.maybeConversations &&
        (await handleConversationsRoutes(
          req,
          res,
          url,
          activeDb,
          config,
          sessions,
          wsHub,
          acpManager,
          cliEngine,
          permissions
        ))
      ) {
        return true;
      }
      if (m.maybeProjects && (await handleProjectsRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeSidebar && (await handleSidebarRoutes(req, res, url, activeDb, config, sessions, wsHub))) return true;
      if (
        m.maybeTeams &&
        (await handleTeamsRoutes(req, res, url, activeDb, config, sessions, wsHub, acpManager, teamOrchestrator))
      ) {
        return true;
      }
      if (m.maybeCron && (await handleCronRoutes(req, res, url, activeDb, config, sessions, wsHub, cronScheduler))) {
        return true;
      }
      if (m.maybeMcp && (await handleMcpRoutes(req, res, url, activeDb, config, sessions))) return true;
      if (m.maybeOffice && (await handleOfficeRoutes(req, res, url, activeDb, config, sessions))) return true;

      return false;
    },
    async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
      await wsHub.handleUpgrade(req, socket, head, getDb(), config, sessions);
    },
    async handleRawWsUpgrade(socket: Duplex, initialBytes: Buffer): Promise<void> {
      await wsHub.handleRawUpgrade(socket, initialBytes, getDb(), config, sessions);
    },
    async authenticateRequest(req: IncomingMessage): Promise<SorbitAuthUser | null> {
      return sessions.authenticateRequest(req, getDb(), config);
    },
    setPublicPort(port: number): void {
      acpManager.setTeamHelperConfig({
        binPath: helperBinPath,
        baseUrl: `http://127.0.0.1:${port}/api/internal/team-helper`,
        token: teamOrchestrator.helperToken,
      });
    },
    clearAuthCache(): void {
      sessions.clearFallbackCache();
    },
    close(): void {
      cronScheduler.stop();
      wsHub.close();
      const closingDb = db;
      db = null;
      void acpManager.shutdownAll().finally(() => {
        if (closingDb) {
          try {
            closingDb.close();
          } catch {
            // abaikan bila sudah tertutup
          }
        }
      });
    },
  };
}
