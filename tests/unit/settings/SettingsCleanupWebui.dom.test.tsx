/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ConfigProvider } from '@arco-design/web-react';
import { SWRConfig } from 'swr';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? k, i18n: { language: 'id' } }),
}));

vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => false,
}));

vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({ isMobile: true }),
}));

vi.mock('@/renderer/components/base/SorbitScrollArea', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/renderer/components/settings/LanguageSwitcher', () => ({
  default: () => <div data-testid='mock-lang' />,
}));

vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/VpsStatusCard', () => ({
  default: () => <div data-testid='mock-vps-card' />,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/NotifikasiProaktifCard', () => ({
  default: () => <div data-testid='mock-notif-card' />,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/CadanganCard', () => ({
  default: () => <div data-testid='mock-cadangan-card' />,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/UsageHistoryCard', () => ({
  default: () => <div data-testid='mock-usage-card' />,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/VoiceInputSection', () => ({
  default: () => <div data-testid='mock-voice-section' />,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/DevSettings', () => ({
  default: () => null,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/BrowserNotificationGrant', () => ({
  default: () => <div data-testid='mock-browser-notif' />,
}));

vi.mock('@/renderer/services/clientBusinessSettings', () => ({
  getClientBusinessSetting: vi.fn().mockResolvedValue(undefined),
  setClientBusinessSetting: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/common/config/configService', () => ({
  configService: {
    get: vi.fn(() => undefined),
    set: vi.fn().mockResolvedValue(undefined),
    setLocal: vi.fn(),
  },
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    application: {
      systemInfo: { invoke: vi.fn().mockResolvedValue({ cacheDir: '/c', workDir: '/w', logDir: '/l' }) },
      updateSystemInfo: { invoke: vi.fn() },
      restart: { invoke: vi.fn() },
    },
  },
}));

vi.mock('@/renderer/hooks/chat/useCrossSessionMessageEnabled', () => ({
  useCrossSessionMessageEnabled: () => ({ enabled: true, setEnabled: vi.fn() }),
}));

vi.mock('@/renderer/hooks/context/ThemeContext', () => ({
  useThemeContext: () => ({
    fontSizes: { app: 14, chat: 15, markdown: 15, code: 13 },
    setFontSize: vi.fn(),
    fontFamilies: {},
    setFontFamily: vi.fn(),
    fontWeights: {},
    setFontWeight: vi.fn(),
  }),
}));

vi.mock('@renderer/pages/settings/AppearanceSettings/CssThemeSettings', () => ({
  default: () => <div data-testid='mock-css-theme' />,
}));
vi.mock('@/renderer/components/settings/SettingsModal/contents/AppearanceModalContent/AuroraPaletteSelect', () => ({
  default: () => <div data-testid='mock-galaxy-select' />,
}));
vi.mock('@/renderer/components/settings/ScaleControl', () => ({
  default: () => <div data-testid='mock-scale-control' />,
}));

import SystemModalContent from '@/renderer/components/settings/SettingsModal/contents/SystemModalContent';
import AppearanceModalContent from '@/renderer/components/settings/SettingsModal/contents/AppearanceModalContent';

describe('WebUI / Mobile Settings cleanup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hides desktop-only System options in WebUI/APK and collapses advanced & paid voice settings', () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <ConfigProvider>
          <SystemModalContent />
        </ConfigProvider>
      </SWRConfig>
    );

    expect(screen.getByTestId('mock-vps-card')).toBeInTheDocument();
    expect(screen.getByTestId('mock-notif-card')).toBeInTheDocument();
    expect(screen.getByTestId('mock-cadangan-card')).toBeInTheDocument();
    expect(screen.getByTestId('system-version-footer')).toBeInTheDocument();

    // Desktop-only options must not clutter WebUI/APK
    expect(screen.queryByText('settings.startOnBoot')).not.toBeInTheDocument();
    expect(screen.queryByText('settings.closeToTray')).not.toBeInTheDocument();
    expect(screen.queryByText('settings.workDir')).not.toBeInTheDocument();
    expect(screen.queryByText('settings.logDir')).not.toBeInTheDocument();

    // Advanced & paid STT collapsed by default, expandable on tap
    expect(screen.queryByTestId('mock-voice-section')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('system-advanced-toggle'));
    expect(screen.getByTestId('mock-voice-section')).toBeInTheDocument();
  });

  it('places Galaxy themes first, collapses Font controls by default, and hides Zoom Scale on mobile', () => {
    render(<AppearanceModalContent />);

    expect(screen.getByTestId('mock-galaxy-select')).toBeInTheDocument();
    expect(screen.getByTestId('mock-css-theme')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-scale-control')).not.toBeInTheDocument();

    expect(screen.queryByText('settings.fontRegionApp')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('appearance-fonts-toggle'));
    expect(screen.getByText('settings.fontRegionApp')).toBeInTheDocument();
  });
});
