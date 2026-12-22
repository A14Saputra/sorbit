/**
 * Kontrak biner backend terkompilasi (`aioncore`) & normalisasi merek Sorbit.
 *
 * Seluruh pengenal wire/ABI yang masih tertanam permanen di biner ELF `aioncore`
 * dikurung di satu berkas ini agar sisa kode TypeScript 100% bersih berlabel Sorbit
 * dan siap diganti secara terisolasi saat migrasi mesin `sorbit-core` (Opsi 3).
 */

export const BACKEND_CONTRACT = {
  /** Nama biner mesin backend terkompilasi saat ini. */
  binaryName: 'aioncore',
  /** Nama berkas SQLite yang dibuka langsung oleh biner backend. */
  databaseFile: 'aionui-backend.db',
  /** Nama cookie sesi autentikasi dari crate auth biner backend. */
  sessionCookie: 'aionui-session',
  /** ID internal asisten butler bawaan biner backend. */
  butlerAssistantId: 'aionui-assistant',
  /** Nama manifest ekstensi yang dibaca oleh loader biner backend. */
  extensionManifestFile: 'aion-extension.json',
  /** Nilai wire `agent_type` / `backend` untuk agen CLI bawaan Sorbit. */
  builtinCliAgentType: 'aionrs',
  /** Direktori unggahan sementara biner backend. */
  managedUploadDir: '/tmp/aionui',
  /** Penanda daftar berkas lampiran pada pesan masuk biner backend. */
  filesMarker: '[[AION_FILES]]',
} as const;

export const SORBIT_CLI_DISPLAY_NAME = 'Sorbit CLI';
export const SORBIT_BRAND_LOGO_URL = '/pwa/icon-192.png';

/**
 * Menormalkan label merek lama yang berasal dari biner backend/database
 * agar seluruh antarmuka pengguna 100% tampil sebagai Sorbit.
 */
export function normalizeSorbitBrandName(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return value;
  if (/^aion\s*cli$/i.test(trimmed)) {
    return SORBIT_CLI_DISPLAY_NAME;
  }
  return value
    .replace(/\bAion\s+CLI\b/gi, SORBIT_CLI_DISPLAY_NAME)
    .replace(/\bAionUi\b/gi, 'Sorbit')
    .replace(/\bAionCore\b/gi, 'Sorbit Core')
    .replace(/\bAionHub\b/gi, 'Sorbit Hub');
}

/**
 * Mengalihkan URL ikon merek lama (`/api/assets/logos/brand/aion.svg`, dll.)
 * ke ikon resmi Sorbit agar tidak pernah menampilkan logo lama.
 */
export function normalizeSorbitBrandLogo(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (/(?:^|\/)logos\/brand\/aion\.svg(?:[?#].*)?$/i.test(trimmed) || /aionui_logo/i.test(trimmed)) {
    return SORBIT_BRAND_LOGO_URL;
  }
  return trimmed;
}

/**
 * Mengubah nama tampilan skill bawaan (`aionui-*`) menjadi `sorbit-*` di antarmuka
 * sambil mempertahankan ID backend asli saat operasi klik/toggle/hapus.
 */
export function normalizeSorbitSkillLabel(name: string): string {
  if (!name) return name;
  return name.replace(/^aionui-/i, 'sorbit-');
}
