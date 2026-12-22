/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAndroidApkWebView, isStandalonePwa, registerPwa } from '@renderer/services/registerPwa';

describe('registerPwa — Android APK WebView guard', () => {
  const origUserAgent = navigator.userAgent;

  afterEach(() => {
    delete (window as unknown as { SorbitNative?: unknown }).SorbitNative;
    Object.defineProperty(navigator, 'userAgent', {
      value: origUserAgent,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  it('mengenali Android WebView dari SorbitNative dan userAgent "; wv)"', () => {
    expect(isAndroidApkWebView()).toBe(false);

    (window as unknown as { SorbitNative?: { isNativeApk: () => boolean } }).SorbitNative = {
      isNativeApk: () => true,
    };
    expect(isAndroidApkWebView()).toBe(true);
    expect(isStandalonePwa()).toBe(true);

    delete (window as unknown as { SorbitNative?: unknown }).SorbitNative;
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 15; SM-S921B; wv) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
      configurable: true,
    });
    expect(isAndroidApkWebView()).toBe(true);
    expect(isStandalonePwa()).toBe(true);
  });

  it('tidak mendaftarkan Service Worker di APK Android dan membersihkan SW/cache lama', async () => {
    (window as unknown as { SorbitNative?: { isNativeApk: () => boolean } }).SorbitNative = {
      isNativeApk: () => true,
    };

    const unregister = vi.fn().mockResolvedValue(true);
    const register = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        getRegistrations: vi.fn().mockResolvedValue([{ unregister }]),
        register,
      },
      configurable: true,
    });

    const deleteCache = vi.fn().mockResolvedValue(true);
    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue(['sorbit-webui-v8', 'unrelated-cache']),
        delete: deleteCache,
      },
      configurable: true,
    });

    const reg = await registerPwa();
    expect(reg).toBeUndefined();
    expect(register).not.toHaveBeenCalled();

    // Tunggu microtask cleanup selesai
    await new Promise((r) => setTimeout(r, 10));
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(deleteCache).toHaveBeenCalledWith('sorbit-webui-v8');
    expect(deleteCache).not.toHaveBeenCalledWith('unrelated-cache');
  });
});
