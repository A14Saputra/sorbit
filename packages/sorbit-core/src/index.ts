/**
 * Entry point publik `@sorbit/core` (Mesin Backend Asli Sorbit — Fase 0–5 Lengkap).
 */

export { AcpProcessClient, type AcpSpawnOptions } from './acp/client.js';
export { SorbitAcpManager, type AcpConfigOptionDto, type ConversationRow, type RuntimeSummaryDto } from './acp/manager.js';
export { isCliCommandInstalled, normalizeAgentIcon, normalizeAgentName } from './agents/routes.js';
export { readAssistantRuleContent, writeAssistantRuleContent } from './assistants/routes.js';
export { generateStrongPassword, hashPassword, verifyPassword } from './auth/password.js';
export {
  buildAuthCookies,
  buildClearAuthCookies,
  loadOrCreateSessionSecret,
  resolveSigningSecret,
  signSessionJwt,
  SORBIT_ACCESS_COOKIE,
  SORBIT_REFRESH_COOKIE,
  SorbitSessionManager,
  verifySessionJwt,
} from './auth/session.js';
export { SorbitCliEngine } from './chat/sorbitCli.js';
export { computeNextRunAt, SorbitCronScheduler } from './cron/routes.js';
export { migrateSorbitDatabase, type MigrateDbOptions, type MigrationReport, type TableAuditRow } from './db/migrator.js';
export { ensureCoreFase1Schema, openSorbitDb, resolveActiveDbPath, type SorbitDb, type SorbitStatement } from './db/sqlite.js';
export { loadExtensionStates, resolveExtensionsDir, saveExtensionState, scanExtensions } from './extensions/loader.js';
export { SorbitPermissionBroker, type AcpPermissionOption, type AcpPermissionOutcome } from './permissions/broker.js';
export { decryptProviderSecret, encryptProviderSecret, loadOrCreateProviderKey } from './providers/crypto.js';
export { createSorbitCoreRouter, parseSorbitCoreModules, type SorbitCoreRouter } from './router.js';
export { parseSkillFrontmatter, resolveSkillsDirs } from './skills/routes.js';
export { SorbitTeamOrchestrator } from './teams/routes.js';
export {
  ALL_FASE1_MODULES,
  ALL_FASE2_MODULES,
  ALL_FASE3_MODULES,
  ALL_FASE4_MODULES,
  ALL_FASE5_MODULES,
  ALL_IMPLEMENTED_MODULES,
  type SorbitAuthUser,
  type SorbitCoreConfig,
  type SorbitCoreDirs,
  type SorbitCoreModule,
} from './types.js';
export { parseMultipartFormData } from './upload/routes.js';
export { encodeWsFrame, SorbitWsHub, tryDecodeWsFrame } from './ws/hub.js';
