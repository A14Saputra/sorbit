/**
 * Mode Rencana (Baca Saja) vs Mode Eksekusi untuk kotak ketik Sorbit
 * (terinspirasi dari Plan Mode di Claude Code & Antigravity).
 */

const STORAGE_PREFIX = 'sorbit.planMode.';

export const PLAN_MODE_TAG = '[MODE RENCANA — BACA SAJA:';
export const PLAN_MODE_DIRECTIVE =
  '[MODE RENCANA — BACA SAJA: Analisis masalah, periksa berkas yang relevan bila perlu, dan susun rencana langkah demi langkah beserta opsi atau risikonya. JANGAN mengedit berkas, JANGAN commit, dan JANGAN menjalankan perintah yang mengubah sistem sampai saya beralih ke Mode Eksekusi atau bilang "Gas".]';

export const PLAN_MODE_EXECUTE_PROMPT = 'Gas, silakan eksekusi rencana di atas sekarang.';

export function loadPlanMode(conversationId?: string): boolean {
  if (!conversationId || typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(`${STORAGE_PREFIX}${conversationId}`) === '1';
  } catch {
    return false;
  }
}

export function savePlanMode(conversationId: string | undefined, enabled: boolean): void {
  if (!conversationId || typeof window === 'undefined') return;
  try {
    const key = `${STORAGE_PREFIX}${conversationId}`;
    if (enabled) {
      window.sessionStorage.setItem(key, '1');
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Abaikan bila storage diblokir.
  }
}

/**
 * Menyisipkan instruksi Mode Rencana ke pesan keluar saat Mode Rencana aktif.
 * Perintah slash (/compact, /btw, dll.) dibiarkan apa adanya.
 */
export function applyPlanModeDirective(message: string, enabled: boolean): string {
  if (!enabled) return message;
  const trimmed = message.trim();
  if (!trimmed) return message;
  if (trimmed.startsWith('/') || trimmed.startsWith(PLAN_MODE_TAG)) return message;
  return `${PLAN_MODE_DIRECTIVE}\n\n${message}`;
}

/**
 * Memisahkan badge Mode Rencana dari tampilan gelembung pesan pengguna agar obrolan tetap bersih.
 */
export function extractPlanModeMessage(raw: string): { isPlanMode: boolean; cleanText: string } {
  if (!raw || !raw.startsWith(PLAN_MODE_TAG)) {
    return { isPlanMode: false, cleanText: raw };
  }
  const endIdx = raw.indexOf(']');
  if (endIdx === -1) {
    return { isPlanMode: false, cleanText: raw };
  }
  const cleanText = raw.slice(endIdx + 1).replace(/^\s+/, '');
  return { isPlanMode: true, cleanText: cleanText || raw };
}
