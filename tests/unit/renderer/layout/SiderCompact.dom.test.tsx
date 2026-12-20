/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  confirm: vi.fn(),
  isElectron: false,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? k }),
}));

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: { info: vi.fn(), success: vi.fn(), error: vi.fn() },
    Modal: Object.assign(actual.Modal, { confirm: mocks.confirm }),
  };
});

vi.mock('@renderer/utils/platform', () => ({
  isElectronDesktop: () => mocks.isElectron,
}));

vi.mock('@renderer/hooks/context/AuthContext', () => ({
  useAuth: () => ({ logout: mocks.logout, status: 'authenticated' }),
}));

vi.mock('@renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({ isMobile: true }),
}));

vi.mock('@renderer/hooks/context/ThemeContext', () => ({
  useThemeContext: () => ({ theme: 'dark', setTheme: vi.fn() }),
}));

vi.mock('@renderer/pages/conversation/Preview/context/PreviewContext', () => ({
  usePreviewContext: () => ({ closePreview: vi.fn(), clearPreviewForScope: vi.fn() }),
}));

vi.mock('@renderer/pages/conversation/GroupedHistory', () => ({
  default: () => <div data-testid='mock-history' />,
}));

vi.mock('@renderer/pages/conversation/GroupedHistory/ConversationSearchPopover', () => ({
  default: ({ renderTrigger }: { renderTrigger?: (props: { onClick: () => void }) => React.ReactNode }) =>
    renderTrigger ? renderTrigger({ onClick: vi.fn() }) : null,
}));

import Sider from '@renderer/components/layout/Sider';
import { isStandalonePwa } from '@renderer/services/registerPwa';

describe('Compact Sider & Android WebView standalone detection', () => {
  const originalUA = navigator.userAgent;
  let originalElectronAPI: unknown;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isElectron = false;
    originalElectronAPI = (window as { electronAPI?: unknown }).electronAPI;
    (window as { electronAPI?: unknown }).electronAPI = undefined;
    Object.defineProperty(window.navigator, 'userAgent', {
      value: originalUA,
      configurable: true,
    });
  });

  afterEach(() => {
    (window as { electronAPI?: unknown }).electronAPI = originalElectronAPI;
  });

  it('detects Android System WebView (; wv)) as standalone so install button hides in APK', () => {
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 15; SM-S928B; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      configurable: true,
    });
    expect(isStandalonePwa()).toBe(true);

    render(
      <MemoryRouter initialEntries={['/team/team-1']}>
        <Sider />
      </MemoryRouter>
    );

    expect(screen.queryByTestId('sider-install-pwa-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('sider-galaxy-theme-btn')).toBeInTheDocument();
    expect(screen.getByTestId('sider-privacy-lock-btn')).toBeInTheDocument();
    expect(screen.getByTestId('sider-logout-btn')).toBeInTheDocument();
  });

  it('starts with Menu & Alat collapsed and expands into the 6-item 2-column grid on tap', () => {
    render(
      <MemoryRouter initialEntries={['/team/team-1']}>
        <Sider />
      </MemoryRouter>
    );

    expect(screen.getByTestId('sider-mobile-search-btn')).toBeInTheDocument();
    expect(screen.getByTestId('sider-tools-toggle')).toBeInTheDocument();
    expect(screen.queryByTestId('sider-tools-grid')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sider-tools-toggle'));
    expect(screen.getByTestId('sider-tools-grid')).toBeInTheDocument();
    expect(screen.getByTestId('sider-tool-catatan')).toBeInTheDocument();
    expect(screen.getByTestId('sider-tool-tugas')).toBeInTheDocument();
    expect(screen.getByTestId('sider-tool-berkas')).toBeInTheDocument();
    expect(screen.getByTestId('sider-tool-otomatisasi')).toBeInTheDocument();
    expect(screen.getByTestId('sider-tool-asisten')).toBeInTheDocument();
    expect(screen.getByTestId('sider-tool-jadwal')).toBeInTheDocument();
  });

  it('asks for confirmation before logging out when logout icon is tapped', () => {
    render(
      <MemoryRouter initialEntries={['/guid']}>
        <Sider />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByTestId('sider-logout-btn'));
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.logout).not.toHaveBeenCalled();
  });
});
