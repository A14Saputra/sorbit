/**
 * Utilitas pemformatan & penguraian kutipan balasan (Swipe-to-Reply / Reply Quote).
 *
 * Format keluar memakai Markdown blockquote standar (`> [Membalas <Pengirim>]\n> ...`)
 * sehingga ramah untuk semua model LLM sekaligus dapat dirender sebagai kartu kutipan
 * kaca rapi di dalam gelembung chat pengguna.
 */

import type { ReplyQuote } from '@/renderer/utils/emitter';

const MAX_EXCERPT_CHARS = 220;
const REPLY_HEADER_RE = /^\[Membalas\s+(.+)\]$/i;

export interface ParsedReplyQuote {
  senderLabel: string;
  content: string;
}

/**
 * Meringkas teks pesan yang dibalas menjadi kutipan padat & bersih (tanpa blok kode panjang).
 */
export function buildReplyExcerpt(rawText: string, maxChars = MAX_EXCERPT_CHARS): string {
  if (!rawText || typeof rawText !== 'string') return '';
  const cleaned = rawText
    .replace(/```[\s\S]*?```/g, '[blok kode]')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '[gambar]')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/\r?\n{2,}/g, '\n')
    .trim();

  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Menyusun pesan akhir yang dikirim ke agen AI saat pengguna membalas sebuah pesan.
 */
export function formatReplyQuotePrompt(quote: ReplyQuote, userReply: string): string {
  const excerpt = buildReplyExcerpt(quote.content, 360) || quote.content.trim();
  const senderLabel = quote.senderLabel?.trim() || (quote.position === 'right' ? 'Anda' : 'Agen');
  const quotedLines = excerpt
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

  const headerLine = `> [Membalas ${senderLabel}]`;
  const replyBody = userReply.trim();
  if (!replyBody) {
    return `${headerLine}\n${quotedLines}`;
  }
  return `${headerLine}\n${quotedLines}\n\n${userReply}`;
}

/**
 * Menguraikan kutipan balasan di awal pesan pengguna agar UI bisa menampilkannya
 * sebagai kartu kutipan kaca rapi (bukan teks mentah `> ...`).
 */
export function parseReplyQuoteMessage(rawText: string): {
  quote: ParsedReplyQuote | null;
  bodyText: string;
} {
  if (!rawText || !rawText.startsWith('>')) {
    return { quote: null, bodyText: rawText };
  }

  const lines = rawText.split(/\r?\n/);
  const quoteLines: string[] = [];
  let idx = 0;

  while (idx < lines.length && lines[idx].startsWith('>')) {
    quoteLines.push(lines[idx].replace(/^>\s?/, ''));
    idx += 1;
  }

  // Harus ada baris kosong pemisah + isi balasan di bawah kutipan.
  if (quoteLines.length === 0 || idx >= lines.length || lines[idx].trim() !== '') {
    return { quote: null, bodyText: rawText };
  }

  while (idx < lines.length && lines[idx].trim() === '') {
    idx += 1;
  }

  const bodyText = lines.slice(idx).join('\n');
  if (!bodyText.trim()) {
    return { quote: null, bodyText: rawText };
  }

  let senderLabel = 'Pesan sebelumnya';
  let contentLines = quoteLines;

  const headerMatch = quoteLines[0]?.trim().match(REPLY_HEADER_RE);
  if (headerMatch?.[1]) {
    senderLabel = headerMatch[1].trim();
    contentLines = quoteLines.slice(1);
  }

  const content = contentLines.join('\n').trim();
  if (!content) {
    return { quote: null, bodyText: rawText };
  }

  return {
    quote: { senderLabel, content },
    bodyText,
  };
}
