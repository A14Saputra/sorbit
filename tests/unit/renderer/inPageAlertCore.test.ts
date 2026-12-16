/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, it, expect } from 'vitest';
import { shouldAlertInPage, type InPageAlertGate } from '@/renderer/hooks/system/notification/inPageAlertCore';

const openGate: InPageAlertGate = {
  isElectron: false,
  settingEnabled: true,
  documentHidden: true,
  browserNotificationActive: false,
};

describe('shouldAlertInPage', () => {
  it('menyala saat tab tersembunyi dan notifikasi browser tidak aktif', () => {
    expect(shouldAlertInPage(openGate)).toBe(true);
  });
  it('diam di Electron', () => {
    expect(shouldAlertInPage({ ...openGate, isElectron: true })).toBe(false);
  });
  it('diam bila saklar dimatikan', () => {
    expect(shouldAlertInPage({ ...openGate, settingEnabled: false })).toBe(false);
  });
  it('diam bila tab sedang terlihat', () => {
    expect(shouldAlertInPage({ ...openGate, documentHidden: false })).toBe(false);
  });
  it('tidak dobel bila notifikasi browser sudah aktif', () => {
    expect(shouldAlertInPage({ ...openGate, browserNotificationActive: true })).toBe(false);
  });
});
