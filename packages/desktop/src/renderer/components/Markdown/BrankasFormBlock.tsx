/**
 * Kartu form aman Brankas di dalam obrolan.
 *
 * Dipakai lewat blok kode berpagar `brankas-form` yang isinya hanya jalur form,
 * mis. `/brankas-api/form/<token>`. Isian Bos masuk langsung ke layanan Brankas
 * di origin yang sama, jadi nilainya tidak pernah lewat percakapan.
 */
import React from 'react';

type Props = {
  /** Jalur atau URL form dari layanan Brankas. */
  alamat: string;
  /** Tinggi bingkai dalam piksel. */
  tinggi?: number;
};

const BrankasFormBlock: React.FC<Props> = ({ alamat, tinggi = 520 }) => {
  const jalur = String(alamat || '').trim().split('\n')[0].trim();
  if (!jalur.startsWith('/brankas-api/form/') && !/^https?:\/\//.test(jalur)) {
    return (
      <div style={{ fontSize: 12, color: 'var(--text-3)', padding: '8px 0' }}>
        Kartu Brankas butuh jalur form yang sah, mis. /brankas-api/form/&lt;token&gt;.
      </div>
    );
  }

  return (
    <div
      dir='ltr'
      style={{
        width: '100%',
        maxWidth: '100%',
        border: '1px solid var(--color-border-2)',
        borderRadius: 14,
        overflow: 'hidden',
        background: 'var(--bg-2)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '9px 12px',
          borderBottom: '1px solid var(--color-border-2)',
        }}
      >
        <span style={{ width: 8, height: 8, borderRadius: 999, background: '#F2B44C', flex: '0 0 auto' }} />
        <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-1)' }}>Form aman - Brankas</span>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-3)' }}>
          isian tidak tampil di obrolan
        </span>
      </div>
      <iframe
        src={jalur}
        title='Form aman Brankas'
        style={{ display: 'block', width: '100%', height: tinggi, border: 0, background: 'transparent' }}
      />
    </div>
  );
};

export default BrankasFormBlock;
