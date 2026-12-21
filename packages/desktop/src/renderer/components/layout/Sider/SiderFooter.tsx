/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dropdown, Menu, Message, Modal, Tooltip } from '@arco-design/web-react';
import { ArrowCircleLeft, CloseOne, DownloadFour, Lock, Moon, SettingTwo, SunOne } from '@icon-park/react';
import classNames from 'classnames';
import { iconColors } from '@renderer/styles/colors';
import { isElectronDesktop } from '@renderer/utils/platform';
import {
  canPromptPwaInstall,
  isStandalonePwa,
  subscribePwaInstall,
  triggerPwaInstall,
} from '@renderer/services/registerPwa';
import {
  hasPrivacyPin,
  lockScreen,
  openPrivacyPinSetup,
  subscribePrivacyLock,
} from '@renderer/utils/ui/privacyLock';
import {
  cycleGalaxyPalette,
  getAuroraPalette,
  getPaletteOption,
  subscribeAuroraPalette,
  type AuroraPalette,
} from '@renderer/utils/theme/auroraPalette';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';

interface SiderFooterProps {
  isMobile: boolean;
  isSettings: boolean;
  collapsed?: boolean;
  theme: string;
  siderTooltipProps: SiderTooltipProps;
  onSettingsClick: () => void;
  onThemeToggle: () => void;
  showLogout?: boolean;
  onLogoutClick?: () => void;
}

const SiderFooter: React.FC<SiderFooterProps> = ({
  isMobile,
  isSettings,
  collapsed = false,
  theme,
  siderTooltipProps,
  onSettingsClick,
  onThemeToggle,
  showLogout = false,
  onLogoutClick,
}) => {
  const { t } = useTranslation();
  const [canInstallPwa, setCanInstallPwa] = useState<boolean>(() => canPromptPwaInstall());
  const [alreadyStandalone, setAlreadyStandalone] = useState<boolean>(() => isStandalonePwa());
  const [pinConfigured, setPinConfigured] = useState<boolean>(() => hasPrivacyPin());
  const [galaxyPalette, setGalaxyPalette] = useState<AuroraPalette>(() => getAuroraPalette());

  useEffect(() => {
    setAlreadyStandalone(isStandalonePwa());
    setCanInstallPwa(canPromptPwaInstall());
    const unsubPwa = subscribePwaInstall(() => {
      setAlreadyStandalone(isStandalonePwa());
      setCanInstallPwa(canPromptPwaInstall());
    });
    const unsubLock = subscribePrivacyLock(() => {
      setPinConfigured(hasPrivacyPin());
    });
    const unsubPalette = subscribeAuroraPalette(() => {
      setGalaxyPalette(getAuroraPalette());
    });
    return () => {
      unsubPwa();
      unsubLock();
      unsubPalette();
    };
  }, []);

  const showInstallPwa = !isElectronDesktop() && !alreadyStandalone && !isSettings && !collapsed;
  const showPrivacyLock = !isElectronDesktop() && !isSettings && !collapsed;
  const showGalaxySwitcher = theme === 'dark' && !isSettings && !collapsed;
  const currentGalaxyOption = getPaletteOption(galaxyPalette);

  const handleCycleGalaxy = () => {
    const next = cycleGalaxyPalette();
    const opt = getPaletteOption(next);
    Message.info({ content: `Tema Galaxy: ${opt.label}`, duration: 1800 });
  };

  const handleInstallPwa = async () => {
    if (canInstallPwa) {
      const outcome = await triggerPwaInstall();
      if (outcome === 'accepted') {
        Message.success('Sorbit sedang dipasang ke layar utama HP!');
      }
      return;
    }
    Message.info({
      content: 'Ketuk titik tiga (⋮) di pojok kanan atas Chrome lalu pilih "Instal aplikasi" / "Tambahkan ke layar utama".',
      duration: 5000,
    });
  };

  const handleConfirmLogout = () => {
    if (!onLogoutClick) return;
    Modal.confirm({
      title: t('settings.googleLogout', { defaultValue: 'Keluar' }),
      content: 'Keluar dari sesi Sorbit di perangkat ini?',
      okText: t('settings.googleLogout', { defaultValue: 'Keluar' }),
      cancelText: t('common.cancel', { defaultValue: 'Batal' }),
      okButtonProps: { status: 'danger' },
      onOk: () => onLogoutClick(),
    });
  };

  const settingsIcon = isSettings ? (
    <ArrowCircleLeft
      theme='outline'
      size='16'
      fill='currentColor'
      className='block leading-none'
      style={{ lineHeight: 0 }}
    />
  ) : (
    <SettingTwo
      theme='outline'
      size='16'
      fill='currentColor'
      className='block leading-none'
      style={{ lineHeight: 0 }}
    />
  );
  const showThemeToggle = isSettings && !collapsed;
  const themeTooltip = theme === 'dark' ? t('settings.lightMode') : t('settings.darkMode');

  const pinMenu = (
    <Menu
      onClickMenuItem={(key) => {
        if (key === 'lock') lockScreen();
        if (key === 'pin') openPrivacyPinSetup();
      }}
    >
      <Menu.Item key='lock'>Kunci Layar Sekarang</Menu.Item>
      <Menu.Item key='pin'>Ubah / Hapus PIN</Menu.Item>
    </Menu>
  );

  return (
    <div className='shrink-0 sider-footer mt-auto pt-6px pb-6px border-t border-solid border-[var(--color-border-2)] border-s-0 border-e-0 border-b-0'>
      <div className={classNames('flex', collapsed ? 'flex-col gap-2px' : 'items-center gap-4px')}>
        <Tooltip {...siderTooltipProps} content={isSettings ? t('common.back') : t('common.settings')} position='right'>
          <div
            onClick={onSettingsClick}
            className={classNames(
              'group h-34px flex items-center rd-0.5rem cursor-pointer transition-colors',
              collapsed ? 'w-full justify-center' : 'flex-1 min-w-0 justify-start gap-8px ps-10px pe-6px',
              isMobile && 'sider-footer-btn-mobile',
              {
                'bg-fill-3': isSettings,
                'hover:bg-fill-3 active:bg-fill-4': !isSettings,
              }
            )}
          >
            <span className='size-20px flex items-center justify-center shrink-0 text-t-secondary'>{settingsIcon}</span>
            <span className='collapsed-hidden text-t-primary text-14px font-[500] leading-24px truncate'>
              {isSettings ? t('common.back') : t('common.settings')}
            </span>
          </div>
        </Tooltip>

        {showGalaxySwitcher && (
          <Tooltip content={`Tema: ${currentGalaxyOption.label} · Ketuk ganti`} position='top'>
            <button
              type='button'
              onClick={handleCycleGalaxy}
              data-testid='sider-galaxy-theme-btn'
              aria-label={`Tema: ${currentGalaxyOption.shortLabel}`}
              className='size-32px rd-8px border-none cursor-pointer flex items-center justify-center shrink-0 transition-colors bg-fill-2 hover:bg-fill-3 active:bg-fill-4'
            >
              <span
                className='inline-block size-15px rd-full'
                style={{ background: currentGalaxyOption.swatch, border: '1.5px solid rgba(255,255,255,0.5)' }}
              />
            </button>
          </Tooltip>
        )}

        {showPrivacyLock &&
          (pinConfigured ? (
            <Dropdown trigger='click' position='tr' droplist={pinMenu}>
              <Tooltip content='Kunci Layar / PIN' position='top'>
                <button
                  type='button'
                  data-testid='sider-privacy-lock-btn'
                  aria-label='Kunci Layar'
                  className='size-32px rd-8px border-none cursor-pointer flex items-center justify-center shrink-0 transition-colors hover:bg-fill-3 active:bg-fill-4'
                  style={{ background: 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.2))' }}
                >
                  <Lock
                    theme='outline'
                    size='15'
                    fill='var(--sorbit-accent-text, rgb(var(--primary-6)))'
                    className='block leading-none'
                    style={{ lineHeight: 0 }}
                  />
                </button>
              </Tooltip>
            </Dropdown>
          ) : (
            <Tooltip content='Atur PIN Kunci' position='top'>
              <button
                type='button'
                onClick={openPrivacyPinSetup}
                data-testid='sider-privacy-lock-btn'
                aria-label='Atur PIN Kunci'
                className='size-32px rd-8px border-none cursor-pointer flex items-center justify-center shrink-0 transition-colors bg-fill-2 hover:bg-fill-3 active:bg-fill-4 text-t-secondary hover:text-t-primary'
              >
                <Lock theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />
              </button>
            </Tooltip>
          ))}

        {showInstallPwa && (
          <Tooltip content='Pasang Aplikasi Sorbit' position='top'>
            <button
              type='button'
              onClick={() => void handleInstallPwa()}
              data-testid='sider-install-pwa-btn'
              aria-label='Pasang Aplikasi Sorbit'
              className='size-32px rd-8px border-none cursor-pointer flex items-center justify-center shrink-0 transition-colors'
              style={{
                background: 'var(--sorbit-accent-bg, rgba(139, 92, 246, 0.16))',
                color: 'var(--sorbit-accent-text, rgb(var(--primary-6)))',
              }}
            >
              <DownloadFour theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />
            </button>
          </Tooltip>
        )}

        {showLogout && onLogoutClick && (
          <Tooltip content={t('settings.googleLogout')} position='top'>
            <button
              type='button'
              onClick={handleConfirmLogout}
              data-testid='sider-logout-btn'
              aria-label={t('settings.googleLogout')}
              className={classNames(
                'border-none bg-transparent flex items-center justify-center rd-8px cursor-pointer shrink-0 transition-colors text-t-secondary hover:text-t-primary hover:bg-[rgba(var(--primary-6),0.14)] active:bg-fill-2',
                collapsed ? 'w-full h-32px' : 'size-32px'
              )}
            >
              <CloseOne
                theme='outline'
                size='16'
                fill={iconColors.secondary}
                className='block leading-none'
                style={{ lineHeight: 0 }}
              />
            </button>
          </Tooltip>
        )}

        {/* Theme toggle — lightweight icon button, only while inside Settings page (not in collapsed mode) */}
        {showThemeToggle && (
          <Tooltip {...siderTooltipProps} content={themeTooltip} position='right'>
            <div
              onClick={onThemeToggle}
              data-testid='theme-toggle'
              className={classNames(
                'h-32px w-36px shrink-0 flex items-center justify-center cursor-pointer rd-0.5rem transition-colors text-t-secondary hover:bg-fill-2 hover:text-t-primary active:bg-fill-3',
                isMobile && 'sider-footer-btn-mobile'
              )}
              aria-label={themeTooltip}
            >
              <span className='w-28px h-28px flex items-center justify-center shrink-0'>
                {theme === 'dark' ? (
                  <SunOne theme='outline' size='18' fill='currentColor' className='block leading-none' />
                ) : (
                  <Moon theme='outline' size='18' fill='currentColor' className='block leading-none' />
                )}
              </span>
            </div>
          </Tooltip>
        )}
      </div>
    </div>
  );
};

export default SiderFooter;
