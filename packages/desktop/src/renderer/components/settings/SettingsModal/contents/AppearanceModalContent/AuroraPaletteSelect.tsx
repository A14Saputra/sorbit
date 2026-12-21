/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  AURORA_PALETTES,
  getAuroraPalette,
  setAuroraPalette,
  subscribeAuroraPalette,
  type AuroraPalette,
} from '@renderer/utils/theme/auroraPalette';

/**
 * Pilihan tema Galaxy & palet aurora Sorbit (berlaku pada tema gelap).
 */
const AuroraPaletteSelect: React.FC = () => {
  const [value, setValue] = useState<AuroraPalette>(() => getAuroraPalette());

  useEffect(() => {
    return subscribeAuroraPalette(() => {
      setValue(getAuroraPalette());
    });
  }, []);

  const choose = (palette: AuroraPalette) => {
    setValue(palette);
    setAuroraPalette(palette);
  };

  return (
    <div className='grid grid-cols-1 sm:grid-cols-3 gap-10px w-full'>
      {AURORA_PALETTES.map((p) => {
        const selected = p.id === value;
        return (
          <button
            key={p.id}
            type='button'
            onClick={() => choose(p.id)}
            aria-pressed={selected}
            className='text-left p-8px rd-12px cursor-pointer flex flex-col gap-8px transition-all bg-fill-1'
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
              border: selected
                ? '1.5px solid var(--sorbit-accent-border, rgba(139, 92, 246, 0.55))'
                : '1.5px solid var(--color-border-2)',
              boxShadow: selected ? '0 0 16px rgba(var(--sorbit-accent-rgb, 139, 92, 246), 0.22)' : 'none',
            }}
          >
            <div
              className='w-full h-54px rd-8px overflow-hidden relative flex items-end p-6px box-border'
              style={{
                background: p.wallpaper
                  ? `linear-gradient(180deg, rgba(0,0,0,0.08), rgba(0,0,0,0.55)), url('${p.wallpaper}') center / cover no-repeat`
                  : p.swatch,
              }}
            >
              <span
                className='inline-block size-12px rd-full shrink-0'
                style={{ background: p.swatch, border: '1px solid rgba(255,255,255,0.5)' }}
              />
              {selected && (
                <span
                  className='ms-auto px-7px py-1px rd-999px text-10px font-600'
                  style={{
                    background: 'rgba(7, 11, 24, 0.82)',
                    border: '1px solid var(--sorbit-accent-border, rgba(139, 92, 246, 0.5))',
                    color: 'var(--sorbit-accent-text, #c4b5fd)',
                  }}
                >
                  Aktif
                </span>
              )}
            </div>
            <div className='min-w-0'>
              <div className='text-12px font-600 text-t-primary truncate'>{p.label}</div>
              <div className='text-11px text-t-secondary leading-snug mt-2px'>{p.description}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
};

export default AuroraPaletteSelect;
