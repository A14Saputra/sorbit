/**
 * Enkripsi & dekripsi API key provider (`sorbit:v1:` AES-256-GCM).
 *
 * Kunci 256-bit disimpan di `<dataDir>/provider.key` dengan izin `0600`.
 * Mendukung format ciphertext baru `sorbit:v1:<base64(iv12 + ct + tag16)>`
 * dan membiarkan ciphertext lama (sebelum cutover Fase 6) tetap utuh tanpa korup.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PREFIX = 'sorbit:v1:';

export function loadOrCreateProviderKey(dataDir: string): Buffer {
  const keyPath = path.join(dataDir, 'provider.key');
  try {
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
  } catch {
    // buat kunci baru di bawah
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, `${key.toString('hex')}\n`, { mode: 0o600 });
  return key;
}

export function encryptProviderSecret(plain: string, dataDir: string): string {
  if (!plain) return '';
  const key = loadOrCreateProviderKey(dataDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${Buffer.concat([iv, ct, tag]).toString('base64')}`;
}

export function decryptProviderSecret(stored: string | null | undefined, dataDir: string): string {
  if (!stored) return '';
  if (!stored.startsWith(PREFIX)) {
    // Ciphertext warisan (sebelum cutover Fase 6): jangan pernah merusaknya.
    return '';
  }
  try {
    const raw = Buffer.from(stored.slice(PREFIX.length), 'base64');
    if (raw.length < 28) return '';
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(raw.length - 16);
    const ct = raw.subarray(12, raw.length - 16);
    const key = loadOrCreateProviderKey(dataDir);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}
