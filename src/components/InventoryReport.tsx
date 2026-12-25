import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, RotateCcw } from 'lucide-react';
import { ColumnHeaderControl, type TableSortState } from './ColumnHeaderControl';
import { CopyableCode } from './CopyableCode';
import { ReportVersionStamp } from './ReportVersionStamp';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { useData } from '../context/DataContext';
import { exportInventoryLedgerWorkbook } from '../utils/excelUtils';
import { formatVersionLabel } from '../utils/adminSecurity';
import {
  buildInventoryLedgerExportMatrix,
  buildInventoryLedgerTable,
  type InventoryLedgerRow,
} from '../utils/inventoryLedger';
import { getTodayDateStr } from '../utils/orderMath';
import { buildFilterCounts } from '../utils/columnFilterHelpers';

interface InventoryReportProps {
  supplierFilter: string;
  searchQuery: string;
  onOpenImportInventory: () => void;
}

type ColumnFilters = Record<string, string[]>;

const EMPTY_TOKEN = '（空）';

function matchesColFilter(filters: ColumnFilters, key: string, value: string): boolean {
  const selected = filters[key];
  if (!selected || selected.length === 0) return true;
  return selected.includes(value);
}

function uniqueSorted(values: string[]): string[] {
  return Array.from(new Set(values)).sort((a, b) => {
    if (a === EMPTY_TOKEN) return 1;
    if (b === EMPTY_TOKEN) return -1;
    return a.localeCompare(b, 'zh-CN', { numeric: true });
  });
}

function compareOptionalDate(a: string, b: string, dir: 1 | -1): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a.localeCompare(b) * dir;
}

function compareOptionalNumber(a: number | null, b: number | null, dir: 1 | -1): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * dir;
}

export const InventoryReport: React.FC<InventoryReportProps> = ({
  supplierFilter,
  searchQuery,
  onOpenImportInventory,
}) => {
  const { computedItems, data, can, showFeedback } = useData();
  const canUploadInventory = can('inventory', 'upload');
  const canDownloadInventory = can('inventory', 'download');
  const [viewMode, setViewMode] = useState<'ledger' | 'model'>('ledger');
  const [onlyWithStock, setOnlyWithStock] = useState(false);

  const [ledgerSort, setLedgerSort] = useState<TableSortState | null>(null);
  const [ledgerFilters, setLedgerFilters] = useState<ColumnFilters>({});
  const [modelSort, setModelSort] = useState<TableSortState | null>(null);
  const [modelFilters, setModelFilters] = useState<ColumnFilters>({});
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);

  const activeSupplierName = useMemo(() => {
    if (supplierFilter === 'ALL') return '';
    return data.suppliers.find((s) => s.id === supplierFilter)?.name || '';
  }, [data.suppliers, supplierFilter]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedItems
      .filter((c) => {
        // 没有入仓就没有库存记录：统一只显示已入仓的产品
        if (c.totalIn <= 0) return false;
        if (supplierFilter !== 'ALL' && c.item.supplierId !== supplierFilter) return false;
        if (onlyWithStock && c.currentStock <= 0) return false;
        if (q) {
          const hit =
            c.item.orderNo.toLowerCase().includes(q) ||
            c.item.modelCode.toLowerCase().includes(q) ||
            c.item.supplierName.toLowerCase().includes(q) ||
            c.item.projectCode.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const projDiff = (a.item.projectCode || '').localeCompare(b.item.projectCode || '');
        if (projDiff !== 0) return projDiff;
        const poDiff = a.item.orderNo.localeCompare(b.item.orderNo);
        if (poDiff !== 0) return poDiff;
        return a.item.modelCode.localeCompare(b.item.modelCode);
      });
  }, [computedItems, supplierFilter, searchQuery, onlyWithStock]);

  const ledgerSourceAll = filtered;

  const baseLedgerForOptions = useMemo(
    () =>
      buildInventoryLedgerTable(ledgerSourceAll, {
        minInboundSlots: 2,
        minOutboundSlots: 2,
      }),
    [ledgerSourceAll]
  );

  const ledgerFilterOptions = useMemo(() => {
    const inDates: string[][] = Array.from({ length: baseLedgerForOptions.inboundSlots }, (_, idx) =>
      uniqueSorted(baseLedgerForOptions.rows.map((r) => r.inbounds[idx]?.dateDisplay || EMPTY_TOKEN))
    );
    const inQtys: string[][] = Array.from({ length: baseLedgerForOptions.inboundSlots }, (_, idx) =>
      uniqueSorted(
        baseLedgerForOptions.rows.map((r) =>
          r.inbounds[idx] ? String(r.inbounds[idx].qty) : EMPTY_TOKEN
        )
      )
    );
    const outDates: string[][] = Array.from({ length: baseLedgerForOptions.outboundSlots }, (_, idx) =>
      uniqueSorted(baseLedgerForOptions.rows.map((r) => r.outbounds[idx]?.dateDisplay || EMPTY_TOKEN))
    );
    const outQtys: string[][] = Array.from({ length: baseLedgerForOptions.outboundSlots }, (_, idx) =>
      uniqueSorted(
        baseLedgerForOptions.rows.map((r) =>
          r.outbounds[idx] ? String(r.outbounds[idx].qty) : EMPTY_TOKEN
        )
      )
    );

    return {
      modelCode: uniqueSorted(baseLedgerForOptions.rows.map((r) => r.modelCode)),
      supplierName: uniqueSorted(baseLedgerForOptions.rows.map((r) => r.supplierName)),
      projectCode: uniqueSorted(baseLedgerForOptions.rows.map((r) => r.projectCode || '—')),
      packCapacity: uniqueSorted(baseLedgerForOptions.rows.map((r) => r.packCapacity || '—')),
      orderNo: uniqueSorted(baseLedgerForOptions.rows.map((r) => r.orderNo)),
      balanceQty: uniqueSorted(baseLedgerForOptions.rows.map((r) => String(r.balanceQty))),
      inDates,
      inQtys,
      outDates,
      outQtys,
    };
  }, [baseLedgerForOptions]);

  const ledgerFilterCounts = useMemo(() => {
    const inDates: Record<string, number>[] = Array.from(
      { length: baseLedgerForOptions.inboundSlots },
      (_, idx) =>
        buildFilterCounts(
          baseLedgerForOptions.rows.map((r) => r.inbounds[idx]?.dateDisplay || EMPTY_TOKEN)
        )
    );
    const inQtys: Record<string, number>[] = Array.from(
      { length: baseLedgerForOptions.inboundSlots },
      (_, idx) =>
        buildFilterCounts(
          baseLedgerForOptions.rows.map((r) =>
            r.inbounds[idx] ? String(r.inbounds[idx].qty) : EMPTY_TOKEN
          )
        )
    );
    const outDates: Record<string, number>[] = Array.from(
      { length: baseLedgerForOptions.outboundSlots },
      (_, idx) =>
        buildFilterCounts(
          baseLedgerForOptions.rows.map((r) => r.outbounds[idx]?.dateDisplay || EMPTY_TOKEN)
        )
    );
    const outQtys: Record<string, number>[] = Array.from(
      { length: baseLedgerForOptions.outboundSlots },
      (_, idx) =>
        buildFilterCounts(
          baseLedgerForOptions.rows.map((r) =>
            r.outbounds[idx] ? String(r.outbounds[idx].qty) : EMPTY_TOKEN
          )
        )
    );

    return {
      modelCode: buildFilterCounts(baseLedgerForOptions.rows.map((r) => r.modelCode)),
      supplierName: buildFilterCounts(baseLedgerForOptions.rows.map((r) => r.supplierName)),
      projectCode: buildFilterCounts(baseLedgerForOptions.rows.map((r) => r.projectCode || '—')),
      packCapacity: buildFilterCounts(baseLedgerForOptions.rows.map((r) => r.packCapacity || '—')),
      orderNo: buildFilterCounts(baseLedgerForOptions.rows.map((r) => r.orderNo)),
      balanceQty: buildFilterCounts(baseLedgerForOptions.rows.map((r) => String(r.balanceQty))),
      inDates,
      inQtys,
      outDates,
      outQtys,
    };
  }, [baseLedgerForOptions]);

  const filteredSortedLedgerItems = useMemo(() => {
    const byId = new Map(ledgerSourceAll.map((c) => [c.item.id, c]));
    let rows: InventoryLedgerRow[] = baseLedgerForOptions.rows.filter((r) => {
      if (!matchesColFilter(ledgerFilters, 'modelCode', r.modelCode)) return false;
      if (!matchesColFilter(ledgerFilters, 'supplierName', r.supplierName)) return false;
      if (!matchesColFilter(ledgerFilters, 'projectCode', r.projectCode || '—')) return false;
      if (!matchesColFilter(ledgerFilters, 'packCapacity', r.packCapacity || '—')) return false;
      if (!matchesColFilter(ledgerFilters, 'orderNo', r.orderNo)) return false;
      if (!matchesColFilter(ledgerFilters, 'balanceQty', String(r.balanceQty))) return false;

      for (let i = 0; i < baseLedgerForOptions.inboundSlots; i += 1) {
        const dVal = r.inbounds[i]?.dateDisplay || EMPTY_TOKEN;
        const qVal = r.inbounds[i] ? String(r.inbounds[i].qty) : EMPTY_TOKEN;
        if (!matchesColFilter(ledgerFilters, `inDate_${i}`, dVal)) return false;
        if (!matchesColFilter(ledgerFilters, `inQty_${i}`, qVal)) return false;
      }

      for (let i = 0; i < baseLedgerForOptions.outboundSlots; i += 1) {
        const dVal = r.outbounds[i]?.dateDisplay || EMPTY_TOKEN;
        const qVal = r.outbounds[i] ? String(r.outbounds[i].qty) : EMPTY_TOKEN;
        if (!matchesColFilter(ledgerFilters, `outDate_${i}`, dVal)) return false;
        if (!matchesColFilter(ledgerFilters, `outQty_${i}`, qVal)) return false;
      }

      return true;
    });

    if (ledgerSort) {
      const dir = ledgerSort.dir === 'asc' ? 1 : -1;
      const key = ledgerSort.key;
      rows = [...rows].sort((a, b) => {
        if (key.startsWith('inDate_')) {
          const idx = Number(key.slice(7));
          return compareOptionalDate(a.inbounds[idx]?.date || '', b.inbounds[idx]?.date || '', dir);
        }
        if (key.startsWith('inQty_')) {
          const idx = Number(key.slice(6));
          return compareOptionalNumber(
            a.inbounds[idx] ? a.inbounds[idx].qty : null,
            b.inbounds[idx] ? b.inbounds[idx].qty : null,
            dir
          );
        }
        if (key.startsWith('outDate_')) {
          const idx = Number(key.slice(8));
          return compareOptionalDate(a.outbounds[idx]?.date || '', b.outbounds[idx]?.date || '', dir);
        }
        if (key.startsWith('outQty_')) {
          const idx = Number(key.slice(7));
          return compareOptionalNumber(
            a.outbounds[idx] ? a.outbounds[idx].qty : null,
            b.outbounds[idx] ? b.outbounds[idx].qty : null,
            dir
          );
        }

        switch (key) {
          case 'modelCode':
            return a.modelCode.localeCompare(b.modelCode, 'zh-CN') * dir;
          case 'supplierName':
            return a.supplierName.localeCompare(b.supplierName, 'zh-CN') * dir;
          case 'projectCode':
            return (a.projectCode || '').localeCompare(b.projectCode || '', 'zh-CN') * dir;
          case 'packCapacity':
            return ((a.packCapacityNum || 0) - (b.packCapacityNum || 0)) * dir;
          case 'totalInboundQty':
            return (a.totalInboundQty - b.totalInboundQty) * dir;
          case 'orderNo':
            return a.orderNo.localeCompare(b.orderNo, 'zh-CN') * dir;
          case 'balanceQty':
            return (a.balanceQty - b.balanceQty) * dir;
          default:
            return 0;
        }
      });
    }

    return rows.map((r) => byId.get(r.itemId)!).filter(Boolean);
  }, [ledgerSourceAll, baseLedgerForOptions, ledgerFilters, ledgerSort]);

  const ledger = useMemo(
    () =>
      buildInventoryLedgerTable(filteredSortedLedgerItems, {
        minInboundSlots: Math.max(2, baseLedgerForOptions.inboundSlots),
        minOutboundSlots: Math.max(2, baseLedgerForOptions.outboundSlots),
      }),
    [filteredSortedLedgerItems, baseLedgerForOptions.inboundSlots, baseLedgerForOptions.outboundSlots]
  );

  const baseModelSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        modelCode: string;
        projectCodes: string[];
        supplierNames: string[];
        orders: {
          itemId: string;
          orderNo: string;
          supplierName: string;
          projectCode: string;
          orderQty: number;
          totalIn: number;
          totalOut: number;
          currentStock: number;
          unfulfilledQty: number;
        }[];
        orderQty: number;
        totalIn: number;
        totalOut: number;
        currentStock: number;
        unfulfilled: number;
        overDelivery: number;
      }
    >();
    for (const c of filtered) {
      let g = map.get(c.item.modelCode);
      if (!g) {
        g = {
          modelCode: c.item.modelCode,
          projectCodes: [],
          supplierNames: [],
          orders: [],
          orderQty: 0,
          totalIn: 0,
          totalOut: 0,
          currentStock: 0,
          unfulfilled: 0,
          overDelivery: 0,
        };
        map.set(c.item.modelCode, g);
      }
      if (c.item.projectCode && !g.projectCodes.includes(c.item.projectCode)) {
        g.projectCodes.push(c.item.projectCode);
      }
      if (!g.supplierNames.includes(c.item.supplierName)) g.supplierNames.push(c.item.supplierName);
      g.orders.push({
        itemId: c.item.id,
        orderNo: c.item.orderNo,
        supplierName: c.item.supplierName,
        projectCode: c.item.projectCode,
        orderQty: c.item.orderQty,
        totalIn: c.totalIn,
        totalOut: c.totalOut,
        currentStock: c.currentStock,
        unfulfilledQty: c.unfulfilledQty,
      });
      g.orderQty += c.item.orderQty;
      g.totalIn += c.totalIn;
      g.totalOut += c.totalOut;
      g.currentStock += c.currentStock;
      g.unfulfilled += c.unfulfilledQty;
      g.overDelivery += c.overDeliveryQty;
    }
    return Array.from(map.values()).sort((a, b) => b.currentStock - a.currentStock);
  }, [filtered]);

  const modelFilterOptions = useMemo(
    () => ({
      modelCode: uniqueSorted(baseModelSummary.map((m) => m.modelCode)),
      projectCode: uniqueSorted(
        baseModelSummary.flatMap((m) => (m.projectCodes.length ? m.projectCodes : ['—']))
      ),
      supplierName: uniqueSorted(baseModelSummary.flatMap((m) => m.supplierNames)),
    }),
    [baseModelSummary]
  );

  const modelFilterCounts = useMemo(
    () => ({
      modelCode: buildFilterCounts(baseModelSummary.map((m) => m.modelCode)),
      projectCode: buildFilterCounts(
        baseModelSummary.flatMap((m) => (m.projectCodes.length ? m.projectCodes : ['—']))
      ),
      supplierName: buildFilterCounts(baseModelSummary.flatMap((m) => m.supplierNames)),
    }),
    [baseModelSummary]
  );

  const modelSummary = useMemo(() => {
    let list = baseModelSummary.filter((m) => {
      if (!matchesColFilter(modelFilters, 'modelCode', m.modelCode)) return false;
      const projSel = modelFilters.projectCode;
      if (projSel && projSel.length > 0) {
        const codes = m.projectCodes.length ? m.projectCodes : ['—'];
        if (!codes.some((c) => projSel.includes(c))) return false;
      }
      const supSel = modelFilters.supplierName;
      if (supSel && supSel.length > 0) {
        if (!m.supplierNames.some((s) => supSel.includes(s))) return false;
      }
      return true;
    });

    if (modelSort) {
      const dir = modelSort.dir === 'asc' ? 1 : -1;
      list = [...list].sort((a, b) => {
        switch (modelSort.key) {
          case 'modelCode':
            return a.modelCode.localeCompare(b.modelCode, 'zh-CN') * dir;
          case 'projectCode':
            return a.projectCodes.join('、').localeCompare(b.projectCodes.join('、'), 'zh-CN') * dir;
          case 'supplierName':
            return a.supplierNames.join('、').localeCompare(b.supplierNames.join('、'), 'zh-CN') * dir;
          case 'orderQty':
            return (a.orderQty - b.orderQty) * dir;
          case 'totalIn':
            return (a.totalIn - b.totalIn) * dir;
          case 'totalOut':
            return (a.totalOut - b.totalOut) * dir;
          case 'currentStock':
            return (a.currentStock - b.currentStock) * dir;
          case 'unfulfilled':
            return (a.unfulfilled - b.unfulfilled) * dir;
          case 'overDelivery':
            return (a.overDelivery - b.overDelivery) * dir;
          default:
            return 0;
        }
      });
    }

    return list;
  }, [baseModelSummary, modelFilters, modelSort]);

  const setLedgerColFilter = (key: string, next: string[]) => {
    setLedgerFilters((prev) => ({ ...prev, [key]: next }));
  };
  const setModelColFilter = (key: string, next: string[]) => {
    setModelFilters((prev) => ({ ...prev, [key]: next }));
  };

  const hasActiveLedgerControls =
    Boolean(ledgerSort) || Object.values(ledgerFilters).some((v) => v.length > 0);
  const hasActiveModelControls =
    Boolean(modelSort) || Object.values(modelFilters).some((v) => v.length > 0);
  const hasActiveControls =
    viewMode === 'ledger' ? hasActiveLedgerControls : hasActiveModelControls;

  const clearColControls = () => {
    if (viewMode === 'ledger') {
      setLedgerSort(null);
      setLedgerFilters({});
    } else {
      setModelSort(null);
      setModelFilters({});
    }
  };

  const handleExportLedger = () => {
    if (!ledger.rows.length) return;
    const { aoa, merges, colWidths } = buildInventoryLedgerExportMatrix(ledger);
    const suppliers = Array.from(new Set(ledger.rows.map((r) => r.supplierName).filter(Boolean)));
    const projects = Array.from(new Set(ledger.rows.map((r) => r.projectCode).filter(Boolean)));
    const totalIn = ledger.rows.reduce((s, r) => s + r.totalInboundQty, 0);
    const totalOut = ledger.rows.reduce(
      (s, r) => s + r.outbounds.reduce((os, o) => os + o.qty, 0),
      0
    );
    const prefix = activeSupplierName
      ? `${activeSupplierName}-`
      : suppliers.length === 1
        ? `${suppliers[0]}-`
        : '';
    const fileName = `${prefix}库存统计表-${getTodayDateStr()}.xlsx`;

    setExportReview({
      title: '导出前审核 · 库存统计表',
      exportType: '库存统计表（Excel）',
      fileName,
      supplierScope:
        suppliers.length === 1
          ? suppliers[0]
          : `共 ${suppliers.length} 家（${suppliers.slice(0, 4).join('、')}${suppliers.length > 4 ? '…' : ''}）`,
      isMultiSupplier: suppliers.length > 1,
      projectScope: projects.length ? projects.join('、') : '全部',
      versionLabel: formatVersionLabel(data.version),
      stats: [
        { label: '记录行数', value: `${ledger.rows.length} 行`, tone: 'indigo' },
        { label: '入仓批次列', value: `${ledger.inboundSlots} 组`, tone: 'blue' },
        { label: '装柜批次列', value: `${ledger.outboundSlots} 组`, tone: 'default' },
        { label: '累计入仓', value: totalIn, tone: 'blue' },
        { label: '累计装柜', value: totalOut, tone: 'default' },
        { label: '当前总结余', value: ledger.totals.balanceQty, tone: 'emerald' },
      ],
      highlights: [
        '仅包含有入仓流水的产品记录（不含未入仓订单）。',
        onlyWithStock ? '当前已勾选「有结余」，仅导出结余大于 0 的记录。' : '包含当前筛选条件下的全部已入仓记录（含结余为 0）。',
      ],
      confirmLabel: '确认无误并导出',
      onConfirm: () => {
        exportInventoryLedgerWorkbook({
          fileName,
          aoa,
          merges,
          colWidths,
        });
        showFeedback(
          'success',
          `已导出库存统计表（${ledger.rows.length} 行，结余合计 ${ledger.totals.balanceQty} 件）。`
        );
      },
    });
  };

  return (
    <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] flex flex-col">
      {/* 紧凑冻结工具栏（导入更新库存表仅在此页专属显示） */}
      <div className="md:sticky md:top-[45px] z-30 rounded-t-xl flex flex-wrap items-center justify-between gap-2 px-3 py-1 bg-slate-50/90 border-b border-slate-200/90">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200 gap-1">
            <button
              type="button"
              onClick={() => setViewMode('ledger')}
              className={`h-7 px-2.5 rounded-md text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                viewMode === 'ledger'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-emerald-800 hover:bg-emerald-50'
              }`}
            >
              库存统计表
            </button>
            <button
              type="button"
              onClick={() => setViewMode('model')}
              className={`h-7 px-2.5 rounded-md text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                viewMode === 'model'
                  ? 'bg-teal-600 text-white shadow-xs'
                  : 'text-teal-800 hover:bg-teal-50'
              }`}
            >
              按型号汇总
            </button>
          </div>

          <label
            className={`h-8 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold cursor-pointer select-none whitespace-nowrap transition-colors ${
              onlyWithStock
                ? 'bg-emerald-600 border-emerald-700 text-white shadow-xs'
                : 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100'
            }`}
          >
            <input
              type="checkbox"
              checked={onlyWithStock}
              onChange={(e) => setOnlyWithStock(e.target.checked)}
              className="w-3.5 h-3.5 accent-emerald-700"
            />
            有结余
          </label>

          {hasActiveControls && (
            <button
              type="button"
              onClick={clearColControls}
              className="h-8 px-2.5 rounded-lg border border-blue-300 bg-blue-50 text-blue-900 text-xs sm:text-sm font-medium hover:bg-blue-100 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              清除筛选
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
          <ReportVersionStamp />
          {viewMode === 'ledger' && (
            <div className="hidden 2xl:flex items-center gap-x-2.5 mr-1 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#cfe2f3] border border-slate-300 inline-block" />
                入库
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-yellow-200 border border-slate-300 inline-block" />
                装柜
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#c9e2c1] border border-slate-300 inline-block" />
                结余
              </span>
            </div>
          )}
          {canDownloadInventory && (
            <button
              type="button"
              disabled={ledger.rows.length === 0}
              onClick={handleExportLedger}
              className="flex-1 sm:flex-none h-8 px-3 rounded-lg border border-emerald-700 bg-emerald-50 text-emerald-900 text-xs sm:text-sm font-semibold hover:bg-emerald-100 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              导出库存统计表
            </button>
          )}
          {canUploadInventory && (
            <button
              type="button"
              onClick={onOpenImportInventory}
              className="flex-1 sm:flex-none h-8 px-3 rounded-lg bg-emerald-700 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-800 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              导入更新库存表
            </button>
          )}
        </div>
      </div>

      {viewMode === 'model' ? (
        /* 视图 2：按型号汇总库存 */
        <div className="rounded-b-xl overflow-hidden">
          <div className="max-h-[calc(100vh-104px)] overflow-auto snap-x snap-proximity">
            <table className="w-full text-center border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold shadow-[0_1px_0_0_rgb(203,213,225)]">
                <tr>
                  <th className="snap-start align-top pt-2 pb-1.5 px-2.5 border-b border-slate-200 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="产品型号"
                      sortKey="modelCode"
                      currentSort={modelSort}
                      onSortChange={setModelSort}
                      filterOptions={modelFilterOptions.modelCode}
                      filterCounts={modelFilterCounts.modelCode}
                      selectedValues={modelFilters.modelCode}
                      onFilterChange={(v) => setModelColFilter('modelCode', v)}
                      align="center"
                    />
                  </th>
                  <th className="align-top pt-2 pb-1.5 px-3 sm:px-4 border-b border-slate-200 min-w-[230px] text-center">
                    <span className="inline-block text-xs font-semibold leading-tight">对应订单（PO及各单数量）</span>
                  </th>
                  <th className="align-top pt-2 pb-1.5 px-2.5 sm:px-3 border-b border-slate-200 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="项目"
                      sortKey="projectCode"
                      currentSort={modelSort}
                      onSortChange={setModelSort}
                      filterOptions={modelFilterOptions.projectCode}
                      filterCounts={modelFilterCounts.projectCode}
                      selectedValues={modelFilters.projectCode}
                      onFilterChange={(v) => setModelColFilter('projectCode', v)}
                      align="center"
                    />
                  </th>
                  <th className="align-top pt-2 pb-1.5 px-2.5 sm:px-3 border-b border-slate-200 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="供应商"
                      sortKey="supplierName"
                      currentSort={modelSort}
                      onSortChange={setModelSort}
                      filterOptions={modelFilterOptions.supplierName}
                      filterCounts={modelFilterCounts.supplierName}
                      selectedValues={modelFilters.supplierName}
                      onFilterChange={(v) => setModelColFilter('supplierName', v)}
                      align="center"
                    />
                  </th>
                  <th className="align-top pt-2 pb-1.5 px-2.5 sm:px-3 border-b border-slate-200 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="订单数"
                      sortKey="orderQty"
                      currentSort={modelSort}
                      onSortChange={setModelSort}
                      align="center"
                    />
                  </th>
                  <th className="align-top pt-2 pb-1.5 px-2.5 sm:px-3 border-b border-slate-200 bg-blue-50/90 text-blue-950 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="累计入仓"
                      sortKey="totalIn"
                      currentSort={modelSort}
                      onSortChange={setModelSort}
                      align="center"
                    />
                  </th>
                  <th className="align-top pt-2 pb-1.5 px-2.5 sm:px-3 border-b border-slate-200 bg-teal-50/90 text-teal-950 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="累计装柜"
                      sortKey="totalOut"
                      currentSort={modelSort}
                      onSortChange={setModelSort}
                      align="center"
                    />
                  </th>
                  <th className="align-top pt-2 pb-1.5 px-2.5 sm:px-3 border-b border-slate-200 bg-emerald-50/90 text-emerald-950 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="当前库存"
                      sortKey="currentStock"
                      currentSort={modelSort}
                      onSortChange={setModelSort}
                      align="center"
                    />
                  </th>
                  <th className="align-top pt-2 pb-1.5 px-2.5 sm:px-3 border-b border-slate-200 bg-amber-50/90 text-amber-950 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="未交欠数"
                      sortKey="unfulfilled"
                      currentSort={modelSort}
                      onSortChange={setModelSort}
                      align="center"
                    />
                  </th>
                  <th className="align-top pt-2 pb-1.5 px-2.5 sm:px-3 border-b border-slate-200 bg-rose-50/90 text-rose-950 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="超送数"
                      sortKey="overDelivery"
                      currentSort={modelSort}
                      onSortChange={setModelSort}
                      align="center"
                    />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {modelSummary.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-14 text-center text-slate-500 text-base sm:text-lg">
                      暂无匹配的库存记录。
                    </td>
                  </tr>
                ) : (
                  modelSummary.map((m) => (
                    <tr key={m.modelCode} className="hover:bg-slate-50 align-middle">
                      <td className="py-3 px-3 sm:px-4 font-bold text-slate-900 text-center whitespace-nowrap">
                        <div className="flex justify-center">
                          <CopyableCode value={m.modelCode} label="型号" />
                        </div>
                        <div className="text-xs font-normal text-slate-500 mt-0.5">
                          涉及 {m.orders.length} 张订单
                        </div>
                      </td>
                      <td className="py-2.5 px-3 sm:px-4 text-center">
                        <div className="space-y-1 flex flex-col items-center">
                          {m.orders.map((ord) => (
                            <div
                              key={ord.itemId}
                              className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-xs bg-slate-50 border border-slate-200 rounded-md px-2 py-1"
                            >
                              <span className="font-semibold text-slate-900">
                                <CopyableCode value={ord.orderNo} label="采购单号" />
                              </span>
                              <span className="text-slate-600 tabular-nums">
                                订{ord.orderQty} · 入<strong className="text-blue-800">{ord.totalIn}</strong> · 装
                                <strong className="text-slate-800">{ord.totalOut}</strong> · 存
                                <strong className="text-emerald-800">{ord.currentStock}</strong>
                              </span>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="py-3 px-2.5 sm:px-3 text-slate-700 text-center whitespace-nowrap">
                        {m.projectCodes.join('、') || '—'}
                      </td>
                      <td className="py-3 px-2.5 sm:px-3 text-center whitespace-nowrap">{m.supplierNames.join('、')}</td>
                      <td className="py-3 px-2.5 sm:px-3 tabular-nums text-center whitespace-nowrap">
                        {m.orderQty}
                      </td>
                      <td className="py-3 px-2.5 sm:px-3 tabular-nums text-center bg-blue-50/40 font-semibold text-blue-800 whitespace-nowrap">
                        {m.totalIn}
                      </td>
                      <td className="py-3 px-2.5 sm:px-3 tabular-nums text-center bg-teal-50/35 text-teal-900 whitespace-nowrap">
                        {m.totalOut}
                      </td>
                      <td className="py-3 px-2.5 sm:px-3 tabular-nums text-center bg-emerald-50/50 font-bold text-emerald-800 whitespace-nowrap">
                        {m.currentStock}
                      </td>
                      <td className="py-3 px-2.5 sm:px-3 tabular-nums text-center bg-amber-50/50 font-semibold text-amber-900 whitespace-nowrap">
                        {m.unfulfilled}
                      </td>
                      <td className="py-3 px-2.5 sm:px-3 tabular-nums text-center whitespace-nowrap">
                        {m.overDelivery > 0 ? (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-bold">
                            {m.overDelivery}
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {modelSummary.length > 0 && (
                <tfoot className="sticky bottom-0 z-20 bg-slate-800 text-white text-sm font-bold shadow-[0_-2px_6px_-1px_rgba(15,23,42,0.18)]">
                  <tr>
                    <td className="py-2.5 px-3 sm:px-4 text-center whitespace-nowrap" colSpan={4}>
                      合计（{modelSummary.length} 个型号）
                    </td>
                    <td className="py-2.5 px-2.5 sm:px-3 tabular-nums text-center text-slate-100">
                      {modelSummary.reduce((s, m) => s + m.orderQty, 0)}
                    </td>
                    <td className="py-2.5 px-2.5 sm:px-3 tabular-nums text-center text-sky-300">
                      {modelSummary.reduce((s, m) => s + m.totalIn, 0)}
                    </td>
                    <td className="py-2.5 px-2.5 sm:px-3 tabular-nums text-center text-teal-300">
                      {modelSummary.reduce((s, m) => s + m.totalOut, 0)}
                    </td>
                    <td className="py-2.5 px-2.5 sm:px-3 tabular-nums text-center text-emerald-300">
                      {modelSummary.reduce((s, m) => s + m.currentStock, 0)}
                    </td>
                    <td className="py-2.5 px-2.5 sm:px-3 tabular-nums text-center text-amber-300">
                      {modelSummary.reduce((s, m) => s + m.unfulfilled, 0)}
                    </td>
                    <td className="py-2.5 px-2.5 sm:px-3 tabular-nums text-center text-rose-300">
                      {modelSummary.reduce((s, m) => s + m.overDelivery, 0)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      ) : (
        /* 视图 1：库存统计表（已取消外箱列；入库/装柜的每个日期和数量都支持筛选与排序） */
        <div className="rounded-b-xl overflow-hidden">
          <div className="max-h-[calc(100vh-104px)] overflow-auto snap-x snap-mandatory scroll-pl-[112px]">
            <table className="w-full border-separate border-spacing-0 text-xs tabular-nums">
              <thead className="sticky top-0 z-20 text-slate-900 font-bold">
                <tr>
                  <th
                    rowSpan={2}
                    className="sticky left-0 z-30 min-w-[112px] bg-slate-100 border-b border-r border-slate-300 py-2 px-1.5 text-center whitespace-nowrap"
                  >
                    <ColumnHeaderControl
                      label="产品型号"
                      sortKey="modelCode"
                      currentSort={ledgerSort}
                      onSortChange={setLedgerSort}
                      filterOptions={ledgerFilterOptions.modelCode}
                      filterCounts={ledgerFilterCounts.modelCode}
                      selectedValues={ledgerFilters.modelCode}
                      onFilterChange={(v) => setLedgerColFilter('modelCode', v)}
                      align="center"
                    />
                  </th>
                  <th
                    rowSpan={2}
                    className="bg-slate-100 border-b border-r border-slate-300 py-2 px-1 text-center whitespace-nowrap"
                  >
                    <ColumnHeaderControl
                      label="供应商"
                      sortKey="supplierName"
                      currentSort={ledgerSort}
                      onSortChange={setLedgerSort}
                      filterOptions={ledgerFilterOptions.supplierName}
                      filterCounts={ledgerFilterCounts.supplierName}
                      selectedValues={ledgerFilters.supplierName}
                      onFilterChange={(v) => setLedgerColFilter('supplierName', v)}
                      align="center"
                    />
                  </th>
                  <th
                    rowSpan={2}
                    className="bg-slate-100 border-b border-r border-slate-300 py-2 px-1 text-center whitespace-nowrap"
                  >
                    <ColumnHeaderControl
                      label="项目"
                      sortKey="projectCode"
                      currentSort={ledgerSort}
                      onSortChange={setLedgerSort}
                      filterOptions={ledgerFilterOptions.projectCode}
                      filterCounts={ledgerFilterCounts.projectCode}
                      selectedValues={ledgerFilters.projectCode}
                      onFilterChange={(v) => setLedgerColFilter('projectCode', v)}
                      align="center"
                    />
                  </th>
                  <th
                    rowSpan={2}
                    className="bg-slate-100 border-b border-r border-slate-300 py-2 px-1 text-center whitespace-nowrap"
                  >
                    <ColumnHeaderControl
                      label="箱容"
                      sortKey="packCapacity"
                      currentSort={ledgerSort}
                      onSortChange={setLedgerSort}
                      filterOptions={ledgerFilterOptions.packCapacity}
                      filterCounts={ledgerFilterCounts.packCapacity}
                      selectedValues={ledgerFilters.packCapacity}
                      onFilterChange={(v) => setLedgerColFilter('packCapacity', v)}
                      align="center"
                    />
                  </th>
                  <th
                    rowSpan={2}
                    className="bg-slate-100 border-b border-r border-slate-300 py-2 px-0.5 text-center whitespace-nowrap"
                  >
                    <ColumnHeaderControl
                      label="入库数"
                      sortKey="totalInboundQty"
                      currentSort={ledgerSort}
                      onSortChange={setLedgerSort}
                      align="center"
                    />
                  </th>
                  <th
                    rowSpan={2}
                    className="bg-slate-100 border-b border-r border-slate-300 py-2 px-1 text-center whitespace-nowrap"
                  >
                    <ColumnHeaderControl
                      label="PO单号"
                      sortKey="orderNo"
                      currentSort={ledgerSort}
                      onSortChange={setLedgerSort}
                      filterOptions={ledgerFilterOptions.orderNo}
                      filterCounts={ledgerFilterCounts.orderNo}
                      selectedValues={ledgerFilters.orderNo}
                      onFilterChange={(v) => setLedgerColFilter('orderNo', v)}
                      align="center"
                    />
                  </th>
                  <th
                    colSpan={ledger.inboundSlots * 2}
                    className="bg-[#cfe2f3] border-b border-r border-slate-300 py-1.5 px-1 text-center whitespace-nowrap text-slate-900"
                  >
                    入库数量
                  </th>
                  <th
                    colSpan={ledger.outboundSlots * 2}
                    className="bg-[#d9ead3] border-b border-r border-slate-300 py-1.5 px-1 text-center whitespace-nowrap text-slate-900"
                  >
                    装柜数量
                  </th>
                  <th
                    colSpan={2}
                    className="bg-[#c9e2c1] border-b border-slate-300 py-1.5 px-1 text-center whitespace-nowrap text-slate-900"
                  >
                    结余数量
                  </th>
                </tr>

                <tr className="text-[10.5px] font-semibold">
                  {Array.from({ length: ledger.inboundSlots }).map((_, idx) => (
                    <React.Fragment key={`in-sub-${idx}`}>
                      <th className="snap-start bg-[#e8f1fa] border-b border-r border-slate-300 py-1 px-1 text-center whitespace-nowrap">
                        <ColumnHeaderControl
                          label="日期"
                          sortKey={`inDate_${idx}`}
                          currentSort={ledgerSort}
                          onSortChange={setLedgerSort}
                          filterOptions={ledgerFilterOptions.inDates[idx]}
                          filterCounts={ledgerFilterCounts.inDates[idx]}
                          selectedValues={ledgerFilters[`inDate_${idx}`]}
                          onFilterChange={(v) => setLedgerColFilter(`inDate_${idx}`, v)}
                          align="center"
                          isDateColumn
                        />
                      </th>
                      <th className="snap-start bg-[#e8f1fa] border-b border-r border-slate-300 py-1 px-1 text-center whitespace-nowrap">
                        <ColumnHeaderControl
                          label="数量"
                          sortKey={`inQty_${idx}`}
                          currentSort={ledgerSort}
                          onSortChange={setLedgerSort}
                          filterOptions={ledgerFilterOptions.inQtys[idx]}
                          filterCounts={ledgerFilterCounts.inQtys[idx]}
                          selectedValues={ledgerFilters[`inQty_${idx}`]}
                          onFilterChange={(v) => setLedgerColFilter(`inQty_${idx}`, v)}
                          align="center"
                        />
                      </th>
                    </React.Fragment>
                  ))}
                  {Array.from({ length: ledger.outboundSlots }).map((_, idx) => (
                    <React.Fragment key={`out-sub-${idx}`}>
                      <th className="snap-start bg-[#edf5ea] border-b border-r border-slate-300 py-1 px-1 text-center whitespace-nowrap">
                        <ColumnHeaderControl
                          label="日期"
                          sortKey={`outDate_${idx}`}
                          currentSort={ledgerSort}
                          onSortChange={setLedgerSort}
                          filterOptions={ledgerFilterOptions.outDates[idx]}
                          filterCounts={ledgerFilterCounts.outDates[idx]}
                          selectedValues={ledgerFilters[`outDate_${idx}`]}
                          onFilterChange={(v) => setLedgerColFilter(`outDate_${idx}`, v)}
                          align="center"
                          isDateColumn
                        />
                      </th>
                      <th className="snap-start bg-[#edf5ea] border-b border-r border-slate-300 py-1 px-1 text-center whitespace-nowrap">
                        <ColumnHeaderControl
                          label="数量"
                          sortKey={`outQty_${idx}`}
                          currentSort={ledgerSort}
                          onSortChange={setLedgerSort}
                          filterOptions={ledgerFilterOptions.outQtys[idx]}
                          filterCounts={ledgerFilterCounts.outQtys[idx]}
                          selectedValues={ledgerFilters[`outQty_${idx}`]}
                          onFilterChange={(v) => setLedgerColFilter(`outQty_${idx}`, v)}
                          align="center"
                        />
                      </th>
                    </React.Fragment>
                  ))}
                  <th className="snap-start bg-[#e2f0dd] border-b border-r border-slate-300 py-1 px-1 text-center whitespace-nowrap">
                    箱数
                  </th>
                  <th className="snap-start bg-[#e2f0dd] border-b border-slate-300 py-1 px-1 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="货物数"
                      sortKey="balanceQty"
                      currentSort={ledgerSort}
                      onSortChange={setLedgerSort}
                      filterOptions={ledgerFilterOptions.balanceQty}
                      filterCounts={ledgerFilterCounts.balanceQty}
                      selectedValues={ledgerFilters.balanceQty}
                      onFilterChange={(v) => setLedgerColFilter('balanceQty', v)}
                      align="center"
                    />
                  </th>
                </tr>
              </thead>

              <tbody>
                {ledger.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6 + ledger.inboundSlots * 2 + ledger.outboundSlots * 2 + 2}
                      className="py-14 text-center text-slate-500 text-base border-b border-slate-200"
                    >
                      当前筛选条件下没有已入库的库存记录，可点击右上角“导入更新库存表”同步仓库数据。
                    </td>
                  </tr>
                ) : (
                  ledger.rows.map((row) => (
                    <tr key={row.itemId} className="group hover:bg-slate-50">
                      <td
                        className={`sticky left-0 z-10 border-b border-r border-slate-300 py-2 px-1.5 text-center font-semibold whitespace-nowrap ${
                          row.overDeliveryQty > 0
                            ? 'bg-rose-100 text-rose-950 group-hover:bg-rose-100'
                            : 'bg-white text-slate-900 group-hover:bg-slate-50'
                        }`}
                        title={
                          row.overDeliveryQty > 0
                            ? `超送 ${row.overDeliveryQty} 件待退货 · 供应商：${row.supplierName}`
                            : `供应商：${row.supplierName} · 状态：${row.status}`
                        }
                      >
                        <div className="flex justify-center">
                          <CopyableCode value={row.modelCode} label="型号" />
                        </div>
                      </td>
                      <td className="border-b border-r border-slate-300 py-1.5 px-0.5 text-center text-slate-800 whitespace-nowrap text-[11px]">
                        {row.supplierName || '—'}
                      </td>
                      <td className="border-b border-r border-slate-300 py-1.5 px-0.5 text-center text-slate-800 whitespace-nowrap text-[11px]">
                        {row.projectCode || '—'}
                      </td>
                      <td className="border-b border-r border-slate-300 py-1.5 px-0.5 text-center text-slate-700 whitespace-nowrap text-[11px]">
                        {row.packCapacity || ''}
                      </td>
                      <td
                        className={`border-b border-r border-slate-300 py-1.5 px-0.5 text-center font-bold whitespace-nowrap text-[11px] ${
                          row.hasAnomaly
                            ? 'bg-orange-100 text-orange-950'
                            : 'text-slate-900'
                        }`}
                        title={row.hasAnomaly ? '存在超送或异常入仓记录' : `累计入库 ${row.totalInboundQty}`}
                      >
                        {row.totalInboundQty}
                      </td>
                      <td
                        className={`border-b border-r border-slate-300 py-1.5 px-1 text-center whitespace-nowrap text-[11px] ${
                          row.overDeliveryQty > 0 ? 'bg-amber-100 text-amber-950 font-semibold' : 'text-slate-800'
                        }`}
                        title={`供应商：${row.supplierName}`}
                      >
                        <CopyableCode value={row.orderNo} label="PO单号" />
                      </td>

                      {Array.from({ length: ledger.inboundSlots }).map((_, idx) => {
                        const slot = row.inbounds[idx];
                        if (!slot) {
                          return (
                            <React.Fragment key={`${row.itemId}-in-${idx}`}>
                              <td className="border-b border-r border-slate-300 py-1.5 px-0.5 bg-white" />
                              <td className="border-b border-r border-slate-300 py-1.5 px-0.5 bg-white" />
                            </React.Fragment>
                          );
                        }
                        const tip = `${slot.dateDisplay} 入仓 ${slot.qty}${slot.boxCount ? `（${slot.boxCount}箱）` : ''}${slot.note ? ` · ${slot.note}` : ''}${slot.createdByName ? ` · ${slot.createdByName}` : ''}`;
                        return (
                          <React.Fragment key={`${row.itemId}-in-${idx}`}>
                            <td
                              className="border-b border-r border-slate-200 bg-blue-50/30 py-1.5 px-0.5 text-center text-[10px] text-slate-700 whitespace-nowrap"
                              title={tip}
                            >
                              {slot.dateDisplay}
                            </td>
                            <td
                              className={`border-b border-r border-slate-200 py-1.5 px-0.5 text-center font-semibold whitespace-nowrap text-[11px] ${
                                slot.isAnomaly ? 'bg-rose-100 text-rose-900' : 'bg-blue-50/45 text-blue-900'
                              }`}
                              title={tip}
                            >
                              {slot.qty}
                            </td>
                          </React.Fragment>
                        );
                      })}

                      {Array.from({ length: ledger.outboundSlots }).map((_, idx) => {
                        const slot = row.outbounds[idx];
                        if (!slot) {
                          return (
                            <React.Fragment key={`${row.itemId}-out-${idx}`}>
                              <td className="border-b border-r border-slate-200 py-1.5 px-0.5 bg-white" />
                              <td className="border-b border-r border-slate-200 py-1.5 px-0.5 bg-white" />
                            </React.Fragment>
                          );
                        }
                        const label = slot.isSample ? '抽样装柜' : '装柜';
                        const tip = `${slot.dateDisplay} ${label} ${slot.qty}${slot.note ? ` · ${slot.note}` : ''}${slot.createdByName ? ` · ${slot.createdByName}` : ''}`;
                        return (
                          <React.Fragment key={`${row.itemId}-out-${idx}`}>
                            <td
                              className="border-b border-r border-slate-200 py-1.5 px-0.5 text-center text-[10px] text-slate-700 whitespace-nowrap"
                              title={tip}
                            >
                              {slot.dateDisplay}
                            </td>
                            <td
                              className={`border-b border-r border-slate-200 py-2 px-0.5 text-center font-bold text-slate-900 whitespace-nowrap ${
                                slot.isSample ? 'bg-amber-300/90' : 'bg-amber-200/90'
                              }`}
                              title={tip}
                            >
                              {slot.qty}
                            </td>
                          </React.Fragment>
                        );
                      })}

                      <td className="border-b border-r border-slate-300 py-2 px-1 text-center text-slate-800 whitespace-nowrap">
                        {row.balanceBoxes}
                      </td>
                      <td
                        className={`border-b border-slate-300 py-2 px-1 text-center whitespace-nowrap ${
                          row.balanceQty < 0
                            ? 'bg-rose-100 text-rose-900 font-bold'
                            : row.balanceQty > 0
                              ? 'bg-emerald-50 text-emerald-950 font-bold'
                              : 'text-slate-500'
                        }`}
                      >
                        {row.balanceQty}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              {ledger.rows.length > 0 && (
                <tfoot className="sticky bottom-0 z-20 bg-slate-800 font-bold text-white shadow-[0_-2px_6px_-1px_rgba(15,23,42,0.18)]">
                  <tr>
                    <td className="sticky left-0 z-30 bg-slate-800 border-r border-slate-600 py-2.5 px-1.5 text-center whitespace-nowrap">
                      合计
                    </td>
                    <td className="border-r border-slate-600 py-2.5 px-1 text-center" />
                    <td className="border-r border-slate-600 py-2.5 px-1 text-center" />
                    <td className="border-r border-slate-600 py-2.5 px-1 text-center" />
                    <td className="border-r border-slate-600 py-2.5 px-1 text-center text-sky-300 bg-slate-900/60">
                      {ledger.totals.totalInboundQty}
                    </td>
                    <td className="border-r border-slate-600 py-2.5 px-1.5 text-center text-[11px] text-slate-300 font-normal whitespace-nowrap">
                      共 {ledger.rows.length} 行
                    </td>

                    {Array.from({ length: ledger.inboundSlots }).map((_, idx) => (
                      <React.Fragment key={`tot-in-${idx}`}>
                        <td className="border-r border-slate-700 py-2.5 px-1 bg-slate-800" />
                        <td className="border-r border-slate-700 py-2.5 px-1 text-center text-sky-300 bg-slate-900/50">
                          {ledger.totals.inboundSlotQtys[idx] || ''}
                        </td>
                      </React.Fragment>
                    ))}
                    {Array.from({ length: ledger.outboundSlots }).map((_, idx) => (
                      <React.Fragment key={`tot-out-${idx}`}>
                        <td className="border-r border-slate-700 py-2.5 px-1 bg-slate-800" />
                        <td className="border-r border-slate-700 py-2.5 px-1 text-center text-amber-300 bg-slate-900/50">
                          {ledger.totals.outboundSlotQtys[idx] || ''}
                        </td>
                      </React.Fragment>
                    ))}

                    <td className="border-r border-slate-600 py-2.5 px-1 text-center text-emerald-200 bg-slate-900/50">
                      {ledger.totals.hasAnyBalanceBoxes ? ledger.totals.balanceBoxes : ''}
                    </td>
                    <td className="py-2.5 px-1 text-center text-emerald-300 bg-slate-900/70">
                      {ledger.totals.balanceQty}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
