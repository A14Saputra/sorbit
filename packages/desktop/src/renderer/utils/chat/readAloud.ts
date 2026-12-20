/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Clean Markdown text into natural spoken prose suitable for Web Speech API.
 */
export function stripMarkdownForSpeech(rawText: string): string {
  if (!rawText || typeof rawText !== 'string') return '';
  let text = rawText;

  // Remove internal Sorbit/AionUi marker blocks
  text = text.replace(/\[\[SORBIT_MEMORI\]\][\s\S]*?\[\[\/SORBIT_MEMORI\]\]/g, ' ');
  text = text.replace(/\[\[AION_FILES\]\][\s\S]*$/g, ' ');
  text = text.replace(/\[\[AION_SESSIONS\]\][\s\S]*?\[\[\/AION_SESSIONS\]\]/g, ' ');

  // Replace fenced code blocks with a short spoken placeholder
  text = text.replace(/```[\s\S]*?```/g, ' Cuplikan kode. ');

  // Images: ![alt](url) -> alt
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');

  // Markdown links: [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

  // Bare URLs -> "tautan"
  text = text.replace(/https?:\/\/\S+/g, 'tautan');

  // Inline code backticks
  text = text.replace(/`([^`\n]+)`/g, '$1');

  // Table separators and pipes
  text = text.replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, ' ');
  text = text.replace(/\|/g, ', ');

  // Headings, blockquotes, bullets, horizontal rules
  text = text.replace(/^\s*#{1,6}\s+/gm, '');
  text = text.replace(/^\s*>\s?/gm, '');
  text = text.replace(/^\s*[-*•]\s+/gm, '');
  text = text.replace(/^\s*([-*_])\1{2,}\s*$/gm, ' ');

  // Bold / italic / strikethrough markers
  text = text.replace(/(\*\*|__|\*|~~)/g, '');

  // Normalize line breaks into natural pauses and collapse whitespace
  text = text.replace(/\r?\n{2,}/g, '. ');
  text = text.replace(/\r?\n/g, ', ');
  text = text.replace(/\s{2,}/g, ' ');
  text = text.replace(/([.,!?])\s*[.,]+/g, '$1');

  return text.trim();
}

/**
 * Split long speech text into ~220-char sentence chunks so mobile Chrome's
 * SpeechSynthesis engine does not silently stall mid-paragraph.
 */
export function splitSpeechChunks(text: string, maxLen = 220): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const sentences = clean.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = '';

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
    current = '';
  };

  for (const sentence of sentences) {
    if (!sentence) continue;
    if (sentence.length > maxLen) {
      flush();
      // Hard-wrap overly long sentence on word boundaries
      const words = sentence.split(/\s+/);
      let part = '';
      for (const word of words) {
        if (!part) {
          part = word;
        } else if (part.length + 1 + word.length <= maxLen) {
          part += ` ${word}`;
        } else {
          chunks.push(part);
          part = word;
        }
      }
      if (part) chunks.push(part);
      continue;
    }

    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxLen) {
      current += ` ${sentence}`;
    } else {
      flush();
      current = sentence;
    }
  }
  flush();
  return chunks;
}

export function isReadAloudSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.speechSynthesis?.speak === 'function' &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

type Listener = (activeId: string | null) => void;

let activeMessageId: string | null = null;
let playbackToken = 0;
const listeners = new Set<Listener>();

function notifyListeners(): void {
  for (const fn of listeners) {
    fn(activeMessageId);
  }
}

export function getActiveReadAloudId(): string | null {
  return activeMessageId;
}

export function subscribeReadAloud(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function stopReadAloud(): void {
  playbackToken += 1;
  activeMessageId = null;
  if (isReadAloudSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore browser speech cancel quirks.
    }
  }
  notifyListeners();
}

function pickIndonesianVoice(): SpeechSynthesisVoice | null {
  if (!isReadAloudSupported()) return null;
  try {
    const voices = window.speechSynthesis.getVoices() || [];
    const exact = voices.find((v) => v.lang.toLowerCase() === 'id-id');
    if (exact) return exact;
    const prefix = voices.find((v) => v.lang.toLowerCase().startsWith('id'));
    return prefix ?? null;
  } catch {
    return null;
  }
}

/**
 * Toggle reading an AI message aloud. Returns true if speech started, false if stopped or unsupported.
 */
export function toggleReadAloud(messageId: string, rawText: string): boolean {
  if (activeMessageId === messageId) {
    stopReadAloud();
    return false;
  }

  if (!isReadAloudSupported()) return false;
  const spoken = stripMarkdownForSpeech(rawText);
  const chunks = splitSpeechChunks(spoken);
  if (chunks.length === 0) return false;

  stopReadAloud();
  const token = ++playbackToken;
  activeMessageId = messageId;
  notifyListeners();

  const voice = pickIndonesianVoice();
  const synth = window.speechSynthesis;

  const speakIndex = (idx: number) => {
    if (token !== playbackToken) return;
    if (idx >= chunks.length) {
      activeMessageId = null;
      notifyListeners();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(chunks[idx]);
    utterance.lang = voice?.lang || 'id-ID';
    if (voice) utterance.voice = voice;
    utterance.rate = 1.02;
    utterance.addEventListener('end', () => {
      speakIndex(idx + 1);
    });
    utterance.addEventListener('error', () => {
      if (token === playbackToken) {
        activeMessageId = null;
        notifyListeners();
      }
    });
    try {
      synth.speak(utterance);
    } catch {
      if (token === playbackToken) {
        activeMessageId = null;
        notifyListeners();
      }
    }
  };

  speakIndex(0);
  return true;
}
