import { describe, it, expect } from 'vitest';
import {
  enrichMessageWithMemory,
  parseMemoryBlock,
  saveTextToSorbitMemory,
  usulkanJudulMemori,
} from '@/renderer/utils/chat/sorbitMemory';

describe('sorbitMemory', () => {
  it('menyisipkan blok memori lalu memisahkannya kembali tanpa merusak pesan asli', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          sumber: [
            { path: '00-Memori-Inti.md', judul: 'Memori Inti', inti: true },
            { path: '30-Tim Freelance Coding/Tim Freelance.md', judul: 'Tim Freelance', inti: false },
          ],
          teks: '### Memori Inti\n- Panggil pengguna Bos.',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch;

    const pesanAsli = 'Lanjutkan rencana tim freelance coding';
    const diperkaya = await enrichMessageWithMemory(pesanAsli, { fetcher: mockFetch, force: true });
    expect(diperkaya).toContain(pesanAsli);
    expect(diperkaya).toContain('[[SORBIT_MEMORI]]');
    expect(diperkaya).toContain('[[/SORBIT_MEMORI]]');

    const hasil = parseMemoryBlock(diperkaya);
    expect(hasil.text).toBe(pesanAsli);
    expect(hasil.sources).toEqual([
      { path: '00-Memori-Inti.md', label: '00-Memori-Inti' },
      { path: '30-Tim Freelance Coding/Tim Freelance.md', label: 'Tim Freelance' },
    ]);
  });

  it('mengembalikan pesan asli bila server gagal atau tidak ada catatan relevan', async () => {
    const mockFail = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const mockKosong = (async () =>
      new Response(JSON.stringify({ sumber: [], teks: '' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    expect(await enrichMessageWithMemory('halo', { fetcher: mockFail, force: true })).toBe('halo');
    expect(await enrichMessageWithMemory('halo', { fetcher: mockKosong, force: true })).toBe('halo');
    expect(parseMemoryBlock('pesan biasa')).toEqual({ text: 'pesan biasa', sources: [] });
  });

  it('menyimpan poin ke Memori Inti dan sebagai Catatan Baru dengan aman', async () => {
    expect(usulkanJudulMemori('## Aturan Baru: Budget/Bulan\nDetail lain')).toBe('Aturan Baru Budget Bulan');

    const panggilan: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const mockFetch = (async (url: string, init?: RequestInit) => {
      if (url.startsWith('/catatan-api/isi')) {
        return new Response(JSON.stringify({ isi: '# Memori Inti\n\n- Poin lama' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      panggilan.push({ url, body });
      return new Response(JSON.stringify({ ok: true, path: body?.path }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const rInti = await saveTextToSorbitMemory({
      target: 'inti',
      text: 'Budget maksimal 500 ribu per bulan.',
      fetcher: mockFetch,
    });
    expect(rInti.ok).toBe(true);
    expect(rInti.path).toBe('00-Memori-Inti.md');
    expect(String(panggilan[0].body?.isi)).toContain('- Poin lama');
    expect(String(panggilan[0].body?.isi)).toContain('Budget maksimal 500 ribu per bulan.');

    const rCatatan = await saveTextToSorbitMemory({
      target: 'catatan',
      title: 'Checklist Deploy',
      text: 'Langkah 1: bun run package\nLangkah 2: refresh halaman',
      fetcher: mockFetch,
    });
    expect(rCatatan.ok).toBe(true);
    expect(rCatatan.path).toMatch(/^00-Masuk\/.*Checklist Deploy\.md$/);
    expect(panggilan[1].body?.buatBaru).toBe(true);
  });
});
