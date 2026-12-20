import { describe, expect, it } from 'vitest';
import { splitSpeechChunks, stripMarkdownForSpeech } from '@/renderer/utils/chat/readAloud';

describe('readAloud helpers', () => {
  it('strips markdown syntax, links, code blocks, and internal markers', () => {
    const input = [
      '### Ringkasan Hari Ini',
      'Halo **Bos**, cek [laporan ini](https://example.com/a) dan `status-vps`.',
      '```ts',
      'const x = 1;',
      '```',
      '- Item satu',
      '- Item dua',
    ].join('\n');

    const cleaned = stripMarkdownForSpeech(input);
    expect(cleaned).not.toContain('###');
    expect(cleaned).not.toContain('**');
    expect(cleaned).not.toContain('https://');
    expect(cleaned).not.toContain('const x = 1');
    expect(cleaned).toContain('Ringkasan Hari Ini');
    expect(cleaned).toContain('laporan ini');
    expect(cleaned).toContain('Cuplikan kode.');
  });

  it('splits long text into chunks under maxLen', () => {
    const text =
      'Kalimat pertama cukup panjang untuk menguji pemecahan teks. Kalimat kedua juga punya banyak kata supaya bisa masuk ke potongan berikutnya. Kalimat ketiga melengkapi pengujian ini.';
    const chunks = splitSpeechChunks(text, 80);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(80);
    }
  });
});
