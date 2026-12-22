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
        border: '1px solid var(--sorbit-accent-border, var(--color-border-2))',
        borderRadius: 16,
        overflow: 'hidden',
        background: 'rgba(15, 23, 42, 0.72)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '10px 14px',
          borderBottom: '1px solid var(--color-border-2)',
          background: 'rgba(7, 11, 24, 0.55)',
        }}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: 999,
            background: 'rgb(var(--sorbit-accent-rgb, 34, 211, 238))',
            flex: '0 0 auto',
          }}
        />
        <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-1)' }}>Form Aman · Brankas</span>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-3)' }}>
          terenkripsi · tidak tampil di obrolan
        </span>
      </div>
      <iframe
        src={jalur}
        title='Form aman Brankas'
        style={{ display: 'block', width: '100%', height: tinggi, border: 0, background: '#070b18' }}
      />
    </div>
  );
};

export default BrankasFormBlock;
