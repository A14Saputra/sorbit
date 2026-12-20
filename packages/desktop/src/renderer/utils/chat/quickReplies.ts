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

const MAX_QUICK_REPLIES = 4;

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
