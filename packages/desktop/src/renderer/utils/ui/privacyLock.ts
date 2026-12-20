/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

const PIN_HASH_KEY = 'sorbit:privacyLock:pinHash:v1';
const LOCKED_STATE_KEY = 'sorbit:privacyLock:locked:v1';
const PIN_SETUP_EVENT = 'sorbit:privacy-lock-setup';
const PIN_SALT = 'sorbit-privacy-pin-v1:';

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  for (const fn of listeners) {
    fn();
  }
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,8}$/.test(pin.trim());
}

/**
 * Hash a PIN with SHA-256 (Web Crypto API) plus a local salt so the raw PIN is
 * never stored in localStorage.
 */
export async function hashPrivacyPin(pin: string): Promise<string> {
  const normalized = `${PIN_SALT}${pin.trim()}`;
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const data = new TextEncoder().encode(normalized);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback for minimal non-WebCrypto test runtimes
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function hasPrivacyPin(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.localStorage.getItem(PIN_HASH_KEY));
  } catch {
    return false;
  }
}

export function isScreenLocked(): boolean {
  if (typeof window === 'undefined') return false;
  if (!hasPrivacyPin()) return false;
  try {
    return window.localStorage.getItem(LOCKED_STATE_KEY) === '1';
  } catch {
    return false;
  }
}

export async function setPrivacyPin(pin: string): Promise<boolean> {
  if (!isValidPinFormat(pin) || typeof window === 'undefined') return false;
  const hashed = await hashPrivacyPin(pin);
  try {
    window.localStorage.setItem(PIN_HASH_KEY, hashed);
    notify();
    return true;
  } catch {
    return false;
  }
}

export async function verifyPrivacyPin(pin: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const stored = window.localStorage.getItem(PIN_HASH_KEY);
    if (!stored) return false;
    const candidate = await hashPrivacyPin(pin);
    return candidate === stored;
  } catch {
    return false;
  }
}

export async function removePrivacyPin(currentPin: string): Promise<boolean> {
  if (!(await verifyPrivacyPin(currentPin)) || typeof window === 'undefined') {
    return false;
  }
  try {
    window.localStorage.removeItem(PIN_HASH_KEY);
    window.localStorage.removeItem(LOCKED_STATE_KEY);
    notify();
    return true;
  } catch {
    return false;
  }
}

export function lockScreen(): boolean {
  if (!hasPrivacyPin() || typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(LOCKED_STATE_KEY, '1');
    notify();
    return true;
  } catch {
    return false;
  }
}

export async function unlockScreen(pin: string): Promise<boolean> {
  const ok = await verifyPrivacyPin(pin);
  if (!ok || typeof window === 'undefined') return false;
  try {
    window.localStorage.removeItem(LOCKED_STATE_KEY);
    notify();
    return true;
  } catch {
    return false;
  }
}

export function subscribePrivacyLock(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function openPrivacyPinSetup(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PIN_SETUP_EVENT));
  }
}

export function subscribePrivacyPinSetup(listener: Listener): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(PIN_SETUP_EVENT, listener);
  return () => {
    window.removeEventListener(PIN_SETUP_EVENT, listener);
  };
}

export function resetPrivacyLockForTests(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(PIN_HASH_KEY);
      window.localStorage.removeItem(LOCKED_STATE_KEY);
    } catch {
      // Ignore
    }
  }
  notify();
}
