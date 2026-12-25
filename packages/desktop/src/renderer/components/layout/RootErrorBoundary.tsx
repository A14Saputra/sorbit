/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

type RootErrorBoundaryState = {
  error: Error | null;
};

/**
 * Penjaga error tingkat akar agar error JavaScript yang tidak tertangani
 * tidak pernah merender layar hitam kosong. Menampilkan pesan kesalahan
 * yang dapat disalin serta tombol pemulihan cepat.
 */
export class RootErrorBoundary extends React.Component<React.PropsWithChildren, RootErrorBoundaryState> {
  override state: RootErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): RootErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[Sorbit] Uncaught render error:', error, info.componentStack);
  }

  private readonly handleReload = () => {
    window.location.reload();
  };

  private readonly handleResetCache = () => {
    window.location.href = '/?reset=1';
  };

  private readonly handleGoHome = () => {
    this.setState({ error: null });
    window.location.hash = '#/guid';
  };

  override render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    const message = error.message || String(error);
    return (
      <div
        role='alert'
        style={{
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          background: 'radial-gradient(circle at top, #181c36 0%, #090b16 68%)',
          color: '#eef2ff',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '460px',
            borderRadius: '18px',
            padding: '22px',
            background: 'rgba(18, 22, 42, 0.92)',
            border: '1px solid rgba(139, 92, 246, 0.35)',
            boxShadow: '0 18px 48px rgba(0, 0, 0, 0.45)',
          }}
        >
          <div style={{ fontSize: '18px', fontWeight: 700, marginBottom: '8px' }}>
            Tampilan Sorbit Mengalami Gangguan
          </div>
          <p style={{ fontSize: '13px', lineHeight: 1.55, color: '#cbd5e1', margin: '0 0 12px 0' }}>
            Terjadi kesalahan tak terduga saat memuat antarmuka. Data Anda tetap aman di server.
          </p>
          <pre
            style={{
              margin: '0 0 16px 0',
              padding: '10px 12px',
              borderRadius: '10px',
              background: 'rgba(9, 11, 22, 0.8)',
              border: '1px solid rgba(148, 163, 184, 0.2)',
              color: '#fca5a5',
              fontSize: '12px',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              maxHeight: '140px',
              overflowY: 'auto',
            }}
          >
            {message}
          </pre>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <button
              type='button'
              onClick={this.handleReload}
              style={{
                flex: '1 1 auto',
                padding: '9px 14px',
                borderRadius: '10px',
                border: 'none',
                background: '#7c3aed',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: '13px',
                cursor: 'pointer',
              }}
            >
              Muat Ulang
            </button>
            <button
              type='button'
              onClick={this.handleGoHome}
              style={{
                flex: '1 1 auto',
                padding: '9px 14px',
                borderRadius: '10px',
                border: '1px solid rgba(148, 163, 184, 0.3)',
                background: 'rgba(30, 41, 59, 0.85)',
                color: '#e2e8f0',
                fontWeight: 600,
                fontSize: '13px',
                cursor: 'pointer',
              }}
            >
              Ke Beranda
            </button>
            <button
              type='button'
              onClick={this.handleResetCache}
              style={{
                width: '100%',
                padding: '8px 14px',
                borderRadius: '10px',
                border: '1px solid rgba(251, 191, 36, 0.35)',
                background: 'rgba(251, 191, 36, 0.1)',
                color: '#fde68a',
                fontWeight: 600,
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              Bersihkan Cache Aplikasi & Muat Ulang
            </button>
          </div>
        </div>
      </div>
    );
  }
}
