/**
 * Pembaca muatan PWA Share Target (`?share_title=...&share_text=...&share_url=...`).
 * Saat Bos memilih "Bagikan → Sorbit" dari Chrome atau aplikasi lain di HP Android,
 * fungsi ini merapikan judul, teks, dan tautan agar siap langsung diproses agen.
 */

export type SharedPayload = {
  title: string;
  text: string;
  url: string;
  formattedPrompt: string;
};

const SHARE_KEYS = ['share_title', 'share_text', 'share_url'] as const;

export function extractSharedPayload(search: string): SharedPayload | null {
  if (!search) return null;
  const params = new URLSearchParams(search);
  const title = (params.get('share_title') || '').trim();
  const text = (params.get('share_text') || '').trim();
  const url = (params.get('share_url') || '').trim();

  if (!title && !text && !url) return null;

  const lines: string[] = [];
  if (title && (!text || !text.includes(title))) {
    lines.push(title);
  }
  if (text) {
    lines.push(text);
  }
  if (url && (!text || !text.includes(url))) {
    lines.push(url);
  }

  const isi = lines.join('\n').trim();
  const formattedPrompt = `Tolong bantu proses kiriman dari HP ini (ringkas poin penting atau beri saran tindakan):\n\n${isi}`;

  return { title, text, url, formattedPrompt };
}

/**
 * Ambil muatan Share Target dari `window.location.search` (atau fallback hash search)
 * lalu bersihkan query parameter dari URL agar refresh tidak menempel ulang.
 */
export function consumeWindowShareTarget(fallbackSearch = ''): SharedPayload | null {
  if (typeof window === 'undefined') return null;

  const fromWindow = extractSharedPayload(window.location.search);
  const payload = fromWindow ?? extractSharedPayload(fallbackSearch);
  if (!payload) return null;

  if (fromWindow) {
    try {
      const cleaned = new URL(window.location.href);
      for (const k of SHARE_KEYS) {
        cleaned.searchParams.delete(k);
      }
      window.history.replaceState(null, '', `${cleaned.pathname}${cleaned.search}${cleaned.hash}`);
    } catch {
      // Abaikan bila history API dibatasi
    }
  }

  return payload;
}
