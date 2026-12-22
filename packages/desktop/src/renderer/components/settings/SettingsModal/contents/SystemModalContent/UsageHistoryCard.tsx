/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Kartu "Riwayat pemakaian" untuk Pengaturan → Sistem.
 * Menampilkan total hari ini & bulan ini, grafik 14 hari, pemakaian per
 * percakapan, dan batas peringatan. Datanya dicatat oleh useUsageRecorder.
 */

import { Button, InputNumber, Popconfirm } from '@arco-design/web-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSafeNavigate } from '@/renderer/hooks/ui/useSafeNavigate';
import {
  USAGE_UPDATED_EVENT,
  loadLedger,
  lastDays,
  monthTotal,
  resetLedger,
  saveLedger,
  todayTotal,
  topConversations,
  type UsageBucket,
  type UsageBudget,
} from '@/renderer/utils/usage/usageLedger';

const compact = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('id-ID');

const formatMoney = (amount: number, currency: string): string => {
  try {
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency, maximumFractionDigits: 4 }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(4)}`;
  }
};

const StatBox: React.FC<{ title: string; bucket: UsageBucket; currency: string }> = ({ title, bucket, currency }) => (
  <div className='flex-1 min-w-140px px-12px py-10px rd-12px bg-fill-1'>
    <div className='text-12px text-t-tertiary'>{title}</div>
    <div className='text-18px font-medium text-t-primary mt-2px'>{compact.format(bucket.tokens)} token</div>
    <div className='text-12px text-t-tertiary mt-2px'>
      {bucket.cost > 0 ? `${formatMoney(bucket.cost, currency)} · ` : ''}
      {bucket.turns} giliran
    </div>
  </div>
);

const UsageHistoryCard: React.FC = () => {
  const navigate = useSafeNavigate();
  const [ledger, setLedger] = useState(() => loadLedger());

  useEffect(() => {
    const refresh = () => setLedger(loadLedger());
    window.addEventListener(USAGE_UPDATED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(USAGE_UPDATED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  const now = Date.now();
  const today = useMemo(() => todayTotal(ledger, now), [ledger, now]);
  const month = useMemo(() => monthTotal(ledger, now), [ledger, now]);
  const days = useMemo(() => lastDays(ledger, 14, now), [ledger, now]);
  const top = useMemo(() => topConversations(ledger, 8), [ledger]);
  const maxTokens = Math.max(1, ...days.map((d) => d.bucket.tokens));
  const hasData = Object.keys(ledger.days).length > 0;

  const changeBudget = useCallback((key: keyof UsageBudget, value: number | undefined) => {
    const current = loadLedger();
    current.budget[key] = typeof value === 'number' && value > 0 ? value : 0;
    // Batas diubah: izinkan peringatan muncul lagi untuk batas baru.
    current.alerted = [];
    saveLedger(current);
  }, []);

  const budgetField = (key: keyof UsageBudget, label: string, precision = 0) => (
    <div className='flex items-center justify-between gap-12px py-6px'>
      <div className='text-13px text-2'>{label}</div>
      <InputNumber
        size='small'
        min={0}
        precision={precision}
        value={ledger.budget[key] || undefined}
        placeholder='Mati'
        hideControl
        style={{ width: 130 }}
        onChange={(v) => changeBudget(key, v)}
      />
    </div>
  );

  return (
    <div className='px-[12px] md:px-[32px] py-16px bg-2 rd-16px'>
      <div className='flex items-center justify-between gap-8px mb-8px flex-wrap'>
        <div className='text-14px font-medium text-t-primary'>Riwayat pemakaian</div>
        <div className='flex items-center gap-6px'>
          <Button size='small' type='primary' onClick={() => navigate('/statistik')}>
            Buka Dasbor Lengkap ↗
          </Button>
          <Popconfirm title='Hapus semua riwayat pemakaian? Batas peringatan tetap disimpan.' onOk={() => resetLedger()}>
            <Button size='small' type='secondary' disabled={!hasData}>
              Hapus riwayat
            </Button>
          </Popconfirm>
        </div>
      </div>

      {!hasData && (
        <div className='text-13px text-t-tertiary mb-8px'>
          Belum ada data. Angka akan muncul setelah agent menyelesaikan satu giliran dan melaporkan pemakaiannya.
        </div>
      )}

      <div className='flex flex-wrap gap-10px'>
        <StatBox title='Hari ini' bucket={today} currency={ledger.currency} />
        <StatBox title='Bulan ini' bucket={month} currency={ledger.currency} />
      </div>

      <div className='mt-16px text-13px text-2'>14 hari terakhir (token)</div>
      <div className='flex items-end gap-4px mt-8px' style={{ height: 90 }}>
        {days.map(({ day, bucket }) => (
          <div
            key={day}
            className='flex-1 flex flex-col items-center justify-end h-full'
            title={`${day}: ${full.format(bucket.tokens)} token${bucket.cost > 0 ? ` · ${formatMoney(bucket.cost, ledger.currency)}` : ''}`}
          >
            <div
              style={{
                width: '100%',
                height: `${bucket.tokens > 0 ? Math.max(4, (bucket.tokens / maxTokens) * 100) : 2}%`,
                borderRadius: 4,
                background:
                  bucket.tokens > 0
                    ? 'linear-gradient(180deg, rgb(var(--au-2, 139, 92, 246)), rgb(var(--au-1, 96, 165, 250)))'
                    : 'rgba(127,127,127,0.25)',
              }}
            />
          </div>
        ))}
      </div>
      <div className='flex gap-4px mt-4px'>
        {days.map(({ day }) => (
          <div key={day} className='flex-1 text-center text-10px text-t-tertiary'>
            {day.slice(8)}
          </div>
        ))}
      </div>

      <div className='mt-16px text-13px text-2'>Per percakapan</div>
      {top.length === 0 ? (
        <div className='text-12px text-t-tertiary mt-6px'>Belum ada percakapan yang tercatat.</div>
      ) : (
        <div className='mt-6px'>
          {top.map(({ id, entry }) => (
            <div key={id} className='flex items-center justify-between gap-12px py-6px'>
              <div className='flex-1 min-w-0 text-13px text-t-primary truncate'>{entry.name || id.slice(0, 8)}</div>
              <div className='flex-shrink-0 text-12px text-t-tertiary'>
                {compact.format(entry.total.tokens)} token
                {entry.total.cost > 0 ? ` · ${formatMoney(entry.total.cost, entry.currency)}` : ''}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className='mt-16px text-13px text-2'>Batas peringatan (kosong = mati)</div>
      <div className='mt-4px'>
        {budgetField('dailyTokens', 'Token per hari')}
        {budgetField('monthlyTokens', 'Token per bulan')}
        {budgetField('dailyCost', `Biaya per hari (${ledger.currency})`, 2)}
        {budgetField('monthlyCost', `Biaya per bulan (${ledger.currency})`, 2)}
      </div>

      <div className='mt-12px text-11px text-t-tertiary'>
        Dicatat di peramban ini, hanya saat Sorbit terbuka. Angka berasal dari laporan agent; kalau penyedia tidak
        melaporkan token atau biaya, bagian itu kosong.
      </div>
    </div>
  );
};

export default UsageHistoryCard;
