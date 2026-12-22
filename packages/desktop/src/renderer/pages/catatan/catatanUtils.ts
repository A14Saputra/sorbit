/**
 * Utilitas Mini-Obsidian + AI untuk halaman Catatan & Memori Sorbit:
 * - Prapemrosesan [[Wikilink]] & #tag menjadi tautan internal yang bisa diklik
 * - Toggle checklist (- [ ] ↔ - [x]) langsung di mode baca tanpa mengubah baris lain
 * - Template cepat, Daily Note, & pembangun prompt "Tanya AI tentang Catatan Ini"
 * - Sisipan cepat bilah alat editor HP
 * - Tata letak graf pengetahuan ringan (force-directed deterministik)
 */

export type ModeTanyaAiCatatan = 'diskusi' | 'rangkum' | 'tugas' | 'kembangkan';
export type AksiToolbarEditor = 'h2' | 'bold' | 'checklist' | 'wikilink' | 'tag' | 'code' | 'bullet';
export type TemplateCatatanId = 'kosong' | 'harian' | 'ide' | 'belajar' | 'keputusan';

export type TemplateCatatanItem = {
  id: TemplateCatatanId;
  label: string;
  deskripsi: string;
};

export const CATATAN_TEMPLATES: TemplateCatatanItem[] = [
  { id: 'kosong', label: 'Kosong', deskripsi: 'Judul bersih siap tulis' },
  { id: 'harian', label: 'Jurnal Harian', deskripsi: 'Fokus, coretan, & evaluasi' },
  { id: 'ide', label: 'Ide Konten', deskripsi: 'Hook, poin, & tautan terkait' },
  { id: 'belajar', label: 'Catatan Belajar', deskripsi: 'Ringkasan, poin, & praktik' },
  { id: 'keputusan', label: 'Keputusan', deskripsi: 'Konteks, opsi, & langkah lanjut' },
];

const HEX_WARNA_RE = /^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const ANGKA_SAJA_RE = /^\d+$/;
const TASK_LINE_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s*.*)$/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getDailyNoteMeta(now = new Date()): { path: string; tanggalIso: string; judulTampil: string } {
  const tanggalIso = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const judulTampil = now.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return {
    path: `00-Masuk/${tanggalIso}.md`,
    tanggalIso,
    judulTampil,
  };
}

export function buildTemplateContent(templateId: TemplateCatatanId, judul: string, now = new Date()): string {
  const bersih = judul.trim() || 'Catatan Baru';
  const { judulTampil } = getDailyNoteMeta(now);
  switch (templateId) {
    case 'harian':
      return `# ${bersih}\n\n_${judulTampil}_\n\n## Fokus Hari Ini\n- [ ] \n\n## Coretan & Ide\n- \n\n## Evaluasi Singkat\n- \n\n#harian\n`;
    case 'ide':
      return `# ${bersih}\n\n## Hook / Inti Ide\n\n## Poin Utama\n- [ ] \n- [ ] \n\n## Catatan Terkait\n- [[Mulai]]\n\n#ide\n`;
    case 'belajar':
      return `# ${bersih}\n\n## Ringkasan Konsep\n\n## Poin Penting\n- \n\n## Contoh / Praktik\n- [ ] \n\n#belajar\n`;
    case 'keputusan':
      return `# ${bersih}\n\n## Konteks\n\n## Opsi & Pertimbangan\n- \n\n## Keputusan Akhir\n- [ ] Langkah selanjutnya\n\n#keputusan\n`;
    default:
      return `# ${bersih}\n\n`;
  }
}

function prosesSegmenTeksObsidian(segmen: string): string {
  // 1. Ubah [[Target]] atau [[Target|Alias]] menjadi tautan internal #sorbit-wiki/...
  const denganWiki = segmen.replace(/\[\[([^\]|\n#]+)(?:#([^\]|\n]+))?(?:\|([^\]\n]+))?\]\]/g, (penuh, t, bag, alias) => {
    const target = String(t || '').trim();
    if (!target) return penuh;
    const atas = target.toUpperCase();
    if (atas === 'SORBIT_MEMORI' || atas === '/SORBIT_MEMORI') return penuh;
    const labelTampil = String(alias || (bag ? `${target} › ${bag}` : target)).trim();
    return `[${labelTampil}](#sorbit-wiki/${encodeURIComponent(target)})`;
  });

  // 2. Ubah #tag inline (di luar URL dan tautan Markdown yang baru dibuat) menjadi #sorbit-tag/...
  // Pisahkan dulu potongan markdown link `[...](...)` & URL `https://...` agar tidak tersentuh.
  const bagian = denganWiki.split(/(\[[^\]]+\]\([^)]+\)|https?:\/\/\S+)/g);
  return bagian
    .map((pot, idx) => {
      if (idx % 2 === 1) return pot; // Sudah berupa tautan Markdown atau URL
      return pot.replace(/(^|[\s([,{])#([\p{L}\p{N}_][\p{L}\p{N}_/-]{1,39})/gu, (penuh, awalan, rawTag) => {
        const tag = String(rawTag || '').replace(/\/+$/, '');
        if (!tag || ANGKA_SAJA_RE.test(tag) || HEX_WARNA_RE.test(tag)) return penuh;
        return `${awalan}[#${tag}](#sorbit-tag/${encodeURIComponent(tag.toLowerCase())})`;
      });
    })
    .join('');
}

/**
 * Prapemroses Markdown catatan menjadi siap klik untuk `[[Wikilink]]` & `#tag`
 * sambil mempertahankan nomor baris 1-per-1 (aman untuk checklist interaktif)
 * dan melewati blok kode berpagar serta inline code.
 */
export function preprocessObsidianMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let dalamFence = false;
  let penutupFence = '';

  const hasil = lines.map((line) => {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const tanda = fenceMatch[1][0];
      if (!dalamFence) {
        dalamFence = true;
        penutupFence = tanda;
      } else if (penutupFence === tanda) {
        dalamFence = false;
        penutupFence = '';
      }
      return line;
    }
    if (dalamFence) return line;

    // Jangan ubah heading `# Judul` sebagai tag, tetapi tetap proses [[Wikilink]] di dalamnya.
    const headingMatch = line.match(/^(\s*#{1,6}\s+)(.*)$/);
    if (headingMatch) {
      const [, prefixHeading, isiHeading] = headingMatch;
      const segmenKode = isiHeading.split(/(`[^`\n]+`)/g);
      return (
        prefixHeading +
        segmenKode
          .map((seg, i) => (i % 2 === 1 ? seg : prosesSegmenTeksObsidian(seg)))
          .join('')
      );
    }

    // Pisahkan inline code (`...`) agar kode tidak pernah diubah jadi link
    const segmenKode = line.split(/(`[^`\n]+`)/g);
    return segmenKode
      .map((seg, i) => (i % 2 === 1 ? seg : prosesSegmenTeksObsidian(seg)))
      .join('');
  });

  return hasil.join('\n');
}

/**
 * Ubah status 1 item checklist Markdown (`- [ ]` ↔ `- [x]`) berdasarkan nomor baris 1-indexed
 * atau urutan checkbox (fallback), sambil melewati blok kode berpagar.
 */
export function toggleChecklistInMarkdown(markdown: string, checkboxIndex: number, lineNumber?: number): string {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r?\n/);

  // 1. Coba cocokkan tepat di nomor baris HAST (1-indexed) bila tersedia
  if (typeof lineNumber === 'number' && lineNumber >= 1 && lineNumber <= lines.length) {
    const idx = lineNumber - 1;
    const m = lines[idx].match(TASK_LINE_RE);
    if (m) {
      const nextMark = m[2].toLowerCase() === 'x' ? ' ' : 'x';
      lines[idx] = `${m[1]}${nextMark}${m[3]}`;
      return lines.join(eol);
    }
  }

  // 2. Fallback: cari checkbox ke-N di luar blok kode berpagar
  if (checkboxIndex < 0) return markdown;
  let dalamFence = false;
  let penutupFence = '';
  let terlihat = 0;

  for (let i = 0; i < lines.length; i++) {
    const fenceMatch = lines[i].match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const tanda = fenceMatch[1][0];
      if (!dalamFence) {
        dalamFence = true;
        penutupFence = tanda;
      } else if (penutupFence === tanda) {
        dalamFence = false;
        penutupFence = '';
      }
      continue;
    }
    if (dalamFence) continue;

    const m = lines[i].match(TASK_LINE_RE);
    if (m) {
      if (terlihat === checkboxIndex) {
        const nextMark = m[2].toLowerCase() === 'x' ? ' ' : 'x';
        lines[i] = `${m[1]}${nextMark}${m[3]}`;
        return lines.join(eol);
      }
      terlihat += 1;
    }
  }

  return markdown;
}

/**
 * Rangkai prompt siap kirim untuk fitur "Tanya AI tentang Catatan Ini" di Beranda (/guid).
 */
export function buildNoteAiPrompt(
  mode: ModeTanyaAiCatatan,
  judul: string,
  jalur: string,
  isiCatatan: string
): string {
  const ringkasIsi =
    isiCatatan.trim().length > 4500 ? `${isiCatatan.trim().slice(0, 4500)}\n\n…(dipotong agar ringkas)` : isiCatatan.trim();

  const instruksi: Record<ModeTanyaAiCatatan, string> = {
    diskusi: `Bantu saya bahas dan tindak lanjuti catatan "${judul}" (${jalur}) di bawah ini. Konfirmasi poin pentingnya secara singkat lalu tanyakan atau sarankan langkah lanjut paling berguna.`,
    rangkum: `Tolong rangkum inti dari catatan "${judul}" (${jalur}) di bawah ini ke dalam 3–5 poin paling penting yang langsung mudah dipindai, plus 1–2 keputusan/aksi kunci bila ada.`,
    tugas: `Ubah isi catatan "${judul}" (${jalur}) di bawah ini menjadi daftar tugas konkret yang bisa langsung dikerjakan (format checklist - [ ], urut dari prioritas tertinggi, lengkap dengan estimasi singkat).`,
    kembangkan: `Kembangkan ide pada catatan "${judul}" (${jalur}) di bawah ini: berikan sudut pandang baru yang lebih tajam, koreksi celah yang masih lemah, dan usulkan 3 arah pengembangan terbaik.`,
  };

  return `${instruksi[mode]}\n\n---\n### Isi Catatan (${jalur})\n${ringkasIsi || '(Catatan masih kosong)'}`;
}

/**
 * Sisipkan potongan sintaks Markdown ramah jempol pada posisi kursor editor.
 */
export function applyEditorSnippet(
  text: string,
  start: number,
  end: number,
  action: AksiToolbarEditor
): { nextText: string; nextCursorStart: number; nextCursorEnd: number } {
  const s = Math.max(0, Math.min(start, text.length));
  const e = Math.max(s, Math.min(end, text.length));
  const selected = text.slice(s, e);
  const before = text.slice(0, s);
  const after = text.slice(e);
  const needsNewline = before.length > 0 && !before.endsWith('\n');

  const wrap = (prefix: string, suffix: string, placeholder: string) => {
    const body = selected || placeholder;
    const inserted = `${prefix}${body}${suffix}`;
    const nextText = `${before}${inserted}${after}`;
    const cursorStart = s + prefix.length;
    const cursorEnd = cursorStart + body.length;
    return { nextText, nextCursorStart: cursorStart, nextCursorEnd: cursorEnd };
  };

  const linePrefix = (prefix: string) => {
    const lead = needsNewline ? '\n' : '';
    const inserted = `${lead}${prefix}${selected}`;
    const nextText = `${before}${inserted}${after}`;
    const pos = s + inserted.length;
    return { nextText, nextCursorStart: pos, nextCursorEnd: pos };
  };

  switch (action) {
    case 'h2':
      return linePrefix('## ');
    case 'checklist':
      return linePrefix('- [ ] ');
    case 'bullet':
      return linePrefix('- ');
    case 'bold':
      return wrap('**', '**', 'teks tebal');
    case 'wikilink':
      return wrap('[[', ']]', 'Judul Catatan');
    case 'tag':
      return wrap('#', '', 'topik');
    case 'code':
      return wrap('`', '`', 'kode');
  }
}

export type MiniGraphNodeInput = {
  id: string;
  judul: string;
  folder: string;
  tags: string[];
  derajat: number;
};

export type MiniGraphEdgeInput = {
  source: string;
  target: string;
};

export type PositionedGraphNode = MiniGraphNodeInput & {
  x: number;
  y: number;
  radius: number;
};

/**
 * Hitung posisi graf deterministik yang rapi (force-directed ringan <5ms untuk puluhan catatan).
 */
export function computeMiniGraphLayout(
  nodes: MiniGraphNodeInput[],
  edges: MiniGraphEdgeInput[],
  width = 640,
  height = 460
): PositionedGraphNode[] {
  if (nodes.length === 0) return [];
  const cx = width / 2;
  const cy = height / 2;
  const maxR = Math.min(width, height) * 0.37;

  // Inisialisasi posisi melingkar deterministik (node berderajat tinggi lebih dekat ke pusat)
  const sorted = [...nodes].toSorted((a, b) => b.derajat - a.derajat || a.judul.localeCompare(b.judul));
  const pos = new Map<string, { x: number; y: number; vx: number; vy: number; node: MiniGraphNodeInput }>();

  sorted.forEach((node, idx) => {
    const angle = (idx / Math.max(1, sorted.length)) * Math.PI * 2 - Math.PI / 2;
    const ringFactor = node.derajat > 0 ? 0.45 + (idx % 3) * 0.14 : 0.86 + (idx % 2) * 0.08;
    const r = sorted.length === 1 ? 0 : maxR * ringFactor;
    pos.set(node.id, {
      x: cx + Math.cos(angle) * r,
      y: cy + Math.sin(angle) * r,
      vx: 0,
      vy: 0,
      node,
    });
  });

  const items = Array.from(pos.values());
  const iterasi = Math.min(55, Math.max(25, 80 - Math.floor(items.length / 2)));

  for (let step = 0; step < iterasi; step++) {
    // Gaya tolak antar node
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        const dx = b.x - a.x || 0.5;
        const dy = b.y - a.y || 0.5;
        const distSq = Math.max(180, dx * dx + dy * dy);
        const dist = Math.sqrt(distSq);
        const rep = 1800 / distSq;
        const fx = (dx / dist) * rep;
        const fy = (dy / dist) * rep;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    // Gaya tarik pegas untuk setiap edge wikilink
    for (const edge of edges) {
      const a = pos.get(edge.source);
      const b = pos.get(edge.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const ideal = 92;
      const force = (dist - ideal) * 0.045;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Gravitasi lembut menuju pusat + batas area aman
    const padX = 56;
    const padY = 44;
    for (const item of items) {
      item.vx += (cx - item.x) * 0.015;
      item.vy += (cy - item.y) * 0.015;
      item.vx *= 0.72;
      item.vy *= 0.72;
      item.x = Math.max(padX, Math.min(width - padX, item.x + item.vx));
      item.y = Math.max(padY, Math.min(height - padY, item.y + item.vy));
    }
  }

  return items.map((item) => ({
    id: item.node.id,
    judul: item.node.judul,
    folder: item.node.folder,
    tags: item.node.tags,
    derajat: item.node.derajat,
    x: Math.round(item.x * 10) / 10,
    y: Math.round(item.y * 10) / 10,
    radius: Math.min(16, 7 + item.node.derajat * 2.2),
  }));
}
