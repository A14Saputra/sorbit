import { describe, expect, it } from 'vitest';
import { hasConfiguredPaidStt } from '@/renderer/services/speech/browserSpeechRecognition';

describe('browserSpeechRecognition helpers', () => {
  it('returns false when paid STT is disabled or missing an API key', () => {
    expect(hasConfiguredPaidStt(null)).toBe(false);
    expect(hasConfiguredPaidStt({ enabled: false, provider: 'openai', openai: { api_key: 'sk-123' } })).toBe(false);
    expect(hasConfiguredPaidStt({ enabled: true, provider: 'openai', openai: { api_key: '   ' } })).toBe(false);
    expect(hasConfiguredPaidStt({ enabled: true, provider: 'deepgram' })).toBe(false);
  });

  it('returns true when paid STT is enabled with a non-empty API key', () => {
    expect(hasConfiguredPaidStt({ enabled: true, provider: 'openai', openai: { api_key: 'sk-abc' } })).toBe(true);
    expect(hasConfiguredPaidStt({ enabled: true, provider: 'deepgram', deepgram: { api_key: 'dg-xyz' } })).toBe(true);
  });
});
