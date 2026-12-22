import React, { useCallback, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { offsetFromRatio } from '../utils/columnSnap';

interface MatrixHScrollbarProps {
  tone: 'emerald' | 'blue';
  totalCols: number;
  visibleCount: number;
  offset: number;
  maxOffset: number;
  onChangeOffset: (next: number) => void;
  ariaLabel: string;
}

/**
 * Cross-OS uniform horizontal scrollbar that snaps strictly to whole-column offsets.
 * Placed cleanly below the dark totals footer so all footer bands stay on the exact same line.
 */
export const MatrixHScrollbar: React.FC<MatrixHScrollbarProps> = ({
  tone,
  totalCols,
  visibleCount,
  offset,
  maxOffset,
  onChangeOffset,
  ariaLabel,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ startX: number; startOffset: number; usablePx: number } | null>(
    null
  );

  const isEmerald = tone === 'emerald';
  const canScroll = maxOffset > 0;
  const thumbPct =
    totalCols > 0 ? Math.max(16, Math.min(100, (visibleCount / totalCols) * 100)) : 100;
  const thumbLeftPct =
    canScroll && thumbPct < 100 ? (offset / maxOffset) * (100 - thumbPct) : 0;

  const handleTrackPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!canScroll || !trackRef.current) return;
      const rect = trackRef.current.getBoundingClientRect();
      const thumbWidthPx = (thumbPct / 100) * rect.width;
      const usablePx = Math.max(1, rect.width - thumbWidthPx);
      const clickX = e.clientX - rect.left - thumbWidthPx / 2;
      onChangeOffset(offsetFromRatio(clickX / usablePx, maxOffset));
    },
    [canScroll, thumbPct, maxOffset, onChangeOffset]
  );

  const handleThumbPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!canScroll || !trackRef.current) return;
      e.stopPropagation();
      const rect = trackRef.current.getBoundingClientRect();
      const thumbWidthPx = (thumbPct / 100) * rect.width;
      const usablePx = Math.max(1, rect.width - thumbWidthPx);
      dragStateRef.current = {
        startX: e.clientX,
        startOffset: offset,
        usablePx,
      };
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    },
    [canScroll, thumbPct, offset]
  );

  const handleThumbPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      const dx = e.clientX - ds.startX;
      const deltaRatio = dx / ds.usablePx;
      const next = offsetFromRatio(ds.startOffset / maxOffset + deltaRatio, maxOffset);
      if (next !== offset) onChangeOffset(next);
    },
    [maxOffset, offset, onChangeOffset]
  );

  const handleThumbPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current) return;
    dragStateRef.current = null;
    try {
      (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release errors if pointer capture already cleared
    }
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!canScroll) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onChangeOffset(Math.max(0, offset - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onChangeOffset(Math.min(maxOffset, offset + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        onChangeOffset(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        onChangeOffset(maxOffset);
      }
    },
    [canScroll, offset, maxOffset, onChangeOffset]
  );

  const btnClass = isEmerald
    ? 'text-emerald-800 hover:bg-emerald-200/80 disabled:text-slate-300 disabled:hover:bg-transparent'
    : 'text-blue-800 hover:bg-blue-200/80 disabled:text-slate-300 disabled:hover:bg-transparent';

  const trackBg = isEmerald ? 'bg-emerald-100/90 border-emerald-200' : 'bg-blue-100/90 border-blue-200';
  const thumbBg = isEmerald
    ? canScroll
      ? 'bg-emerald-500 hover:bg-emerald-600'
      : 'bg-emerald-300/60'
    : canScroll
      ? 'bg-blue-500 hover:bg-blue-600'
      : 'bg-blue-300/60';

  const rangeText =
    totalCols === 0 ? '0/0' : `${offset + 1}-${Math.min(totalCols, offset + visibleCount)}/${totalCols}`;

  return (
    <div
      className={`flex-1 min-w-0 h-full px-1 flex items-center gap-1 ${
        isEmerald ? 'bg-emerald-50/70' : 'bg-blue-50/70'
      }`}
    >
      <button
        type="button"
        disabled={!canScroll || offset <= 0}
        onClick={() => onChangeOffset(Math.max(0, offset - 1))}
        aria-label={`${ariaLabel}向左移动一列`}
        className={`w-4 h-4 rounded inline-flex items-center justify-center shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors ${btnClass}`}
      >
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>

      <div
        ref={trackRef}
        role="scrollbar"
        aria-label={ariaLabel}
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={maxOffset}
        aria-valuenow={offset}
        tabIndex={canScroll ? 0 : -1}
        onKeyDown={handleKeyDown}
        onPointerDown={handleTrackPointerDown}
        className={`relative flex-1 min-w-0 h-[10px] rounded-full border select-none overflow-hidden focus:outline-none focus:ring-2 ${
          isEmerald ? 'focus:ring-emerald-400' : 'focus:ring-blue-400'
        } ${trackBg} ${canScroll ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <div
          onPointerDown={handleThumbPointerDown}
          onPointerMove={handleThumbPointerMove}
          onPointerUp={handleThumbPointerUp}
          onPointerCancel={handleThumbPointerUp}
          style={{ width: `${thumbPct}%`, left: `${thumbLeftPct}%` }}
          className={`absolute top-0 bottom-0 rounded-full transition-[left] duration-75 ${thumbBg} ${
            canScroll ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
        />
      </div>

      <button
        type="button"
        disabled={!canScroll || offset >= maxOffset}
        onClick={() => onChangeOffset(Math.min(maxOffset, offset + 1))}
        aria-label={`${ariaLabel}向右移动一列`}
        className={`w-4 h-4 rounded inline-flex items-center justify-center shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors ${btnClass}`}
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>

      <span
        className={`hidden sm:inline-block text-[10px] font-mono font-semibold tabular-nums shrink-0 ${
          isEmerald ? 'text-emerald-800/80' : 'text-blue-800/80'
        }`}
      >
        {rangeText}
      </span>
    </div>
  );
};
