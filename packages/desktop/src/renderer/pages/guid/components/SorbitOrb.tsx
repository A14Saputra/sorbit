/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

/**
 * Maskot beranda: bola bercahaya dengan cincin orbit dan satelit kecil.
 * Warnanya mengikuti palet aurora (--au-1..--au-4); gayanya di styles/themes/cosmic.css.
 */
const SorbitOrb: React.FC = () => (
  <div className='sorbit-orb' aria-hidden='true'>
    <svg viewBox='0 0 100 100' role='presentation'>
      <defs>
        <radialGradient id='sorbit-orb-core' cx='36%' cy='32%' r='72%'>
          <stop offset='0%' style={{ stopColor: 'rgb(var(--au-4, 34, 211, 238))' }} />
          <stop offset='55%' style={{ stopColor: 'rgb(var(--au-1, 96, 165, 250))' }} />
          <stop offset='100%' style={{ stopColor: 'rgb(var(--au-2, 139, 92, 246))' }} />
        </radialGradient>
        <linearGradient id='sorbit-orb-ring' x1='0%' y1='0%' x2='100%' y2='0%'>
          <stop offset='0%' style={{ stopColor: 'rgb(var(--au-2, 139, 92, 246))', stopOpacity: 0.1 }} />
          <stop offset='50%' style={{ stopColor: 'rgb(var(--au-3, 236, 72, 153))', stopOpacity: 0.9 }} />
          <stop offset='100%' style={{ stopColor: 'rgb(var(--au-1, 96, 165, 250))', stopOpacity: 0.2 }} />
        </linearGradient>
      </defs>
      <g className='sorbit-orb-ring'>
        <ellipse
          cx='50'
          cy='50'
          rx='42'
          ry='15'
          transform='rotate(-24 50 50)'
          fill='none'
          stroke='url(#sorbit-orb-ring)'
          strokeWidth='1.6'
        />
        <circle cx='88' cy='36' r='3' style={{ fill: 'rgb(var(--au-4, 34, 211, 238))' }} />
      </g>
      <circle cx='50' cy='50' r='21' fill='url(#sorbit-orb-core)' />
      <ellipse cx='43' cy='42' rx='7' ry='4.5' fill='rgba(255,255,255,0.35)' transform='rotate(-30 43 42)' />
    </svg>
  </div>
);

export default SorbitOrb;
