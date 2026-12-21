import React, { useCallback, useRef, useState } from 'react';

const AXIS_LOCK_MIN_PX = 10;
const TRIGGER_THRESHOLD_PX = 52;
const MAX_OFFSET_PX = 72;

interface SwipeToReplyWrapperProps {
  enabled: boolean;
  onReply: () => void;
  className?: string;
  children: React.ReactNode;
}

/**
 * Mengecek apakah sentuhan dimulai di elemen yang perlu scroll horizontal
 * (blok kode, tabel, daftar geser horizontal) agar gestur geser tidak bentrok.
 */
function touchesHorizontalScrollable(target: EventTarget | null, boundary: HTMLElement | null): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    const tag = node.tagName;
    if (tag === 'PRE' || tag === 'TABLE' || tag === 'INPUT' || tag === 'TEXTAREA') {
      return true;
    }
    if (node.dataset?.streamdown === 'code-block') {
      return true;
    }
    if (node.scrollWidth > node.clientWidth + 4) {
      const style = window.getComputedStyle(node);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Pembungkus gestur Swipe-to-Reply (geser ke kanan untuk balas, ala ChatGPT/WhatsApp).
 * Mengunci sumbu otomatis agar scroll vertikal chat tetap 100% mulus di HP.
 */
const SwipeToReplyWrapper: React.FC<SwipeToReplyWrapperProps> = ({ enabled, onReply, className, children }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const touchStateRef = useRef<{
    startX: number;
    startY: number;
    mode: 'idle' | 'tracking' | 'swiping' | 'ignored';
    triggered: boolean;
  }>({ startX: 0, startY: 0, mode: 'idle', triggered: false });

  const [offsetX, setOffsetX] = useState(0);
  const [snapping, setSnapping] = useState(false);
  const [thresholdReached, setThresholdReached] = useState(false);

  const resetSwipe = useCallback(() => {
    touchStateRef.current.mode = 'idle';
    touchStateRef.current.triggered = false;
    setSnapping(true);
    setOffsetX(0);
    setThresholdReached(false);
  }, []);

  const handleTouchStart = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      if (!enabled || event.touches.length !== 1) return;
      if (touchesHorizontalScrollable(event.target, containerRef.current)) {
        touchStateRef.current.mode = 'ignored';
        return;
      }
      const touch = event.touches[0];
      touchStateRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        mode: 'tracking',
        triggered: false,
      };
      setSnapping(false);
    },
    [enabled]
  );

  const handleTouchMove = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      if (!enabled || event.touches.length !== 1) return;
      const state = touchStateRef.current;
      if (state.mode === 'idle' || state.mode === 'ignored') return;

      const touch = event.touches[0];
      const dx = touch.clientX - state.startX;
      const dy = touch.clientY - state.startY;

      if (state.mode === 'tracking') {
        if (Math.abs(dx) < AXIS_LOCK_MIN_PX && Math.abs(dy) < AXIS_LOCK_MIN_PX) {
          return;
        }
        // Hanya kunci sebagai swipe bila arah tegas ke kanan dan dominan horizontal
        if (dx <= 0 || Math.abs(dy) * 1.35 >= Math.abs(dx)) {
          state.mode = 'ignored';
          return;
        }
        state.mode = 'swiping';
      }

      if (state.mode === 'swiping') {
        const pulled = Math.max(0, Math.min(MAX_OFFSET_PX, dx * 0.65));
        setOffsetX(pulled);

        const reached = pulled >= TRIGGER_THRESHOLD_PX;
        if (reached && !state.triggered) {
          state.triggered = true;
          setThresholdReached(true);
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(12);
          }
        } else if (!reached && state.triggered) {
          state.triggered = false;
          setThresholdReached(false);
        }
      }
    },
    [enabled]
  );

  const handleTouchEnd = useCallback(() => {
    const shouldReply = touchStateRef.current.mode === 'swiping' && touchStateRef.current.triggered;
    resetSwipe();
    if (shouldReply) {
      onReply();
    }
  }, [onReply, resetSwipe]);

  const progress = Math.min(1, offsetX / TRIGGER_THRESHOLD_PX);

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${className ?? ''}`}
      onTouchStart={enabled ? handleTouchStart : undefined}
      onTouchMove={enabled ? handleTouchMove : undefined}
      onTouchEnd={enabled ? handleTouchEnd : undefined}
      onTouchCancel={enabled ? resetSwipe : undefined}
    >
      {/* Indikator lingkaran ikon balas (↩) yang muncul di sisi kiri saat digeser */}
      {offsetX > 4 && (
        <div
          aria-hidden='true'
          data-testid='swipe-reply-indicator'
          className='pointer-events-none absolute start-2px top-1/2 -translate-y-1/2 flex items-center justify-center rd-full border border-solid'
          style={{
            width: '32px',
            height: '32px',
            opacity: Math.min(1, progress * 1.15),
            transform: `translateY(-50%) scale(${thresholdReached ? 1.08 : 0.72 + progress * 0.28})`,
            background: thresholdReached
              ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.28))'
              : 'var(--color-fill-2)',
            borderColor: thresholdReached
              ? 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.6))'
              : 'var(--color-border-2)',
            color: thresholdReached
              ? 'var(--sorbit-accent-text, rgb(var(--primary-6)))'
              : 'var(--color-text-2)',
            boxShadow: thresholdReached
              ? '0 0 14px rgba(var(--sorbit-accent-rgb, 139, 92, 246), 0.36)'
              : 'none',
            transition: 'background 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease',
          }}
        >
          <svg width='15' height='15' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
            <path
              d='M9 14L4 9L9 4'
              stroke='currentColor'
              strokeWidth='2.2'
              strokeLinecap='round'
              strokeLinejoin='round'
            />
            <path
              d='M20 20V13C20 10.7909 18.2091 9 16 9H4'
              stroke='currentColor'
              strokeWidth='2.2'
              strokeLinecap='round'
              strokeLinejoin='round'
            />
          </svg>
        </div>
      )}

      <div
        style={{
          transform: offsetX > 0 ? `translateX(${offsetX}px)` : undefined,
          transition: snapping ? 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
          willChange: offsetX > 0 ? 'transform' : undefined,
        }}
      >
        {children}
      </div>
    </div>
  );
};

export default SwipeToReplyWrapper;
