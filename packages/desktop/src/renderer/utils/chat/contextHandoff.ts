/**
 * Utilitas Ringkas Sesi (/compact) & Estafet ke Chat Baru (gaya Claude Code / Antigravity).
 */

import type { TMessage } from '@/common/chat/chatLib';

const MAX_SNIPPET_CHARS = 280;
const MAX_HANDOFF_MESSAGES = 6;

export const DEFAULT_COMPACT_PROMPT =
  'Tolong ringkas percakapan kita sejauh ini secara padat dan terstruktur: (1) tujuan utama, (2) keputusan dan perubahan berkas yang sudah selesai, serta (3) status terkini dan langkah berikutnya. Jadikan ringkasan ini patokan agar konteks sesi tetap lega dan tajam.';

/**
 * Jika agen mendukung perintah slash bawaan `/compact`, gunakan langsung `/compact`;
 * jika tidak, kirim instruksi ringkas terstruktur agar tetap jalan di semua agen.
 */
export function buildCompactCommand(slashCommands?: Array<{ name?: string }>): string {
  const hasNativeCompact = Boolean(
    slashCommands?.some((cmd) => typeof cmd?.name === 'string' && cmd.name.replace(/^\//, '').toLowerCase() === 'compact')
  );
  return hasNativeCompact ? '/compact' : DEFAULT_COMPACT_PROMPT;
}

function cleanSnippet(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, '[blok kode]')
    .replace(/\s+/g, ' ')
    .trim();
}

function trimText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Merangkai prompt estafet bersih dari pesan terakhir percakapan aktif
 * untuk membuka obrolan baru dengan konteks 0% yang tetap nyambung.
 */
export function buildHandoffPrompt(
  messages: TMessage[],
  opts?: { workspace?: string; agentName?: string }
): string {
  const textMessages = messages.filter(
    (msg): msg is Extract<TMessage, { type: 'text' }> =>
      msg.type === 'text' && typeof msg.content?.content === 'string' && msg.content.content.trim().length > 0
  );

  const recent = textMessages.slice(-MAX_HANDOFF_MESSAGES);
  const lines: string[] = [
    'Lanjutkan pekerjaan dari sesi sebelumnya dengan konteks segar:',
  ];

  if (opts?.workspace) {
    lines.push(`- Ruang kerja: ${opts.workspace}`);
  }

  if (recent.length > 0) {
    lines.push('', 'Ringkasan alur terakhir:');
    for (const msg of recent) {
      const speaker = msg.position === 'right' ? 'Bos' : opts?.agentName || 'Agen';
      const cleaned = cleanSnippet(msg.content.content);
      if (!cleaned) continue;
      lines.push(`- **${speaker}:** ${trimText(cleaned, MAX_SNIPPET_CHARS)}`);
    }
  }

  lines.push('', 'Mohon konfirmasi singkat pemahaman konteks di atas lalu lanjutkan langkah berikutnya.');
  return lines.join('\n');
}
