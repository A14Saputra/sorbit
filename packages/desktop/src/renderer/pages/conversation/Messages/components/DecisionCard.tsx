import React from 'react';
import { Check, Checklist, Right } from '@icon-park/react';
import type { DecisionCardData, DecisionOption } from '@/renderer/utils/chat/quickReplies';

interface DecisionCardProps {
  card: DecisionCardData;
  selectedId: string | null;
  onSelect: (option: { id: string; value: string }) => void;
}

/**
 * Kartu Pilihan Keputusan interaktif siap ketuk 1 jempol di HP
 * (gaya Antigravity ask_question & Claude Code).
 */
const DecisionCard: React.FC<DecisionCardProps> = ({ card, selectedId, onSelect }) => {
  const locked = selectedId !== null;

  const handlePick = (option: DecisionOption) => {
    if (locked) return;
    onSelect({ id: option.id, value: option.value });
  };

  return (
    <div
      data-testid='message-decision-card'
      className='mt-10px w-full max-w-520px rd-14px border border-solid border-[var(--color-border-2)] overflow-hidden'
      style={{ background: 'var(--dialog-fill-0, var(--color-fill-2))' }}
    >
      <div className='px-12px py-8px border-b border-solid border-[var(--color-border-2)] flex items-center justify-between gap-8px'>
        <div className='flex items-center gap-6px min-w-0'>
          <Checklist
            theme='outline'
            size='14'
            fill='var(--sorbit-accent-text, rgb(var(--primary-6)))'
            className='shrink-0'
          />
          <span className='text-12px font-600 text-t-primary truncate'>
            {card.question || 'Pilih langkah berikutnya'}
          </span>
        </div>
        <span className='text-10px text-t-tertiary shrink-0'>
          {locked ? 'Terkirim ✓' : 'Ketuk 1 opsi'}
        </span>
      </div>

      <div className='p-8px flex flex-col gap-6px'>
        {card.options.map((option) => {
          const isPicked = selectedId === option.id;
          const highlighted = isPicked || (!locked && Boolean(option.recommended));
          return (
            <button
              key={option.id}
              type='button'
              disabled={locked}
              data-testid={`decision-option-${option.id}`}
              onClick={() => handlePick(option)}
              className='w-full text-left px-10px py-8px rd-10px border border-solid flex items-center gap-10px cursor-pointer transition-all active:scale-[0.99] disabled:cursor-default'
              style={{
                appearance: 'none',
                WebkitAppearance: 'none',
                opacity: locked && !isPicked ? 0.48 : 1,
                background: isPicked
                  ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.22))'
                  : highlighted
                    ? 'var(--sorbit-accent-bg, rgba(139, 92, 246, 0.1))'
                    : 'var(--color-fill-2)',
                borderColor: highlighted
                  ? 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.44))'
                  : 'var(--color-border-2)',
                color: 'var(--color-text-1)',
              }}
            >
              <span
                className='size-22px rd-full flex items-center justify-center text-11px font-700 shrink-0'
                style={{
                  background: highlighted
                    ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.24))'
                    : 'var(--color-fill-3)',
                  color: highlighted
                    ? 'var(--sorbit-accent-text, rgb(var(--primary-6)))'
                    : 'var(--color-text-2)',
                }}
              >
                {isPicked ? <Check theme='outline' size='12' fill='currentColor' /> : (option.number ?? '•')}
              </span>

              <div className='flex-1 min-w-0'>
                <div className='flex items-center gap-6px flex-wrap'>
                  <span className='text-13px font-600 text-t-primary leading-snug'>{option.title}</span>
                  {option.recommended && (
                    <span
                      className='px-6px py-1px rd-999px text-10px font-600 shrink-0'
                      style={{
                        background: 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.22))',
                        color: 'var(--sorbit-accent-text, rgb(var(--primary-6)))',
                      }}
                    >
                      Direkomendasikan
                    </span>
                  )}
                </div>
                {option.description && (
                  <div className='text-11px text-t-secondary mt-2px leading-snug line-clamp-2'>
                    {option.description}
                  </div>
                )}
              </div>

              <span className='shrink-0 text-t-tertiary flex items-center'>
                {isPicked ? (
                  <span
                    className='text-11px font-600'
                    style={{ color: 'var(--sorbit-accent-text, rgb(var(--primary-6)))' }}
                  >
                    Dipilih
                  </span>
                ) : (
                  <Right theme='outline' size='13' fill='currentColor' />
                )}
              </span>
            </button>
          );
        })}

        {card.allowAll && (
          <button
            type='button'
            disabled={locked}
            data-testid='decision-option-all'
            onClick={() => {
              if (locked) return;
              onSelect({ id: 'decision-all', value: 'Semuanya, berurutan ya' });
            }}
            className='w-full h-32px px-10px rd-8px border border-dashed border-[var(--color-border-2)] bg-transparent text-12px font-500 text-t-secondary hover:text-t-primary hover:bg-fill-2 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-default'
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
              ...(selectedId === 'decision-all'
                ? {
                    background: 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.22))',
                    borderColor: 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.44))',
                    color: 'var(--sorbit-accent-text, rgb(var(--primary-6)))',
                  }
                : undefined),
            }}
          >
            {selectedId === 'decision-all' ? '✓ Semuanya (berurutan)' : 'Jalankan semuanya berurutan'}
          </button>
        )}
      </div>
    </div>
  );
};

export default React.memo(DecisionCard);
