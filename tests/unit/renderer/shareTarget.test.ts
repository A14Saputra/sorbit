import { describe, it, expect } from 'vitest';
import { extractSharedPayload } from '@/renderer/utils/chat/shareTarget';

describe('shareTarget', () => {
  it('merapikan kiriman judul, teks, dan tautan tanpa menduplikasi URL', () => {
    const hasil = extractSharedPayload(
      '?share_title=Berita%20AI&share_text=Cek%20artikel%20ini%20https%3A%2F%2Fexample.com%2Fa&share_url=https%3A%2F%2Fexample.com%2Fa'
    );
    expect(hasil).not.toBeNull();
    expect(hasil?.title).toBe('Berita AI');
    expect(hasil?.formattedPrompt).toContain('Berita AI');
    expect(hasil?.formattedPrompt).toContain('https://example.com/a');
    // URL tidak boleh muncul dua kali
    expect(hasil?.formattedPrompt.match(/https:\/\/example\.com\/a/g)).toHaveLength(1);
  });

  it('mengembalikan null bila tidak ada parameter share', () => {
    expect(extractSharedPayload('')).toBeNull();
    expect(extractSharedPayload('?foo=bar')).toBeNull();
  });
});
