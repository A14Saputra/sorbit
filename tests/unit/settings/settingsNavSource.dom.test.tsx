/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Navigasi pengaturan: daftar tab hanya punya satu sumber (SETTINGS_TAB_META),
 * dan di HP pil yang sedang aktif ditandai aria-current='page'.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/settings/system' }),
}));

const platform = vi.hoisted(() => ({ desktop: true }));
vi.mock('@/renderer/utils/platform', () => ({ isElectronDesktop: () => platform.desktop }));

vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({ isMobile: true }),
}));

vi.mock('@/renderer/hooks/system/useExtensionSettingsTabs', () => ({
  useExtensionSettingsTabs: () => [],
}));

vi.mock('@/renderer/hooks/system/useExtI18n', () => ({
  useExtI18n: () => ({ resolveExtTabName: () => '' }),
}));

vi.mock('@/renderer/components/settings/SettingsModal/settingsViewContext', () => ({
  SettingsViewModeProvider: ({ children }: { children: React.ReactNode }) => children,
  SettingsTabNavigateProvider: ({ children }: { children: React.ReactNode }) => children,
}));

import SettingsPageWrapper from '@/renderer/pages/settings/components/SettingsPageWrapper';
import { BUILTIN_TAB_IDS, SETTINGS_TAB_META } from '@/renderer/pages/settings/components/SettingsSider';

afterEach(() => cleanup());

describe('navigasi pengaturan', () => {
  it('memakai satu daftar sumber untuk sider dan bilah tab HP', () => {
    expect(BUILTIN_TAB_IDS).toEqual(SETTINGS_TAB_META.map((tab) => tab.id));
    expect(new Set(BUILTIN_TAB_IDS).size).toBe(BUILTIN_TAB_IDS.length);
  });

  it('menandai tab yang sedang dibuka', () => {
    platform.desktop = true;
    render(
      <SettingsPageWrapper>
        <div />
      </SettingsPageWrapper>
    );

    const active = screen.getByRole('button', { current: 'page' });
    expect(active.textContent).toContain('settings.system');
    // 'pet' hanya untuk aplikasi desktop.
    expect(screen.queryByText('pet.desktopPet')).not.toBeNull();
  });

  it('menyembunyikan tab khusus desktop saat dibuka di peramban', () => {
    platform.desktop = false;
    render(
      <SettingsPageWrapper>
        <div />
      </SettingsPageWrapper>
    );

    expect(screen.queryByText('pet.desktopPet')).toBeNull();
    expect(screen.queryByText('settings.about')).toBeNull();
    expect(screen.getByText('settings.system')).toBeTruthy();
  });
});
