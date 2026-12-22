import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal, ScissorsLineDashed, Trash2 } from 'lucide-react';

interface OrderRowActionMenuProps {
  orderNo: string;
  modelCode: string;
  canCancelTail: boolean;
  canDeleteOrder: boolean;
  onCancelTail: () => void;
  onDeleteOrder: () => void;
}

export const OrderRowActionMenu: React.FC<OrderRowActionMenuProps> = ({
  orderNo,
  modelCode,
  canCancelTail,
  canDeleteOrder,
  onCancelTail,
  onDeleteOrder,
}) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const hasAnyAction = canCancelTail || canDeleteOrder;

  useEffect(() => {
    if (!open) return;
    const popW = 196;
    const popH = canCancelTail && canDeleteOrder ? 132 : 94;
    const updatePosition = () => {
      if (!btnRef.current) return;
      const rect = btnRef.current.getBoundingClientRect();
      let left = rect.right - popW;
      if (left < 12) left = Math.min(rect.left, window.innerWidth - popW - 12);
      const top =
        rect.bottom + 6 + popH > window.innerHeight - 12
          ? Math.max(12, rect.top - popH - 6)
          : rect.bottom + 6;
      setPos({ top, left: Math.max(12, left) });
    };
    updatePosition();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popRef.current &&
        !popRef.current.contains(target) &&
        btnRef.current &&
        !btnRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, canCancelTail, canDeleteOrder]);

  if (!hasAnyAction) {
    return <span className="text-slate-300 text-xs">—</span>;
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={`操作 ${orderNo} ${modelCode}`}
        aria-expanded={open}
        aria-haspopup="menu"
        title="点击选择：取消尾数 / 删除订单"
        onClick={() => setOpen((v) => !v)}
        className={`h-6 w-8 rounded-md border inline-flex items-center justify-center cursor-pointer transition-colors ${
          open
            ? 'bg-slate-800 border-slate-900 text-white shadow-xs'
            : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100 hover:text-slate-900 hover:border-slate-400'
        }`}
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>

      {open &&
        createPortal(
          <div
            ref={popRef}
            role="menu"
            aria-label={`${orderNo} 行操作`}
            style={{ top: pos.top, left: pos.left }}
            className="fixed z-[115] w-[196px] bg-white border border-slate-300 rounded-xl shadow-2xl p-1.5 text-slate-800"
          >
            <div className="px-2 py-1.5 mb-1 border-b border-slate-100">
              <div className="text-[11px] font-bold text-slate-900 font-mono truncate">
                {modelCode}
              </div>
              <div className="text-[10px] text-slate-500 font-mono truncate">
                {orderNo}
              </div>
            </div>

            {canCancelTail && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onCancelTail();
                }}
                className="w-full px-2.5 py-2 rounded-lg text-left text-xs font-semibold text-purple-900 hover:bg-purple-50 flex items-center gap-2 cursor-pointer transition-colors"
              >
                <ScissorsLineDashed className="w-3.5 h-3.5 text-purple-700 shrink-0" />
                <span>取消尾数</span>
              </button>
            )}

            {canDeleteOrder && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onDeleteOrder();
                }}
                className="w-full px-2.5 py-2 rounded-lg text-left text-xs font-semibold text-rose-700 hover:bg-rose-50 flex items-center gap-2 cursor-pointer transition-colors mt-0.5"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span>删除整张订单</span>
              </button>
            )}
          </div>,
          document.body
        )}
    </>
  );
};
