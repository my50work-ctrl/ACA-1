import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Flame,
  PackageCheck,
  RotateCcw,
  X,
} from 'lucide-react';
import { StatusBlock } from './StatusBadge';
import { Modal } from './Modal';
import { CopyableCode } from './CopyableCode';
import { LabeledProgressBar } from './LabeledProgressBar';
import { ReportVersionStamp } from './ReportVersionStamp';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { PackingListBuilderModal } from './PackingListBuilderModal';
import { useData } from '../context/DataContext';
import type { ComputedOrderItem } from '../types';
import { exportUnfulfilledWorkbook } from '../utils/excelUtils';
import { getTodayDateStr } from '../utils/orderMath';
import { formatVersionLabel } from '../utils/adminSecurity';
import { formatShortMonthDay } from '../utils/reconciliationMatrix';
import { buildUnfulfilledExportSheets } from '../utils/unfulfilledExport';
import { extractPackQtyFromNote, lookupProductMasterForSku } from '../utils/productCatalog';
import { computeBoxMultipleQty, type PackingListSelectionInput } from '../utils/packingListBuilder';
import { usePersistedDraft } from '../utils/draftStorage';

interface UnfulfilledPackingDraft {
  checkedIds: string[];
  qtyByItemId: Record<string, string>;
  packOverrideByItemId: Record<string, string>;
}

const EMPTY_PACKING_DRAFT: UnfulfilledPackingDraft = {
  checkedIds: [],
  qtyByItemId: {},
  packOverrideByItemId: {},
};

interface UnfulfilledReportProps {
  supplierFilter: string;
  searchQuery: string;
}

export const UnfulfilledReport: React.FC<UnfulfilledReportProps> = ({
  supplierFilter,
  searchQuery,
}) => {
  const { data, computedItems, can, addUrgentOrders, showFeedback } = useData();
  const canDownload = can('unfulfilled', 'download');
  const canMakePackingList = can('unfulfilled', 'edit') || can('unfulfilled', 'download');
  const canEditUrgent = can('urgent', 'edit');
  const canSelectRows = canMakePackingList || canEditUrgent;

  const urgentItemIdSet = useMemo(
    () => new Set(data.urgentOrders.map((u) => u.orderItemId)),
    [data.urgentOrders]
  );

  const [projectFilter, setProjectFilter] = useState('ALL');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [viewingItem, setViewingItem] = useState<ComputedOrderItem | null>(null);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);
  const [packingModalOpen, setPackingModalOpen] = useState(false);
  const [checkedPopoverOpen, setCheckedPopoverOpen] = useState(false);

  const [packingDraft, setPackingDraft, resetPackingDraft] =
    usePersistedDraft<UnfulfilledPackingDraft>(
      'unfulfilled_packing_draft_v1',
      EMPTY_PACKING_DRAFT
    );

  const checkedIdSet = useMemo(() => new Set(packingDraft.checkedIds), [packingDraft.checkedIds]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedItems.filter((c) => {
      if (c.unfulfilledQty <= 0 || c.status === '取消尾数') return false;
      if (supplierFilter !== 'ALL' && c.item.supplierId !== supplierFilter) return false;
      if (projectFilter !== 'ALL' && c.item.projectCode !== projectFilter) return false;
      if (onlyOverdue && c.overdueDays <= 0) return false;
      if (q) {
        const hit =
          c.item.orderNo.toLowerCase().includes(q) ||
          c.item.modelCode.toLowerCase().includes(q) ||
          c.item.supplierName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [computedItems, supplierFilter, projectFilter, onlyOverdue, searchQuery]);

  const groupedByModel = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        modelCode: string;
        supplierNames: string[];
        orderQtySum: number;
        totalInSum: number;
        totalOutSum: number;
        currentStockSum: number;
        unfulfilledSum: number;
        maxOverdueDays: number;
        statuses: Set<string>;
        items: ComputedOrderItem[];
      }
    >();

    for (const c of filtered) {
      const key = `${c.item.modelCode}__${c.item.supplierId}`;
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          modelCode: c.item.modelCode,
          supplierNames: [],
          orderQtySum: 0,
          totalInSum: 0,
          totalOutSum: 0,
          currentStockSum: 0,
          unfulfilledSum: 0,
          maxOverdueDays: 0,
          statuses: new Set(),
          items: [],
        };
        map.set(key, g);
      }
      if (!g.supplierNames.includes(c.item.supplierName)) {
        g.supplierNames.push(c.item.supplierName);
      }
      g.orderQtySum += c.item.orderQty;
      g.totalInSum += c.totalIn;
      g.totalOutSum += c.totalOut;
      g.currentStockSum += c.currentStock;
      g.unfulfilledSum += c.unfulfilledQty;
      if (c.overdueDays > g.maxOverdueDays) g.maxOverdueDays = c.overdueDays;
      g.statuses.add(c.status);
      g.items.push(c);
    }

    for (const g of map.values()) {
      g.items.sort((a, b) =>
        (a.order?.plannedDeliveryDate || '9999-99-99').localeCompare(
          b.order?.plannedDeliveryDate || '9999-99-99'
        )
      );
    }

    return Array.from(map.values()).sort(
      (a, b) => b.maxOverdueDays - a.maxOverdueDays || b.unfulfilledSum - a.unfulfilledSum
    );
  }, [filtered]);

  const totals = useMemo(
    () =>
      filtered.reduce(
        (acc, c) => ({
          orderQty: acc.orderQty + c.item.orderQty,
          totalIn: acc.totalIn + c.totalIn,
          totalOut: acc.totalOut + c.totalOut,
          stock: acc.stock + c.currentStock,
          unfulfilled: acc.unfulfilled + c.unfulfilledQty,
        }),
        { orderQty: 0, totalIn: 0, totalOut: 0, stock: 0, unfulfilled: 0 }
      ),
    [filtered]
  );

  const activeSupplier = data.suppliers.find((s) => s.id === supplierFilter);

  const itemById = useMemo(
    () => new Map(computedItems.map((c) => [c.item.id, c])),
    [computedItems]
  );

  // Build inferred packQty lookup from PO item notes and stock movement notes so users never have to re-type known pack sizes
  const inferredPackByModel = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of computedItems) {
      const qty = extractPackQtyFromNote(c.item.note);
      if (qty && qty > 0) {
        const key = c.item.modelCode.trim().toUpperCase();
        if (!map.has(key)) map.set(key, qty);
      }
    }
    for (const mv of data.stockMovements) {
      const qty = extractPackQtyFromNote(mv.note);
      if (qty && qty > 0) {
        const key = mv.modelCode.trim().toUpperCase();
        if (!map.has(key)) map.set(key, qty);
      }
    }
    return map;
  }, [computedItems, data.stockMovements]);

  // Anti-leakage: switching to a specific supplier immediately drops any selections belonging to other suppliers
  useEffect(() => {
    if (supplierFilter === 'ALL') return;
    setPackingDraft((prev) => {
      const keepIds = prev.checkedIds.filter((id) => {
        const c = itemById.get(id);
        return c && c.item.supplierId === supplierFilter;
      });
      if (keepIds.length === prev.checkedIds.length) return prev;
      const keepSet = new Set(keepIds);
      const nextQty: Record<string, string> = {};
      const nextPack: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev.qtyByItemId)) {
        if (keepSet.has(k)) nextQty[k] = v;
      }
      for (const [k, v] of Object.entries(prev.packOverrideByItemId)) {
        if (keepSet.has(k)) nextPack[k] = v;
      }
      return {
        checkedIds: keepIds,
        qtyByItemId: nextQty,
        packOverrideByItemId: nextPack,
      };
    });
  }, [supplierFilter, itemById, setPackingDraft]);

  // Toggle an individual order item for packing list (leaves qty BLANK by default!)
  const toggleOrderItemCheck = (itemId: string) => {
    setPackingDraft((prev) => {
      const exists = prev.checkedIds.includes(itemId);
      if (exists) {
        const nextQty = { ...prev.qtyByItemId };
        delete nextQty[itemId];
        return {
          ...prev,
          checkedIds: prev.checkedIds.filter((id) => id !== itemId),
          qtyByItemId: nextQty,
        };
      }
      return {
        ...prev,
        checkedIds: [...prev.checkedIds, itemId],
      };
    });
  };

  // Toggle all orders under a model group
  const toggleModelGroupCheck = (groupItems: ComputedOrderItem[]) => {
    const ids = groupItems.map((c) => c.item.id);
    const allChecked = ids.length > 0 && ids.every((id) => checkedIdSet.has(id));
    setPackingDraft((prev) => {
      if (allChecked) {
        const removeSet = new Set(ids);
        const nextQty = { ...prev.qtyByItemId };
        ids.forEach((id) => delete nextQty[id]);
        return {
          ...prev,
          checkedIds: prev.checkedIds.filter((id) => !removeSet.has(id)),
          qtyByItemId: nextQty,
        };
      }
      const merged = new Set(prev.checkedIds);
      ids.forEach((id) => merged.add(id));
      return {
        ...prev,
        checkedIds: Array.from(merged),
      };
    });
  };

  const handlePackingQtyChange = (itemId: string, rawVal: string, maxUnfulfilledQty: number) => {
    if (rawVal === '') {
      setPackingDraft((prev) => ({
        ...prev,
        qtyByItemId: { ...prev.qtyByItemId, [itemId]: '' },
      }));
      return;
    }
    const parsed = Math.floor(Number(rawVal));
    if (!Number.isFinite(parsed) || parsed < 0) return;
    if (parsed > maxUnfulfilledQty) {
      showFeedback(
        'warning',
        `装箱数量不能超过未入仓欠数（上限 ${maxUnfulfilledQty}），已自动限制为 ${maxUnfulfilledQty}`
      );
      setPackingDraft((prev) => ({
        ...prev,
        qtyByItemId: { ...prev.qtyByItemId, [itemId]: String(maxUnfulfilledQty) },
      }));
      return;
    }
    setPackingDraft((prev) => ({
      ...prev,
      qtyByItemId: { ...prev.qtyByItemId, [itemId]: String(parsed) },
    }));
  };

  const handleQuickFillBoxes = (
    item: ComputedOrderItem,
    multiple: number,
    packQty: number
  ) => {
    if (!packQty || packQty <= 0) {
      showFeedback(
        'warning',
        `型号 ${item.item.modelCode} 尚未设置「套/箱」箱容，请先在输入框旁填写每箱套数或到「产品库」维护`
      );
      return;
    }
    const maxUnfulfilledQty = Math.max(0, item.unfulfilledQty);
    const { qty, capped } = computeBoxMultipleQty(multiple, packQty, maxUnfulfilledQty);
    setPackingDraft((prev) => ({
      ...prev,
      checkedIds: prev.checkedIds.includes(item.item.id)
        ? prev.checkedIds
        : [...prev.checkedIds, item.item.id],
      qtyByItemId: {
        ...prev.qtyByItemId,
        [item.item.id]: qty > 0 ? String(qty) : '',
      },
    }));
    if (capped) {
      showFeedback(
        'warning',
        `${multiple} 箱需 ${multiple * packQty} 件，已超过未入仓欠数 ${maxUnfulfilledQty}，自动按欠数上限 ${qty} 填入`
      );
    }
  };

  const validPackingSelections: PackingListSelectionInput[] = useMemo(() => {
    const list: PackingListSelectionInput[] = [];
    for (const id of packingDraft.checkedIds) {
      const c = itemById.get(id);
      if (!c) continue;
      if (supplierFilter !== 'ALL' && c.item.supplierId !== supplierFilter) continue;
      const maxUnfulfilledQty = Math.max(0, c.unfulfilledQty);
      if (maxUnfulfilledQty <= 0) continue;
      const rawQty = Math.floor(Number(packingDraft.qtyByItemId[id] || 0));
      if (!Number.isFinite(rawQty) || rawQty <= 0) continue;
      const clampedQty = Math.min(rawQty, maxUnfulfilledQty);
      const packOverride = Number(packingDraft.packOverrideByItemId[id] || 0);
      list.push({
        orderItemId: id,
        shipQty: clampedQty,
        packQtyOverride: packOverride > 0 ? packOverride : undefined,
      });
    }
    return list;
  }, [packingDraft, itemById, supplierFilter]);

  const selectedPackingProjectCount = useMemo(() => {
    const projects = new Set<string>();
    for (const sel of validPackingSelections) {
      const c = itemById.get(sel.orderItemId);
      if (c) projects.add((c.item.projectCode || '默认').toUpperCase());
    }
    return projects.size;
  }, [validPackingSelections, itemById]);

  const checkedItemsList = useMemo(() => {
    return packingDraft.checkedIds
      .map((id) => itemById.get(id))
      .filter((c): c is ComputedOrderItem => {
        if (!c) return false;
        if (supplierFilter !== 'ALL' && c.item.supplierId !== supplierFilter) return false;
        return true;
      });
  }, [packingDraft.checkedIds, itemById, supplierFilter]);

  const visibleIdSet = useMemo(
    () => new Set(filtered.map((c) => c.item.id)),
    [filtered]
  );

  const hiddenCheckedItems = useMemo(
    () => checkedItemsList.filter((c) => !visibleIdSet.has(c.item.id)),
    [checkedItemsList, visibleIdSet]
  );

  const checkedOrderCount = checkedItemsList.length;

  const handleAddCheckedToUrgent = () => {
    const validIds = checkedItemsList.map((c) => c.item.id);
    if (!validIds.length) return;
    const res = addUrgentOrders(
      validIds.map((orderItemId) => ({
        orderItemId,
        priority: '特急',
        source: 'manual_unfulfilled',
      }))
    );
    showFeedback(res.added > 0 || res.updated > 0 ? 'success' : 'warning', res.message);
  };

  const handleExport = () => {
    if (!filtered.length) return;
    const today = getTodayDateStr();
    const suppliers = Array.from(new Set(filtered.map((c) => c.item.supplierName).filter(Boolean)));
    const projects = Array.from(new Set(filtered.map((c) => c.item.projectCode).filter(Boolean)));
    const overdueCount = filtered.filter((c) => c.overdueDays > 0).length;
    const supplierLabel =
      activeSupplier?.name || (suppliers.length === 1 ? suppliers[0] : '全部供应商');
    const fileName = `未交欠货表_按型号汇总_${supplierLabel}_${today}.xlsx`;
    const sheets = buildUnfulfilledExportSheets({
      items: filtered,
      supplierLabel,
      exportDate: today,
    });

    setExportReview({
      title: '导出前审核 · 未交欠货表',
      exportType: '未交欠货表（双工作表 Excel）',
      fileName,
      supplierScope:
        suppliers.length === 1
          ? suppliers[0]
          : `共 ${suppliers.length} 家（${suppliers.slice(0, 4).join('、')}${suppliers.length > 4 ? '…' : ''}）`,
      isMultiSupplier: suppliers.length > 1,
      projectScope: projects.length ? projects.join('、') : '全部项目',
      versionLabel: formatVersionLabel(data.version),
      stats: [
        { label: '涉及型号', value: `${sheets.modelCount} 个`, tone: 'indigo' },
        { label: '未交明细行', value: `${filtered.length} 行`, tone: 'default' },
        { label: '订单合计', value: totals.orderQty, tone: 'default' },
        { label: '已入仓', value: totals.totalIn, tone: 'blue' },
        { label: '合计欠货', value: sheets.grandUnfulfilled, tone: 'amber' },
        { label: '逾期明细', value: `${overdueCount} 项`, tone: overdueCount > 0 ? 'rose' : 'emerald' },
      ],
      warnings:
        overdueCount > 0
          ? [`本次导出包含 ${overdueCount} 项已逾期未交明细，请确认交期与备注是否准确。`]
          : undefined,
      highlights: [
        '工作表 1：按型号汇总合并欠货总数，方便供应商排产。',
        '工作表 2：按型号拆开并按计划交货日期先后顺序分配到各订单。',
        onlyOverdue ? '当前已勾选「只看已逾期」，仅导出了逾期项。' : '包含当前筛选条件下的全部未交项（不含已取消尾数）。',
      ],
      confirmLabel: '确认无误并导出',
      onConfirm: () => {
        exportUnfulfilledWorkbook({
          fileName,
          summaryRows: sheets.summaryRows,
          detailRows: sheets.detailRows,
        });
        showFeedback(
          'success',
          `已导出未交欠货表（共 ${sheets.modelCount} 个型号、合计欠货 ${sheets.grandUnfulfilled} 件）：表 1 按型号合并总数，表 2 按交期先后拆订单。`
        );
      },
    });
  };

  return (
    <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] flex flex-col">
      {/* 紧凑单行冻结工具栏（勾选行时严格保持单行不换行） */}
      <div
        data-testid="unfulfilled-toolbar"
        className="md:sticky md:top-[45px] z-30 rounded-t-xl flex flex-nowrap items-center justify-between gap-2 px-3 py-1.5 bg-slate-50/95 border-b border-slate-200"
      >
        <div className="flex flex-nowrap items-center gap-1.5 shrink-0">
          <select
            aria-label="按项目筛选"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className={`h-8 px-2 text-xs sm:text-sm font-semibold border rounded-lg cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-sky-300 shrink-0 ${
              projectFilter !== 'ALL'
                ? 'bg-sky-600 border-sky-700 text-white shadow-xs'
                : 'bg-sky-50 border-sky-300 text-sky-900 hover:bg-sky-100'
            }`}
          >
            <option value="ALL" className="bg-white text-slate-900">全部项目</option>
            {data.projects.map((p) => (
              <option key={p.id} value={p.code} className="bg-white text-slate-900">
                {p.code}
              </option>
            ))}
          </select>

          <label
            className={`h-8 px-2 rounded-lg border inline-flex items-center gap-1 text-xs sm:text-sm font-semibold cursor-pointer select-none whitespace-nowrap shrink-0 transition-colors ${
              onlyOverdue
                ? 'bg-rose-600 border-rose-700 text-white shadow-xs'
                : 'bg-rose-50 border-rose-300 text-rose-900 hover:bg-rose-100'
            }`}
          >
            <input
              type="checkbox"
              checked={onlyOverdue}
              onChange={(e) => setOnlyOverdue(e.target.checked)}
              className="w-3.5 h-3.5 accent-rose-700"
            />
            只看逾期
          </label>

          <div className="hidden xl:flex items-center gap-x-2 ml-0.5 text-xs font-medium text-slate-600 shrink-0 whitespace-nowrap">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
              已装
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 inline-block" />
              在仓
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-100 border border-amber-300 inline-block" />
              欠数
            </span>
          </div>
        </div>

        <div className="flex flex-nowrap items-center gap-1.5 shrink-0">
          <div className="hidden 2xl:flex items-center shrink-0">
            <ReportVersionStamp />
          </div>
          {canSelectRows && (
            <div className="relative flex flex-nowrap items-center gap-1 shrink-0">
              {checkedOrderCount > 0 && (
                <button
                  type="button"
                  data-testid="unfulfilled-checked-popover-btn"
                  onClick={() => setCheckedPopoverOpen((v) => !v)}
                  className={`h-8 px-2 rounded-lg border text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    hiddenCheckedItems.length > 0
                      ? 'border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-950'
                      : 'border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900'
                  }`}
                  title="查看当前全部已勾选明细（含被筛选隐藏的项目）"
                >
                  <span>
                    已选{checkedOrderCount}
                    {hiddenCheckedItems.length > 0 ? `(外${hiddenCheckedItems.length})` : ''}
                  </span>
                </button>
              )}
              <button
                type="button"
                disabled={checkedOrderCount === 0}
                onClick={() => {
                  resetPackingDraft();
                  setCheckedPopoverOpen(false);
                }}
                className="h-8 px-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                title="清空已勾选的行"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>清空</span>
              </button>

              {checkedPopoverOpen && checkedOrderCount > 0 && (
                <div
                  data-testid="unfulfilled-checked-popover"
                  className="absolute right-0 top-full mt-1.5 z-40 w-[340px] max-w-[90vw] bg-white border border-slate-300 rounded-xl shadow-xl p-2.5 text-left"
                >
                  <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-slate-200">
                    <span className="text-xs font-bold text-slate-900">
                      已勾选明细（{checkedOrderCount} 项
                      {hiddenCheckedItems.length > 0
                        ? `，含当前筛选外 ${hiddenCheckedItems.length} 项`
                        : ''}
                      ）
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          resetPackingDraft();
                          setCheckedPopoverOpen(false);
                        }}
                        className="text-[11px] font-semibold text-rose-600 hover:text-rose-800 cursor-pointer"
                      >
                        清空全部
                      </button>
                      <button
                        type="button"
                        onClick={() => setCheckedPopoverOpen(false)}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label="关闭已勾选清单"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-1">
                    {checkedItemsList.map((ci) => {
                      const isHidden = !visibleIdSet.has(ci.item.id);
                      return (
                        <div
                          key={ci.item.id}
                          className={`flex items-center justify-between gap-2 px-2 py-1 rounded-md text-[11px] border ${
                            isHidden
                              ? 'bg-amber-50 border-amber-200 text-amber-950'
                              : 'bg-slate-50 border-slate-200 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-bold text-sky-800 mr-1">
                              {ci.item.projectCode}
                            </span>
                            <span className="font-mono font-semibold mr-1">
                              {ci.item.orderNo}
                            </span>
                            <span className="font-mono text-slate-900 mr-1">
                              {ci.item.modelCode}
                            </span>
                            <span className="text-slate-500">· {ci.item.supplierName}</span>
                            {isHidden && (
                              <span className="ml-1 text-[10px] font-bold text-amber-700">
                                [筛选外]
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleOrderItemCheck(ci.item.id)}
                            aria-label={`取消勾选 ${ci.item.orderNo} ${ci.item.modelCode}`}
                            className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
          {canEditUrgent && (
            <button
              type="button"
              disabled={checkedOrderCount === 0}
              onClick={handleAddCheckedToUrgent}
              title="将勾选的未交订单明细加入急货表，通知工厂优先排产"
              className="h-8 px-2.5 rounded-lg bg-rose-600 text-white text-xs sm:text-sm font-bold hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed shadow-xs inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Flame className="w-3.5 h-3.5" />
              <span>{checkedOrderCount > 0 ? `加入急货(${checkedOrderCount})` : '加入急货'}</span>
            </button>
          )}
          {canMakePackingList && (
            <button
              type="button"
              disabled={validPackingSelections.length === 0}
              onClick={() => setPackingModalOpen(true)}
              title="勾选左侧型号并填写数量后，按项目自动拆分并生成固定格式装箱单（不改动库存与订单数）"
              className="h-8 px-2.5 rounded-lg bg-indigo-600 text-white text-xs sm:text-sm font-bold hover:bg-indigo-700 shadow-xs disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>
                {validPackingSelections.length > 0
                  ? `生成装箱单(${validPackingSelections.length}单/${selectedPackingProjectCount}项)`
                  : '一键生成装箱单'}
              </span>
            </button>
          )}
          {canDownload && (
            <button
              type="button"
              disabled={!filtered.length}
              onClick={handleExport}
              title="导出 2 个工作表：第 1 表按型号合并欠货总数，第 2 表按型号拆开分配到各订单"
              className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 shadow-xs disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>导出未交表</span>
            </button>
          )}
        </div>
      </div>

      {/* 未交数表（去重精简：每项数据只出现一次） */}
      <div className="rounded-b-xl max-h-[calc(100vh-104px)] overflow-auto snap-x snap-proximity">
        <table className="w-full text-center border-collapse">
          <thead className="sticky top-0 z-20 bg-slate-100 text-slate-800 text-xs sm:text-sm font-bold shadow-[0_1px_0_0_rgb(203,213,225)]">
            <tr>
              {canSelectRows && (
                <th className="snap-start py-2.5 px-2 border-b border-slate-200 text-center whitespace-nowrap w-10">
                  勾选
                </th>
              )}
              <th className="snap-start py-2.5 px-3 border-b border-slate-200 text-center whitespace-nowrap">型号</th>
              <th className="snap-start py-2.5 px-2 border-b border-slate-200 text-center whitespace-nowrap">
                未交单数
              </th>
              <th className="snap-start py-2.5 px-3 border-b border-slate-200 min-w-[340px] text-center">
                未交订单明细（按交期先后 · 勾选可做箱单或加入急货）
              </th>
              <th className="snap-start py-2.5 px-2.5 border-b border-slate-200 text-center whitespace-nowrap">供应商</th>
              <th className="snap-start py-2.5 px-3 border-b border-slate-300 bg-slate-100/90 min-w-[210px] text-center whitespace-nowrap">
                整体进度
                <span className="ml-1.5 text-[11px] font-bold">
                  <span className="text-emerald-700">已装</span>
                  <span className="text-slate-400 mx-1">/</span>
                  <span className="text-blue-700">在仓</span>
                  <span className="text-slate-400 mx-1">/</span>
                  <span className="text-amber-700">欠数</span>
                </span>
              </th>
              <th className="snap-start py-2.5 px-2.5 border-b border-rose-200 bg-rose-50 text-rose-900 text-center whitespace-nowrap">
                最长逾期
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-sm sm:text-base">
            {groupedByModel.length === 0 ? (
              <tr>
                <td
                  colSpan={canSelectRows ? 7 : 6}
                  className="py-16 text-center text-slate-500 text-lg"
                >
                  当前筛选条件下没有未交欠数记录。
                </td>
              </tr>
            ) : (
              groupedByModel.map((group) => {
                const deliveredPct =
                  group.orderQtySum > 0
                    ? Math.round((group.totalInSum / group.orderQtySum) * 100)
                    : 0;
                const groupAllChecked =
                  group.items.length > 0 &&
                  group.items.every((c) => checkedIdSet.has(c.item.id));
                const groupSomeChecked =
                  !groupAllChecked && group.items.some((c) => checkedIdSet.has(c.item.id));
                return (
                  <tr
                    key={group.key}
                    className={`hover:bg-slate-50/70 transition-colors align-middle ${
                      groupAllChecked || groupSomeChecked ? 'bg-indigo-50/30' : ''
                    }`}
                  >
                    {canSelectRows && (
                      <td className="py-3 px-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`勾选型号 ${group.modelCode}`}
                          checked={groupAllChecked}
                          ref={(el) => {
                            if (el) el.indeterminate = groupSomeChecked;
                          }}
                          onChange={() => toggleModelGroupCheck(group.items)}
                          className="w-4 h-4 accent-indigo-600 cursor-pointer"
                        />
                      </td>
                    )}

                    <td className="py-3 px-3.5 text-center whitespace-nowrap">
                      <div className="font-bold text-slate-900 flex justify-center">
                        <CopyableCode value={group.modelCode} label="型号" />
                      </div>
                    </td>

                    <td className="py-3 px-2.5 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center justify-center min-w-[48px] px-2 py-0.5 rounded-md text-xs sm:text-sm font-semibold tabular-nums border ${
                          group.items.length > 1
                            ? 'bg-amber-50 text-amber-900 border-amber-300'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {group.items.length} 单
                      </span>
                    </td>

                    <td className="py-2.5 px-3">
                      <div className="space-y-1.5">
                        {group.items.map((c) => {
                          const isOverdue = c.overdueDays > 0;
                          const isChecked = checkedIdSet.has(c.item.id);
                          const { master } = lookupProductMasterForSku(
                            c.item.modelCode,
                            c.item.projectCode,
                            data.productSkus,
                            data.productMasters
                          );
                          const hasOverridePack = Object.prototype.hasOwnProperty.call(
                            packingDraft.packOverrideByItemId,
                            c.item.id
                          );
                          const inferredPackQty =
                            extractPackQtyFromNote(c.item.note) ||
                            inferredPackByModel.get(c.item.modelCode.trim().toUpperCase());
                          const packInputValue = hasOverridePack
                            ? packingDraft.packOverrideByItemId[c.item.id]
                            : master?.packQty && master.packQty > 0
                              ? String(master.packQty)
                              : inferredPackQty
                                ? String(inferredPackQty)
                                : '';
                          const effectivePackQty =
                            Number(packInputValue) > 0 ? Number(packInputValue) : 0;
                          const maxUnfulfilledQty = Math.max(0, c.unfulfilledQty);
                          const enteredQty = packingDraft.qtyByItemId[c.item.id] ?? '';

                          return (
                            <div
                              key={c.item.id}
                              className={`rounded-lg border transition-colors px-2.5 py-1.5 text-xs sm:text-[13px] space-y-1.5 ${
                                isChecked
                                  ? 'border-indigo-400 bg-indigo-50/70 ring-1 ring-indigo-200'
                                  : isOverdue
                                    ? 'border-rose-200 bg-rose-50/55 hover:bg-rose-50 hover:border-rose-300'
                                    : 'border-slate-200 bg-slate-50/80 hover:bg-white hover:border-blue-300'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 text-[12px]">
                                  {canSelectRows && (
                                    <input
                                      type="checkbox"
                                      aria-label={`勾选订单 ${c.item.orderNo} ${c.item.modelCode}`}
                                      checked={isChecked}
                                      onChange={() => toggleOrderItemCheck(c.item.id)}
                                      className="w-3.5 h-3.5 accent-indigo-600 cursor-pointer shrink-0"
                                    />
                                  )}
                                  {urgentItemIdSet.has(c.item.id) && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold inline-flex items-center gap-0.5 whitespace-nowrap">
                                      <Flame className="w-2.5 h-2.5" />
                                      急货
                                    </span>
                                  )}
                                  {c.item.projectCode && (
                                    <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 font-mono text-[10.5px] font-bold">
                                      {c.item.projectCode}
                                    </span>
                                  )}
                                  <span className="font-bold text-slate-900 whitespace-nowrap">
                                    <CopyableCode value={c.item.orderNo} label="订单号" />
                                  </span>
                                  <span className="text-slate-600 tabular-nums whitespace-nowrap">
                                    交期{' '}
                                    {c.order?.plannedDeliveryDate
                                      ? formatShortMonthDay(c.order.plannedDeliveryDate)
                                      : '—'}
                                  </span>
                                  {isOverdue && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10.5px] font-bold whitespace-nowrap">
                                      逾期{c.overdueDays}天
                                    </span>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => setViewingItem(c)}
                                  className="min-h-[24px] px-2 py-0.5 rounded-md border border-blue-200 bg-white text-blue-800 text-xs font-semibold hover:bg-blue-50 hover:border-blue-400 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  详情
                                </button>
                              </div>
                              <div className="flex items-center gap-2">
                                <LabeledProgressBar
                                  orderQty={c.item.orderQty}
                                  shippedQty={c.totalOut}
                                  inStockQty={c.currentStock}
                                  unfulfilledQty={c.unfulfilledQty}
                                  size="sm"
                                  className="flex-1"
                                />
                                <span className="text-[11px] font-semibold text-slate-500 tabular-nums whitespace-nowrap shrink-0 min-w-[44px] text-right">
                                  共 {c.item.orderQty}
                                </span>
                              </div>

                              {/* 勾选后显示的装箱数量填写与 1箱/2箱/5箱 快捷填入区 */}
                              {canMakePackingList && isChecked && (
                                <div className="pt-1.5 border-t border-indigo-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-bold text-indigo-900">装箱数：</span>
                                    <input
                                      type="number"
                                      min={0}
                                      max={maxUnfulfilledQty}
                                      value={enteredQty}
                                      onChange={(e) =>
                                        handlePackingQtyChange(
                                          c.item.id,
                                          e.target.value,
                                          maxUnfulfilledQty
                                        )
                                      }
                                      placeholder="留白，手填"
                                      className="w-24 h-7 px-2 rounded border border-indigo-300 bg-white font-mono text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                                    />
                                    <span className="text-[11px] text-amber-800 font-semibold tabular-nums">
                                      (上限欠数 {maxUnfulfilledQty})
                                    </span>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1">
                                    <label className="inline-flex items-center gap-1 px-1.5 h-6 rounded border border-indigo-200 bg-white focus-within:border-indigo-500 focus-within:ring-1 focus-within:ring-indigo-300">
                                      <input
                                        type="number"
                                        min={1}
                                        aria-label={`箱容 ${c.item.orderNo} ${c.item.modelCode}`}
                                        value={packInputValue}
                                        onChange={(e) =>
                                          setPackingDraft((prev) => ({
                                            ...prev,
                                            packOverrideByItemId: {
                                              ...prev.packOverrideByItemId,
                                              [c.item.id]: e.target.value,
                                            },
                                          }))
                                        }
                                        placeholder="箱容"
                                        className="w-12 h-5 bg-transparent font-mono text-[11.5px] font-bold text-indigo-900 text-center focus:outline-none"
                                      />
                                      <span className="text-[11px] text-slate-500 font-medium select-none">
                                        套/箱
                                      </span>
                                    </label>
                                    {[1, 2, 5].map((boxMul) => (
                                      <button
                                        key={boxMul}
                                        type="button"
                                        onClick={() =>
                                          handleQuickFillBoxes(c, boxMul, effectivePackQty)
                                        }
                                        className="h-6 px-2 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer transition-colors"
                                      >
                                        {boxMul}箱
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </td>

                    <td className="py-3 px-2.5 text-center text-slate-800 font-medium whitespace-nowrap">
                      {group.supplierNames.join('、')}
                    </td>

                    <td className="py-3 px-3 min-w-[220px] bg-slate-50/40">
                      <LabeledProgressBar
                        orderQty={group.orderQtySum}
                        shippedQty={group.totalOutSum}
                        inStockQty={group.currentStockSum}
                        unfulfilledQty={group.unfulfilledSum}
                        size="md"
                      />
                      <div className="mt-1 flex items-center justify-between text-[11.5px] tabular-nums text-slate-600 whitespace-nowrap">
                        <span>订单合计 <strong className="text-slate-900">{group.orderQtySum}</strong></span>
                        <span>
                          已交{' '}
                          <strong
                            className={
                              deliveredPct >= 80
                                ? 'text-emerald-700'
                                : deliveredPct > 0
                                  ? 'text-blue-700'
                                  : 'text-slate-500'
                            }
                          >
                            {deliveredPct}%
                          </strong>
                        </span>
                      </div>
                    </td>

                    <td
                      className={`py-3 px-3 tabular-nums text-center whitespace-nowrap ${
                        group.maxOverdueDays > 0 ? 'bg-rose-50/65' : ''
                      }`}
                    >
                      {group.maxOverdueDays > 0 ? (
                        <span className="text-rose-700 font-extrabold">{group.maxOverdueDays} 天</span>
                      ) : (
                        <span className="text-emerald-700 font-semibold">正常</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {filtered.length > 0 && (() => {
            const totalDeliveredPct =
              totals.orderQty > 0 ? Math.round((totals.totalIn / totals.orderQty) * 100) : 0;
            return (
              <tfoot className="sticky bottom-0 z-20 bg-slate-800 text-white text-sm font-bold shadow-[0_-2px_6px_-1px_rgba(15,23,42,0.18)]">
                <tr>
                  <td
                    className="py-2.5 px-3.5 text-center whitespace-nowrap"
                    colSpan={canSelectRows ? 5 : 4}
                  >
                    总计（{groupedByModel.length} 个型号 · {filtered.length} 单明细）
                  </td>
                  <td className="py-2 px-3 text-center">
                    <LabeledProgressBar
                      orderQty={totals.orderQty}
                      shippedQty={totals.totalOut}
                      inStockQty={totals.stock}
                      unfulfilledQty={totals.unfulfilled}
                      size="md"
                      darkBg
                    />
                    <div className="mt-1 flex items-center justify-between text-[11px] font-medium tabular-nums text-slate-300 whitespace-nowrap">
                      <span>订单合计 <strong className="text-white">{totals.orderQty}</strong></span>
                      <span>已交 <strong className="text-sky-300">{totalDeliveredPct}%</strong></span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3" />
                </tr>
              </tfoot>
            );
          })()}
        </table>
      </div>

      {/* 详情查看弹窗（分区清晰、重点突出） */}
      <Modal
        open={Boolean(viewingItem)}
        onClose={() => setViewingItem(null)}
        size="lg"
        title="未交明细详情"
        footer={
          <button
            type="button"
            onClick={() => setViewingItem(null)}
            className="min-h-[38px] px-5 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 cursor-pointer transition-colors"
          >
            关闭
          </button>
        }
      >
        {viewingItem && (() => {
          const isOverdue = viewingItem.overdueDays > 0;
          const effQty = Math.max(viewingItem.item.orderQty - viewingItem.item.cancelledQty, 1);
          const deliveredPct = Math.min(100, Math.round((viewingItem.totalIn / effQty) * 100));
          const recentMoves = [...viewingItem.movements]
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, 4);

          return (
            <div className="space-y-4">
              {/* 分区 1：产品与订单标识 + 紧急状态 */}
              <div
                className={`rounded-xl border p-4 flex flex-wrap items-start justify-between gap-3 ${
                  isOverdue
                    ? 'bg-gradient-to-r from-rose-50/80 via-white to-white border-rose-200'
                    : 'bg-slate-50/80 border-slate-200'
                }`}
              >
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xl font-extrabold text-slate-900 tracking-tight">
                      <CopyableCode value={viewingItem.item.modelCode} label="型号" />
                    </span>
                    <StatusBlock status={viewingItem.status} compact />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-900 font-semibold">
                      <span className="text-indigo-500 font-medium">订单</span>
                      <CopyableCode value={viewingItem.item.orderNo} label="订单号" />
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-800 font-medium">
                      <span className="text-slate-400">供应商</span>
                      <strong>{viewingItem.item.supplierName}</strong>
                    </span>
                    {viewingItem.item.projectCode && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-sky-900 font-semibold">
                        项目 {viewingItem.item.projectCode}
                      </span>
                    )}
                  </div>
                </div>

                <div className="shrink-0">
                  {isOverdue ? (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white shadow-xs">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span className="text-sm font-bold tabular-nums">
                        已逾期 {viewingItem.overdueDays} 天
                      </span>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span className="text-sm font-bold">交期正常</span>
                    </div>
                  )}
                </div>
              </div>

              {/* 分区 2：核心数量概览（突出“未交欠数”）+ 交货进度条 */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-500 tracking-wide">
                    交付数量概览
                  </h3>
                  <span className="text-xs text-slate-500 tabular-nums">
                    有效订单 <strong className="text-slate-800">{Math.max(0, viewingItem.item.orderQty - viewingItem.item.cancelledQty)}</strong> 件
                    {viewingItem.item.cancelledQty > 0 && (
                      <span className="ml-1.5 text-purple-700 font-semibold">
                        （已取消尾数 {viewingItem.item.cancelledQty}）
                      </span>
                    )}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2.5">
                    <div className="text-[11px] font-medium text-slate-500">订单数量</div>
                    <div className="mt-0.5 text-2xl font-extrabold text-slate-900">
                      {viewingItem.item.orderQty}
                    </div>
                  </div>
                  <div className="rounded-lg bg-blue-50/75 border border-blue-200 px-3 py-2.5">
                    <div className="text-[11px] font-medium text-blue-700">已入仓</div>
                    <div className="mt-0.5 text-2xl font-extrabold text-blue-900">
                      {viewingItem.totalIn}
                    </div>
                    <div className="text-[10.5px] text-blue-700/80 mt-0.5">
                      装 {viewingItem.totalOut} · 仓 {viewingItem.currentStock}
                    </div>
                  </div>
                  <div className="rounded-lg bg-amber-50 border-2 border-amber-400 px-3 py-2.5 shadow-[0_1px_4px_0_rgba(245,158,11,0.16)]">
                    <div className="text-[11px] font-bold text-amber-800">未交欠数</div>
                    <div className="mt-0.5 text-2xl font-extrabold text-amber-950">
                      {viewingItem.unfulfilledQty}
                    </div>
                    <div className="text-[10.5px] text-amber-800/80 mt-0.5">
                      占 {Math.max(0, 100 - deliveredPct)}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-emerald-50/60 border border-emerald-200 px-3 py-2.5">
                    <div className="text-[11px] font-medium text-emerald-700">交付进度</div>
                    <div className="mt-0.5 text-2xl font-extrabold text-emerald-900">
                      {deliveredPct}%
                    </div>
                    <div className="text-[10.5px] text-emerald-700/80 mt-0.5">
                      {viewingItem.item.cancelledQty > 0
                        ? `取消 ${viewingItem.item.cancelledQty}`
                        : '无取消尾数'}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 pt-0.5">
                  <LabeledProgressBar
                    orderQty={viewingItem.item.orderQty}
                    shippedQty={viewingItem.totalOut}
                    inStockQty={viewingItem.currentStock}
                    unfulfilledQty={viewingItem.unfulfilledQty}
                    size="md"
                  />
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium text-slate-500">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                      已装柜 {viewingItem.totalOut}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 inline-block" />
                      当前在仓 {viewingItem.currentStock}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-amber-100 border border-amber-300 inline-block" />
                      待交欠数 {viewingItem.unfulfilledQty}
                    </span>
                  </div>
                </div>
              </div>

              {/* 分区 3：关键日期时间轴 */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="text-xs font-bold text-slate-500 tracking-wide mb-3">
                  关键时间节点
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 tabular-nums">
                  <div className="flex items-center gap-2.5 rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2.5">
                    <div className="w-8 h-8 rounded-lg bg-slate-200/80 text-slate-700 flex items-center justify-center shrink-0">
                      <CalendarDays className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">下单日期</div>
                      <div className="text-sm font-bold text-slate-900">
                        {viewingItem.order?.orderDate || '—'}
                      </div>
                    </div>
                  </div>

                  <div
                    className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 ${
                      isOverdue
                        ? 'bg-rose-50/75 border-rose-200'
                        : 'bg-slate-50 border-slate-200/80'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        isOverdue
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-indigo-100 text-indigo-700'
                      }`}
                    >
                      <Clock className="w-4 h-4" />
                    </div>
                    <div>
                      <div className={`text-[11px] ${isOverdue ? 'text-rose-700 font-medium' : 'text-slate-500'}`}>
                        计划交货日期
                      </div>
                      <div className={`text-sm font-bold ${isOverdue ? 'text-rose-900' : 'text-slate-900'}`}>
                        {viewingItem.order?.plannedDeliveryDate || '—'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 rounded-lg bg-blue-50/50 border border-blue-200/80 px-3 py-2.5">
                    <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                      <PackageCheck className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-[11px] text-blue-700">最近入仓</div>
                      <div className="text-sm font-bold text-slate-900">
                        {viewingItem.lastInDate || '尚未入仓'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 分区 4：最近流水 & 备注 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="text-xs font-bold text-slate-500 mb-2">
                    最近入仓/装柜记录
                  </div>
                  {recentMoves.length === 0 ? (
                    <div className="text-sm text-slate-400">暂无仓库流水</div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5 tabular-nums">
                      {recentMoves.map((mv) => (
                        <span
                          key={mv.id}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold border ${
                            mv.type === '入仓'
                              ? 'bg-blue-50 border-blue-200 text-blue-900'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          }`}
                        >
                          <span>{mv.type}</span>
                          <span className="font-normal opacity-80">
                            {formatShortMonthDay(mv.date)}
                          </span>
                          <strong>
                            {mv.type === '入仓' ? '+' : '-'}
                            {mv.qty}
                          </strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-500 mb-2">
                    <FileText className="w-3.5 h-3.5" />
                    备注说明
                  </div>
                  <div
                    className={`text-sm leading-relaxed ${
                      viewingItem.item.note ? 'text-slate-800 font-medium' : 'text-slate-400'
                    }`}
                  >
                    {viewingItem.item.note || '暂无备注'}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </Modal>

      <PackingListBuilderModal
        open={packingModalOpen}
        onClose={() => setPackingModalOpen(false)}
        selections={validPackingSelections}
        onGenerated={() => resetPackingDraft()}
      />

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
