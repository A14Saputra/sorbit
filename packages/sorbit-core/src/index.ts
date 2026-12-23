/**
 * Entry point publik `@sorbit/core` (Mesin Backend Asli Sorbit).
 */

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
export { migrateSorbitDatabase, type MigrateDbOptions, type MigrationReport, type TableAuditRow } from './db/migrator.js';
export { ensureCoreFase1Schema, openSorbitDb, resolveActiveDbPath, type SorbitDb, type SorbitStatement } from './db/sqlite.js';
export { createSorbitCoreRouter, parseSorbitCoreModules, type SorbitCoreRouter } from './router.js';
export {
  ALL_FASE1_MODULES,
  type SorbitAuthUser,
  type SorbitCoreConfig,
  type SorbitCoreDirs,
  type SorbitCoreModule,
} from './types.js';
