import React, { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { useData } from '../context/DataContext';
import type { ComputedOrderItem } from '../types';
import { validateCancelTailInput } from '../utils/orderMath';

interface CancelTailModalProps {
  open: boolean;
  target: ComputedOrderItem | null;
  onClose: () => void;
}

export const CancelTailModal: React.FC<CancelTailModalProps> = ({
  open,
  target,
  onClose,
}) => {
  const { cancelTailQty, recordAlert, showFeedback } = useData();
  const [cancelQtyStr, setCancelQtyStr] = useState('');
  const [reason, setReason] = useState('不满整箱，取消尾数');
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !target) return;
    setCancelQtyStr(String(target.unfulfilledQty));
    setReason('不满整箱，取消尾数');
    setNote('');
    setErrorMsg('');
  }, [open, target]);

  if (!target) return null;

  const handleConfirm = async () => {
    setErrorMsg('');
    const qty = Number(cancelQtyStr);
    const check = validateCancelTailInput({
      unfulfilledQty: target.unfulfilledQty,
      cancelQty: qty,
    });
    if (!check.allowed) {
      setErrorMsg(check.message || '取消数量不正确。');
      await recordAlert({
        type: '取消超未交',
        supplierName: target.item.supplierName,
        orderNo: target.item.orderNo,
        modelCode: target.item.modelCode,
        qty: Number.isFinite(qty) && qty > 0 ? qty : 0,
        message: check.message || '取消超未交',
      });
      return;
    }

    setSaving(true);
    try {
      const res = await cancelTailQty({
        orderItemId: target.item.id,
        cancelQty: qty,
        reason: reason.trim(),
        note: note.trim(),
      });
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      showFeedback('success', res.message);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title="取消不满箱尾数"
      subtitle="取消后，这部分尾数会从未交数表中移除；已入仓的库存仍然保留，可以继续装柜。"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-base font-medium hover:bg-slate-100 cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={saving}
            className="min-h-[44px] px-6 py-2.5 rounded-lg bg-purple-700 text-white text-base font-semibold hover:bg-purple-800 disabled:opacity-60 cursor-pointer"
          >
            {saving ? '处理中...' : '确定'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 gap-3 text-base">
          <div>
            <span className="text-slate-600">订单号：</span>
            <span className="font-mono font-semibold">{target.item.orderNo}</span>
          </div>
          <div>
            <span className="text-slate-600">型号：</span>
            <span className="font-mono font-semibold">{target.item.modelCode}</span>
          </div>
          <div>
            <span className="text-slate-600">订单数量：</span>
            <span className="font-mono tabular-nums font-semibold">{target.item.orderQty}</span>
          </div>
          <div>
            <span className="text-slate-600">已入仓：</span>
            <span className="font-mono tabular-nums font-semibold">{target.totalIn}</span>
          </div>
          <div className="col-span-2 pt-2 border-t border-slate-200">
            <span className="text-slate-600">当前未交欠数：</span>
            <span className="font-mono tabular-nums font-bold text-lg text-amber-800">
              {target.unfulfilledQty} 个
            </span>
          </div>
        </div>

        {errorMsg && (
          <div className="p-4 rounded-lg bg-red-50 border border-red-400 text-red-900 text-base font-semibold">
            {errorMsg}
          </div>
        )}

        <label className="block">
          <span className="block text-base font-semibold text-slate-800 mb-1.5">
            本次取消数量（默认全部未交，可改小）
          </span>
          <input
            type="number"
            min="1"
            max={target.unfulfilledQty}
            value={cancelQtyStr}
            onChange={(e) => {
              setCancelQtyStr(e.target.value);
              setErrorMsg('');
            }}
            className="w-full min-h-[46px] px-3 py-2 text-base font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-600"
          />
        </label>

        <label className="block">
          <span className="block text-base font-semibold text-slate-800 mb-1.5">取消原因</span>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full min-h-[46px] px-3 py-2 text-base bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-600"
          />
        </label>

        <label className="block">
          <span className="block text-base font-semibold text-slate-800 mb-1.5">备注（选填）</span>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="例如：已与业务确认"
            className="w-full min-h-[46px] px-3 py-2 text-base bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-600"
          />
        </label>
      </div>
    </Modal>
  );
};
