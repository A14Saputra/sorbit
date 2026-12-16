/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { AURORA_PALETTES, getAuroraPalette, setAuroraPalette, type AuroraPalette } from '@renderer/utils/theme/auroraPalette';

/**
 * Pilihan palet warna tema aurora (hanya berlaku di tema gelap).
 */
const AuroraPaletteSelect: React.FC = () => {
  const [value, setValue] = useState<AuroraPalette>(() => getAuroraPalette());

  const choose = (palette: AuroraPalette) => {
    setValue(palette);
    setAuroraPalette(palette);
  };

  return (
    <div className='flex flex-wrap gap-10px'>
      {AURORA_PALETTES.map((p) => {
        const selected = p.id === value;
        return (
          <button
            key={p.id}
            type='button'
            onClick={() => choose(p.id)}
            aria-pressed={selected}
            className='flex items-center gap-8px px-12px py-8px rd-12px cursor-pointer text-13px text-t-primary bg-fill-1'
            style={{
              border: selected ? '1.5px solid rgb(var(--primary-6, 96 165 250))' : '1.5px solid transparent',
            }}
          >
            <span className='inline-block size-18px rd-full' style={{ background: p.swatch }} />
            {p.label}
          </button>
        );
      })}
    </div>
  );
};

export default AuroraPaletteSelect;
