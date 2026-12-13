/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Blok berpagar `brankasform` harus berubah menjadi kartu berisi iframe ke
 * layanan Brankas, bukan blok kode biasa. Perhatikan: pemindai bahasa di
 * CodeBlock memakai /language-(\w+)/, jadi nama pagar harus satu kata.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'id' } }),
}));

import CodeBlock from '@/renderer/components/Markdown/CodeBlock';

const jalur = '/brankas-api/form/tokenUji123';

describe('kartu form Brankas di obrolan', () => {
  it('merender iframe ke jalur form', () => {
    const { container } = render(<CodeBlock className='language-brankasform'>{jalur + '\n'}</CodeBlock>);
    const iframe = container.querySelector('iframe');
    expect(iframe).toBeTruthy();
    expect(iframe?.getAttribute('src')).toBe(jalur);
  });

  it('menolak isi yang bukan jalur form', () => {
    const { container, getByText } = render(<CodeBlock className='language-brankasform'>{'bukan-jalur'}</CodeBlock>);
    expect(container.querySelector('iframe')).toBeNull();
    expect(getByText(/Kartu Brankas butuh jalur form yang sah/)).toBeTruthy();
  });

  it('blok kode biasa tetap blok kode', () => {
    const { container } = render(<CodeBlock className='language-text'>{'baris satu\nbaris dua'}</CodeBlock>);
    expect(container.querySelector('iframe')).toBeNull();
  });
});
