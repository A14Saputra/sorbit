import { describe, expect, it } from 'vitest';
import { extractQuickReplies } from '@/renderer/utils/chat/quickReplies';

describe('extractQuickReplies', () => {
  it('detects numbered choices when the AI invites a selection', () => {
    const text = [
      'Berikut 3 saran peningkatan berikutnya:',
      '1. Tombol Balas Cepat di chat HP',
      '2. Pusat Otomatisasi & Jadwal',
      '3. Tombol Bacakan jawaban AI',
      '',
      'Bos mau mulai dari nomor berapa dulu?',
    ].join('\n');

    const replies = extractQuickReplies(text);
    expect(replies.map((r) => r.label)).toEqual(['Pilih 1', 'Pilih 2', 'Pilih 3', 'Semuanya']);
  });

  it('does not trigger on informational numbered lists without a selection prompt', () => {
    const text = [
      'Perubahan yang baru saja dikerjakan:',
      '1. Merapikan tampilan kartu kerja.',
      '2. Menambahkan unit test.',
      'Semua sudah selesai dan tersimpan rapi.',
    ].join('\n');

    expect(extractQuickReplies(text)).toEqual([]);
  });

  it('detects safe restart permission request', () => {
    const text =
      'Build selesai. Karena ada endpoint baru, boleh saya jalankan /home/ubuntu/.hermes/scripts/sorbit-restart-aman.sh sekarang?';
    const replies = extractQuickReplies(text);
    expect(replies[0]).toEqual({
      id: 'restart-aman',
      label: 'Jalankan restart aman',
      value: 'Jalankan restart aman sekarang',
    });
  });

  it('detects "gas" confirmation prompt', () => {
    const text = 'Rencana siap dieksekusi. Kalau cocok, tinggal balas "gas" ya Bos.';
    const replies = extractQuickReplies(text);
    expect(replies.some((r) => r.value === 'Gas')).toBe(true);
  });

  it('detects simple yes/no confirmation question when no other cues match', () => {
    const text = 'Catatan sudah diperbarui. Mau saya lanjutkan merapikan arsip sekarang?';
    const replies = extractQuickReplies(text);
    expect(replies.map((r) => r.label)).toEqual(['Ya, lanjutkan', 'Skip dulu']);
  });

  it('ignores numbered lists inside fenced code blocks', () => {
    const text = '```text\n1. Foo\n2. Bar\n```\nAda lagi yang bisa dibantu?';
    expect(extractQuickReplies(text)).toEqual([]);
  });
});
