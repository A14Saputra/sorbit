/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Input, Message, Modal } from '@arco-design/web-react';
import { Lock } from '@icon-park/react';
import React, { useEffect, useState } from 'react';
import {
  hasPrivacyPin,
  isScreenLocked,
  isValidPinFormat,
  lockScreen,
  removePrivacyPin,
  setPrivacyPin,
  subscribePrivacyLock,
  subscribePrivacyPinSetup,
  unlockScreen,
  verifyPrivacyPin,
} from '@/renderer/utils/ui/privacyLock';

const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];

const PrivacyLockOverlay: React.FC = () => {
  const [locked, setLocked] = useState<boolean>(() => isScreenLocked());
  const [hasPin, setHasPin] = useState<boolean>(() => hasPrivacyPin());
  const [entry, setEntry] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);

  // Setup modal state
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const sync = () => {
      setLocked(isScreenLocked());
      setHasPin(hasPrivacyPin());
    };
    sync();
    const unsubLock = subscribePrivacyLock(sync);
    const unsubSetup = subscribePrivacyPinSetup(() => {
      setOldPin('');
      setNewPin('');
      setConfirmPin('');
      setSetupOpen(true);
    });
    return () => {
      unsubLock();
      unsubSetup();
    };
  }, []);

  const handleUnlockAttempt = async (pinToTry: string) => {
    if (!pinToTry.trim()) return;
    const ok = await unlockScreen(pinToTry);
    if (ok) {
      setEntry('');
      setErrorText(null);
      setLocked(false);
    } else {
      setErrorText('PIN salah, silakan coba lagi.');
      setEntry('');
    }
  };

  const handleDigitPress = (key: string) => {
    setErrorText(null);
    if (key === 'C') {
      setEntry('');
      return;
    }
    if (key === '⌫') {
      setEntry((prev) => prev.slice(0, -1));
      return;
    }
    setEntry((prev) => (prev.length < 8 ? `${prev}${key}` : prev));
  };

  const handleSavePin = async () => {
    setSaving(true);
    try {
      if (hasPin) {
        const oldOk = await verifyPrivacyPin(oldPin);
        if (!oldOk) {
          Message.error('PIN lama tidak cocok.');
          return;
        }
      }
      if (!isValidPinFormat(newPin)) {
        Message.warning('PIN harus berupa 4 hingga 8 digit angka.');
        return;
      }
      if (newPin !== confirmPin) {
        Message.warning('Konfirmasi PIN tidak sama.');
        return;
      }
      const saved = await setPrivacyPin(newPin);
      if (saved) {
        Message.success('PIN Kunci Privasi tersimpan!');
        setSetupOpen(false);
      } else {
        Message.error('Gagal menyimpan PIN.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRemovePin = async () => {
    if (!oldPin.trim()) {
      Message.warning('Masukkan PIN lama untuk menghapus kunci.');
      return;
    }
    setSaving(true);
    try {
      const removed = await removePrivacyPin(oldPin);
      if (removed) {
        Message.success('Kunci Privasi dinonaktifkan.');
        setSetupOpen(false);
      } else {
        Message.error('PIN lama salah.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {locked && (
        <div
          data-testid='privacy-lock-overlay'
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99999,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
            backgroundColor: 'rgba(10, 15, 30, 0.96)',
            backdropFilter: 'blur(18px)',
            color: '#f8fafc',
          }}
        >
          <div
            style={{
              width: 'min(340px, 100%)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '14px',
            }}
          >
            <div
              style={{
                width: '54px',
                height: '54px',
                borderRadius: '16px',
                backgroundColor: 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.2))',
                border: '1px solid var(--sorbit-accent-border, rgba(139, 92, 246, 0.45))',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Lock theme='outline' size='26' fill='var(--sorbit-accent-text, #c4b5fd)' />
            </div>

            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '18px', fontWeight: 700 }}>Sorbit Terkunci</div>
              <div style={{ fontSize: '12px', opacity: 0.72, marginTop: '4px' }}>
                Masukkan PIN Bos untuk membuka kembali obrolan & catatan.
              </div>
            </div>

            <Input.Password
              value={entry}
              onChange={(val) => {
                setErrorText(null);
                setEntry(val.replace(/\D+/g, '').slice(0, 8));
              }}
              onPressEnter={() => void handleUnlockAttempt(entry)}
              placeholder='Masukkan PIN (4–8 digit)'
              inputMode='numeric'
              size='large'
              style={{ width: '100%', textAlign: 'center', letterSpacing: '0.25em' }}
            />

            {errorText && (
              <div style={{ color: '#f87171', fontSize: '12px', textAlign: 'center' }}>{errorText}</div>
            )}

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '10px',
                width: '100%',
                marginTop: '4px',
              }}
            >
              {KEYPAD_DIGITS.map((digit) => (
                <button
                  key={digit}
                  type='button'
                  onClick={() => handleDigitPress(digit)}
                  style={{
                    height: '52px',
                    borderRadius: '12px',
                    border: '1px solid rgba(148, 163, 184, 0.24)',
                    backgroundColor: 'rgba(148, 163, 184, 0.12)',
                    color: '#f8fafc',
                    fontSize: '18px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {digit}
                </button>
              ))}
            </div>

            <Button
              type='primary'
              long
              size='large'
              disabled={entry.length < 4}
              onClick={() => void handleUnlockAttempt(entry)}
              style={{ marginTop: '4px', borderRadius: '12px' }}
            >
              Buka Kunci
            </Button>
          </div>
        </div>
      )}

      <Modal
        visible={setupOpen}
        onCancel={() => setSetupOpen(false)}
        title={hasPin ? 'Atur Ulang / Kunci Layar Sorbit' : 'Aktifkan Kunci Privasi (PIN)'}
        footer={
          <div className='flex flex-wrap items-center justify-between gap-8px'>
            {hasPin ? (
              <Button size='small' status='danger' type='text' loading={saving} onClick={() => void handleRemovePin()}>
                Hapus PIN
              </Button>
            ) : (
              <span />
            )}
            <div className='flex items-center gap-6px'>
              {hasPin && (
                <Button
                  size='small'
                  type='secondary'
                  onClick={() => {
                    setSetupOpen(false);
                    lockScreen();
                  }}
                >
                  Kunci Sekarang
                </Button>
              )}
              <Button size='small' type='primary' loading={saving} onClick={() => void handleSavePin()}>
                Simpan PIN
              </Button>
            </div>
          </div>
        }
        style={{ width: 'min(420px, 94vw)' }}
        unmountOnExit
      >
        <div className='flex flex-col gap-10px'>
          <div className='text-12px text-t-secondary'>
            PIN disimpan sebagai hash aman di perangkat ini. Setelah aktif, 1 ketuk tombol <strong>Kunci Layar</strong>{' '}
            di sidebar langsung mengunci tampilan Sorbit (tetap terkunci walau halaman di-refresh).
          </div>
          {hasPin && (
            <Input.Password
              placeholder='PIN lama'
              inputMode='numeric'
              value={oldPin}
              onChange={(v) => setOldPin(v.replace(/\D+/g, '').slice(0, 8))}
            />
          )}
          <Input.Password
            placeholder='PIN baru (4–8 digit angka)'
            inputMode='numeric'
            value={newPin}
            onChange={(v) => setNewPin(v.replace(/\D+/g, '').slice(0, 8))}
          />
          <Input.Password
            placeholder='Ulangi PIN baru'
            inputMode='numeric'
            value={confirmPin}
            onChange={(v) => setConfirmPin(v.replace(/\D+/g, '').slice(0, 8))}
          />
        </div>
      </Modal>
    </>
  );
};

export default PrivacyLockOverlay;
