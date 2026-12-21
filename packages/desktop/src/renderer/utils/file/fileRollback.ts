/**
 * Utilitas Checkpoint & Undo Berkas 1-Ketuk untuk ringkasan perubahan per giliran.
 */

import { createTwoFilesPatch } from 'diff';
import { parseDiff, type FileChangeInfo } from './diffUtils';

export interface TurnRollbackItem {
  path: string;
  fileName: string;
  insertions: number;
  deletions: number;
  diff: string;
  /** Isi berkas paling awal sebelum giliran ini mengeditnya (bila tersedia dari ACP diff). */
  oldText?: string;
  /** Bernilai true bila berkas baru dibuat dalam giliran ini (`oldText === ''`). */
  wasCreated?: boolean;
}

export interface TurnRollbackResponse {
  ok: boolean;
  dipulihkan: string[];
  gagal: Array<{ path: string; alasan: string }>;
  error?: string;
}

export interface RawDiffSource {
  kind: 'acp_diff' | 'file_changes';
  acpItems?: Array<{ type?: string; path?: string; old_text?: string; new_text?: string }>;
  fileChanges?: FileChangeInfo[];
}

/**
 * Menggabungkan seluruh perubahan berkas dalam 1 giliran agen menjadi daftar unik per jalur berkas.
 * Bila 1 berkas diedit berkali-kali dalam giliran yang sama, `oldText` yang dipertahankan adalah
 * kondisi PALING AWAL sebelum giliran dimulai agar tombol Undo mengembalikan berkas secara utuh.
 */
export function collectTurnFileChanges(sources: RawDiffSource[]): {
  items: TurnRollbackItem[];
  totalInsertions: number;
  totalDeletions: number;
} {
  const byPath = new Map<string, TurnRollbackItem>();

  for (const src of sources) {
    if (src.kind === 'acp_diff' && Array.isArray(src.acpItems)) {
      for (const item of src.acpItems) {
        if (item?.type !== 'diff' || !item.path) continue;
        const filePath = item.path;
        const fileName = filePath.split(/[/\\]/).pop() || filePath;
        const oldText = typeof item.old_text === 'string' ? item.old_text : '';
        const newText = typeof item.new_text === 'string' ? item.new_text : '';
        const existing = byPath.get(filePath);

        const baseOldText = existing?.oldText !== undefined ? existing.oldText : oldText;
        const patch = createTwoFilesPatch(fileName, fileName, baseOldText, newText, '', '', { context: 3 });
        const parsed = parseDiff(patch, fileName);

        byPath.set(filePath, {
          path: filePath,
          fileName,
          insertions: parsed.insertions,
          deletions: parsed.deletions,
          diff: patch,
          oldText: baseOldText,
          wasCreated: existing ? existing.wasCreated : oldText.length === 0 && newText.length > 0,
        });
      }
      continue;
    }

    if (src.kind === 'file_changes' && Array.isArray(src.fileChanges)) {
      for (const info of src.fileChanges) {
        const filePath = info.fullPath || info.file_name;
        if (!filePath) continue;
        const existing = byPath.get(filePath);
        if (existing) {
          byPath.set(filePath, {
            ...existing,
            insertions: existing.insertions + info.insertions,
            deletions: existing.deletions + info.deletions,
            diff: info.diff || existing.diff,
          });
        } else {
          byPath.set(filePath, {
            path: filePath,
            fileName: info.file_name || filePath.split(/[/\\]/).pop() || filePath,
            insertions: info.insertions,
            deletions: info.deletions,
            diff: info.diff,
          });
        }
      }
    }
  }

  const items = Array.from(byPath.values());
  let totalInsertions = 0;
  let totalDeletions = 0;
  for (const item of items) {
    totalInsertions += item.insertions;
    totalDeletions += item.deletions;
  }

  return { items, totalInsertions, totalDeletions };
}

export async function pulihkanBerkas(
  items: Array<{ path: string; oldText?: string; wasCreated?: boolean }>
): Promise<TurnRollbackResponse> {
  try {
    const res = await fetch('/rollback-api/pulihkan', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items }),
    });

    if (res.status === 404) {
      return {
        ok: false,
        dipulihkan: [],
        gagal: [],
        error: 'Endpoint Undo belum aktif di server — jalankan restart aman dulu ya Bos.',
      };
    }

    const data = (await res.json().catch(() => ({}))) as Partial<TurnRollbackResponse>;
    return {
      ok: Boolean(data.ok) && res.ok,
      dipulihkan: Array.isArray(data.dipulihkan) ? data.dipulihkan : [],
      gagal: Array.isArray(data.gagal) ? data.gagal : [],
      error: data.error,
    };
  } catch (err) {
    return {
      ok: false,
      dipulihkan: [],
      gagal: [],
      error: err instanceof Error ? err.message : 'Gagal menghubungi server rollback',
    };
  }
}
