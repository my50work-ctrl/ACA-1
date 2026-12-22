import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { Modal } from './Modal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import type { ComputedOrderItem } from '../types';
import { exportRowsToExcel } from '../utils/excelUtils';
import { getTodayDateStr } from '../utils/orderMath';

const ALL_EXPORT_COLUMNS = [
  { key: '订单号', label: '订单号', defaultChecked: true },
  { key: '下单日期', label: '下单日期', defaultChecked: true },
  { key: '项目', label: '项目', defaultChecked: false },
  { key: '型号', label: '型号', defaultChecked: true },
  { key: '订单数量', label: '订单数量', defaultChecked: true },
  { key: '取消数量', label: '取消数量', defaultChecked: false },
  { key: '有效订单数量', label: '有效订单数量', defaultChecked: false },
  { key: '累计入仓', label: '累计入仓', defaultChecked: true },
  { key: '累计装柜', label: '累计装柜', defaultChecked: false },
  { key: '当前库存', label: '当前库存', defaultChecked: false },
  { key: '未交欠数', label: '未交欠数', defaultChecked: true },
  { key: '超送数量', label: '超送数量', defaultChecked: false },
  { key: '状态', label: '状态', defaultChecked: true },
  { key: '最近入仓日期', label: '最近入仓日期', defaultChecked: false },
  { key: '最近装柜日期', label: '最近装柜日期', defaultChecked: false },
  { key: '备注', label: '备注', defaultChecked: true },
];

interface ExportSupplierModalProps {
  open: boolean;
  supplierName: string;
  items: ComputedOrderItem[];
  onClose: () => void;
}

export const ExportSupplierModal: React.FC<ExportSupplierModalProps> = ({
  open,
  supplierName,
  items,
  onClose,
}) => {
  const [selected, setSelected] = useState<string[]>(
    ALL_EXPORT_COLUMNS.filter((c) => c.defaultChecked).map((c) => c.key)
  );
  const [review, setReview] = useState<ExportReviewDetails | null>(null);

  const toggle = (key: string) => {
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const executeExport = (fileName: string) => {
    const rows = items.map((c) => {
      const full: Record<string, string | number> = {
        订单号: c.item.orderNo,
        下单日期: c.order?.orderDate || '',
        项目: c.item.projectCode,
        型号: c.item.modelCode,
        订单数量: c.item.orderQty,
        取消数量: c.item.cancelledQty,
        有效订单数量: c.effectiveQty,
        累计入仓: c.totalIn,
        累计装柜: c.totalOut,
        当前库存: c.currentStock,
        未交欠数: c.unfulfilledQty,
        超送数量: c.overDeliveryQty,
        状态: c.status,
        最近入仓日期: c.lastInDate || '',
        最近装柜日期: c.lastOutDate || '',
        备注: c.item.note || '',
      };
      const out: Record<string, string | number> = {};
      for (const col of ALL_EXPORT_COLUMNS) {
        if (selected.includes(col.key)) out[col.key] = full[col.key];
      }
      return out;
    });

    exportRowsToExcel({
      fileName,
      sheetName: '总订单核对',
      rows,
    });
    onClose();
  };

  const handleRequestExport = () => {
    if (!selected.length || !items.length) return;
    const today = getTodayDateStr();
    const suppliers = Array.from(new Set(items.map((c) => c.item.supplierName).filter(Boolean)));
    const projects = Array.from(new Set(items.map((c) => c.item.projectCode).filter(Boolean)));
    const orderCount = new Set(items.map((c) => c.item.orderId)).size;
    const totalOrderQty = items.reduce((s, c) => s + c.item.orderQty, 0);
    const totalIn = items.reduce((s, c) => s + c.totalIn, 0);
    const totalUnfulfilled = items.reduce((s, c) => s + c.unfulfilledQty, 0);
    const safeSupplier = supplierName || (suppliers.length === 1 ? suppliers[0] : '全部供应商');
    const fileName = `${safeSupplier}_总订单_${today}.xlsx`;

    setReview({
      title: '导出前审核 · 发给供应商核对表',
      exportType: '供应商订单核对表（Excel）',
      fileName,
      supplierScope:
        suppliers.length === 1
          ? suppliers[0]
          : `共 ${suppliers.length} 家（${suppliers.slice(0, 4).join('、')}${suppliers.length > 4 ? '…' : ''}）`,
      isMultiSupplier: suppliers.length > 1,
      projectScope: projects.length ? projects.join('、') : '全部',
      stats: [
        { label: '涉及订单', value: `${orderCount} 单`, tone: 'indigo' },
        { label: '明细行数', value: `${items.length} 行`, tone: 'default' },
        { label: '订单总量', value: totalOrderQty, tone: 'default' },
        { label: '累计入仓', value: totalIn, tone: 'blue' },
        { label: '未交欠数', value: totalUnfulfilled, tone: 'amber' },
        { label: '导出列数', value: `${selected.length} 列`, tone: 'emerald' },
      ],
      highlights: [
        `包含列：${ALL_EXPORT_COLUMNS.filter((c) => selected.includes(c.key)).map((c) => c.label).join('、')}`,
        '请确认勾选的列中没有不需要给供应商看的内部字段。',
      ],
      confirmLabel: '确认无误并导出',
      onConfirm: () => executeExport(fileName),
    });
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="md"
        title="导出给供应商核对"
        subtitle={`将导出 ${items.length} 条明细，默认勾选适合发给供应商核对的 8 列。`}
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
              disabled={!selected.length || !items.length}
              onClick={handleRequestExport}
              className="min-h-[44px] px-6 py-2.5 rounded-lg bg-emerald-700 text-white text-base font-semibold hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              导出 Excel
            </button>
          </>
        }
      >
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {ALL_EXPORT_COLUMNS.map((col) => {
            const checked = selected.includes(col.key);
            return (
              <label
                key={col.key}
                className={`min-h-[44px] px-3 py-2 rounded-lg border flex items-center gap-2 cursor-pointer transition-colors ${
                  checked
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-950 font-semibold'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(col.key)}
                  className="w-4 h-4 accent-emerald-700"
                />
                <span className="text-base">{col.label}</span>
              </label>
            );
          })}
        </div>
      </Modal>

      <ExportReviewModal review={review} onClose={() => setReview(null)} />
    </>
  );
};
