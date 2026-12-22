/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Down } from '@icon-park/react';
import ScaleControl from '@/renderer/components/settings/ScaleControl';
import CssThemeSettings from '@renderer/pages/settings/AppearanceSettings/CssThemeSettings';
import SorbitScrollArea from '@/renderer/components/base/SorbitScrollArea';
import { FONT_SIZE_KEYS, FONT_SIZE_SPECS, FONT_SIZE_STEP, type FontSizeKey } from '@/common/config/fontSizes';
import { useThemeContext } from '@renderer/hooks/context/ThemeContext';
import { useLayoutContext } from '@/renderer/hooks/context/LayoutContext';
import { useSettingsViewMode } from '../../settingsViewContext';
import FontSizeStepper from './FontSizeStepper';
import FontFamilySelect from './FontFamilySelect';
import FontWeightSelect from './FontWeightSelect';
import AuroraPaletteSelect from './AuroraPaletteSelect';

/**
 * Map each appearance region to its row-label i18n key. Regions match
 * FONT_SIZE_KEYS one-for-one — 'app' is the global default the others inherit.
 */
const FONT_REGION_LABEL_KEY: Record<FontSizeKey, string> = {
  app: 'settings.fontRegionApp',
  chat: 'settings.fontRegionChat',
  markdown: 'settings.fontRegionMarkdown',
  code: 'settings.fontRegionCode',
};

/**
 * 偏好设置行组件 / Preference row component
 * 用于显示标签和对应的控件，统一的水平布局 / Used for displaying labels and corresponding controls in a unified horizontal layout
 */
const PreferenceRow: React.FC<{
  /** 标签文本 / Label text */
  label: string;
  /** 控件元素 / Control element */
  children: React.ReactNode;
}> = ({ label, children }) => (
  <div className='flex flex-col items-stretch gap-10px py-12px md:flex-row md:items-center md:justify-between md:gap-24px'>
    <div className='text-14px text-t-primary leading-22px'>{label}</div>
    <div className='w-full flex md:flex-1 md:justify-end'>{children}</div>
  </div>
);

/**
 * 外观设置内容组件 / Appearance settings content component
 */
const AppearanceModalContent: React.FC = () => {
  const { t } = useTranslation();
  const viewMode = useSettingsViewMode();
  const isPageMode = viewMode === 'page';
  const layout = useLayoutContext();
  const isMobile = Boolean(layout?.isMobile);
  const { fontSizes, setFontSize, fontFamilies, setFontFamily, fontWeights, setFontWeight } = useThemeContext();
  const [fontsExpanded, setFontsExpanded] = useState(false);

  return (
    <div className='flex flex-col h-full w-full'>
      <SorbitScrollArea className='flex-1 min-h-0 pb-16px' disableOverflow={isPageMode}>
        <div className='space-y-14px'>
          {/* 1. Preset Tema Galaxy Sorbit — paling atas */}
          <div className='px-16px md:px-24px lg:px-28px py-14px md:py-16px bg-2 rd-16px'>
            <div className='text-15px font-600 text-t-primary leading-22px'>Tema Galaxy Sorbit</div>
            <div className='text-12px text-t-secondary mt-2px mb-12px'>
              Pilih suasana latar gelap favorit (Nebula Glass, AMOLED Aurora, atau Golden Milky Way).
            </div>
            <AuroraPaletteSelect />
          </div>

          {/* 2. Mode Gelap / Terang / Tema CSS */}
          <div className='px-16px md:px-24px lg:px-28px py-14px md:py-16px bg-2 rd-16px'>
            <div className='text-14px font-500 text-t-primary leading-22px mb-12px'>{t('settings.theme')}</div>
            <CssThemeSettings />
          </div>

          {/* 3. Pengaturan Font — dilipat default agar tidak memenuhi layar HP */}
          <div className='px-16px md:px-24px lg:px-28px py-12px bg-2 rd-16px' data-testid='appearance-fonts-card'>
            <button
              type='button'
              data-testid='appearance-fonts-toggle'
              aria-expanded={fontsExpanded}
              onClick={() => setFontsExpanded((prev) => !prev)}
              style={{
                appearance: 'none',
                WebkitAppearance: 'none',
                background: 'transparent',
                border: 'none',
                color: 'var(--color-text-1)',
              }}
              className='w-full py-4px flex items-center justify-between gap-12px cursor-pointer text-left'
            >
              <div className='min-w-0'>
                <div className='text-14px font-500 text-t-primary'>{t('settings.fonts')}</div>
                <div className='text-12px text-t-secondary mt-2px'>Aplikasi, Chat, Markdown, dan Kode</div>
              </div>
              <Down
                theme='outline'
                size='16'
                fill='currentColor'
                className={`shrink-0 text-t-secondary transition-transform duration-150 ${fontsExpanded ? 'rotate-180' : ''}`}
              />
            </button>
            {fontsExpanded && (
              <div className='w-full flex flex-col divide-y divide-border-2 mt-10px pt-8px border-t border-solid border-border-2'>
                {FONT_SIZE_KEYS.map((key) => (
                  <PreferenceRow key={key} label={t(FONT_REGION_LABEL_KEY[key])}>
                    <div className='flex items-center gap-10px flex-wrap justify-end'>
                      <FontFamilySelect
                        value={fontFamilies[key]}
                        onChange={(family) => void setFontFamily(key, family)}
                      />
                      <FontWeightSelect value={fontWeights[key]} onChange={(weight) => void setFontWeight(key, weight)} />
                      <FontSizeStepper
                        value={fontSizes[key]}
                        min={FONT_SIZE_SPECS[key].min}
                        max={FONT_SIZE_SPECS[key].max}
                        step={FONT_SIZE_STEP}
                        defaultValue={FONT_SIZE_SPECS[key].default}
                        resetLabel={t('settings.fontSizeStepperReset')}
                        onChange={(px) => void setFontSize(key, px)}
                      />
                    </div>
                  </PreferenceRow>
                ))}
              </div>
            )}
          </div>

          {/* 4. Skala tampilan — khusus Desktop (di HP mengganggu tata letak) */}
          {!isMobile && (
            <div className='px-16px md:px-24px lg:px-28px py-14px md:py-16px bg-2 rd-16px'>
              <div className='w-full flex flex-col divide-y divide-border-2'>
                <PreferenceRow label={t('settings.scale')}>
                  <ScaleControl />
                </PreferenceRow>
              </div>
            </div>
          )}
        </div>
      </SorbitScrollArea>
    </div>
  );
};

export default AppearanceModalContent;
