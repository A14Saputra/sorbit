/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export interface CustomSlashCommand {
  id: string;
  name: string; // slug without leading slash, e.g. "bid"
  description: string;
  prompt: string;
}

const STORAGE_KEY = 'sorbit:customSlashCommands:v1';

export const DEFAULT_CUSTOM_SLASH_COMMANDS: CustomSlashCommand[] = [
  {
    id: 'cmd-bid',
    name: 'bid',
    description: 'Susun draf proposal bid freelance siap kirim',
    prompt:
      'Tolong buatkan draf proposal bid yang singkat, meyakinkan, sopan, dan siap kirim untuk proyek ini (sertakan saran harga & estimasi waktu): ',
  },
  {
    id: 'cmd-balas-klien',
    name: 'balas-klien',
    description: 'Buat balasan profesional & jelas untuk pesan klien',
    prompt:
      'Tolong buatkan 2 opsi balasan singkat yang ramah dan profesional untuk pesan klien berikut (siap salin ke chat): ',
  },
  {
    id: 'cmd-ringkas',
    name: 'ringkas',
    description: 'Ringkas teks/tautan jadi poin singkat & aksi',
    prompt:
      'Ringkas isi berikut dengan bahasa Indonesia yang jelas dalam maksimal 5 poin utama + 1 rekomendasi langkah selanjutnya: ',
  },
  {
    id: 'cmd-audit-kode',
    name: 'audit-kode',
    description: 'Cari bug, celah keamanan, & saran perbaikan kode',
    prompt:
      'Tolong tinjau kode/berkas ini dan sebutkan hanya masalah nyata (bug, celah keamanan, performa) beserta perbaikan ringkasnya: ',
  },
  {
    id: 'cmd-rencana',
    name: 'rencana',
    description: 'Buat rencana singkat langkah demi langkah',
    prompt:
      'Sebelum langsung mengubah apa pun, buatkan rencana kerja singkat langkah demi langkah untuk tugas ini dan tunggu konfirmasi saya: ',
  },
  {
    id: 'cmd-terjemah',
    name: 'terjemah',
    description: 'Terjemahkan natural (ID ↔ EN) siap pakai',
    prompt:
      'Terjemahkan teks berikut dengan gaya bahasa yang natural dan profesional (Indonesia ke Inggris, atau sebaliknya jika sudah berbahasa Inggris): ',
  },
];

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  for (const fn of listeners) {
    fn();
  }
}

export function normalizeCommandSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^\/+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export function loadCustomSlashCommands(): CustomSlashCommand[] {
  if (typeof window === 'undefined') {
    return DEFAULT_CUSTOM_SLASH_COMMANDS;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CUSTOM_SLASH_COMMANDS;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_CUSTOM_SLASH_COMMANDS;
    const valid = parsed
      .filter(
        (item): item is CustomSlashCommand =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as CustomSlashCommand).id === 'string' &&
          typeof (item as CustomSlashCommand).name === 'string' &&
          typeof (item as CustomSlashCommand).prompt === 'string'
      )
      .map((item) => ({
        id: item.id,
        name: normalizeCommandSlug(item.name),
        description: String(item.description || '').slice(0, 120),
        prompt: item.prompt,
      }))
      .filter((item) => item.name.length > 0 && item.prompt.trim().length > 0);
    return valid.length > 0 ? valid : DEFAULT_CUSTOM_SLASH_COMMANDS;
  } catch {
    return DEFAULT_CUSTOM_SLASH_COMMANDS;
  }
}

export function saveCustomSlashCommands(commands: CustomSlashCommand[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(commands));
  } catch {
    // Ignore storage errors
  }
  notify();
}

export function resetCustomSlashCommands(): CustomSlashCommand[] {
  saveCustomSlashCommands(DEFAULT_CUSTOM_SLASH_COMMANDS);
  return DEFAULT_CUSTOM_SLASH_COMMANDS;
}

export function subscribeCustomSlashCommands(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
