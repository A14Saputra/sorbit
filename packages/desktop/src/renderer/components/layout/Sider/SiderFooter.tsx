/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Message, Tooltip } from '@arco-design/web-react';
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

  const handleLockClick = () => {
    if (pinConfigured) {
      lockScreen();
      return;
    }
    openPrivacyPinSetup();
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

  return (
    <div className='shrink-0 sider-footer mt-auto pt-8px pb-8px border-t border-solid border-[var(--color-border-2)] border-s-0 border-e-0 border-b-0'>
      {showGalaxySwitcher && (
        <button
          type='button'
          onClick={handleCycleGalaxy}
          data-testid='sider-galaxy-theme-btn'
          className='mb-6px w-full h-34px px-10px rd-8px border-none cursor-pointer flex items-center justify-between gap-8px text-13px font-500 transition-colors bg-fill-2 hover:bg-fill-3 text-t-primary'
          title='Ketuk untuk ganti tema Galaxy (Nebula / AMOLED / Milky Way)'
        >
          <span className='flex items-center gap-8px min-w-0'>
            <span
              className='inline-block size-15px rd-full shrink-0'
              style={{ background: currentGalaxyOption.swatch, border: '1px solid rgba(255,255,255,0.45)' }}
            />
            <span className='truncate'>Tema: {currentGalaxyOption.shortLabel}</span>
          </span>
          <span className='text-10px text-t-secondary shrink-0'>Ganti</span>
        </button>
      )}
      {showPrivacyLock && (
        <div className='mb-6px flex items-center gap-4px'>
          <button
            type='button'
            onClick={handleLockClick}
            data-testid='sider-privacy-lock-btn'
            className='flex-1 min-w-0 h-34px px-10px rd-8px border-none cursor-pointer flex items-center justify-start gap-8px text-13px font-500 transition-colors bg-fill-2 hover:bg-fill-3 text-t-primary'
          >
            <span className='size-22px flex items-center justify-center shrink-0'>
              <Lock
                theme='outline'
                size='15'
                fill='rgb(var(--primary-6))'
                className='block leading-none'
                style={{ lineHeight: 0 }}
              />
            </span>
            <span className='truncate'>{pinConfigured ? 'Kunci Layar' : 'Atur PIN Kunci'}</span>
          </button>
          {pinConfigured && (
            <button
              type='button'
              onClick={openPrivacyPinSetup}
              title='Ubah atau hapus PIN'
              className='h-34px px-8px rd-8px border-none cursor-pointer text-11px text-t-secondary bg-fill-2 hover:bg-fill-3 shrink-0'
            >
              PIN
            </button>
          )}
        </div>
      )}
      {showInstallPwa && (
        <button
          type='button'
          onClick={() => void handleInstallPwa()}
          data-testid='sider-install-pwa-btn'
          className='mb-6px w-full h-34px px-10px rd-8px border-none cursor-pointer flex items-center justify-start gap-8px text-13px font-500 transition-colors'
          style={{
            background: 'rgba(99, 102, 241, 0.14)',
            color: 'var(--text-primary)',
          }}
        >
          <span className='size-22px flex items-center justify-center shrink-0'>
            <DownloadFour
              theme='outline'
              size='16'
              fill='rgb(var(--primary-6))'
              className='block leading-none'
              style={{ lineHeight: 0 }}
            />
          </span>
          <span className='truncate'>Pasang Aplikasi Sorbit</span>
        </button>
      )}
      <div className={classNames('flex', collapsed ? 'flex-col gap-2px' : 'items-center gap-2px')}>
        <Tooltip {...siderTooltipProps} content={isSettings ? t('common.back') : t('common.settings')} position='right'>
          <div
            onClick={onSettingsClick}
            className={classNames(
              'group h-34px flex items-center rd-0.5rem cursor-pointer transition-colors',
              collapsed ? 'w-full justify-center' : 'flex-1 min-w-0 justify-start gap-8px ps-10px pe-8px',
              isMobile && 'sider-footer-btn-mobile',
              {
                'bg-fill-3': isSettings,
                'hover:bg-fill-3 active:bg-fill-4': !isSettings,
              }
            )}
          >
            <span className='size-22px flex items-center justify-center shrink-0 text-t-secondary'>{settingsIcon}</span>
            <span className='collapsed-hidden text-t-primary text-14px font-[500] leading-24px truncate'>
              {isSettings ? t('common.back') : t('common.settings')}
            </span>
          </div>
        </Tooltip>
        {showLogout && onLogoutClick && (
          <Tooltip {...siderTooltipProps} content={t('settings.googleLogout')} position='right'>
            <div
              onClick={onLogoutClick}
              className={classNames(
                'h-32px flex items-center rd-0.5rem cursor-pointer transition-colors hover:bg-[rgba(var(--primary-6),0.14)] active:bg-fill-2',
                collapsed ? 'w-full justify-center' : 'flex-1 min-w-0 justify-start gap-10px px-14px',
                isMobile && 'sider-footer-btn-mobile'
              )}
            >
              <span className='size-20px flex items-center justify-center shrink-0'>
                <CloseOne
                  theme='outline'
                  size='16'
                  fill={iconColors.primary}
                  className='block leading-none'
                  style={{ lineHeight: 0 }}
                />
              </span>
              <span className='collapsed-hidden text-t-primary text-14px font-[500] leading-24px truncate'>
                {t('settings.googleLogout')}
              </span>
            </div>
          </Tooltip>
        )}
        {/* Theme toggle — lightweight icon button, only while inside Settings page (not in collapsed mode) */}
        {showThemeToggle && (
          <Tooltip {...siderTooltipProps} content={themeTooltip} position='right'>
            <div
              onClick={onThemeToggle}
              data-testid='theme-toggle'
              className={classNames(
                'h-32px w-40px shrink-0 flex items-center justify-center cursor-pointer rd-0.5rem transition-colors text-t-secondary hover:bg-fill-2 hover:text-t-primary active:bg-fill-3',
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
