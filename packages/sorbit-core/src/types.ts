/**
 * Tipe inti mesin backend asli Sorbit (`@sorbit/core`).
 */

export type SorbitCoreModule =
  | 'auth'
  | 'settings'
  | 'system'
  | 'fs'
  | 'shell'
  | 'agents'
  | 'assistants'
  | 'skills'
  | 'providers'
  | 'extensions'
  | 'stubs'
  | 'ws'
  | 'conversations'
  | 'upload'
  | 'projects'
  | 'sidebar'
  | 'teams'
  | 'cron'
  | 'mcp'
  | 'office';

export const ALL_FASE1_MODULES: readonly SorbitCoreModule[] = ['auth', 'settings', 'system', 'fs', 'shell'];

export const ALL_FASE2_MODULES: readonly SorbitCoreModule[] = [
  'agents',
  'assistants',
  'skills',
  'providers',
  'extensions',
  'stubs',
];

export const ALL_FASE3_MODULES: readonly SorbitCoreModule[] = ['ws', 'conversations', 'upload', 'projects', 'sidebar'];

export const ALL_FASE4_MODULES: readonly SorbitCoreModule[] = ['teams'];

export const ALL_FASE5_MODULES: readonly SorbitCoreModule[] = ['cron', 'mcp', 'office'];

export const ALL_IMPLEMENTED_MODULES: readonly SorbitCoreModule[] = [
  ...ALL_FASE1_MODULES,
  ...ALL_FASE2_MODULES,
  ...ALL_FASE3_MODULES,
  ...ALL_FASE4_MODULES,
  ...ALL_FASE5_MODULES,
];

export type SorbitAuthUser = {
  id: string;
  username: string;
  userType: string;
  sessionGeneration: number;
};

export type SorbitCoreDirs = {
  cacheDir: string;
  workDir: string;
  logDir: string;
};

export type SorbitCoreConfig = {
  /** Direktori data utama Sorbit (misal ~/.sorbit). */
  dataDir: string;
  /** Path berkas SQLite aktif. Default: <dataDir>/sorbit.db bila ada, atau <dataDir>/aionui-backend.db selama masa transisi. */
  dbPath?: string;
  /** Direktori sistem untuk GET /api/system/info. */
  dirs?: SorbitCoreDirs;
  /** Direktori ekstensi (opsional; default env SORBIT_EXTENSIONS_PATH atau <dataDir>/extensions). */
  extensionsDir?: string;
  /** Direktori builtin-skills (opsional; default env SORBIT_BUILTIN_SKILLS_PATH atau <dataDir>/builtin-skills). */
  builtinSkillsDir?: string;
  /** Modul aktif untuk pola Strangler Fig (diambil dari env SORBIT_CORE_MODULES bila tidak diset). */
  enabledModules?: ReadonlySet<SorbitCoreModule>;
  /** Port backend transisi (untuk validasi sesi fallback ketika modul `auth` belum diambil alih). */
  fallbackBackendPort?: number;
  /** Akar direktori kerja yang diizinkan diakses lewat /api/fs/* (selain direktori proyek di DB). */
  allowedFsRoots?: string[];
  /** Override verifikator sesi transisi (berguna untuk pengujian & integrasi static-server). */
  verifyFallbackSession?: (cookieHeader: string) => Promise<SorbitAuthUser | null>;
};

export type SorbitCookiePolicy = {
  secure: boolean;
  sameSite: 'Lax' | 'Strict';
};
