import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { Modal } from './Modal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { StatusBlock } from './StatusBadge';
import { useData } from '../context/DataContext';
import type { OrderItemStatus } from '../types';
import {
  exportRowsToExcel,
  formatSheetFilterNotice,
  readInventorySpreadsheetMatrix,
  type SheetFilterMeta,
} from '../utils/excelUtils';
import {
  parseInventoryMatrix,
  type ParsedInventoryMatrixResult,
} from '../utils/inventoryExcelParser';
import { deriveItemStatus, getTodayDateStr, makeSafeId } from '../utils/orderMath';

interface ImportMovementsModalProps {
  open: boolean;
  onClose: () => void;
  onSubmittedToReview?: () => void;
}

function buildSampleInventoryMatrix(): unknown[][] {
  return [
    [
      '供应商',
      '产品型号',
      '项目',
      '箱容',
      '入库数量',
      '对应PO单号',
      '入库数量',
      '',
      '',
      '',
      '',
      '',
      '装柜数量',
      '',
      '',
      '',
      '抽样装柜',
      '',
      '结余数量',
      '',
    ],
    [
      '',
      '',
      '',
      '',
      '',
      '',
      '日期',
      '外箱',
      '数量',
      '日期',
      '外箱',
      '数量',
      '日期',
      '数量',
      '日期',
      '数量',
      '日期',
      '数量',
      '箱数',
      '货物数量',
    ],
    // BUYG8015.4.BL: 11-02 (80) already in demo DB -> auto skipped as synced; 12-18 (20) + 12-20 (60 out) -> NEW!
    [
      '创想',
      'BUYG8015.4.BL',
      'TSI',
      '20',
      '100',
      'TSI-PO20260709',
      '2026/11/2',
      '4',
      '80',
      '2026/12/18',
      '1',
      '20',
      '2026/12/20',
      '60',
      '',
      '',
      '',
      '',
      '2',
      '40',
    ],
    // HD-LOCK-09C: 12-01 (180) already synced; 12-19 (120 in) + 12-20 (100 out) + 12-21 (50 out) -> NEW!
    [
      '宏达',
      'HD-LOCK-09C',
      'MHW',
      '20',
      '300',
      'CTN-PO20260815',
      '2026/12/1',
      '9',
      '180',
      '2026/12/19',
      '6',
      '120',
      '2026/12/20',
      '100',
      '2026/12/21',
      '50',
      '',
      '',
      '7.5',
      '150',
    ],
    // HD-BOX-55A: 11-12 (80 in) + 11-20 (30 out) already synced; 12-20 (10 sample out) -> NEW!
    [
      '宏达',
      'HD-BOX-55A',
      'MHW',
      '20',
      '80',
      'CTN-PO20260815',
      '2026/11/12',
      '4',
      '80',
      '',
      '',
      '',
      '2026/11/20',
      '30',
      '',
      '',
      '2026/12/20',
      '10',
      '2',
      '40',
    ],
    // Unmatched PO example so clerks clearly see red warning pinned to top
    [
      '创想',
      'DEMO-NOT-FOUND',
      'AQ',
      '20',
      '40',
      'AQ-PO999999',
      '2026/12/18',
      '2',
      '40',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '2',
      '40',
    ],
  ];
}

export const ImportMovementsModal: React.FC<ImportMovementsModalProps> = ({
  open,
  onClose,
  onSubmittedToReview,
}) => {
  const { data, submitPendingImport, showFeedback } = useData();
  const [fileName, setFileName] = useState('');
  const [sheetName, setSheetName] = useState('');
  const [dragging, setDragging] = useState(false);
  const [parsed, setParsed] = useState<ParsedInventoryMatrixResult | null>(null);
  const [filterMeta, setFilterMeta] = useState<SheetFilterMeta | null>(null);
  const [importing, setImporting] = useState(false);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);

  const handleClose = () => {
    setFileName('');
    setSheetName('');
    setDragging(false);
    setParsed(null);
    setFilterMeta(null);
    onClose();
  };

  const applyMatrix = (
    name: string,
    targetSheet: string,
    matrix: unknown[][],
    nextFilterMeta?: SheetFilterMeta
  ) => {
    const result = parseInventoryMatrix(matrix);
    setFileName(name);
    setSheetName(targetSheet);
    setParsed(result);
    setFilterMeta(nextFilterMeta ?? null);
    if (!result.detected) {
      showFeedback(
        'error',
        '没识别到库存表表头（需要包含“产品型号”“对应PO单号”及“入库数量/装柜数量”的日期与数量列）。'
      );
    } else if (result.entries.length === 0) {
      showFeedback('warning', '已识别库存表格式，但没读到带日期和数量的入仓/装柜记录。');
    }
  };

  const processFile = async (file: File) => {
    try {
      const { sheetName: targetSheet, matrix, filterMeta: nextFilterMeta } =
        await readInventorySpreadsheetMatrix(file);
      applyMatrix(file.name, targetSheet, matrix, nextFilterMeta);
    } catch {
      showFeedback('error', '读取 Excel 文件失败，请确认文件没有加密且格式为 .xlsx / .xls / .csv。');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processFile(file);
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleLoadSample = () => {
    applyMatrix('库存表样例-更新至2026.12.21.xlsx', 'Sheet1', buildSampleInventoryMatrix());
  };

  const previewEntries = useMemo(() => {
    if (!parsed || !parsed.detected) return [];

    // Sum existing DB movements per (orderItemId, type, date, sampleFlag) so merged same-day
    // Excel rows reconcile cleanly (idempotent on re-upload, incremental delta when rows are added).
    const isSampleNote = (note: string) =>
      note.includes('抽样装柜') || note.includes('抽样');
    const existingByDate = new Map<string, number>();
    for (const m of data.stockMovements) {
      const flag = m.type === '装柜' && isSampleNote(m.note || '') ? 'sample' : 'normal';
      const k = `${m.orderItemId}::${m.type}::${m.date}::${flag}`;
      existingByDate.set(k, (existingByDate.get(k) || 0) + Number(m.qty));
    }

    // Simulate cumulative in/out sequentially so multi-batch rows compute accurate stock & status
    const simIn = new Map<string, number>();
    const simOut = new Map<string, number>();
    for (const item of data.orderItems) {
      const mvs = data.stockMovements.filter((m) => m.orderItemId === item.id);
      simIn.set(item.id, mvs.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0));
      simOut.set(item.id, mvs.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0));
    }

    // Order inbound before outbound when simulating same-row/same-day batches
    const ordered = parsed.entries
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date) || (a.type === b.type ? 0 : a.type === '入仓' ? -1 : 1));

    const normSupplier = (s: string) => s.trim().toLowerCase().replace(/\s+/g, '');
    const supplierMatches = (orderSup: string, entrySup: string) => {
      const a = normSupplier(orderSup);
      const b = normSupplier(entrySup);
      if (!a || !b) return false;
      return a === b || a.includes(b) || b.includes(a);
    };

    return ordered.map((entry, idx) => {
      const entryOrderNo = entry.orderNo.trim().toUpperCase();
      const entryModelCode = entry.modelCode.trim().toUpperCase();
      const matchingOrders = data.orders.filter(
        (o) => o.orderNo.trim().toUpperCase() === entryOrderNo
      );
      const entrySupplier = (entry.supplierName || '').trim();
      const order =
        entrySupplier && matchingOrders.length > 0
          ? matchingOrders.find((o) => supplierMatches(o.supplierName, entrySupplier)) ||
            matchingOrders[0]
          : matchingOrders[0];
      const supplierMismatch =
        Boolean(entrySupplier) &&
        Boolean(order) &&
        !supplierMatches(order.supplierName, entrySupplier);

      const item =
        order && !supplierMismatch
          ? data.orderItems.find(
              (i) =>
                i.orderId === order.id &&
                i.modelCode.trim().toUpperCase() === entryModelCode
            )
          : undefined;

      const errors: string[] = [];
      const warnings: string[] = [];
      let statusTag: 'new' | 'synced' | 'error' = 'new';
      let predIn = 0;
      let predOut = 0;
      let predStock = 0;
      let predUnfulfilled = 0;
      let predStatus: OrderItemStatus = '全未交';
      let isAnomaly = false;
      let anomalyType = '';
      let importQty = entry.qty;
      let existingQty = 0;
      let importNote = entry.note;

      if (!order) {
        errors.push(`找不到采购单号 ${entry.orderNo}，请先导入订单`);
        statusTag = 'error';
      } else if (supplierMismatch) {
        errors.push(
          `供应商不一致：表格写“${entrySupplier}”，但系统订单属于“${order.supplierName}”，请核对！`
        );
        statusTag = 'error';
      } else if (!item) {
        errors.push(`订单 ${entry.orderNo} 里没有型号 ${entry.modelCode}`);
        statusTag = 'error';
      } else {
        const flag = entry.type === '装柜' && entry.isSample ? 'sample' : 'normal';
        const fp = `${item.id}::${entry.type}::${entry.date}::${flag}`;
        existingQty = existingByDate.get(fp) || 0;
        const deltaQty = entry.qty - existingQty;

        if (existingQty > 0 && deltaQty <= 0) {
          statusTag = 'synced';
          importQty = entry.qty;
          predIn = simIn.get(item.id) || 0;
          predOut = simOut.get(item.id) || 0;
          predStock = predIn - predOut;
          const effQty = Math.max(0, item.orderQty - item.cancelledQty);
          predUnfulfilled = Math.max(0, effQty - predIn);
          predStatus = deriveItemStatus({
            orderQty: item.orderQty,
            cancelledQty: item.cancelledQty,
            totalIn: predIn,
            totalOut: predOut,
          });
        } else {
          importQty = existingQty > 0 ? deltaQty : entry.qty;
          if (existingQty > 0) {
            const partsStr =
              entry.mergedParts && entry.mergedParts.length > 1
                ? `（${entry.mergedParts.join(' + ')}）`
                : '';
            importNote = `${entry.note} · 同日补录 +${deltaQty}（表格共 ${entry.qty}${partsStr}，系统已有 ${existingQty}）`;
          }

          const curIn = simIn.get(item.id) || 0;
          const curOut = simOut.get(item.id) || 0;
          const curStock = curIn - curOut;
          const effQty = Math.max(0, item.orderQty - item.cancelledQty);
          const curUnfulfilled = Math.max(0, effQty - curIn);

          if (entry.type === '入仓') {
            if (importQty > curUnfulfilled) {
              warnings.push(`超送 ${importQty - curUnfulfilled} 个（将标异常）`);
              isAnomaly = true;
              anomalyType = curUnfulfilled === 0 ? '完结后收货' : '超送';
            }
            predIn = curIn + importQty;
            predOut = curOut;
          } else {
            if (importQty > curStock) {
              errors.push(`装柜超库存（当前可用 ${curStock}）`);
              statusTag = 'error';
            }
            predIn = curIn;
            predOut = curOut + importQty;
          }

          predStock = predIn - predOut;
          predUnfulfilled = Math.max(0, effQty - predIn);
          predStatus = deriveItemStatus({
            orderQty: item.orderQty,
            cancelledQty: item.cancelledQty,
            totalIn: predIn,
            totalOut: predOut,
          });

          if (statusTag === 'new') {
            existingByDate.set(fp, existingQty + importQty);
            simIn.set(item.id, predIn);
            simOut.set(item.id, predOut);
          }
        }
      }

      return {
        key: `${entry.sourceRowIndex}-${entry.type}-${entry.date}-${entry.isSample ? 's' : 'n'}-${idx}`,
        ...entry,
        qty: importQty,
        sheetMergedQty: entry.qty,
        existingQty,
        note: importNote,
        sheetSupplierName: entrySupplier,
        supplierName: order?.supplierName || entrySupplier || '',
        orderItemId: item?.id || '',
        errors,
        warnings,
        statusTag,
        predIn,
        predOut,
        predStock,
        predUnfulfilled,
        predStatus,
        isAnomaly,
        anomalyType,
      };
    });
  }, [parsed, data.orders, data.orderItems, data.stockMovements]);

  const newRows = previewEntries.filter((r) => r.statusTag === 'new');
  const syncedRows = previewEntries.filter((r) => r.statusTag === 'synced');
  const errorRows = previewEntries.filter((r) => r.statusTag === 'error');
  const newInQty = newRows.filter((r) => r.type === '入仓').reduce((s, r) => s + r.qty, 0);
  const newOutQty = newRows.filter((r) => r.type === '装柜').reduce((s, r) => s + r.qty, 0);

  // Show errors first, then brand-new records, then already-synced records
  const sortedDisplayRows = [...errorRows, ...newRows, ...syncedRows];

  const handleDownloadErrors = () => {
    if (!errorRows.length) return;
    const fileName = `库存导入问题行_${getTodayDateStr()}.xlsx`;
    const suppliers = Array.from(
      new Set(errorRows.map((r) => r.sheetSupplierName || r.supplierName).filter(Boolean))
    );
    setExportReview({
      title: '导出前审核 · 库存导入问题行',
      exportType: '库存导入问题行（Excel）',
      fileName,
      supplierScope: suppliers.length ? suppliers.join('、') : '未识别',
      isMultiSupplier: suppliers.length > 1,
      stats: [
        { label: '问题行数', value: `${errorRows.length} 行`, tone: 'rose' },
        { label: '涉及PO单', value: `${new Set(errorRows.map((r) => r.orderNo).filter(Boolean)).size} 个`, tone: 'default' },
      ],
      highlights: ['包含行号、供应商、对应PO单号、型号、日期、数量及未匹配/异常原因。'],
      confirmLabel: '确认下载',
      onConfirm: () => {
        exportRowsToExcel({
          fileName,
          sheetName: '问题行',
          rows: errorRows.map((r) => ({
            行号: r.sourceRowIndex,
            供应商: r.sheetSupplierName || r.supplierName || '',
            对应PO单号: r.orderNo,
            产品型号: r.modelCode,
            类型: r.type,
            日期: r.date,
            数量: r.qty,
            原因: r.errors.join('；'),
          })),
        });
      },
    });
  };

  const handleConfirmImport = async () => {
    if (!newRows.length) return;
    setImporting(true);
    try {
      const res = await submitPendingImport({
        importType: '库存导入',
        fileName: fileName || '库存表更新导入.xlsx',
        supplierName: newRows[0].supplierName || '多供应商',
        orderNo: newRows[0].orderNo,
        errorCount: errorRows.length,
        payload: {
          kind: 'movements',
          rows: newRows.map((r) => ({
            rowId: makeSafeId('mvrow'),
            orderItemId: r.orderItemId,
            orderNo: r.orderNo,
            modelCode: r.modelCode,
            supplierName: r.supplierName,
            type: r.type,
            date: r.date,
            qty: r.qty,
            note: r.note,
            isAnomaly: r.isAnomaly,
            anomalyType: r.anomalyType,
          })),
        },
      });
      if (res.ok) {
        showFeedback(
          'success',
          `已提交 ${newRows.length} 条库存更新记录（入仓 +${newInQty} / 装柜 -${newOutQty}）到「报表 → 待审批排产表」，自动跳过已同步 ${syncedRows.length} 条。`
        );
        handleClose();
        if (onSubmittedToReview) onSubmittedToReview();
      } else {
        showFeedback('error', res.message);
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <>
    <Modal
      open={open}
      onClose={handleClose}
      size="xl"
      title="导入更新库存表（自动同步入仓与装柜数）"
      subtitle="直接拖入或选择仓库发来的库存 Excel，自动识别供应商、产品型号、对应PO单号、多组入库/装柜与结余；按供应商自动匹配对应订单记录，已同步记录会自动跳过。"
      footer={
        <>
          {errorRows.length > 0 && (
            <button
              type="button"
              onClick={handleDownloadErrors}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-red-300 bg-red-50 text-red-900 text-base font-medium hover:bg-red-100 inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              下载问题行 Excel
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[44px] px-5 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-base font-medium hover:bg-slate-100 cursor-pointer"
          >
            关闭
          </button>
          <button
            type="button"
            disabled={!newRows.length || importing}
            onClick={handleConfirmImport}
            className="min-h-[44px] px-6 py-2.5 rounded-lg bg-amber-600 text-white text-base font-bold hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
          >
            {importing ? '提交中...' : `提交至待审批排产表（${newRows.length} 条）`}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-wrap items-center gap-3 p-4 rounded-xl border-2 border-dashed transition-colors ${
            dragging ? 'border-emerald-600 bg-emerald-50' : 'border-slate-300 bg-slate-50'
          }`}
        >
          <label className="min-h-[46px] px-5 py-2.5 rounded-lg bg-emerald-700 text-white text-base font-semibold hover:bg-emerald-800 inline-flex items-center gap-2 cursor-pointer">
            <Upload className="w-5 h-5" />
            选择仓库库存 Excel
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileChange}
              className="sr-only"
            />
          </label>
          <button
            type="button"
            onClick={handleLoadSample}
            className="min-h-[46px] px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-base font-medium hover:bg-slate-100 inline-flex items-center gap-2 cursor-pointer"
          >
            <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
            用库存表样例试算（更新同步）
          </button>
          <span className="text-sm text-slate-600">也可以直接把库存表 Excel 拖到这里</span>
          {fileName && (
            <span className="text-sm font-mono text-slate-700 ml-auto">
              当前文件：{fileName}
              {sheetName ? `（${sheetName}）` : ''}
            </span>
          )}
        </div>

        {parsed && !parsed.detected && (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 text-base">
            没有识别到库存表表头。请确认文件包含“产品型号”“对应PO单号”，以及“入库数量 / 装柜数量”的日期与数量列。
          </div>
        )}

        {parsed && parsed.detected && (
          <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-sm text-blue-950 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {parsed.isMultiRowTemplate
                  ? `已识别仓库两行表头库存模板（第 ${parsed.headerRowIndex} 行）：共 ${parsed.inboundGroupCount} 组入库列、${parsed.outboundGroupCount} 组装柜列${
                      parsed.sampleGroupCount > 0 ? `、${parsed.sampleGroupCount} 组抽样装柜列` : ''
                    }。`
                  : `已识别单行流水表格式（第 ${parsed.headerRowIndex} 行）。`}
              </span>
              <span className="text-blue-800">
                同步后会同时更新：未交数表、总订单表（甘特与日期矩阵）、库存表
              </span>
            </div>
            {formatSheetFilterNotice(filterMeta) && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{formatSheetFilterNotice(filterMeta)}</span>
              </div>
            )}
          </div>
        )}

        {sortedDisplayRows.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-base font-semibold">
              <span className="text-emerald-800">
                本次新增同步：{newRows.length} 条（入仓 +{newInQty} / 装柜 -{newOutQty}）
              </span>
              <span className="text-slate-600 inline-flex items-center gap-1">
                <CheckCircle2 className="w-4 h-4 text-slate-500" />
                已同步跳过：{syncedRows.length} 条
              </span>
              <span className="text-red-800">问题/未匹配：{errorRows.length} 条</span>
            </div>

            <div className="border border-slate-200 rounded-xl max-h-[380px] overflow-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 text-sm shadow-[0_1px_0_0_rgb(203,213,225)]">
                  <tr>
                    <th className="py-3 px-3">行</th>
                    <th className="py-3 px-3 whitespace-nowrap">供应商</th>
                    <th className="py-3 px-3">PO单号 / 型号</th>
                    <th className="py-3 px-3">类型 / 日期</th>
                    <th className="py-3 px-3 text-right">本次数量</th>
                    <th className="py-3 px-3 text-right">同步后入/装</th>
                    <th className="py-3 px-3 text-right">同步后库存/欠数</th>
                    <th className="py-3 px-3">同步结果 / 状态</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {sortedDisplayRows.map((r) => {
                    const rowBg =
                      r.statusTag === 'error'
                        ? 'bg-red-50'
                        : r.statusTag === 'synced'
                          ? 'bg-slate-50 text-slate-500'
                          : 'bg-white';
                    return (
                      <tr key={r.key} className={rowBg}>
                        <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                          {r.sourceRowLabel || r.sourceRowIndex}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-semibold text-slate-800">
                          {r.sheetSupplierName || r.supplierName || '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-semibold text-slate-900">{r.orderNo}</div>
                          <div className="font-mono text-xs text-slate-600">{r.modelCode}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div
                            className={`font-semibold ${
                              r.statusTag === 'synced'
                                ? 'text-slate-500'
                                : r.type === '入仓'
                                  ? 'text-blue-800'
                                  : 'text-emerald-800'
                            }`}
                          >
                            {r.isSample ? '抽样装柜' : r.type}
                          </div>
                          <div className="font-mono text-xs">{r.date}</div>
                          {r.mergedCount && r.mergedCount > 1 && (
                            <div className="mt-0.5 inline-block px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10.5px] font-semibold">
                              合并 {r.mergedCount} 笔（{r.mergedParts?.join(' + ')}）
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right font-bold">
                          <div>
                            {r.type === '入仓' ? '+' : '-'}
                            {r.qty}
                          </div>
                          {r.existingQty > 0 && r.statusTag === 'new' && (
                            <div className="text-[10.5px] font-sans font-normal text-indigo-700 whitespace-nowrap">
                              表共 {r.sheetMergedQty} / 已有 {r.existingQty}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right">
                          {r.orderItemId ? `${r.predIn} / ${r.predOut}` : '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right">
                          {r.orderItemId ? `${r.predStock} / ${r.predUnfulfilled}` : '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          {r.statusTag === 'error' ? (
                            <span className="font-semibold text-red-800">{r.errors.join('；')}</span>
                          ) : r.statusTag === 'synced' ? (
                            <span className="inline-block px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-xs font-semibold">
                              已同步（自动跳过）
                            </span>
                          ) : (
                            <div className="flex flex-col gap-1">
                              <StatusBlock status={r.predStatus} compact />
                              {r.warnings.length > 0 && (
                                <span className="text-amber-800 font-semibold text-xs">
                                  提醒：{r.warnings.join('；')}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>

    <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
  </>
  );
};
