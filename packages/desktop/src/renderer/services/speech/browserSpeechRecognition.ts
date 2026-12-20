/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SpeechToTextConfig } from '@/common/types/provider/speech';

export interface BrowserSpeechHandle {
  stop: () => void;
  abort: () => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike | undefined;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error?: string;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isBrowserSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function hasConfiguredPaidStt(config?: SpeechToTextConfig | null): boolean {
  if (!config || !config.enabled) return false;
  if (config.provider === 'deepgram') {
    return Boolean(config.deepgram?.api_key?.trim());
  }
  if (config.provider === 'openai') {
    return Boolean(config.openai?.api_key?.trim());
  }
  return false;
}

export function startBrowserSpeechRecognition(opts: {
  lang?: string;
  onUpdate: (fullText: string) => void;
  onEnd: (finalText: string) => void;
  onError: (code: 'permission-denied' | 'audio-capture' | 'network' | 'aborted' | 'unknown') => void;
}): BrowserSpeechHandle | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) return null;

  const recognition = new Ctor();
  recognition.lang = opts.lang || 'id-ID';
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finalizedText = '';
  let latestCombined = '';
  let finished = false;
  let aborted = false;

  const emitFinal = () => {
    if (finished) return;
    finished = true;
    if (!aborted) {
      opts.onEnd(latestCombined.trim());
    }
  };

  recognition.addEventListener('result', (rawEvent) => {
    const event = rawEvent as SpeechRecognitionEventLike;
    let interim = '';
    const finals: string[] = [];
    for (let i = 0; i < event.results.length; i += 1) {
      const result = event.results[i];
      const text = result?.[0]?.transcript?.trim() ?? '';
      if (!text) continue;
      if (result?.isFinal) {
        finals.push(text);
      } else {
        interim = interim ? `${interim} ${text}` : text;
      }
    }
    finalizedText = finals.join(' ').trim();
    latestCombined = [finalizedText, interim].filter(Boolean).join(' ').trim();
    opts.onUpdate(latestCombined);
  });

  recognition.addEventListener('error', (rawEvent) => {
    const event = rawEvent as SpeechRecognitionErrorEventLike;
    const err = event.error || '';
    if (err === 'no-speech') {
      return;
    }
    if (err === 'aborted') {
      aborted = true;
      finished = true;
      opts.onError('aborted');
      return;
    }
    finished = true;
    if (err === 'not-allowed' || err === 'service-not-allowed') {
      opts.onError('permission-denied');
    } else if (err === 'audio-capture') {
      opts.onError('audio-capture');
    } else if (err === 'network') {
      opts.onError('network');
    } else {
      opts.onError('unknown');
    }
  });

  recognition.addEventListener('end', () => {
    emitFinal();
  });

  try {
    recognition.start();
  } catch {
    finished = true;
    opts.onError('audio-capture');
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        emitFinal();
      }
    },
    abort: () => {
      aborted = true;
      finished = true;
      try {
        recognition.abort();
      } catch {
        // Ignore browser abort errors
      }
    },
  };
}
