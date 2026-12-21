/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export interface QuickReplyOption {
  id: string;
  label: string;
  value: string;
}

export interface DecisionOption {
  id: string;
  number?: number;
  title: string;
  description?: string;
  recommended?: boolean;
  value: string;
}

export interface DecisionCardData {
  question?: string;
  options: DecisionOption[];
  allowAll?: boolean;
}

const MAX_QUICK_REPLIES = 4;
const MAX_DECISION_OPTIONS = 4;
const DECISION_BLOCK_RE = /```(?:sorbit-pilihan|pilihan)\s*\n([\s\S]*?)```/i;

/**
 * Menghapus blok pagar ```sorbit-pilihan``` dari isi markdown agar tidak
 * muncul mentah sebagai JSON di chat (digantikan kartu interaktif).
 */
export function stripDecisionBlock(rawText: string): string {
  if (!rawText || typeof rawText !== 'string') return rawText;
  return rawText.replace(DECISION_BLOCK_RE, '').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Strip fenced code blocks so numbered lists or prompts inside code examples
 * never trigger false-positive quick-reply buttons.
 */
function stripCodeBlocks(text: string): string {
  return text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]+`/g, (match) => match.slice(1, -1));
}

function detectNumberedChoices(cleanText: string): number[] {
  const lines = cleanText.split(/\r?\n/);
  const found = new Set<number>();
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    // Matches "1. ...", "1) ...", "**1.** ...", "- #1 ...", "### 1. ...", "Proyek 1: ..."
    const match = line.match(
      /^(?:[-*•]\s*)?(?:#{1,4}\s*)?(?:\*\*)?(?:#|opsi\s+|pilihan\s+|proyek\s+)?([1-5])(?:[.)\]:—–-]|\s+[—–-])(?:\*\*)?\s+\S/i
    );
    if (match) {
      found.add(Number(match[1]));
    }
  }

  // Must start from 1 and have at least 2 sequential choices (1, 2, ...)
  if (!found.has(1) || !found.has(2)) return [];
  const sequential: number[] = [];
  for (let n = 1; n <= 5; n++) {
    if (found.has(n)) {
      sequential.push(n);
    } else {
      break;
    }
  }
  return sequential.length >= 2 ? sequential : [];
}

/**
 * Extract concise 1-tap quick-reply suggestions from the latest AI message.
 * Designed to avoid false positives on regular informational replies.
 */
export function extractQuickReplies(rawText: string): QuickReplyOption[] {
  if (!rawText || typeof rawText !== 'string') return [];
  const trimmed = rawText.trim();
  if (trimmed.length < 8) return [];

  const clean = stripCodeBlocks(trimmed);
  const lower = clean.toLowerCase();
  const tail = clean.slice(-420);
  const tailLower = tail.toLowerCase();

  const options: QuickReplyOption[] = [];
  const seenValues = new Set<string>();
  const pushOption = (id: string, label: string, value: string) => {
    const key = value.trim().toLowerCase();
    if (!key || seenValues.has(key) || options.length >= MAX_QUICK_REPLIES) return;
    seenValues.add(key);
    options.push({ id, label, value });
  };

  // 1. Safe restart permission prompt
  const asksRestart =
    (lower.includes('sorbit-restart-aman') || lower.includes('restart aman')) &&
    /(izin|jalankan|balas|konfirmasi|silakan|boleh|mau|\?)/i.test(tailLower);
  if (asksRestart) {
    pushOption('restart-aman', 'Jalankan restart aman', 'Jalankan restart aman sekarang');
  }

  // 2. Numbered choices (only when the message actually invites a selection)
  const numbered = detectNumberedChoices(clean);
  const invitesSelection =
    /(pilih|pilihan|nomor|opsi|mau mulai|mau lanjut|mana dulu|mana yang|yang mana|rekomendasi|saran|proyek.*pagi|sekaligus|berurutan|\?)/i.test(
      tailLower
    ) || /(pilihan proyek|saran perbaikan|saran perkembangan|mau upgrade apa)/i.test(lower);

  if (numbered.length >= 2 && invitesSelection) {
    const maxButtons = numbered.length >= 3 ? 3 : numbered.length;
    for (let i = 0; i < maxButtons; i++) {
      const n = numbered[i];
      pushOption(`choice-${n}`, `Pilih ${n}`, `Pilih nomor ${n}`);
    }
    if (numbered.length >= 3 && options.length < MAX_QUICK_REPLIES) {
      pushOption('choice-all', 'Semuanya', 'Semuanya, berurutan ya');
    }
  }

  // 3. Explicit "gas" / approval prompt
  const asksGas =
    /(?:ketik|balas|bilang|tunggu(?:\s+kata)?|ucapkan)\s*[“"'*`]?gas[”"'*`]?/i.test(tail) ||
    /(?:tinggal\s+balas|kalau\s+cocok|jika\s+cocok|siap\s+dikerjakan).{0,40}\bgas\b/i.test(tailLower);
  if (asksGas) {
    pushOption('confirm-gas', 'Gas', 'Gas');
  }

  // 4. Generic confirmation question at the end (only if nothing else matched)
  if (options.length === 0) {
    const asksYesNo =
      /(mau saya|boleh saya|perlu saya|apakah mau|lanjutkan sekarang|lanjut sekarang|mau lanjut|cocok\?|setuju\?|sekarang\?)/i.test(
        tailLower
      ) && tail.includes('?');
    if (asksYesNo) {
      pushOption('yes-continue', 'Ya, lanjutkan', 'Ya, lanjutkan');
      pushOption('skip', 'Skip dulu', 'Skip dulu');
    }
  }

  return options.slice(0, MAX_QUICK_REPLIES);
}

function cleanMarkdownInline(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function trimLabel(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

function parseExplicitDecisionBlock(rawText: string): DecisionCardData | null {
  const match = rawText.match(DECISION_BLOCK_RE);
  if (!match?.[1]) return null;
  try {
    const parsed = JSON.parse(match[1].trim()) as {
      question?: unknown;
      pertanyaan?: unknown;
      allowAll?: unknown;
      options?: unknown;
      pilihan?: unknown;
    };
    const rawOptions = Array.isArray(parsed.options)
      ? parsed.options
      : Array.isArray(parsed.pilihan)
        ? parsed.pilihan
        : [];
    const options: DecisionOption[] = [];
    for (let i = 0; i < rawOptions.length && options.length < MAX_DECISION_OPTIONS; i++) {
      const item = rawOptions[i];
      if (!item || typeof item !== 'object') continue;
      const obj = item as {
        id?: unknown;
        title?: unknown;
        label?: unknown;
        description?: unknown;
        deskripsi?: unknown;
        recommended?: unknown;
        rekomendasi?: unknown;
        value?: unknown;
      };
      const rawTitle = typeof obj.title === 'string' ? obj.title : typeof obj.label === 'string' ? obj.label : '';
      const title = trimLabel(cleanMarkdownInline(rawTitle), 64);
      if (!title) continue;
      const rawDesc =
        typeof obj.description === 'string'
          ? obj.description
          : typeof obj.deskripsi === 'string'
            ? obj.deskripsi
            : '';
      const description = rawDesc ? trimLabel(cleanMarkdownInline(rawDesc), 110) : undefined;
      const num = i + 1;
      const value = typeof obj.value === 'string' && obj.value.trim() ? obj.value.trim() : `Pilih nomor ${num}: ${title}`;
      options.push({
        id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `decision-${num}`,
        number: num,
        title,
        description,
        recommended: Boolean(obj.recommended ?? obj.rekomendasi),
        value,
      });
    }
    if (options.length < 2) return null;
    const questionRaw =
      typeof parsed.question === 'string'
        ? parsed.question
        : typeof parsed.pertanyaan === 'string'
          ? parsed.pertanyaan
          : undefined;
    return {
      question: questionRaw ? trimLabel(cleanMarkdownInline(questionRaw), 90) : undefined,
      options,
      allowAll: typeof parsed.allowAll === 'boolean' ? parsed.allowAll : options.length >= 3,
    };
  } catch {
    return null;
  }
}

const RECOMMENDED_RE = /\((?:direkomendasikan|rekomendasi|recommended)\)|\b(?:direkomendasikan|paling disarankan|paling cocok|recommended)\b|⭐/i;

/**
 * Mengekstrak Kartu Pilihan Keputusan (ala Antigravity ask_question / Claude Code):
 * 1) Blok terstruktur ```sorbit-pilihan``` JSON (prioritas utama), atau
 * 2) Daftar pilihan bernomor alami di jawaban AI yang mengajak Bos memilih.
 */
export function extractDecisionCard(rawText: string): DecisionCardData | null {
  if (!rawText || typeof rawText !== 'string') return null;

  const explicit = parseExplicitDecisionBlock(rawText);
  if (explicit) return explicit;

  const clean = stripCodeBlocks(rawText.trim());
  if (clean.length < 20) return null;

  const tail = clean.slice(-460);
  const tailLower = tail.toLowerCase();
  const lower = clean.toLowerCase();
  const invitesSelection =
    /(pilih|pilihan|nomor|opsi|mau mulai|mau lanjut|mana dulu|mana yang|yang mana|rekomendasi|saran|proyek.*pagi|sekaligus|berurutan|\?)/i.test(
      tailLower
    ) || /(pilihan proyek|saran perbaikan|saran perkembangan|mau upgrade apa)/i.test(lower);

  if (!invitesSelection) return null;

  const lines = clean.split(/\r?\n/);
  const byNumber = new Map<number, DecisionOption>();
  const lineRe =
    /^(?:[-*•]\s*)?(?:#{1,4}\s*)?(?:\*\*)?(?:#|opsi\s+|pilihan\s+|proyek\s+)?([1-4])(?:[.)\]:—–-]|\s+[—–-])(?:\*\*)?\s+(.+)$/i;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(lineRe);
    if (!match) continue;
    const num = Number(match[1]);
    if (byNumber.has(num)) continue;

    const rest = match[2].trim();
    const recommended = RECOMMENDED_RE.test(rest);
    const cleanedRest = rest
      .replace(/\s*\((?:direkomendasikan|rekomendasi|recommended)\)\s*/gi, ' ')
      .replace(/⭐/g, '')
      .trim();

    // Pisahkan judul (teks tebal atau bagian sebelum pemisah : / — / – / - ) dan deskripsi singkat
    let titlePart = cleanedRest;
    let descPart = '';

    const boldMatch = cleanedRest.match(/^\*\*([^*]{2,90})\*\*\s*(?:[:—–-]\s*)?(.*)$/);
    if (boldMatch) {
      titlePart = boldMatch[1];
      descPart = boldMatch[2] || '';
    } else {
      const splitMatch = cleanedRest.match(/^([^:—–\n]{4,72}?)\s*(?:[:—–]|\s-\s)\s+(.+)$/);
      if (splitMatch) {
        titlePart = splitMatch[1];
        descPart = splitMatch[2];
      }
    }

    const title = trimLabel(cleanMarkdownInline(titlePart), 56);
    const description = descPart ? trimLabel(cleanMarkdownInline(descPart), 96) : undefined;
    if (title.length < 4) continue;

    byNumber.set(num, {
      id: `decision-${num}`,
      number: num,
      title,
      description,
      recommended,
      value: `Pilih nomor ${num} (${title})`,
    });
  }

  if (!byNumber.has(1) || !byNumber.has(2)) return null;
  const sequential: DecisionOption[] = [];
  for (let n = 1; n <= MAX_DECISION_OPTIONS; n++) {
    const opt = byNumber.get(n);
    if (opt) {
      sequential.push(opt);
    } else {
      break;
    }
  }
  if (sequential.length < 2) return null;

  // Cari kalimat tanya penutup sebagai judul kartu (bila singkat & jelas)
  const tailLines = lines
    .slice(-5)
    .map((l) => cleanMarkdownInline(l))
    .filter((l) => l.length >= 10 && l.length <= 100 && l.endsWith('?'));
  const question = tailLines[tailLines.length - 1];

  return {
    question,
    options: sequential,
    allowAll: sequential.length >= 3,
  };
}
