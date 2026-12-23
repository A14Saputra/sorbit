/**
 * Tipe inti mesin backend asli Sorbit (`@sorbit/core`).
 */

export type SorbitCoreModule = 'auth' | 'settings' | 'system' | 'fs' | 'shell';

export const ALL_FASE1_MODULES: readonly SorbitCoreModule[] = ['auth', 'settings', 'system', 'fs', 'shell'];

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
