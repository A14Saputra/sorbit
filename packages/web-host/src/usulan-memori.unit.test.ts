import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { abaikanUsulanMemori, saringUsulanMemori, setujuiUsulanMemori } from './memori.js';

describe('Auto-Distill Usulan Memori', () => {
  let vaultDir: string;

  beforeAll(async () => {
    vaultDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-distill-test-'));
    await fs.mkdir(path.join(vaultDir, '00-Masuk'), { recursive: true });
    await fs.writeFile(path.join(vaultDir, '00-Memori-Inti.md'), '# Memori Inti\n\n- Panggil saya Bos.\n', 'utf8');
    await fs.writeFile(
      path.join(vaultDir, '00-Masuk', 'Diskusi.md'),
      [
        '# Diskusi Harian',
        '- Keputusan penting: saya mau fokus proyek Python kecil dengan target Rp 500 ribu minggu ini.',
        '- Preferensi baru: selalu buat tampilan HP rapi dengan tombol besar dan mudah diketuk.',
      ].join('\n'),
      'utf8'
    );
  });

  afterAll(async () => {
    await fs.rm(vaultDir, { recursive: true, force: true });
  });

  it('menyaring fakta baru, menyetujui ke Memori Inti, dan mengabaikan sisanya', async () => {
    const hasil = await saringUsulanMemori(vaultDir);
    expect(hasil.ditambahkan).toBe(2);
    const menunggu = hasil.data.usulan.filter((u) => u.status === 'menunggu');
    expect(menunggu).toHaveLength(2);

    const disetujui = await setujuiUsulanMemori(vaultDir, menunggu[0].id);
    expect(disetujui).not.toBeNull();
    const isiInti = await fs.readFile(path.join(vaultDir, '00-Memori-Inti.md'), 'utf8');
    expect(isiInti).toContain('## Fakta & Keputusan Terverifikasi');
    expect(isiInti).toContain(menunggu[0].ringkasan);

    const diabaikan = await abaikanUsulanMemori(vaultDir, menunggu[1].id);
    expect(diabaikan).toBe(true);
  });
});
