import React from 'react';

interface LabeledProgressBarProps {
  orderQty: number;
  shippedQty: number;
  inStockQty: number;
  unfulfilledQty: number;
  size?: 'sm' | 'md';
  showTotalWhenSingle?: boolean;
  darkBg?: boolean;
  className?: string;
}

/**
 * Stacked horizontal progress bar showing exact numbers directly inside each colored segment:
 * - Emerald: 已装 (shipped outbound)
 * - Blue: 在仓 (received in warehouse, awaiting shipment)
 * - Amber-slate: 欠数 (still unfulfilled)
 */
export const LabeledProgressBar: React.FC<LabeledProgressBarProps> = ({
  orderQty,
  shippedQty,
  inStockQty,
  unfulfilledQty,
  size = 'md',
  darkBg = false,
  className = '',
}) => {
  const safeShipped = Math.max(0, shippedQty);
  const safeStock = Math.max(0, inStockQty);
  const safeUnfulfilled = Math.max(0, unfulfilledQty);
  const base = Math.max(orderQty, safeShipped + safeStock + safeUnfulfilled, 1);

  const shippedPct = (safeShipped / base) * 100;
  const stockPct = (safeStock / base) * 100;
  const unfulfilledPct = Math.max(0, 100 - shippedPct - stockPct);
  const showUnfulfilled = safeUnfulfilled > 0;

  const heightCls = size === 'sm' ? 'h-[18px] text-[10px]' : 'h-6 text-[11.5px]';
  const trackCls = darkBg
    ? 'bg-slate-700/80 border border-slate-600'
    : 'bg-slate-100 border border-slate-300/80';

  const title = `已装 ${safeShipped} · 在仓 ${safeStock} · 欠数 ${safeUnfulfilled}（有效基数 ${base}）`;

  return (
    <div
      className={`w-full ${heightCls} rounded-full overflow-hidden flex font-bold tabular-nums leading-none ${trackCls} ${className}`}
      title={title}
      aria-label={title}
    >
      {safeShipped > 0 && (
        <div
          className="h-full bg-emerald-600 text-white flex items-center justify-center px-1.5 overflow-hidden transition-[width] duration-200 min-w-[26px]"
          style={{ width: `${Math.max(shippedPct, 12)}%` }}
        >
          <span className="whitespace-nowrap drop-shadow-[0_0.5px_0.5px_rgba(0,0,0,0.2)]">
            {safeShipped}
          </span>
        </div>
      )}
      {safeStock > 0 && (
        <div
          className="h-full bg-blue-600 text-white flex items-center justify-center px-1.5 overflow-hidden transition-[width] duration-200 min-w-[26px]"
          style={{ width: `${Math.max(stockPct, 12)}%` }}
        >
          <span className="whitespace-nowrap drop-shadow-[0_0.5px_0.5px_rgba(0,0,0,0.2)]">
            {safeStock}
          </span>
        </div>
      )}
      {showUnfulfilled && (
        <div
          className={`h-full flex items-center justify-center px-1.5 overflow-hidden transition-[width] duration-200 min-w-[26px] ${
            darkBg
              ? 'bg-amber-400/95 text-slate-950'
              : 'bg-amber-100 text-amber-950'
          }`}
          style={{
            width: `${Math.max(unfulfilledPct, 12)}%`,
            flexGrow: 1,
          }}
        >
          <span className="whitespace-nowrap">
            {safeUnfulfilled}
          </span>
        </div>
      )}
      {safeShipped === 0 && safeStock === 0 && !showUnfulfilled && (
        <div className="w-full h-full flex items-center justify-center text-slate-500">0</div>
      )}
    </div>
  );
};
