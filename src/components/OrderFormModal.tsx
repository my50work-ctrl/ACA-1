import React, { useEffect, useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Modal } from './Modal';
import { useData } from '../context/DataContext';
import { addDaysToDate, getTodayDateStr, isValidDateStr, makeSafeId } from '../utils/orderMath';
import { clearDraft, loadDraft, saveDraft } from '../utils/draftStorage';

interface OrderLineDraft {
  id?: string;
  modelCode: string;
  orderQty: string;
  note: string;
}

interface NewOrderFormDraft {
  supplierId: string;
  orderNo: string;
  orderDate: string;
  plannedDate: string;
  projectCode: string;
  note: string;
  lines: OrderLineDraft[];
}

const NEW_ORDER_DRAFT_KEY = 'order_form_new_v1';

interface OrderFormModalProps {
  open: boolean;
  editingOrderId?: string | null;
  defaultSupplierId?: string;
  onClose: () => void;
  onOpenExistingOrder?: (orderId: string) => void;
  onSubmittedToReview?: () => void;
}

export const OrderFormModal: React.FC<OrderFormModalProps> = ({
  open,
  editingOrderId,
  defaultSupplierId,
  onClose,
  onOpenExistingOrder,
  onSubmittedToReview,
}) => {
  const { data, submitPendingImport, updateOrder, showFeedback } = useData();
  const [supplierId, setSupplierId] = useState('');
  const [orderNo, setOrderNo] = useState('');
  const [orderDate, setOrderDate] = useState(getTodayDateStr());
  const [plannedDate, setPlannedDate] = useState(addDaysToDate(getTodayDateStr(), 90));
  const [projectCode, setProjectCode] = useState('AQ');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<OrderLineDraft[]>([
    { modelCode: '', orderQty: '', note: '' },
  ]);
  const [errorMsg, setErrorMsg] = useState('');
  const [duplicateOrderId, setDuplicateOrderId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [restoredDraft, setRestoredDraft] = useState(false);

  const activeSuppliers = data.suppliers.filter((s) => s.active || s.id === supplierId);

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    setDuplicateOrderId(null);
    setRestoredDraft(false);
    if (editingOrderId) {
      const ord = data.orders.find((o) => o.id === editingOrderId);
      const its = data.orderItems.filter((i) => i.orderId === editingOrderId);
      if (ord) {
        setSupplierId(ord.supplierId);
        setOrderNo(ord.orderNo);
        setOrderDate(ord.orderDate);
        setPlannedDate(ord.plannedDeliveryDate);
        setProjectCode(ord.projectCode);
        setNote(ord.note);
        setLines(
          its.length
            ? its.map((i) => ({
                id: i.id,
                modelCode: i.modelCode,
                orderQty: String(i.orderQty),
                note: i.note,
              }))
            : [{ modelCode: '', orderQty: '', note: '' }]
        );
        return;
      }
    }

    const cached = loadDraft<NewOrderFormDraft | null>(NEW_ORDER_DRAFT_KEY, null);
    if (
      cached &&
      (cached.orderNo || cached.note || cached.lines.some((l) => l.modelCode || l.orderQty))
    ) {
      setSupplierId(cached.supplierId || data.suppliers.find((s) => s.active)?.id || '');
      setOrderNo(cached.orderNo || '');
      setOrderDate(cached.orderDate || getTodayDateStr());
      setPlannedDate(cached.plannedDate || addDaysToDate(getTodayDateStr(), 90));
      setProjectCode(cached.projectCode || data.projects[0]?.code || 'AQ');
      setNote(cached.note || '');
      setLines(
        cached.lines.length > 0 ? cached.lines : [{ modelCode: '', orderQty: '', note: '' }]
      );
      setRestoredDraft(true);
      return;
    }

    const today = getTodayDateStr();
    const initialSupplier =
      (defaultSupplierId && defaultSupplierId !== 'ALL' ? defaultSupplierId : '') ||
      data.suppliers.find((s) => s.active)?.id ||
      '';
    setSupplierId(initialSupplier);
    setOrderNo('');
    setOrderDate(today);
    setPlannedDate(addDaysToDate(today, 90));
    setProjectCode(data.projects[0]?.code || 'AQ');
    setNote('');
    setLines([{ modelCode: '', orderQty: '', note: '' }]);
  }, [open, editingOrderId, defaultSupplierId, data.orders, data.orderItems, data.suppliers, data.projects]);

  // Auto-save unfinished new-order draft to localStorage while open
  useEffect(() => {
    if (!open || editingOrderId) return;
    if (orderNo || note || lines.some((l) => l.modelCode || l.orderQty)) {
      saveDraft<NewOrderFormDraft>(NEW_ORDER_DRAFT_KEY, {
        supplierId,
        orderNo,
        orderDate,
        plannedDate,
        projectCode,
        note,
        lines,
      });
    }
  }, [open, editingOrderId, supplierId, orderNo, orderDate, plannedDate, projectCode, note, lines]);

  const handleResetNewOrderDraft = () => {
    clearDraft(NEW_ORDER_DRAFT_KEY);
    const today = getTodayDateStr();
    setOrderNo('');
    setOrderDate(today);
    setPlannedDate(addDaysToDate(today, 90));
    setNote('');
    setLines([{ modelCode: '', orderQty: '', note: '' }]);
    setRestoredDraft(false);
  };

  const handleOrderDateChange = (nextDate: string) => {
    setOrderDate(nextDate);
    if (isValidDateStr(nextDate)) {
      setPlannedDate(addDaysToDate(nextDate, 90));
    }
  };

  const handleLineChange = (idx: number, field: keyof OrderLineDraft, value: string) => {
    setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  };

  const handleAddLine = () => {
    setLines((prev) => [...prev, { modelCode: '', orderQty: '', note: '' }]);
  };

  const handleRemoveLine = (idx: number) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async () => {
    setErrorMsg('');
    setDuplicateOrderId(null);

    if (!supplierId) {
      setErrorMsg('请先选择供应商。');
      return;
    }
    if (!orderNo.trim()) {
      setErrorMsg('请填写订单号。');
      return;
    }
    if (!isValidDateStr(orderDate)) {
      setErrorMsg('下单日期格式不对，请填 2026-10-20 这种格式。');
      return;
    }
    if (!isValidDateStr(plannedDate)) {
      setErrorMsg('计划交货日期格式不对，请填 2026-10-20 这种格式。');
      return;
    }

    const parsedItems = lines.map((l) => ({
      id: l.id,
      modelCode: l.modelCode.trim(),
      orderQty: Number(l.orderQty),
      note: l.note.trim(),
    }));

    setSaving(true);
    try {
      if (editingOrderId) {
        const res = await updateOrder({
          orderId: editingOrderId,
          supplierId,
          orderNo: orderNo.trim(),
          orderDate,
          plannedDeliveryDate: plannedDate,
          projectCode,
          note: note.trim(),
          items: parsedItems,
        });
        if (!res.ok) {
          setErrorMsg(res.message);
          if ('existingOrderId' in res && typeof res.existingOrderId === 'string') {
            setDuplicateOrderId(res.existingOrderId);
          }
          return;
        }
        showFeedback('success', res.message);
        onClose();
        return;
      }

      // 新增订单先进入「报表 → 待审批排产表」预备表
      const cleanOrderNo = orderNo.trim().toUpperCase();
      const supplier = data.suppliers.find((s) => s.id === supplierId);
      if (!supplier) {
        setErrorMsg('找不到所选供应商，请重新选择。');
        return;
      }
      const existingOrder = data.orders.find(
        (o) => o.supplierId === supplierId && o.orderNo.toUpperCase() === cleanOrderNo
      );
      if (existingOrder) {
        setErrorMsg(`该供应商下已存在订单号「${cleanOrderNo}」，可直接打开旧订单修改。`);
        setDuplicateOrderId(existingOrder.id);
        return;
      }
      const seenModels = new Set<string>();
      const validRows = [];
      for (let i = 0; i < parsedItems.length; i += 1) {
        const row = parsedItems[i];
        if (!row.modelCode) {
          setErrorMsg(`第 ${i + 1} 行请填写产品型号。`);
          return;
        }
        if (!Number.isFinite(row.orderQty) || row.orderQty <= 0) {
          setErrorMsg(`第 ${i + 1} 行「${row.modelCode}」的数量必须为大于 0 的数字。`);
          return;
        }
        const upperModel = row.modelCode.toUpperCase();
        if (seenModels.has(upperModel)) {
          setErrorMsg(`产品型号「${row.modelCode}」重复，请合并数量或删除重复行。`);
          return;
        }
        seenModels.add(upperModel);
        validRows.push({
          rowId: makeSafeId('prow'),
          supplierId: supplier.id,
          supplierName: supplier.name,
          orderNo: cleanOrderNo,
          orderDate,
          plannedDeliveryDate: plannedDate,
          projectCode,
          modelCode: row.modelCode,
          orderQty: row.orderQty,
          note: row.note,
        });
      }

      const res = await submitPendingImport({
        importType: '订单导入',
        fileName: `手工新增订单：${cleanOrderNo}`,
        supplierName: supplier.name,
        orderNo: cleanOrderNo,
        errorCount: 0,
        payload: {
          kind: 'po',
          orderNote: note.trim(),
          rows: validRows,
        },
      });
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      clearDraft(NEW_ORDER_DRAFT_KEY);
      showFeedback(
        'success',
        `订单 ${cleanOrderNo}（${validRows.length} 行）已提交至「报表 → 待审批排产表」，线下确认排产并审批通过后将正式流入未交数表与总订单表。`
      );
      onClose();
      onSubmittedToReview?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={editingOrderId ? '修改订单' : '新增订单（先进入待审批排产表）'}
      subtitle={
        editingOrderId
          ? '计划交货日期默认按下单日期加 90 天自动计算，也可手动修改。'
          : '新建订单会先进入「报表 → 待审批排产表」预备表，线下确认排产并审批通过后才流入未交数表和总订单表。'
      }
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
            onClick={handleSubmit}
            disabled={saving}
            className="min-h-[44px] px-6 py-2.5 rounded-lg bg-blue-700 text-white text-base font-semibold hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
          >
            {saving
              ? '提交中...'
              : editingOrderId
                ? '保存修改'
                : '提交至待审批排产表'}
          </button>
        </>
      }
    >
      <div className="space-y-6">
        {!editingOrderId && restoredDraft && (
          <div className="px-3.5 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm flex items-center justify-between gap-2">
            <span>已自动恢复上次未提交的新增订单草稿。</span>
            <button
              type="button"
              onClick={handleResetNewOrderDraft}
              className="text-amber-800 font-bold underline inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              清空草稿重新填写
            </button>
          </div>
        )}
        {errorMsg && (
          <div className="p-4 rounded-lg bg-red-50 border border-red-300 text-red-900 text-base font-medium flex flex-wrap items-center justify-between gap-3">
            <span>{errorMsg}</span>
            {duplicateOrderId && onOpenExistingOrder && (
              <button
                type="button"
                onClick={() => onOpenExistingOrder(duplicateOrderId)}
                className="px-4 py-2 rounded-lg bg-red-700 text-white text-sm font-semibold hover:bg-red-800 cursor-pointer"
              >
                打开旧订单
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="block">
            <span className="block text-base font-semibold text-slate-800 mb-1.5">供应商</span>
            <select
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className="w-full min-h-[46px] px-3 py-2 text-base bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="">请选择供应商</option>
              {activeSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {!s.active ? '（已停用）' : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="block text-base font-semibold text-slate-800 mb-1.5">订单号</span>
            <input
              type="text"
              value={orderNo}
              onChange={(e) => setOrderNo(e.target.value)}
              placeholder="例如 AQ-PO20261020A"
              className="w-full min-h-[46px] px-3 py-2 text-base font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </label>

          <label className="block">
            <span className="block text-base font-semibold text-slate-800 mb-1.5">项目</span>
            <select
              value={projectCode}
              onChange={(e) => setProjectCode(e.target.value)}
              className="w-full min-h-[46px] px-3 py-2 text-base bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {data.projects.map((p) => (
                <option key={p.id} value={p.code}>
                  {p.code} - {p.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="block text-base font-semibold text-slate-800 mb-1.5">下单日期</span>
            <input
              type="date"
              value={orderDate}
              onChange={(e) => handleOrderDateChange(e.target.value)}
              className="w-full min-h-[46px] px-3 py-2 text-base font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </label>

          <label className="block">
            <span className="block text-base font-semibold text-slate-800 mb-1.5">计划交货日期</span>
            <input
              type="date"
              value={plannedDate}
              onChange={(e) => setPlannedDate(e.target.value)}
              className="w-full min-h-[46px] px-3 py-2 text-base font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </label>

          <label className="block">
            <span className="block text-base font-semibold text-slate-800 mb-1.5">整单备注</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="选填"
              className="w-full min-h-[46px] px-3 py-2 text-base bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </label>
        </div>

        <div className="border-t border-slate-200 pt-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-bold text-slate-900">产品型号明细</h3>
            <button
              type="button"
              onClick={handleAddLine}
              className="min-h-[42px] px-4 py-2 rounded-lg border border-blue-300 bg-blue-50 text-blue-800 text-base font-semibold hover:bg-blue-100 inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              添加型号
            </button>
          </div>

          <div className="space-y-3">
            {lines.map((line, idx) => (
              <div
                key={line.id || `new_${idx}`}
                className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end p-3 rounded-lg bg-slate-50 border border-slate-200"
              >
                <label className="md:col-span-4 block">
                  <span className="block text-sm font-semibold text-slate-700 mb-1">
                    型号 {idx + 1}
                  </span>
                  <input
                    type="text"
                    value={line.modelCode}
                    onChange={(e) => handleLineChange(idx, 'modelCode', e.target.value)}
                    placeholder="例如 BUYG8002.8.TR"
                    className="w-full min-h-[44px] px-3 py-2 text-base font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>

                <label className="md:col-span-3 block">
                  <span className="block text-sm font-semibold text-slate-700 mb-1">
                    订单数量
                  </span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={line.orderQty}
                    onChange={(e) => handleLineChange(idx, 'orderQty', e.target.value)}
                    placeholder="请输入数量"
                    className="w-full min-h-[44px] px-3 py-2 text-base font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>

                <label className="md:col-span-4 block">
                  <span className="block text-sm font-semibold text-slate-700 mb-1">备注</span>
                  <input
                    type="text"
                    value={line.note}
                    onChange={(e) => handleLineChange(idx, 'note', e.target.value)}
                    placeholder="选填"
                    className="w-full min-h-[44px] px-3 py-2 text-base bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>

                <div className="md:col-span-1 flex justify-end">
                  <button
                    type="button"
                    disabled={lines.length <= 1}
                    onClick={() => handleRemoveLine(idx)}
                    aria-label={`删除第 ${idx + 1} 行型号`}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:text-red-700 hover:border-red-300 disabled:opacity-40 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
};
