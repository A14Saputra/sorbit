import { describe, expect, it } from 'vitest';
import {
  applyEditorSnippet,
  buildNoteAiPrompt,
  buildTemplateContent,
  computeMiniGraphLayout,
  getDailyNoteMeta,
  preprocessObsidianMarkdown,
  toggleChecklistInMarkdown,
} from '@renderer/pages/catatan/catatanUtils';

describe('catatanUtils — Mini-Obsidian + AI', () => {
  it('mengubah [[Wikilink]] dan #tag menjadi tautan internal tanpa merusak kode, heading, URL, dan warna hex', () => {
    const md = [
      '# Judul Utama dengan [[Aturan Trading]]',
      'Cek [[Ide Konten Shorts|Ide Shorts]] untuk #trading dan #ide/baru.',
      'Jangan ubah `[[BukanLink]] #bukantag` atau warna #070b18 atau #123 atau https://contoh.id/#bagian.',
      '```ts',
      'const x = "[[DiDalamKode]] #kode";',
      '```',
      '- [ ] Tugas dengan #penting',
    ].join('\n');

    const out = preprocessObsidianMarkdown(md);
    // Wajib mempertahankan jumlah baris 1-per-1 agar lineNumber checklist selalu cocok
    expect(out.split('\n')).toHaveLength(md.split('\n').length);

    expect(out).toContain('# Judul Utama dengan [Aturan Trading](#sorbit-wiki/Aturan%20Trading)');
    expect(out).toContain('[Ide Shorts](#sorbit-wiki/Ide%20Konten%20Shorts)');
    expect(out).toContain('[#trading](#sorbit-tag/trading)');
    expect(out).toContain('[#ide/baru](#sorbit-tag/ide%2Fbaru)');
    expect(out).toContain('`[[BukanLink]] #bukantag`');
    expect(out).toContain('#070b18');
    expect(out).toContain('#123');
    expect(out).toContain('https://contoh.id/#bagian');
    expect(out).toContain('const x = "[[DiDalamKode]] #kode";');
    expect(out).toContain('- [ ] Tugas dengan [#penting](#sorbit-tag/penting)');
  });

  it('mengubah status checklist (- [ ] ↔ - [x]) lewat nomor baris maupun indeks fallback sambil melewati blok kode', () => {
    const md = [
      '# Daftar',
      '```md',
      '- [ ] Di dalam kode',
      '```',
      '- [ ] Tugas pertama',
      '- [x] Tugas kedua',
    ].join('\n');

    // Toggle baris 5 (1-indexed)
    const afterLine = toggleChecklistInMarkdown(md, 0, 5);
    expect(afterLine).toContain('- [x] Tugas pertama');
    expect(afterLine).toContain('- [ ] Di dalam kode');

    // Toggle balik via fallback indeks ke-1 (melewati blok kode)
    const afterIdx = toggleChecklistInMarkdown(afterLine, 1);
    expect(afterIdx).toContain('- [ ] Tugas kedua');
    expect(afterIdx).toContain('- [ ] Di dalam kode');
  });

  it('menghasilkan metadata Daily Note, template cepat, dan prompt Tanya AI untuk keempat mode', () => {
    const tgl = new Date(2026, 11, 22, 9, 30); // 22 Des 2026
    const daily = getDailyNoteMeta(tgl);
    expect(daily.path).toBe('00-Masuk/2026-12-22.md');
    expect(daily.tanggalIso).toBe('2026-12-22');

    const tpl = buildTemplateContent('ide', 'Shorts AI 2026', tgl);
    expect(tpl).toContain('# Shorts AI 2026');
    expect(tpl).toContain('[[Mulai]]');
    expect(tpl).toContain('#ide');

    const pRangkum = buildNoteAiPrompt('rangkum', 'Aturan Trading', '10-Tim Trading/Aturan Trading.md', 'Risiko maks 1%');
    expect(pRangkum).toContain('rangkum inti');
    expect(pRangkum).toContain('10-Tim Trading/Aturan Trading.md');
    expect(pRangkum).toContain('Risiko maks 1%');

    const pTugas = buildNoteAiPrompt('tugas', 'Ide Shorts', '20-Tim YouTube Shorts/Ide.md', 'Buat 3 video');
    expect(pTugas).toContain('daftar tugas konkret');
  });

  it('menyisipkan potongan sintaks toolbar editor dengan posisi kursor yang tepat', () => {
    const bold = applyEditorSnippet('Halo dunia', 5, 10, 'bold');
    expect(bold.nextText).toBe('Halo **dunia**');
    expect(bold.nextText.slice(bold.nextCursorStart, bold.nextCursorEnd)).toBe('dunia');

    const wiki = applyEditorSnippet('Lihat ', 6, 6, 'wikilink');
    expect(wiki.nextText).toBe('Lihat [[Judul Catatan]]');
    expect(wiki.nextText.slice(wiki.nextCursorStart, wiki.nextCursorEnd)).toBe('Judul Catatan');

    const chk = applyEditorSnippet('Baris 1', 7, 7, 'checklist');
    expect(chk.nextText).toBe('Baris 1\n- [ ] ');
  });

  it('menghitung posisi Mini Graph View secara deterministik dalam batas kanvas dengan ukuran hub lebih besar', () => {
    const nodes = [
      { id: 'Mulai.md', judul: 'Mulai', folder: '', tags: [], derajat: 2 },
      { id: '10-Tim Trading/Aturan.md', judul: 'Aturan', folder: '10-Tim Trading', tags: ['trading'], derajat: 1 },
      { id: '20-Tim YouTube Shorts/Ide.md', judul: 'Ide', folder: '20-Tim YouTube Shorts', tags: ['ide'], derajat: 1 },
    ];
    const edges = [
      { source: 'Mulai.md', target: '10-Tim Trading/Aturan.md' },
      { source: 'Mulai.md', target: '20-Tim YouTube Shorts/Ide.md' },
    ];
    const positioned = computeMiniGraphLayout(nodes, edges, 640, 440);
    expect(positioned).toHaveLength(3);
    for (const n of positioned) {
      expect(n.x).toBeGreaterThanOrEqual(56);
      expect(n.x).toBeLessThanOrEqual(640 - 56);
      expect(n.y).toBeGreaterThanOrEqual(44);
      expect(n.y).toBeLessThanOrEqual(440 - 44);
    }
    const mulai = positioned.find((n) => n.id === 'Mulai.md')!;
    const aturan = positioned.find((n) => n.id === '10-Tim Trading/Aturan.md')!;
    expect(mulai.radius).toBeGreaterThan(aturan.radius);
  });
});
