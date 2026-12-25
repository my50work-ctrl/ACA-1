import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarRange,
  Download,
  FileSpreadsheet,
  LayoutList,
  Pencil,
  Pin,
  RotateCcw,
  Search,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import { ColumnHeaderControl, type TableSortState } from './ColumnHeaderControl';
import { StatusBlock } from './StatusBadge';
import { ConfirmModal } from './ConfirmModal';
import { ExportSupplierModal } from './ExportSupplierModal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { CopyableCode } from './CopyableCode';
import { LabeledProgressBar } from './LabeledProgressBar';
import { ReportVersionStamp } from './ReportVersionStamp';
import { MatrixHScrollbar } from './MatrixHScrollbar';
import { MonthCalendarPicker } from './MonthCalendarPicker';
import { OrderRowActionMenu } from './OrderRowActionMenu';
import { POOriginalUploadModal } from './POOriginalUploadModal';
import { useData } from '../context/DataContext';
import type { ComputedOrderItem, StockMovement } from '../types';
import { exportRowsToExcel } from '../utils/excelUtils';
import { formatVersionLabel } from '../utils/adminSecurity';
import { getTodayDateStr } from '../utils/orderMath';
import {
  aggregateMovementsByDate,
  buildDateActivitySummary,
  buildReconciliationDateColumns,
  buildReconciliationExportRows,
  filterAndScopeMatrixItems,
  formatPeriodFilterLabel,
  formatShortMonthDay,
  matchesPeriodFilter,
  sortMatrixItemsByDateGroup,
} from '../utils/reconciliationMatrix';
import { buildFilterCounts } from '../utils/columnFilterHelpers';
import {
  computeColumnViewportLayout,
  ensureColumnVisibleOffset,
} from '../utils/columnSnap';
import {
  formatFileSize,
  getBinaryFile,
  triggerBinaryDownload,
} from '../utils/fileVault';

interface AllOrdersReportProps {
  supplierFilter: string;
  searchQuery: string;
  onEditOrder: (orderId: string) => void;
  onCancelTail: (item: ComputedOrderItem) => void;
}

type OrderViewMode = 'ledger' | 'matrix' | 'grouped';

const MovementStackCell: React.FC<{
  list: StockMovement[];
  type: '入仓' | '装柜';
  total: number;
  expanded: boolean;
  onToggleExpand: () => void;
}> = ({ list, type, total, expanded, onToggleExpand }) => {
  if (list.length === 0) {
    return <span className="text-sm text-slate-400">暂无{type}</span>;
  }
  const colorClass = type === '入仓' ? 'text-blue-800' : 'text-emerald-800';
  const badgeBg = type === '入仓' ? 'bg-blue-50 border-blue-200' : 'bg-emerald-50 border-emerald-200';
  const maxCollapsed = 3;
  const hiddenCount = list.length - maxCollapsed;
  const shownList = expanded || hiddenCount <= 0 ? list : list.slice(-maxCollapsed);

  return (
    <div className="space-y-1 min-w-[80px] flex flex-col items-center">
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={onToggleExpand}
          className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
        >
          {expanded ? '收起早期记录' : `展开全部 ${list.length} 笔`}
        </button>
      )}
      {shownList.map((mv, idx) => (
        <div
          key={mv.id}
          title={`${mv.date} ${mv.type} ${mv.qty} 个${mv.note ? ` · ${mv.note}` : ''}`}
          className={`w-full flex items-center justify-center gap-1.5 px-1.5 py-0.5 rounded border text-[11px] font-mono ${
            mv.isAnomaly ? 'bg-red-50 border-red-300 text-red-900' : badgeBg
          }`}
        >
          <span className="text-slate-600 shrink-0">
            {formatShortMonthDay(mv.date)}
            {list.length > 1 && idx === shownList.length - 1 && !expanded && hiddenCount > 0 ? ' 近' : ''}
          </span>
          <span className={`font-bold tabular-nums ${mv.isAnomaly ? 'text-red-800' : colorClass}`}>
            {type === '入仓' ? '+' : '-'}
            {mv.qty}
          </span>
        </div>
      ))}
      <div className="w-full flex items-center justify-center gap-1.5 text-[11px] pt-0.5 border-t border-slate-200 font-semibold whitespace-nowrap">
        <span className="text-slate-500">共{list.length}次</span>
        <span className={`font-mono tabular-nums ${colorClass}`}>{total}</span>
      </div>
    </div>
  );
};

export const AllOrdersReport: React.FC<AllOrdersReportProps> = ({
  supplierFilter,
  searchQuery,
  onEditOrder,
  onCancelTail,
}) => {
  const { data, computedItems, can, deleteOrder, showFeedback } = useData();
  const canEditOrders = can('orders', 'edit');
  const canDeleteOrders = can('orders', 'delete');
  const canUploadOrders = can('orders', 'upload');
  const canDownloadOrders = can('orders', 'download');
  const [viewMode, setViewMode] = useState<OrderViewMode>('ledger');
  const [outMonthFilter, setOutMonthFilter] = useState('ALL');
  const [inMonthFilter, setInMonthFilter] = useState('ALL');
  const [onlyWithMoves, setOnlyWithMoves] = useState(false);
  const [expandedMoveCells, setExpandedMoveCells] = useState<Set<string>>(new Set());
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [navSearch, setNavSearch] = useState('');
  const [groupedStatusFilter, setGroupedStatusFilter] = useState<'all' | 'unfulfilled' | 'fulfilled'>(
    'all'
  );
  const [tableSort, setTableSort] = useState<TableSortState | null>(null);
  const [colFilters, setColFilters] = useState<Record<string, string[]>>({});
  const [exportOpen, setExportOpen] = useState(false);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);
  const [confirmDeleteOrderId, setConfirmDeleteOrderId] = useState<string | null>(null);
  const [poUploadModalOpen, setPoUploadModalOpen] = useState(false);

  // 视图 2（日期矩阵）：日期聚类排序 + 固定日期 + 4 区同步滚动
  const [matrixDateMode, setMatrixDateMode] = useState<'out' | 'in'>('out');
  const [matrixPinDate, setMatrixPinDate] = useState<{ type: 'out' | 'in'; date: string } | null>(
    null
  );
  const [hoveredMatrixRowId, setHoveredMatrixRowId] = useState<string | null>(null);
  const [outColOffset, setOutColOffset] = useState(0);
  const [inColOffset, setInColOffset] = useState(0);
  const [outViewportW, setOutViewportW] = useState(0);
  const [inViewportW, setInViewportW] = useState(0);
  const leftBodyRef = useRef<HTMLDivElement | null>(null);
  const outBodyRef = useRef<HTMLDivElement | null>(null);
  const outTotalBodyRef = useRef<HTMLDivElement | null>(null);
  const inBodyRef = useRef<HTMLDivElement | null>(null);
  const inTotalBodyRef = useRef<HTMLDivElement | null>(null);
  const rightBodyRef = useRef<HTMLDivElement | null>(null);
  const outViewportRef = useRef<HTMLDivElement | null>(null);
  const inViewportRef = useRef<HTMLDivElement | null>(null);
  const outWheelAccumRef = useRef(0);
  const inWheelAccumRef = useRef(0);

  // 视图 3（按订单分组）：右侧明细表卡片筛选 + 表头筛选排序
  const [groupedCardFilter, setGroupedCardFilter] = useState<
    'all' | 'hasIn' | 'hasOut' | 'inStock' | 'unfulfilled'
  >('all');
  const [groupedSort, setGroupedSort] = useState<TableSortState | null>(null);
  const [groupedFilters, setGroupedFilters] = useState<Record<string, string[]>>({});

  const activeSupplier = data.suppliers.find((s) => s.id === supplierFilter);

  const baseFilteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedItems
      .filter((c) => {
        if (supplierFilter !== 'ALL' && c.item.supplierId !== supplierFilter) return false;
        if (onlyWithMoves && c.movements.length === 0) return false;
        if (q) {
          const hit =
            c.item.orderNo.toLowerCase().includes(q) ||
            c.item.modelCode.toLowerCase().includes(q) ||
            c.item.supplierName.toLowerCase().includes(q) ||
            (c.item.note || '').toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ordCmp = b.item.orderNo.localeCompare(a.item.orderNo, 'zh-CN');
        if (ordCmp !== 0) return ordCmp;
        const dateCmp = (b.order?.orderDate || '').localeCompare(a.order?.orderDate || '');
        if (dateCmp !== 0) return dateCmp;
        return a.item.modelCode.localeCompare(b.item.modelCode, 'zh-CN');
      });
  }, [computedItems, supplierFilter, onlyWithMoves, searchQuery]);

  const colFilterOptions = useMemo(() => {
    const uniq = (arr: string[]) => Array.from(new Set(arr)).sort((a, b) => a.localeCompare(b, 'zh-CN'));
    return {
      orderNo: uniq(baseFilteredItems.map((c) => c.item.orderNo)),
      modelCode: uniq(baseFilteredItems.map((c) => c.item.modelCode)),
      status: uniq(baseFilteredItems.map((c) => c.status)),
      projectCode: uniq(baseFilteredItems.map((c) => c.item.projectCode || '—')),
    };
  }, [baseFilteredItems]);

  const colFilterCounts = useMemo(
    () => ({
      orderNo: buildFilterCounts(baseFilteredItems.map((c) => c.item.orderNo)),
      modelCode: buildFilterCounts(baseFilteredItems.map((c) => c.item.modelCode)),
      status: buildFilterCounts(baseFilteredItems.map((c) => c.status)),
      projectCode: buildFilterCounts(baseFilteredItems.map((c) => c.item.projectCode || '—')),
    }),
    [baseFilteredItems]
  );

  const filteredItems = useMemo(() => {
    const matchCol = (key: string, val: string) => {
      const sel = colFilters[key];
      if (!sel || sel.length === 0) return true;
      return sel.includes(val);
    };
    let list = baseFilteredItems.filter((c) => {
      if (!matchCol('orderNo', c.item.orderNo)) return false;
      if (!matchCol('modelCode', c.item.modelCode)) return false;
      if (!matchCol('status', c.status)) return false;
      if (!matchCol('projectCode', c.item.projectCode || '—')) return false;
      return true;
    });
    if (tableSort) {
      const dir = tableSort.dir === 'asc' ? 1 : -1;
      list = [...list].sort((a, b) => {
        switch (tableSort.key) {
          case 'orderNo': {
            const o = a.item.orderNo.localeCompare(b.item.orderNo, 'zh-CN') * dir;
            return o !== 0 ? o : a.item.modelCode.localeCompare(b.item.modelCode, 'zh-CN');
          }
          case 'modelCode':
            return a.item.modelCode.localeCompare(b.item.modelCode, 'zh-CN') * dir;
          case 'status':
            return a.status.localeCompare(b.status, 'zh-CN') * dir;
          case 'projectCode':
            return (a.item.projectCode || '').localeCompare(b.item.projectCode || '', 'zh-CN') * dir;
          case 'orderQty':
            return (a.item.orderQty - b.item.orderQty) * dir;
          case 'totalIn':
            return (a.totalIn - b.totalIn) * dir;
          case 'totalOut':
            return (a.totalOut - b.totalOut) * dir;
          case 'currentStock':
            return (a.currentStock - b.currentStock) * dir;
          case 'unfulfilledQty':
            return (a.unfulfilledQty - b.unfulfilledQty) * dir;
          default:
            return 0;
        }
      });
    }
    return list;
  }, [baseFilteredItems, colFilters, tableSort]);

  const setColFilter = (key: string, next: string[]) => {
    setColFilters((prev) => ({ ...prev, [key]: next }));
  };

  const hasActiveMatrixMonthFilter = outMonthFilter !== 'ALL' || inMonthFilter !== 'ALL';

  const hasActiveColControls =
    Boolean(tableSort) ||
    Object.values(colFilters).some((v) => v.length > 0) ||
    (viewMode === 'matrix' && hasActiveMatrixMonthFilter);

  // 矩阵视图：多条件筛选（若选装柜月份/日期则仅留对应有装柜的行，若选入仓月份/日期则仅留对应有入仓的行）
  const matrixScopedMap = useMemo(() => {
    const scoped = filterAndScopeMatrixItems(filteredItems, { outMonthFilter, inMonthFilter });
    const map = new Map<string, { scopedTotalOut: number; scopedTotalIn: number }>();
    for (const s of scoped) {
      map.set(s.item.item.id, {
        scopedTotalOut: s.scopedTotalOut,
        scopedTotalIn: s.scopedTotalIn,
      });
    }
    return map;
  }, [filteredItems, outMonthFilter, inMonthFilter]);

  const matrixItems = useMemo(() => {
    const matched = filteredItems.filter((c) => matrixScopedMap.has(c.item.id));
    if (tableSort) {
      if (tableSort.key === 'totalOut' || tableSort.key === 'totalIn') {
        const dir = tableSort.dir === 'asc' ? 1 : -1;
        return [...matched].sort((a, b) => {
          const sa = matrixScopedMap.get(a.item.id);
          const sb = matrixScopedMap.get(b.item.id);
          const va = tableSort.key === 'totalOut' ? (sa?.scopedTotalOut ?? a.totalOut) : (sa?.scopedTotalIn ?? a.totalIn);
          const vb = tableSort.key === 'totalOut' ? (sb?.scopedTotalOut ?? b.totalOut) : (sb?.scopedTotalIn ?? b.totalIn);
          return (va - vb) * dir;
        });
      }
      return matched;
    }
    return sortMatrixItemsByDateGroup(matched, {
      mode: matrixDateMode,
      pinDate: matrixPinDate,
      outMonthFilter,
      inMonthFilter,
    });
  }, [filteredItems, matrixScopedMap, tableSort, matrixDateMode, matrixPinDate, outMonthFilter, inMonthFilter]);

  const dateCols = useMemo(
    () =>
      buildReconciliationDateColumns(matrixItems, {
        outMonthFilter,
        inMonthFilter,
      }),
    [matrixItems, outMonthFilter, inMonthFilter]
  );

  // 跨栏联动精确到日汇总：
  // - 装柜日历基于「已满足入仓筛选」的订单计算，让用户在筛选入仓时一眼看清有哪些精确装柜日
  // - 入仓日历基于「已满足装柜筛选」的订单计算，让用户在筛选装柜时一眼看清有哪些精确入仓日
  const outDateSummary = useMemo(() => {
    const scopeRows =
      inMonthFilter === 'ALL'
        ? filteredItems
        : filterAndScopeMatrixItems(filteredItems, { outMonthFilter: 'ALL', inMonthFilter }).map(
            (s) => s.item
          );
    return buildDateActivitySummary(scopeRows, '装柜');
  }, [filteredItems, inMonthFilter]);

  const inDateSummary = useMemo(() => {
    const scopeRows =
      outMonthFilter === 'ALL'
        ? filteredItems
        : filterAndScopeMatrixItems(filteredItems, { outMonthFilter, inMonthFilter: 'ALL' }).map(
            (s) => s.item
          );
    return buildDateActivitySummary(scopeRows, '入仓');
  }, [filteredItems, outMonthFilter]);

  const matrixDateTotals = useMemo(() => {
    const outMap: Record<string, number> = {};
    const inMap: Record<string, number> = {};
    for (const c of matrixItems) {
      for (const mv of c.movements) {
        if (!mv.date) continue;
        const qty = Number(mv.qty) || 0;
        if (mv.type === '装柜') {
          if (!matchesPeriodFilter(mv.date, outMonthFilter)) continue;
          outMap[mv.date] = (outMap[mv.date] || 0) + qty;
        } else if (mv.type === '入仓') {
          if (!matchesPeriodFilter(mv.date, inMonthFilter)) continue;
          inMap[mv.date] = (inMap[mv.date] || 0) + qty;
        }
      }
    }
    return { outMap, inMap };
  }, [matrixItems, outMonthFilter, inMonthFilter]);

  const matrixTotals = useMemo(
    () =>
      matrixItems.reduce(
        (acc, c) => {
          const scoped = matrixScopedMap.get(c.item.id);
          return {
            orderQty: acc.orderQty + c.item.orderQty,
            totalOut: acc.totalOut + (scoped ? scoped.scopedTotalOut : c.totalOut),
            totalIn: acc.totalIn + (scoped ? scoped.scopedTotalIn : c.totalIn),
            stock: acc.stock + c.currentStock,
            unfulfilled: acc.unfulfilled + c.unfulfilledQty,
          };
        },
        { orderQty: 0, totalOut: 0, totalIn: 0, stock: 0, unfulfilled: 0 }
      ),
    [matrixItems, matrixScopedMap]
  );

  const getPrimaryClusterDate = useCallback(
    (c: ComputedOrderItem): string => {
      if (matrixPinDate) {
        const targetType = matrixPinDate.type === 'out' ? '装柜' : '入仓';
        const hasPin = c.movements.some(
          (mv) => mv.type === targetType && mv.date === matrixPinDate.date && Number(mv.qty) > 0
        );
        if (hasPin) return `PIN:${matrixPinDate.date}`;
      }
      const primaryType = matrixDateMode === 'out' ? '装柜' : '入仓';
      const activePeriod = matrixDateMode === 'out' ? outMonthFilter : inMonthFilter;
      let earliest = '';
      for (const mv of c.movements) {
        if (mv.type !== primaryType || !mv.date) continue;
        if (!matchesPeriodFilter(mv.date, activePeriod)) continue;
        if (!earliest || mv.date < earliest) earliest = mv.date;
      }
      return earliest || 'NONE';
    },
    [matrixDateMode, matrixPinDate, outMonthFilter, inMonthFilter]
  );

  const syncVerticalFromRight = useCallback(() => {
    const el = rightBodyRef.current;
    if (!el) return;
    const top = el.scrollTop;
    if (leftBodyRef.current) leftBodyRef.current.scrollTop = top;
    if (outBodyRef.current) outBodyRef.current.scrollTop = top;
    if (outTotalBodyRef.current) outTotalBodyRef.current.scrollTop = top;
    if (inBodyRef.current) inBodyRef.current.scrollTop = top;
    if (inTotalBodyRef.current) inTotalBodyRef.current.scrollTop = top;
  }, []);

  const hasMatrixRows = viewMode === 'matrix' && matrixItems.length > 0;

  useEffect(() => {
    if (!hasMatrixRows) return;
    const outEl = outViewportRef.current;
    const inEl = inViewportRef.current;
    const updateWidths = () => {
      if (outEl) setOutViewportW(outEl.clientWidth);
      if (inEl) setInViewportW(inEl.clientWidth);
    };
    updateWidths();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidths);
      return () => window.removeEventListener('resize', updateWidths);
    }
    const ro = new ResizeObserver(updateWidths);
    if (outEl) ro.observe(outEl);
    if (inEl) ro.observe(inEl);
    return () => ro.disconnect();
  }, [hasMatrixRows]);

  const outLayout = useMemo(
    () =>
      computeColumnViewportLayout({
        viewportWidth: outViewportW,
        totalCols: dateCols.outDates.length,
        minColWidth: 58,
        desiredOffset: outColOffset,
      }),
    [outViewportW, dateCols.outDates.length, outColOffset]
  );

  const inLayout = useMemo(
    () =>
      computeColumnViewportLayout({
        viewportWidth: inViewportW,
        totalCols: dateCols.inDates.length,
        minColWidth: 58,
        desiredOffset: inColOffset,
      }),
    [inViewportW, dateCols.inDates.length, inColOffset]
  );

  const visibleOutDates = useMemo(
    () => dateCols.outDates.slice(outLayout.offset, outLayout.endIndex),
    [dateCols.outDates, outLayout.offset, outLayout.endIndex]
  );

  const visibleInDates = useMemo(
    () => dateCols.inDates.slice(inLayout.offset, inLayout.endIndex),
    [dateCols.inDates, inLayout.offset, inLayout.endIndex]
  );

  useEffect(() => {
    if (!matrixPinDate) return;
    if (matrixPinDate.type === 'out') {
      const idx = dateCols.outDates.indexOf(matrixPinDate.date);
      if (idx >= 0) {
        setOutColOffset((prev) =>
          ensureColumnVisibleOffset({
            targetIndex: idx,
            currentOffset: prev,
            visibleCount: outLayout.visibleCount,
            maxOffset: outLayout.maxOffset,
          })
        );
      }
    } else {
      const idx = dateCols.inDates.indexOf(matrixPinDate.date);
      if (idx >= 0) {
        setInColOffset((prev) =>
          ensureColumnVisibleOffset({
            targetIndex: idx,
            currentOffset: prev,
            visibleCount: inLayout.visibleCount,
            maxOffset: inLayout.maxOffset,
          })
        );
      }
    }
  }, [matrixPinDate, dateCols.outDates, dateCols.inDates, outLayout.visibleCount, outLayout.maxOffset, inLayout.visibleCount, inLayout.maxOffset]);

  const handleMatrixWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      const rightEl = rightBodyRef.current;
      if (!rightEl) return;
      if (!e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX) && e.deltaY !== 0) {
        rightEl.scrollTop += e.deltaY;
        syncVerticalFromRight();
      }
    },
    [syncVerticalFromRight]
  );

  const makePaneWheelHandler = useCallback(
    (
      pane: 'out' | 'in',
      maxOffset: number,
      setOffset: React.Dispatch<React.SetStateAction<number>>
    ) =>
      (e: React.WheelEvent<HTMLDivElement>) => {
        const horizDelta = e.shiftKey && Math.abs(e.deltaY) > 0 ? e.deltaY : e.deltaX;
        if (Math.abs(horizDelta) > (e.shiftKey ? 0 : Math.abs(e.deltaY)) && maxOffset > 0) {
          e.preventDefault();
          const accumRef = pane === 'out' ? outWheelAccumRef : inWheelAccumRef;
          accumRef.current += horizDelta;
          const threshold = 48;
          if (Math.abs(accumRef.current) >= threshold) {
            const steps = Math.trunc(accumRef.current / threshold);
            accumRef.current -= steps * threshold;
            setOffset((prev) => Math.max(0, Math.min(maxOffset, prev + steps)));
          }
          return;
        }
        handleMatrixWheel(e);
      },
    [handleMatrixWheel]
  );

  const handleOutPaneWheel = useMemo(
    () => makePaneWheelHandler('out', outLayout.maxOffset, setOutColOffset),
    [makePaneWheelHandler, outLayout.maxOffset]
  );

  const handleInPaneWheel = useMemo(
    () => makePaneWheelHandler('in', inLayout.maxOffset, setInColOffset),
    [makePaneWheelHandler, inLayout.maxOffset]
  );

  const totals = useMemo(
    () =>
      filteredItems.reduce(
        (acc, c) => ({
          orderQty: acc.orderQty + c.item.orderQty,
          totalIn: acc.totalIn + c.totalIn,
          totalOut: acc.totalOut + c.totalOut,
          stock: acc.stock + c.currentStock,
          unfulfilled: acc.unfulfilled + c.unfulfilledQty,
        }),
        { orderQty: 0, totalIn: 0, totalOut: 0, stock: 0, unfulfilled: 0 }
      ),
    [filteredItems]
  );

  const groupedOrders = useMemo(() => {
    const archiveByOrderId = new Map(data.poArchives.map((a) => [a.orderId, a]));
    const map = new Map<
      string,
      {
        orderId: string;
        orderNo: string;
        supplierName: string;
        orderDate: string;
        plannedDeliveryDate: string;
        projectCode: string;
        totalOrderQty: number;
        totalIn: number;
        totalOut: number;
        totalUnfulfilled: number;
        totalStock: number;
        hasMovement: boolean;
        hasAnomaly: boolean;
        sourceFileId?: string;
        sourceFileName?: string;
        sourceFileSize?: number;
        items: ComputedOrderItem[];
      }
    >();

    for (const c of filteredItems) {
      let g = map.get(c.item.orderId);
      if (!g) {
        const archive = archiveByOrderId.get(c.item.orderId);
        g = {
          orderId: c.item.orderId,
          orderNo: c.item.orderNo,
          supplierName: c.item.supplierName,
          orderDate: c.order?.orderDate || '',
          plannedDeliveryDate: c.order?.plannedDeliveryDate || '',
          projectCode: c.item.projectCode,
          totalOrderQty: 0,
          totalIn: 0,
          totalOut: 0,
          totalUnfulfilled: 0,
          totalStock: 0,
          hasMovement: false,
          hasAnomaly: false,
          sourceFileId: archive?.fileId || c.order?.sourceFileId,
          sourceFileName: archive?.fileName || c.order?.sourceFileName,
          sourceFileSize: archive?.fileSize,
          items: [],
        };
        map.set(c.item.orderId, g);
      }
      g.totalOrderQty += c.item.orderQty;
      g.totalIn += c.totalIn;
      g.totalOut += c.totalOut;
      g.totalUnfulfilled += c.unfulfilledQty;
      g.totalStock += c.currentStock;
      if (c.movements.length > 0) g.hasMovement = true;
      if (c.hasAnomaly) g.hasAnomaly = true;
      g.items.push(c);
    }

    return Array.from(map.values()).sort((a, b) => b.orderDate.localeCompare(a.orderDate));
  }, [filteredItems, data.poArchives]);

  const groupedOrderStatusCounts = useMemo(() => {
    let unfulfilled = 0;
    let fulfilled = 0;
    for (const g of groupedOrders) {
      if (g.totalUnfulfilled > 0) unfulfilled += 1;
      else fulfilled += 1;
    }
    return { all: groupedOrders.length, unfulfilled, fulfilled };
  }, [groupedOrders]);

  const visibleNavOrders = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    return groupedOrders.filter((g) => {
      if (groupedStatusFilter === 'unfulfilled' && g.totalUnfulfilled <= 0) return false;
      if (groupedStatusFilter === 'fulfilled' && g.totalUnfulfilled > 0) return false;
      if (!q) return true;
      return (
        g.orderNo.toLowerCase().includes(q) ||
        g.supplierName.toLowerCase().includes(q) ||
        (g.projectCode || '').toLowerCase().includes(q)
      );
    });
  }, [groupedOrders, groupedStatusFilter, navSearch]);

  const activeOrderGroup = useMemo(() => {
    if (!visibleNavOrders.length) return null;
    return visibleNavOrders.find((g) => g.orderId === selectedOrderId) || visibleNavOrders[0];
  }, [visibleNavOrders, selectedOrderId]);

  const groupedCardCounts = useMemo(() => {
    const list = activeOrderGroup?.items || [];
    return {
      all: list.length,
      hasIn: list.filter((c) => c.totalIn > 0).length,
      hasOut: list.filter((c) => c.totalOut > 0).length,
      inStock: list.filter((c) => c.currentStock > 0).length,
      unfulfilled: list.filter((c) => c.unfulfilledQty > 0).length,
    };
  }, [activeOrderGroup]);

  const groupedColFilterOptions = useMemo(() => {
    const list = activeOrderGroup?.items || [];
    const uniq = (arr: string[]) => Array.from(new Set(arr)).sort((a, b) => a.localeCompare(b, 'zh-CN'));
    return {
      modelCode: uniq(list.map((c) => c.item.modelCode)),
      projectCode: uniq(list.map((c) => c.item.projectCode || '—')),
      status: uniq(list.map((c) => c.status)),
    };
  }, [activeOrderGroup]);

  const groupedColFilterCounts = useMemo(() => {
    const list = activeOrderGroup?.items || [];
    return {
      modelCode: buildFilterCounts(list.map((c) => c.item.modelCode)),
      projectCode: buildFilterCounts(list.map((c) => c.item.projectCode || '—')),
      status: buildFilterCounts(list.map((c) => c.status)),
    };
  }, [activeOrderGroup]);

  const groupedDetailItems = useMemo(() => {
    const base = activeOrderGroup?.items || [];
    const matchCol = (key: string, val: string) => {
      const sel = groupedFilters[key];
      if (!sel || sel.length === 0) return true;
      return sel.includes(val);
    };
    let list = base.filter((c) => {
      if (groupedCardFilter === 'hasIn' && c.totalIn <= 0) return false;
      if (groupedCardFilter === 'hasOut' && c.totalOut <= 0) return false;
      if (groupedCardFilter === 'inStock' && c.currentStock <= 0) return false;
      if (groupedCardFilter === 'unfulfilled' && c.unfulfilledQty <= 0) return false;
      if (!matchCol('modelCode', c.item.modelCode)) return false;
      if (!matchCol('projectCode', c.item.projectCode || '—')) return false;
      if (!matchCol('status', c.status)) return false;
      return true;
    });
    if (groupedSort) {
      const dir = groupedSort.dir === 'asc' ? 1 : -1;
      list = [...list].sort((a, b) => {
        switch (groupedSort.key) {
          case 'modelCode':
            return a.item.modelCode.localeCompare(b.item.modelCode, 'zh-CN') * dir;
          case 'projectCode':
            return (a.item.projectCode || '').localeCompare(b.item.projectCode || '', 'zh-CN') * dir;
          case 'orderQty':
            return (a.item.orderQty - b.item.orderQty) * dir;
          case 'totalIn':
            return (a.totalIn - b.totalIn) * dir;
          case 'totalOut':
            return (a.totalOut - b.totalOut) * dir;
          case 'currentStock':
            return (a.currentStock - b.currentStock) * dir;
          case 'unfulfilledQty':
            return (a.unfulfilledQty - b.unfulfilledQty) * dir;
          case 'status':
            return a.status.localeCompare(b.status, 'zh-CN') * dir;
          default:
            return 0;
        }
      });
    }
    return list;
  }, [activeOrderGroup, groupedCardFilter, groupedFilters, groupedSort]);

  const hasActiveGroupedControls =
    groupedCardFilter !== 'all' ||
    Boolean(groupedSort) ||
    Object.values(groupedFilters).some((v) => v.length > 0);

  const toggleMoveCell = (key: string) => {
    setExpandedMoveCells((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteOrderId) return;
    const res = await deleteOrder(confirmDeleteOrderId, { cascade: true });
    setConfirmDeleteOrderId(null);
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  const handleExportMatrix = () => {
    const exportSourceItems = viewMode === 'matrix' ? matrixItems : filteredItems;
    if (!exportSourceItems.length) return;
    const activeFilters =
      viewMode === 'matrix' ? { outMonthFilter, inMonthFilter } : { outMonthFilter: 'ALL', inMonthFilter: 'ALL' };
    const exportTotals = viewMode === 'matrix' ? matrixTotals : totals;
    const uniqueSuppliers = Array.from(new Set(exportSourceItems.map((c) => c.item.supplierName))).filter(Boolean);
    const uniqueOrders = new Set(exportSourceItems.map((c) => c.item.orderNo));
    const uniqueProjects = Array.from(new Set(exportSourceItems.map((c) => c.item.projectCode))).filter(Boolean);
    const isMultiSupplier = uniqueSuppliers.length > 1;
    const fileName = `总订单对账表_${activeSupplier?.name || '全部'}_${getTodayDateStr()}.xlsx`;

    const warnings: string[] = [];
    if (viewMode === 'matrix' && outMonthFilter !== 'ALL') {
      warnings.push(
        `已筛选「装柜日期 = ${formatPeriodFilterLabel(outMonthFilter)}」，仅导出该范围有装柜的订单及对应装柜日期列。`
      );
    }
    if (viewMode === 'matrix' && inMonthFilter !== 'ALL') {
      warnings.push(
        `已筛选「入仓日期 = ${formatPeriodFilterLabel(inMonthFilter)}」，仅导出该范围有入仓的订单及对应入仓日期列。`
      );
    }
    if (hasActiveColControls || onlyWithMoves) {
      warnings.push('当前已启用筛选条件，仅导出筛选后的订单行，并非系统全量数据。');
    }

    const exportDateCols = buildReconciliationDateColumns(exportSourceItems, activeFilters);

    setExportReview({
      title: '导出前内容审核 · 总订单对账表',
      exportType: 'Excel (.xlsx) 总订单对账矩阵',
      fileName,
      supplierScope: isMultiSupplier
        ? `${uniqueSuppliers.join('、')}（共 ${uniqueSuppliers.length} 家）`
        : uniqueSuppliers[0] || activeSupplier?.name || '全部',
      isMultiSupplier,
      projectScope: uniqueProjects.length > 0 ? uniqueProjects.join('、') : '全部',
      versionLabel: formatVersionLabel(data.version),
      stats: [
        { label: '包含采购单', value: `${uniqueOrders.size} 张` },
        { label: '型号明细行', value: `${exportSourceItems.length} 行` },
        { label: '装柜日期列', value: `${exportDateCols.outDates.length} 列` },
        { label: '入仓日期列', value: `${exportDateCols.inDates.length} 列` },
        { label: '采购总数', value: exportTotals.orderQty, tone: 'default' },
        { label: '已装柜 / 入仓', value: `${exportTotals.totalOut} / ${exportTotals.totalIn}`, tone: 'blue' },
        { label: '在仓数', value: exportTotals.stock, tone: 'emerald' },
        { label: '未交欠数', value: exportTotals.unfulfilled, tone: exportTotals.unfulfilled > 0 ? 'amber' : 'default' },
      ],
      highlights: [
        '导出内容包含：下单日期、采购单号、供应商、产品状态、项目、产品编号、采购总数、取消尾数、装柜/入仓按日明细、在仓数、最新欠数与备注。',
        '仅生成有真实流水的日期列，不包含空白废列。',
      ],
      warnings,
      confirmLabel: '确认内容无误并导出',
      onConfirm: () => {
        const rows = buildReconciliationExportRows(exportSourceItems, activeFilters);
        exportRowsToExcel({
          fileName,
          sheetName: '总订单对账表',
          rows,
        });
        showFeedback('success', '已导出带入仓/装柜日期明细的总订单对账 Excel。');
      },
    });
  };

  const handleRequestDownloadOrderSource = (group: (typeof groupedOrders)[number]) => {
    if (!group.sourceFileId) {
      showFeedback('error', `订单 ${group.orderNo} 尚未关联原始采购单 Excel 文件。`);
      return;
    }
    const fileId = group.sourceFileId;
    const fileName = group.sourceFileName || `${group.orderNo}.xlsx`;
    setExportReview({
      title: '下载原始采购订单 Excel 前核对',
      exportType: '采购订单原始归档文件',
      fileName,
      supplierScope: group.supplierName,
      projectScope: group.projectCode || undefined,
      stats: [
        { label: '采购单号', value: group.orderNo, tone: 'blue' },
        { label: '供应商', value: group.supplierName, tone: 'default' },
        { label: '项目', value: group.projectCode || '—', tone: 'default' },
        { label: '下单日期', value: group.orderDate || '—', tone: 'default' },
        { label: '型号行数', value: `${group.items.length} 行`, tone: 'emerald' },
        { label: '采购总数', value: group.totalOrderQty, tone: 'default' },
      ],
      highlights: [
        '此文件为导入该订单时自动归档的完整原始 Excel 采购订单，保留原表样式、条款与单价信息。',
        group.sourceFileSize
          ? `文件大小：${formatFileSize(group.sourceFileSize)}。`
          : '支持直接归档保存与供应商对账留底。',
      ],
      warnings: [
        `请核对供应商是否为「${group.supplierName}」，防止误将其他供应商的原始采购单发错。`,
      ],
      confirmLabel: '确认无误并下载原文件',
      onConfirm: () => {
        void (async () => {
          const stored = await getBinaryFile(fileId);
          if (!stored) {
            showFeedback(
              'error',
              `未在本地文件库中找到「${fileName}」，请重新上传原始采购单归档。`
            );
            return;
          }
          triggerBinaryDownload(stored.data, stored.fileName || fileName, stored.mimeType);
          showFeedback('success', `已下载原始采购订单：${stored.fileName || fileName}`);
        })();
      },
    });
  };

  return (
    <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] flex flex-col">
      {/* 紧凑冻结单行工具栏（视图切换 + 筛选 + 版本时间 + 导入导出合一） */}
      <div className="md:sticky md:top-[45px] z-30 rounded-t-xl flex flex-wrap xl:flex-nowrap items-center justify-between gap-1.5 px-2.5 py-1.5 bg-slate-50/95 border-b border-slate-200/90 overflow-x-auto">
        <div className="flex items-center gap-1 min-w-0 shrink-0">
          <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200 gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('ledger')}
              className={`h-6 px-2 rounded-md text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-all ${
                viewMode === 'ledger'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-blue-800 hover:bg-blue-50'
              }`}
            >
              <CalendarRange className="w-3.5 h-3.5 shrink-0" />
              对账总表
            </button>
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`h-6 px-2 rounded-md text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-all ${
                viewMode === 'matrix'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-indigo-800 hover:bg-indigo-50'
              }`}
            >
              <Table2 className="w-3.5 h-3.5 shrink-0" />
              日期矩阵
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grouped')}
              className={`h-6 px-2 rounded-md text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-all ${
                viewMode === 'grouped'
                  ? 'bg-teal-600 text-white shadow-xs'
                  : 'text-teal-800 hover:bg-teal-50'
              }`}
            >
              <LayoutList className="w-3.5 h-3.5 shrink-0" />
              按订单分组
            </button>
          </div>

          <label
            className={`h-7 px-2 rounded-lg border inline-flex items-center gap-1 text-xs font-semibold cursor-pointer select-none whitespace-nowrap shrink-0 transition-colors ${
              onlyWithMoves
                ? 'bg-emerald-600 border-emerald-700 text-white shadow-xs'
                : 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100'
            }`}
          >
            <input
              type="checkbox"
              checked={onlyWithMoves}
              onChange={(e) => setOnlyWithMoves(e.target.checked)}
              className="w-3.5 h-3.5 accent-emerald-700"
            />
            有流水
          </label>

          {hasActiveColControls && (
            <button
              type="button"
              onClick={() => {
                setTableSort(null);
                setColFilters({});
                if (viewMode === 'matrix') {
                  setOutMonthFilter('ALL');
                  setInMonthFilter('ALL');
                  setMatrixPinDate(null);
                  setOutColOffset(0);
                  setInColOffset(0);
                }
              }}
              className="h-7 px-2 rounded-lg border border-blue-300 bg-blue-50 text-blue-900 text-xs font-medium hover:bg-blue-100 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              清除
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 justify-end">
          <ReportVersionStamp compact />
          {viewMode === 'ledger' && (
            <div className="hidden 2xl:flex items-center gap-x-2 mr-1 text-xs text-slate-500 shrink-0">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                已装
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 inline-block" />
                在仓
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-slate-200 border border-slate-300 inline-block" />
                欠数
              </span>
            </div>
          )}
          <button
            type="button"
            disabled={!filteredItems.length}
            onClick={handleExportMatrix}
            className="h-7 px-2 rounded-lg border border-blue-700 bg-blue-50 text-blue-900 text-xs font-semibold hover:bg-blue-100 disabled:opacity-50 inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            导出对账表
          </button>
          <button
            type="button"
            disabled={!filteredItems.length}
            onClick={() => setExportOpen(true)}
            className="h-7 px-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            导出给供应商
          </button>
        </div>
      </div>

      {/* 视图 1：对账总表（采购单号独立列 + 优先同单排列 + 紧凑间距 + 进度条内显示数字） */}
      {viewMode === 'ledger' && (
        <div className="rounded-b-xl overflow-hidden">
          <div className="max-h-[calc(100vh-104px)] overflow-auto snap-x snap-proximity scroll-pl-[140px]">
            <table className="w-full text-center border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 text-xs font-semibold shadow-[0_1px_0_0_rgb(203,213,225)]">
                <tr>
                  <th className="sticky left-0 z-30 bg-slate-100 align-top pt-2 pb-1.5 px-2 w-[142px] border-b border-slate-200 text-center whitespace-nowrap shadow-[1px_0_0_0_rgb(226,232,240)]">
                    <ColumnHeaderControl
                      label="采购单号"
                      sortKey="orderNo"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      filterOptions={colFilterOptions.orderNo}
                      filterCounts={colFilterCounts.orderNo}
                      selectedValues={colFilters.orderNo}
                      onFilterChange={(v) => setColFilter('orderNo', v)}
                      align="center"
                    />
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1.5 w-[126px] border-b border-slate-200 bg-slate-100 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="产品型号"
                      sortKey="modelCode"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      filterOptions={colFilterOptions.modelCode}
                      filterCounts={colFilterCounts.modelCode}
                      selectedValues={colFilters.modelCode}
                      onFilterChange={(v) => setColFilter('modelCode', v)}
                      align="center"
                    />
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1 w-[86px] border-b border-slate-200 bg-slate-100 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="状态"
                      sortKey="status"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      filterOptions={colFilterOptions.status}
                      filterCounts={colFilterCounts.status}
                      selectedValues={colFilters.status}
                      onFilterChange={(v) => setColFilter('status', v)}
                      align="center"
                    />
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1 w-[56px] border-b border-slate-200 bg-slate-100 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="项目"
                      sortKey="projectCode"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      filterOptions={colFilterOptions.projectCode}
                      filterCounts={colFilterCounts.projectCode}
                      selectedValues={colFilters.projectCode}
                      onFilterChange={(v) => setColFilter('projectCode', v)}
                      align="center"
                    />
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1 w-[62px] border-b border-slate-200 bg-slate-100 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="采购数"
                      sortKey="orderQty"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      align="center"
                    />
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1.5 border-b border-slate-200 bg-slate-100 min-w-[122px] text-center whitespace-nowrap">
                    <span className="inline-block text-xs font-semibold leading-tight">交货进度</span>
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1 border-b border-slate-200 min-w-[92px] text-blue-900 bg-blue-50 text-center whitespace-nowrap">
                    <span className="inline-block text-xs font-semibold leading-tight">入仓明细</span>
                    <span className="block text-[10px] font-normal text-blue-700 leading-tight mt-0.5">日期·数量</span>
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1 border-b border-slate-200 min-w-[92px] text-emerald-900 bg-emerald-50 text-center whitespace-nowrap">
                    <span className="inline-block text-xs font-semibold leading-tight">装柜明细</span>
                    <span className="block text-[10px] font-normal text-emerald-700 leading-tight mt-0.5">日期·数量</span>
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1 w-[56px] border-b border-slate-200 bg-emerald-50/90 text-emerald-950 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="在仓"
                      sortKey="currentStock"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      align="center"
                    />
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1 w-[64px] border-b border-slate-200 bg-amber-50/90 text-amber-950 text-center whitespace-nowrap">
                    <ColumnHeaderControl
                      label="欠数"
                      sortKey="unfulfilledQty"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      align="center"
                    />
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1 border-b border-slate-200 bg-slate-100 max-w-[82px] text-center whitespace-nowrap">
                    <span className="inline-block text-xs font-semibold leading-tight">备注</span>
                  </th>
                  <th className="snap-start align-top pt-2 pb-1.5 px-1 w-[54px] border-b border-slate-200 bg-slate-100 text-center whitespace-nowrap">
                    <span className="inline-block text-xs font-semibold leading-tight">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody className="text-xs sm:text-[13px]">
                {filteredItems.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="py-16 text-center text-slate-500 text-lg">
                      当前筛选条件下没有订单记录。
                    </td>
                  </tr>
                ) : (
                  filteredItems.map((c, idx) => {
                    const { inList, outList } = aggregateMovementsByDate(c.movements);
                    const isCancelled = c.status === '取消尾数';
                    const prevOrderNo = idx > 0 ? filteredItems[idx - 1].item.orderNo : null;
                    const isNewOrderGroup = prevOrderNo !== null && prevOrderNo !== c.item.orderNo;
                    return (
                      <tr
                        key={c.item.id}
                        className={`group hover:bg-slate-50 align-top ${
                          isNewOrderGroup
                            ? 'border-t-2 border-slate-300'
                            : idx > 0
                              ? 'border-t border-slate-200/80'
                              : ''
                        }`}
                      >
                        <td className="sticky left-0 z-10 bg-white group-hover:bg-slate-50 py-2 px-2 w-[142px] text-center shadow-[1px_0_0_0_rgb(226,232,240)] whitespace-nowrap">
                          <div className="font-mono font-bold text-indigo-950 text-xs flex justify-center">
                            <CopyableCode value={c.item.orderNo} label="采购单号" />
                          </div>
                          <div className="text-[10.5px] text-slate-500 mt-0.5 tabular-nums text-center">
                            {c.item.supplierName} · {c.order?.orderDate ? formatShortMonthDay(c.order.orderDate) : '—'}
                          </div>
                        </td>
                        <td className="snap-start py-2 px-1.5 w-[126px] text-center whitespace-nowrap">
                          <div className="font-mono font-bold text-slate-900 text-xs flex justify-center">
                            <CopyableCode value={c.item.modelCode} label="型号" />
                          </div>
                        </td>
                        <td className="snap-start py-2 px-1 w-[86px] text-center whitespace-nowrap">
                          <div className="inline-flex justify-center">
                            <StatusBlock
                              status={c.status}
                              overDeliveryQty={c.overDeliveryQty}
                              currentStock={c.currentStock}
                              compact
                            />
                          </div>
                        </td>
                        <td className="snap-start py-2 px-1 w-[56px] text-center font-mono text-slate-800 whitespace-nowrap text-xs">
                          {c.item.projectCode || '—'}
                        </td>
                        <td className="snap-start py-2 px-1 w-[62px] font-mono tabular-nums text-center whitespace-nowrap text-xs">
                          <div className="font-bold text-slate-900">{c.item.orderQty}</div>
                          {c.item.cancelledQty > 0 && (
                            <div className="text-[10.5px] text-purple-800">取消{c.item.cancelledQty}</div>
                          )}
                        </td>
                        <td className="snap-start py-2 px-1.5 min-w-[122px] text-center">
                          <LabeledProgressBar
                            orderQty={c.item.orderQty}
                            shippedQty={c.totalOut}
                            inStockQty={c.currentStock}
                            unfulfilledQty={c.unfulfilledQty}
                            size="sm"
                          />
                          <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[10.5px] font-mono text-slate-600">
                            <span>交期 {c.order?.plannedDeliveryDate ? formatShortMonthDay(c.order.plannedDeliveryDate) : '—'}</span>
                            {c.overdueDays > 0 && (
                              <span className="text-red-700 font-bold">逾期{c.overdueDays}天</span>
                            )}
                            {c.overDeliveryQty > 0 && (
                              <span className="text-red-700 font-bold">超+{c.overDeliveryQty}</span>
                            )}
                          </div>
                        </td>
                        <td className="snap-start py-2 px-1 bg-blue-50/25 text-center">
                          <MovementStackCell
                            list={inList}
                            type="入仓"
                            total={c.totalIn}
                            expanded={expandedMoveCells.has(`${c.item.id}:in`)}
                            onToggleExpand={() => toggleMoveCell(`${c.item.id}:in`)}
                          />
                        </td>
                        <td className="snap-start py-2 px-1 bg-emerald-50/25 text-center">
                          <MovementStackCell
                            list={outList}
                            type="装柜"
                            total={c.totalOut}
                            expanded={expandedMoveCells.has(`${c.item.id}:out`)}
                            onToggleExpand={() => toggleMoveCell(`${c.item.id}:out`)}
                          />
                        </td>
                        <td className="snap-start py-2 px-1 w-[56px] bg-emerald-50/40 font-mono tabular-nums text-center font-bold text-emerald-800 whitespace-nowrap">
                          {c.currentStock}
                        </td>
                        <td
                          className={`snap-start py-2 px-1 w-[64px] font-mono tabular-nums text-center whitespace-nowrap ${
                            isCancelled
                              ? 'bg-violet-50/80 text-violet-900'
                              : c.unfulfilledQty > 0
                                ? 'bg-amber-50/60 text-amber-900 font-bold'
                                : 'text-slate-500'
                          }`}
                        >
                          {isCancelled ? (
                            <span className="inline-block px-1 py-0.5 rounded bg-violet-600 text-white text-[10px] font-sans font-semibold">
                              取消尾数
                            </span>
                          ) : (
                            c.unfulfilledQty
                          )}
                        </td>
                        <td className="snap-start py-2 px-1 text-[11px] text-slate-600 max-w-[82px] text-center break-words">
                          {c.item.note || '—'}
                        </td>
                        <td className="snap-start py-2 px-1 w-[54px] text-center whitespace-nowrap">
                          <div className="inline-flex items-center justify-center">
                            <OrderRowActionMenu
                              orderNo={c.item.orderNo}
                              modelCode={c.item.modelCode}
                              canCancelTail={canEditOrders && c.unfulfilledQty > 0}
                              canDeleteOrder={canDeleteOrders}
                              onCancelTail={() => onCancelTail(c)}
                              onDeleteOrder={() => setConfirmDeleteOrderId(c.item.orderId)}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {filteredItems.length > 0 && (
                <tfoot className="sticky bottom-0 z-20 bg-slate-800 text-white text-xs font-bold shadow-[0_-2px_6px_-1px_rgba(15,23,42,0.18)]">
                  <tr>
                    <td className="sticky left-0 z-30 bg-slate-800 py-2 px-2 text-center shadow-[1px_0_0_0_rgba(71,85,105,0.7)] whitespace-nowrap">
                      合计（{filteredItems.length} 行）
                    </td>
                    <td className="py-2 px-1" colSpan={3} />
                    <td className="py-2 px-1 font-mono tabular-nums text-center text-slate-100">{totals.orderQty}</td>
                    <td className="py-2 px-1.5 text-center">
                      <LabeledProgressBar
                        orderQty={totals.orderQty}
                        shippedQty={totals.totalOut}
                        inStockQty={totals.stock}
                        unfulfilledQty={totals.unfulfilled}
                        size="sm"
                        darkBg
                      />
                    </td>
                    <td className="py-2 px-1 font-mono tabular-nums text-center text-sky-300 bg-slate-900/50 whitespace-nowrap">
                      入:{totals.totalIn}
                    </td>
                    <td className="py-2 px-1 font-mono tabular-nums text-center text-emerald-300 bg-slate-900/50 whitespace-nowrap">
                      装:{totals.totalOut}
                    </td>
                    <td className="py-2 px-1 font-mono tabular-nums text-center text-emerald-300">
                      {totals.stock}
                    </td>
                    <td className="py-2 px-1 font-mono tabular-nums text-center text-amber-300">
                      {totals.unfulfilled}
                    </td>
                    <td className="py-2 px-1" colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* 视图 2：日期矩阵（4 行严格对齐：表头 / 同步滚动数据 / 齐平合计栏 / 独立整列吸附拖动条；每格完整显示绝不遮掩） */}
      {viewMode === 'matrix' && (
        <div className="rounded-b-xl overflow-hidden border-t border-slate-200 bg-white">
          {matrixItems.length === 0 ? (
            <div className="py-16 text-center space-y-3 text-slate-500 text-base">
              <div>
                {hasActiveMatrixMonthFilter
                  ? '当前装柜/入仓月份筛选组合下没有匹配记录。'
                  : '当前筛选条件下没有记录。'}
              </div>
              {hasActiveMatrixMonthFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setOutMonthFilter('ALL');
                    setInMonthFilter('ALL');
                    setMatrixPinDate(null);
                    setOutColOffset(0);
                    setInColOffset(0);
                  }}
                  className="h-8 px-4 rounded-lg border border-blue-300 bg-blue-50 text-blue-900 text-sm font-semibold hover:bg-blue-100 cursor-pointer"
                >
                  重置月份筛选
                </button>
              )}
            </div>
          ) : (
            <div className="h-[calc(100vh-118px)] min-h-[420px] flex flex-col overflow-hidden">
              {/* BAND A：表头行（装柜数/入仓数标题、日期列头、装柜总数/入仓总数全部固定不随横向消失） */}
              <div className="flex-none h-[68px] flex items-stretch border-b border-slate-300 bg-white z-20">
                {/* 左侧冻结表头：产品编号 | 采购单号 | 状态 | 项目 | 采购数 */}
                <div className="flex-none w-[464px] border-r-2 border-slate-300 flex items-stretch bg-slate-100 text-xs font-semibold text-slate-800">
                  <div className="w-[124px] shrink-0 px-1 flex items-center justify-center border-r border-slate-200">
                    <ColumnHeaderControl
                      label="产品编号"
                      sortKey="modelCode"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      filterOptions={colFilterOptions.modelCode}
                      filterCounts={colFilterCounts.modelCode}
                      selectedValues={colFilters.modelCode}
                      onFilterChange={(v) => setColFilter('modelCode', v)}
                      align="center"
                    />
                  </div>
                  <div className="w-[136px] shrink-0 px-1 flex items-center justify-center border-r border-slate-200">
                    <ColumnHeaderControl
                      label="采购单号"
                      sortKey="orderNo"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      filterOptions={colFilterOptions.orderNo}
                      filterCounts={colFilterCounts.orderNo}
                      selectedValues={colFilters.orderNo}
                      onFilterChange={(v) => setColFilter('orderNo', v)}
                      align="center"
                    />
                  </div>
                  <div className="w-[88px] shrink-0 px-1 flex items-center justify-center border-r border-slate-200">
                    <ColumnHeaderControl
                      label="状态"
                      sortKey="status"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      filterOptions={colFilterOptions.status}
                      filterCounts={colFilterCounts.status}
                      selectedValues={colFilters.status}
                      onFilterChange={(v) => setColFilter('status', v)}
                      align="center"
                    />
                  </div>
                  <div className="w-[54px] shrink-0 px-1 flex items-center justify-center border-r border-slate-200">
                    <ColumnHeaderControl
                      label="项目"
                      sortKey="projectCode"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      filterOptions={colFilterOptions.projectCode}
                      filterCounts={colFilterCounts.projectCode}
                      selectedValues={colFilters.projectCode}
                      onFilterChange={(v) => setColFilter('projectCode', v)}
                      align="center"
                    />
                  </div>
                  <div className="w-[62px] shrink-0 px-1 flex items-center justify-center">
                    <ColumnHeaderControl
                      label="采购数"
                      sortKey="orderQty"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      align="center"
                    />
                  </div>
                </div>

                {/* 中左表头（占剩余空间 50%）：装柜数（实出） + 整列日期头 + 装柜总数 */}
                <div className="flex-1 min-w-0 border-r-2 border-emerald-400/70 flex flex-col overflow-hidden">
                  <div className="flex-none h-[28px] px-2 flex items-center justify-between gap-1 bg-emerald-100 border-b border-emerald-200 text-xs overflow-hidden">
                    <div className="flex items-center gap-1.5 min-w-0 shrink-0">
                      <span
                        className="font-bold text-emerald-950 whitespace-nowrap"
                        title="装柜数（实出）"
                      >
                        装柜数
                      </span>
                      <MonthCalendarPicker
                        compact
                        tone="emerald"
                        value={outMonthFilter}
                        availableMonths={outDateSummary.months}
                        dateQtyMap={outDateSummary.qtyByDate}
                        dateCountMap={outDateSummary.countByDate}
                        scopeHint={
                          inMonthFilter !== 'ALL'
                            ? `联动显示：仅含符合「入仓 ${formatPeriodFilterLabel(inMonthFilter)}」订单的装柜日期`
                            : undefined
                        }
                        allLabel="全部"
                        titleLabel="装柜日期日历"
                        ariaLabel="筛选装柜月份"
                        onChange={(next) => {
                          setOutMonthFilter(next);
                          setMatrixPinDate((prev) => (prev?.type === 'out' ? null : prev));
                          setOutColOffset(0);
                        }}
                      />
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setTableSort(null);
                          setMatrixDateMode('out');
                        }}
                        title="按装柜日期先后排列"
                        className={`h-[20px] px-1.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                          !tableSort && matrixDateMode === 'out'
                            ? 'bg-emerald-700 text-white'
                            : 'bg-white/80 text-emerald-900 border border-emerald-300 hover:bg-white'
                        }`}
                      >
                        按日排
                      </button>
                      {matrixPinDate?.type === 'out' && (
                        <button
                          type="button"
                          onClick={() => setMatrixPinDate(null)}
                          className="h-[20px] px-1.5 rounded bg-amber-500 text-white text-[11px] font-semibold inline-flex items-center gap-0.5 cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
                          title={`取消置顶 ${matrixPinDate.date}`}
                        >
                          <Pin className="w-2.5 h-2.5" />
                          {formatShortMonthDay(matrixPinDate.date, false)} ×
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex-1 min-h-0 flex items-stretch overflow-hidden">
                    <div
                      ref={outViewportRef}
                      onWheel={handleOutPaneWheel}
                      className="flex-1 min-w-0 grid bg-emerald-50 overflow-hidden"
                      style={{
                        gridTemplateColumns:
                          visibleOutDates.length > 0
                            ? `repeat(${visibleOutDates.length}, minmax(0, 1fr))`
                            : '1fr',
                      }}
                    >
                      {visibleOutDates.length === 0 ? (
                        <div className="flex items-center justify-center text-[11px] text-slate-400">
                          无日期
                        </div>
                      ) : (
                        visibleOutDates.map((d, i) => {
                          const isPinned = matrixPinDate?.type === 'out' && matrixPinDate.date === d;
                          return (
                            <button
                              key={`out-h-${d}`}
                              type="button"
                              onClick={() => {
                                setTableSort(null);
                                setMatrixDateMode('out');
                                setMatrixPinDate(isPinned ? null : { type: 'out', date: d });
                              }}
                              title={`点击将 ${d} 有装柜的产品置顶`}
                              className={`min-w-0 px-0.5 flex items-center justify-center text-[11px] font-semibold tabular-nums cursor-pointer whitespace-nowrap transition-colors ${
                                i < visibleOutDates.length - 1 ? 'border-r border-emerald-200/80' : ''
                              } ${
                                isPinned
                                  ? 'bg-amber-300 text-amber-950 font-bold'
                                  : 'text-emerald-900 hover:bg-emerald-200/70'
                              }`}
                            >
                              {formatShortMonthDay(d, true)}
                            </button>
                          );
                        })
                      )}
                    </div>
                    <div className="flex-none w-[68px] border-l border-emerald-300 px-1 flex items-center justify-center bg-emerald-100 text-emerald-950 text-xs font-bold">
                      <ColumnHeaderControl
                        label="装柜总数"
                        sortKey="totalOut"
                        currentSort={tableSort}
                        onSortChange={setTableSort}
                        align="center"
                      />
                    </div>
                  </div>
                </div>

                {/* 中右表头（占剩余空间 50%）：入仓数（到货） + 整列日期头 + 入仓总数 */}
                <div className="flex-1 min-w-0 border-r-2 border-blue-400/70 flex flex-col overflow-hidden">
                  <div className="flex-none h-[28px] px-2 flex items-center justify-between gap-1 bg-blue-100 border-b border-blue-200 text-xs overflow-hidden">
                    <div className="flex items-center gap-1.5 min-w-0 shrink-0">
                      <span
                        className="font-bold text-blue-950 whitespace-nowrap"
                        title="入仓数（到货）"
                      >
                        入仓数
                      </span>
                      <MonthCalendarPicker
                        compact
                        tone="blue"
                        value={inMonthFilter}
                        availableMonths={inDateSummary.months}
                        dateQtyMap={inDateSummary.qtyByDate}
                        dateCountMap={inDateSummary.countByDate}
                        scopeHint={
                          outMonthFilter !== 'ALL'
                            ? `联动显示：仅含符合「装柜 ${formatPeriodFilterLabel(outMonthFilter)}」订单的入仓日期`
                            : undefined
                        }
                        allLabel="全部"
                        titleLabel="入仓日期日历"
                        ariaLabel="筛选入仓月份"
                        onChange={(next) => {
                          setInMonthFilter(next);
                          setMatrixPinDate((prev) => (prev?.type === 'in' ? null : prev));
                          setInColOffset(0);
                        }}
                      />
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setTableSort(null);
                          setMatrixDateMode('in');
                        }}
                        title="按入仓日期先后排列"
                        className={`h-[20px] px-1.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                          !tableSort && matrixDateMode === 'in'
                            ? 'bg-blue-700 text-white'
                            : 'bg-white/80 text-blue-900 border border-blue-300 hover:bg-white'
                        }`}
                      >
                        按日排
                      </button>
                      {matrixPinDate?.type === 'in' && (
                        <button
                          type="button"
                          onClick={() => setMatrixPinDate(null)}
                          className="h-[20px] px-1.5 rounded bg-amber-500 text-white text-[11px] font-semibold inline-flex items-center gap-0.5 cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
                          title={`取消置顶 ${matrixPinDate.date}`}
                        >
                          <Pin className="w-2.5 h-2.5" />
                          {formatShortMonthDay(matrixPinDate.date, false)} ×
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex-1 min-h-0 flex items-stretch overflow-hidden">
                    <div
                      ref={inViewportRef}
                      onWheel={handleInPaneWheel}
                      className="flex-1 min-w-0 grid bg-blue-50 overflow-hidden"
                      style={{
                        gridTemplateColumns:
                          visibleInDates.length > 0
                            ? `repeat(${visibleInDates.length}, minmax(0, 1fr))`
                            : '1fr',
                      }}
                    >
                      {visibleInDates.length === 0 ? (
                        <div className="flex items-center justify-center text-[11px] text-slate-400">
                          无日期
                        </div>
                      ) : (
                        visibleInDates.map((d, i) => {
                          const isPinned = matrixPinDate?.type === 'in' && matrixPinDate.date === d;
                          return (
                            <button
                              key={`in-h-${d}`}
                              type="button"
                              onClick={() => {
                                setTableSort(null);
                                setMatrixDateMode('in');
                                setMatrixPinDate(isPinned ? null : { type: 'in', date: d });
                              }}
                              title={`点击将 ${d} 有入仓的产品置顶`}
                              className={`min-w-0 px-0.5 flex items-center justify-center text-[11px] font-semibold tabular-nums cursor-pointer whitespace-nowrap transition-colors ${
                                i < visibleInDates.length - 1 ? 'border-r border-blue-200/80' : ''
                              } ${
                                isPinned
                                  ? 'bg-amber-300 text-amber-950 font-bold'
                                  : 'text-blue-900 hover:bg-blue-200/70'
                              }`}
                            >
                              {formatShortMonthDay(d, true)}
                            </button>
                          );
                        })
                      )}
                    </div>
                    <div className="flex-none w-[68px] border-l border-blue-300 px-1 flex items-center justify-center bg-blue-100 text-blue-950 text-xs font-bold">
                      <ColumnHeaderControl
                        label="入仓总数"
                        sortKey="totalIn"
                        currentSort={tableSort}
                        onSortChange={setTableSort}
                        align="center"
                      />
                    </div>
                  </div>
                </div>

                {/* 右侧冻结表头：在仓数 | 最新欠数 */}
                <div className="flex-none w-[126px] flex items-stretch bg-slate-100 text-xs font-semibold text-slate-800 border-l border-slate-200">
                  <div className="w-[58px] shrink-0 px-1 flex items-center justify-center border-r border-slate-200 bg-emerald-50/60 text-emerald-950">
                    <ColumnHeaderControl
                      label="在仓数"
                      sortKey="currentStock"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      align="center"
                    />
                  </div>
                  <div className="w-[68px] shrink-0 px-1 flex items-center justify-center bg-amber-50/70 text-amber-950">
                    <ColumnHeaderControl
                      label="最新欠数"
                      sortKey="unfulfilledQty"
                      currentSort={tableSort}
                      onSortChange={setTableSort}
                      align="center"
                    />
                  </div>
                </div>
              </div>

              {/* BAND B：数据行区域（6 条纵列同步滚动；日期区仅渲染完整列，绝不半格遮掩） */}
              <div className="flex-1 min-h-0 flex items-stretch overflow-hidden">
                {/* 左侧冻结数据 */}
                <div
                  ref={leftBodyRef}
                  onWheel={handleMatrixWheel}
                  className="flex-none w-[464px] border-r-2 border-slate-300 overflow-y-hidden overflow-x-hidden bg-white"
                >
                  {matrixItems.map((c, idx) => {
                    const clusterKey = !tableSort ? getPrimaryClusterDate(c) : '';
                    const prevKey =
                      !tableSort && idx > 0 ? getPrimaryClusterDate(matrixItems[idx - 1]) : clusterKey;
                    const isClusterBreak = !tableSort && idx > 0 && clusterKey !== prevKey;
                    const isHovered = hoveredMatrixRowId === c.item.id;
                    return (
                      <div
                        key={`l-${c.item.id}`}
                        onMouseEnter={() => setHoveredMatrixRowId(c.item.id)}
                        onMouseLeave={() => setHoveredMatrixRowId(null)}
                        className={`h-[42px] flex items-center text-xs border-b border-slate-200/90 ${
                          isClusterBreak ? 'border-t-2 border-t-indigo-200' : ''
                        } ${isHovered ? 'bg-slate-100/90' : 'bg-white'}`}
                      >
                        <div className="w-[124px] shrink-0 px-1.5 border-r border-slate-100 h-full flex items-center justify-center overflow-hidden">
                          <div className="font-mono font-bold text-slate-900 text-xs w-full min-w-0 flex justify-center">
                            <CopyableCode value={c.item.modelCode} label="型号" className="max-w-full justify-center" />
                          </div>
                        </div>
                        <div className="w-[136px] shrink-0 px-1.5 border-r border-slate-100 h-full flex items-center justify-center overflow-hidden">
                          <div className="font-mono text-indigo-950 text-xs w-full min-w-0 flex justify-center">
                            <CopyableCode value={c.item.orderNo} label="采购单号" className="max-w-full justify-center" />
                          </div>
                        </div>
                        <div className="w-[88px] shrink-0 px-1 border-r border-slate-100 h-full flex items-center justify-center overflow-visible">
                          <StatusBlock status={c.status} overDeliveryQty={c.overDeliveryQty} compact />
                        </div>
                        <div className="w-[54px] shrink-0 px-1 border-r border-slate-100 h-full flex items-center justify-center font-mono text-xs text-slate-700 truncate">
                          {c.item.projectCode || '—'}
                        </div>
                        <div className="w-[62px] shrink-0 px-1 h-full flex items-center justify-center font-mono text-xs font-bold tabular-nums text-slate-900">
                          {c.item.orderQty}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* 中左数据：装柜日期整列 + 冻结装柜总数 */}
                <div className="flex-1 min-w-0 border-r-2 border-emerald-400/70 flex items-stretch overflow-hidden">
                  <div
                    ref={outBodyRef}
                    onWheel={handleOutPaneWheel}
                    className="flex-1 min-w-0 overflow-y-hidden overflow-x-hidden bg-white"
                  >
                    {matrixItems.map((c, idx) => {
                      const { outByDate } = aggregateMovementsByDate(c.movements);
                      const clusterKey = !tableSort ? getPrimaryClusterDate(c) : '';
                      const prevKey =
                        !tableSort && idx > 0 ? getPrimaryClusterDate(matrixItems[idx - 1]) : clusterKey;
                      const isClusterBreak = !tableSort && idx > 0 && clusterKey !== prevKey;
                      const isHovered = hoveredMatrixRowId === c.item.id;
                      return (
                        <div
                          key={`o-${c.item.id}`}
                          onMouseEnter={() => setHoveredMatrixRowId(c.item.id)}
                          onMouseLeave={() => setHoveredMatrixRowId(null)}
                          className={`h-[42px] grid text-xs border-b border-slate-200/90 ${
                            isClusterBreak ? 'border-t-2 border-t-indigo-200' : ''
                          } ${isHovered ? 'bg-slate-100/90' : 'bg-white'}`}
                          style={{
                            gridTemplateColumns:
                              visibleOutDates.length > 0
                                ? `repeat(${visibleOutDates.length}, minmax(0, 1fr))`
                                : '1fr',
                          }}
                        >
                          {visibleOutDates.map((d, i) => {
                            const v = outByDate[d];
                            const isPinnedCol = matrixPinDate?.type === 'out' && matrixPinDate.date === d;
                            return (
                              <div
                                key={`oc-${c.item.id}-${d}`}
                                className={`min-w-0 px-0.5 flex items-center justify-center font-mono text-xs tabular-nums ${
                                  i < visibleOutDates.length - 1 ? 'border-r border-slate-100' : ''
                                } ${
                                  v
                                    ? isPinnedCol
                                      ? 'bg-amber-100 font-bold text-amber-950'
                                      : 'bg-emerald-50/80 font-bold text-emerald-900'
                                    : isPinnedCol
                                      ? 'bg-amber-50/40 text-slate-300'
                                      : 'text-slate-300'
                                }`}
                              >
                                {v || ''}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                  <div
                    ref={outTotalBodyRef}
                    onWheel={handleMatrixWheel}
                    className="flex-none w-[68px] border-l border-emerald-300 overflow-y-hidden overflow-x-hidden bg-white"
                  >
                    {matrixItems.map((c, idx) => {
                      const clusterKey = !tableSort ? getPrimaryClusterDate(c) : '';
                      const prevKey =
                        !tableSort && idx > 0 ? getPrimaryClusterDate(matrixItems[idx - 1]) : clusterKey;
                      const isClusterBreak = !tableSort && idx > 0 && clusterKey !== prevKey;
                      const isHovered = hoveredMatrixRowId === c.item.id;
                      return (
                        <div
                          key={`otot-${c.item.id}`}
                          onMouseEnter={() => setHoveredMatrixRowId(c.item.id)}
                          onMouseLeave={() => setHoveredMatrixRowId(null)}
                          className={`h-[42px] px-1 flex items-center justify-center border-b border-slate-200/90 font-mono text-xs font-bold tabular-nums text-emerald-900 ${
                            isClusterBreak ? 'border-t-2 border-t-indigo-200' : ''
                          } ${isHovered ? 'bg-slate-100/90' : 'bg-emerald-50/45'}`}
                          title={
                            outMonthFilter !== 'ALL'
                              ? `${outMonthFilter} 装柜小计（全量：${c.totalOut}）`
                              : undefined
                          }
                        >
                          {matrixScopedMap.get(c.item.id)?.scopedTotalOut ?? c.totalOut}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 中右数据：入仓日期整列 + 冻结入仓总数 */}
                <div className="flex-1 min-w-0 border-r-2 border-blue-400/70 flex items-stretch overflow-hidden">
                  <div
                    ref={inBodyRef}
                    onWheel={handleInPaneWheel}
                    className="flex-1 min-w-0 overflow-y-hidden overflow-x-hidden bg-white"
                  >
                    {matrixItems.map((c, idx) => {
                      const { inByDate } = aggregateMovementsByDate(c.movements);
                      const clusterKey = !tableSort ? getPrimaryClusterDate(c) : '';
                      const prevKey =
                        !tableSort && idx > 0 ? getPrimaryClusterDate(matrixItems[idx - 1]) : clusterKey;
                      const isClusterBreak = !tableSort && idx > 0 && clusterKey !== prevKey;
                      const isHovered = hoveredMatrixRowId === c.item.id;
                      return (
                        <div
                          key={`i-${c.item.id}`}
                          onMouseEnter={() => setHoveredMatrixRowId(c.item.id)}
                          onMouseLeave={() => setHoveredMatrixRowId(null)}
                          className={`h-[42px] grid text-xs border-b border-slate-200/90 ${
                            isClusterBreak ? 'border-t-2 border-t-indigo-200' : ''
                          } ${isHovered ? 'bg-slate-100/90' : 'bg-white'}`}
                          style={{
                            gridTemplateColumns:
                              visibleInDates.length > 0
                                ? `repeat(${visibleInDates.length}, minmax(0, 1fr))`
                                : '1fr',
                          }}
                        >
                          {visibleInDates.map((d, i) => {
                            const v = inByDate[d];
                            const isPinnedCol = matrixPinDate?.type === 'in' && matrixPinDate.date === d;
                            return (
                              <div
                                key={`ic-${c.item.id}-${d}`}
                                className={`min-w-0 px-0.5 flex items-center justify-center font-mono text-xs tabular-nums ${
                                  i < visibleInDates.length - 1 ? 'border-r border-slate-100' : ''
                                } ${
                                  v
                                    ? isPinnedCol
                                      ? 'bg-amber-100 font-bold text-amber-950'
                                      : 'bg-blue-50/80 font-bold text-blue-900'
                                    : isPinnedCol
                                      ? 'bg-amber-50/40 text-slate-300'
                                      : 'text-slate-300'
                                }`}
                              >
                                {v || ''}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                  <div
                    ref={inTotalBodyRef}
                    onWheel={handleMatrixWheel}
                    className="flex-none w-[68px] border-l border-blue-300 overflow-y-hidden overflow-x-hidden bg-white"
                  >
                    {matrixItems.map((c, idx) => {
                      const clusterKey = !tableSort ? getPrimaryClusterDate(c) : '';
                      const prevKey =
                        !tableSort && idx > 0 ? getPrimaryClusterDate(matrixItems[idx - 1]) : clusterKey;
                      const isClusterBreak = !tableSort && idx > 0 && clusterKey !== prevKey;
                      const isHovered = hoveredMatrixRowId === c.item.id;
                      return (
                        <div
                          key={`itot-${c.item.id}`}
                          onMouseEnter={() => setHoveredMatrixRowId(c.item.id)}
                          onMouseLeave={() => setHoveredMatrixRowId(null)}
                          className={`h-[42px] px-1 flex items-center justify-center border-b border-slate-200/90 font-mono text-xs font-bold tabular-nums text-blue-900 ${
                            isClusterBreak ? 'border-t-2 border-t-indigo-200' : ''
                          } ${isHovered ? 'bg-slate-100/90' : 'bg-blue-50/45'}`}
                          title={
                            inMonthFilter !== 'ALL'
                              ? `${inMonthFilter} 入仓小计（全量：${c.totalIn}）`
                              : undefined
                          }
                        >
                          {matrixScopedMap.get(c.item.id)?.scopedTotalIn ?? c.totalIn}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 右侧冻结数据：在仓数 | 最新欠数（主纵向滚动条） */}
                <div
                  ref={rightBodyRef}
                  onScroll={syncVerticalFromRight}
                  className="flex-none w-[126px] overflow-y-auto overflow-x-hidden bg-white border-l border-slate-200"
                >
                  {matrixItems.map((c, idx) => {
                    const isCancelled = c.status === '取消尾数';
                    const clusterKey = !tableSort ? getPrimaryClusterDate(c) : '';
                    const prevKey =
                      !tableSort && idx > 0 ? getPrimaryClusterDate(matrixItems[idx - 1]) : clusterKey;
                    const isClusterBreak = !tableSort && idx > 0 && clusterKey !== prevKey;
                    const isHovered = hoveredMatrixRowId === c.item.id;
                    return (
                      <div
                        key={`r-${c.item.id}`}
                        onMouseEnter={() => setHoveredMatrixRowId(c.item.id)}
                        onMouseLeave={() => setHoveredMatrixRowId(null)}
                        className={`h-[42px] flex items-stretch text-xs border-b border-slate-200/90 ${
                          isClusterBreak ? 'border-t-2 border-t-indigo-200' : ''
                        } ${isHovered ? 'bg-slate-100/90' : 'bg-white'}`}
                      >
                        <div className="w-[58px] shrink-0 px-1 flex items-center justify-center border-r border-slate-100 font-mono text-xs font-bold tabular-nums text-emerald-800 bg-emerald-50/30">
                          {c.currentStock}
                        </div>
                        <div
                          className={`w-[68px] shrink-0 px-1 flex items-center justify-center font-mono text-xs tabular-nums ${
                            isCancelled
                              ? 'bg-violet-50 text-violet-900'
                              : c.unfulfilledQty > 0
                                ? 'bg-amber-50/50 text-amber-900 font-bold'
                                : 'text-slate-500'
                          }`}
                        >
                          {isCancelled ? (
                            <span className="inline-block px-1 py-0.5 rounded bg-violet-600 text-white text-[10px] font-sans font-semibold whitespace-nowrap">
                              取消尾数
                            </span>
                          ) : (
                            c.unfulfilledQty
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* BAND C：齐平合计行（独立于拖动条，跨 Windows / Mac / Linux 永久严格在同一平行线上） */}
              <div className="flex-none h-[38px] flex items-stretch bg-slate-800 text-white text-xs font-bold border-t border-slate-700">
                <div className="flex-none w-[464px] border-r-2 border-slate-700 flex items-center">
                  <div className="w-[402px] shrink-0 px-2 text-center truncate">
                    合计（{matrixItems.length} 行）
                  </div>
                  <div className="w-[62px] shrink-0 px-1 text-center font-mono tabular-nums text-slate-100">
                    {matrixTotals.orderQty}
                  </div>
                </div>

                <div className="flex-1 min-w-0 border-r-2 border-emerald-500/60 flex items-stretch overflow-hidden">
                  <div
                    className="flex-1 min-w-0 grid items-center"
                    style={{
                      gridTemplateColumns:
                        visibleOutDates.length > 0
                          ? `repeat(${visibleOutDates.length}, minmax(0, 1fr))`
                          : '1fr',
                    }}
                  >
                    {visibleOutDates.map((d, i) => {
                      const colTot = matrixDateTotals.outMap[d] || 0;
                      return (
                        <div
                          key={`ot-${d}`}
                          className={`min-w-0 h-full px-0.5 flex items-center justify-center font-mono text-[11px] tabular-nums text-emerald-200 ${
                            i < visibleOutDates.length - 1 ? 'border-r border-slate-700/70' : ''
                          }`}
                        >
                          {colTot || ''}
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex-none w-[68px] border-l border-emerald-500/40 px-1 flex items-center justify-center bg-slate-900 text-emerald-300 font-mono tabular-nums">
                    {matrixTotals.totalOut}
                  </div>
                </div>

                <div className="flex-1 min-w-0 border-r-2 border-blue-500/60 flex items-stretch overflow-hidden">
                  <div
                    className="flex-1 min-w-0 grid items-center"
                    style={{
                      gridTemplateColumns:
                        visibleInDates.length > 0
                          ? `repeat(${visibleInDates.length}, minmax(0, 1fr))`
                          : '1fr',
                    }}
                  >
                    {visibleInDates.map((d, i) => {
                      const colTot = matrixDateTotals.inMap[d] || 0;
                      return (
                        <div
                          key={`it-${d}`}
                          className={`min-w-0 h-full px-0.5 flex items-center justify-center font-mono text-[11px] tabular-nums text-sky-200 ${
                            i < visibleInDates.length - 1 ? 'border-r border-slate-700/70' : ''
                          }`}
                        >
                          {colTot || ''}
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex-none w-[68px] border-l border-blue-500/40 px-1 flex items-center justify-center bg-slate-900 text-sky-300 font-mono tabular-nums">
                    {matrixTotals.totalIn}
                  </div>
                </div>

                <div className="flex-none w-[126px] flex items-center border-l border-slate-700">
                  <div className="w-[58px] shrink-0 h-full px-1 flex items-center justify-center font-mono tabular-nums text-emerald-300 border-r border-slate-700/70">
                    {matrixTotals.stock}
                  </div>
                  <div className="w-[68px] shrink-0 h-full px-1 flex items-center justify-center font-mono tabular-nums text-amber-300">
                    {matrixTotals.unfulfilled}
                  </div>
                </div>
              </div>

              {/* BAND D：底部整列吸附拖动条（位于合计行下方，跨系统外观与高度完全统一） */}
              <div className="flex-none h-[24px] flex items-stretch bg-slate-100 border-t border-slate-200 text-[10.5px] text-slate-500">
                <div className="flex-none w-[464px] border-r-2 border-slate-200 px-2 flex items-center justify-between">
                  <span className="truncate">拖动下方滑块或横向滚轮，整列切换日期</span>
                </div>
                <div className="flex-1 min-w-0 border-r-2 border-emerald-300/80 flex items-stretch">
                  <MatrixHScrollbar
                    tone="emerald"
                    totalCols={dateCols.outDates.length}
                    visibleCount={outLayout.visibleCount}
                    offset={outLayout.offset}
                    maxOffset={outLayout.maxOffset}
                    onChangeOffset={setOutColOffset}
                    ariaLabel="装柜数日期滚动条"
                  />
                  <div className="flex-none w-[68px] border-l border-emerald-200 bg-emerald-50/40 flex items-center justify-center font-mono text-[10px] text-emerald-800/70">
                    已固定
                  </div>
                </div>
                <div className="flex-1 min-w-0 border-r-2 border-blue-300/80 flex items-stretch">
                  <MatrixHScrollbar
                    tone="blue"
                    totalCols={dateCols.inDates.length}
                    visibleCount={inLayout.visibleCount}
                    offset={inLayout.offset}
                    maxOffset={inLayout.maxOffset}
                    onChangeOffset={setInColOffset}
                    ariaLabel="入仓数日期滚动条"
                  />
                  <div className="flex-none w-[68px] border-l border-blue-200 bg-blue-50/40 flex items-center justify-center font-mono text-[10px] text-blue-800/70">
                    已固定
                  </div>
                </div>
                <div className="flex-none w-[126px] border-l border-slate-200 bg-slate-50" />
              </div>
            </div>
          )}
        </div>
      )}

      {/* 视图 3：按订单分组（左侧订单导航栏 + 右侧型号明细面板） */}
      {viewMode === 'grouped' && (
        <>
          {groupedOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl py-16 text-center text-slate-500 text-lg">
              当前筛选条件下没有订单记录。
            </div>
          ) : (
            <div className="p-3 bg-slate-50/50 rounded-b-xl flex flex-col lg:flex-row gap-3 items-stretch">
              {/* 左侧订单导航栏 */}
              <aside className="w-full lg:w-[304px] shrink-0 bg-white border border-slate-200 rounded-xl shadow-[0_1px_2px_0_rgba(15,23,42,0.04)] overflow-hidden flex flex-col">
                <div className="p-3 border-b border-slate-200 bg-teal-50/50 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900">
                      订单列表（共 <span className="text-teal-700 tabular-nums">{visibleNavOrders.length}</span> 单）
                    </span>
                    {(navSearch || groupedStatusFilter !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setNavSearch('');
                          setGroupedStatusFilter('all');
                        }}
                        className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                      >
                        重置
                      </button>
                    )}
                  </div>

                  {/* 订单状态筛选（全部订单 / 未交齐 / 已交齐） */}
                  <div
                    role="group"
                    aria-label="按订单状态筛选"
                    className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-white border border-slate-200"
                  >
                    {(
                      [
                        { key: 'all', label: '全部订单', count: groupedOrderStatusCounts.all },
                        {
                          key: 'unfulfilled',
                          label: '未交齐',
                          count: groupedOrderStatusCounts.unfulfilled,
                        },
                        {
                          key: 'fulfilled',
                          label: '已交齐',
                          count: groupedOrderStatusCounts.fulfilled,
                        },
                      ] as const
                    ).map((opt) => {
                      const active = groupedStatusFilter === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setGroupedStatusFilter(opt.key)}
                          className={`py-1 px-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer tabular-nums whitespace-nowrap ${
                            active
                              ? opt.key === 'unfulfilled'
                                ? 'bg-amber-600 text-white shadow-xs'
                                : opt.key === 'fulfilled'
                                  ? 'bg-emerald-600 text-white shadow-xs'
                                  : 'bg-slate-900 text-white shadow-xs'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {opt.label}({opt.count})
                        </button>
                      );
                    })}
                  </div>

                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={navSearch}
                      onChange={(e) => setNavSearch(e.target.value)}
                      placeholder="搜单号 / 供应商 / 项目..."
                      className="w-full pl-8 pr-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>

                  {canUploadOrders && (
                    <button
                      type="button"
                      onClick={() => setPoUploadModalOpen(true)}
                      className="w-full min-h-[34px] px-3 py-1.5 rounded-lg bg-sky-700 text-white text-xs font-bold hover:bg-sky-800 inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      批量上传原单（自动识别匹配）
                    </button>
                  )}
                </div>

                <div className="overflow-y-auto max-h-[38vh] lg:max-h-[calc(100vh-190px)] divide-y divide-slate-200/80">
                  {visibleNavOrders.length === 0 ? (
                    <div className="py-10 px-4 text-center text-sm text-slate-500">
                      没有匹配的订单
                    </div>
                  ) : (
                    visibleNavOrders.map((group) => {
                      const isActive = activeOrderGroup?.orderId === group.orderId;
                      const pct =
                        group.totalOrderQty > 0
                          ? Math.min(100, Math.round((group.totalIn / group.totalOrderQty) * 100))
                          : 0;
                      return (
                        <button
                          key={group.orderId}
                          type="button"
                          onClick={() => {
                            setSelectedOrderId(group.orderId);
                            setGroupedCardFilter('all');
                            setGroupedFilters({});
                            setGroupedSort(null);
                          }}
                          className={`w-full text-left p-3.5 transition-all cursor-pointer ${
                            isActive
                              ? 'bg-blue-50/90 ring-1 ring-inset ring-blue-500/45'
                              : 'bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span
                              className={`text-sm font-bold break-all ${
                                isActive ? 'text-blue-900' : 'text-slate-900'
                              }`}
                            >
                              {group.orderNo}
                            </span>
                            {group.hasAnomaly && (
                              <span className="shrink-0 px-1.5 py-0.5 text-[11px] font-semibold rounded bg-red-100 text-red-900 border border-red-300">
                                异常
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                            <span className="font-medium text-slate-800">{group.supplierName}</span>
                            {group.projectCode && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                {group.projectCode}
                              </span>
                            )}
                            <span className="tabular-nums">{group.orderDate || '—'}</span>
                            {group.sourceFileId && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-semibold">
                                原Excel
                              </span>
                            )}
                          </div>
                          <div className="mt-2 w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                pct >= 100 ? 'bg-emerald-600' : 'bg-blue-600'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="mt-1.5 flex items-center justify-between text-xs tabular-nums">
                            <span className="text-slate-500">{group.items.length} 个型号</span>
                            <span
                              className={
                                group.totalUnfulfilled > 0
                                  ? 'font-semibold text-amber-900'
                                  : 'font-semibold text-emerald-800'
                              }
                            >
                              {group.totalUnfulfilled > 0
                                ? `欠 ${group.totalUnfulfilled}`
                                : '已交齐'}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </aside>

              {/* 右侧订单型号明细区 */}
              <section className="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
                {activeOrderGroup ? (
                  <>
                    <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/70 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h3 className="text-lg sm:text-xl font-bold text-slate-900">
                              <CopyableCode value={activeOrderGroup.orderNo} label="采购单号" />
                            </h3>
                            <span className="px-2 py-0.5 text-sm font-medium rounded-md bg-white border border-slate-300 text-slate-800">
                              {activeOrderGroup.supplierName}
                            </span>
                            {activeOrderGroup.projectCode && (
                              <span className="px-2 py-0.5 text-xs font-semibold rounded-md bg-blue-100 text-blue-900">
                                {activeOrderGroup.projectCode}
                              </span>
                            )}
                            {activeOrderGroup.hasAnomaly && (
                              <span className="px-2 py-0.5 text-xs font-semibold rounded-md bg-red-100 text-red-900 border border-red-300">
                                有异常记录
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-600 tabular-nums">
                            <span>下单日期：{activeOrderGroup.orderDate || '—'}</span>
                            <span>计划交期：{activeOrderGroup.plannedDeliveryDate || '—'}</span>
                            <span>共 {activeOrderGroup.items.length} 个型号</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {activeOrderGroup.sourceFileId ? (
                            canDownloadOrders ? (
                              <button
                                type="button"
                                onClick={() => handleRequestDownloadOrderSource(activeOrderGroup)}
                                title={activeOrderGroup.sourceFileName || '下载原始采购单 Excel'}
                                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-900 text-sm font-semibold hover:bg-emerald-100 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <FileSpreadsheet className="w-4 h-4 shrink-0" />
                                下载原采购单 Excel
                              </button>
                            ) : null
                          ) : (
                            <span
                              title="请使用左侧「批量上传原单（自动识别匹配）」自动校验并分配采购单原件"
                              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-100/80 text-slate-500 text-xs font-medium inline-flex items-center"
                            >
                              暂未匹配原单
                            </span>
                          )}

                          {canEditOrders && (
                            <button
                              type="button"
                              onClick={() => onEditOrder(activeOrderGroup.orderId)}
                              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                              修改订单
                            </button>
                          )}
                          {canDeleteOrders && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteOrderId(activeOrderGroup.orderId)}
                              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm font-medium hover:bg-red-100 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                              删除
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-sm tabular-nums">
                        <button
                          type="button"
                          onClick={() => setGroupedCardFilter('all')}
                          className={`text-left rounded-lg px-3 py-2 border transition-all cursor-pointer ${
                            groupedCardFilter === 'all'
                              ? 'bg-slate-900 text-white border-slate-900 ring-2 ring-slate-400/50 shadow-xs'
                              : 'bg-white border-slate-200 hover:border-slate-400 hover:bg-slate-50'
                          }`}
                        >
                          <div className={`text-xs font-medium flex items-center justify-between ${groupedCardFilter === 'all' ? 'text-slate-200' : 'text-slate-500'}`}>
                            <span>订单总数</span>
                            <span className="text-[11px]">{groupedCardCounts.all}行</span>
                          </div>
                          <div className={`text-base font-bold ${groupedCardFilter === 'all' ? 'text-white' : 'text-slate-900'}`}>
                            {activeOrderGroup.totalOrderQty}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setGroupedCardFilter((prev) => (prev === 'hasIn' ? 'all' : 'hasIn'))}
                          className={`text-left rounded-lg px-3 py-2 border transition-all cursor-pointer ${
                            groupedCardFilter === 'hasIn'
                              ? 'bg-blue-600 text-white border-blue-700 ring-2 ring-blue-300 shadow-xs'
                              : 'bg-blue-50/80 border-blue-200/80 hover:border-blue-400 hover:bg-blue-100/70'
                          }`}
                        >
                          <div className={`text-xs font-medium flex items-center justify-between ${groupedCardFilter === 'hasIn' ? 'text-blue-100' : 'text-blue-700'}`}>
                            <span>已入仓</span>
                            <span className="text-[11px]">{groupedCardCounts.hasIn}行</span>
                          </div>
                          <div className={`text-base font-bold ${groupedCardFilter === 'hasIn' ? 'text-white' : 'text-blue-900'}`}>
                            {activeOrderGroup.totalIn}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setGroupedCardFilter((prev) => (prev === 'hasOut' ? 'all' : 'hasOut'))}
                          className={`text-left rounded-lg px-3 py-2 border transition-all cursor-pointer ${
                            groupedCardFilter === 'hasOut'
                              ? 'bg-teal-600 text-white border-teal-700 ring-2 ring-teal-300 shadow-xs'
                              : 'bg-slate-50 border-slate-200 hover:border-teal-400 hover:bg-teal-50/60'
                          }`}
                        >
                          <div className={`text-xs font-medium flex items-center justify-between ${groupedCardFilter === 'hasOut' ? 'text-teal-100' : 'text-slate-600'}`}>
                            <span>已装柜</span>
                            <span className="text-[11px]">{groupedCardCounts.hasOut}行</span>
                          </div>
                          <div className={`text-base font-bold ${groupedCardFilter === 'hasOut' ? 'text-white' : 'text-slate-900'}`}>
                            {activeOrderGroup.totalOut}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setGroupedCardFilter((prev) => (prev === 'inStock' ? 'all' : 'inStock'))}
                          className={`text-left rounded-lg px-3 py-2 border transition-all cursor-pointer ${
                            groupedCardFilter === 'inStock'
                              ? 'bg-emerald-600 text-white border-emerald-700 ring-2 ring-emerald-300 shadow-xs'
                              : 'bg-emerald-50/80 border-emerald-200/80 hover:border-emerald-400 hover:bg-emerald-100/70'
                          }`}
                        >
                          <div className={`text-xs font-medium flex items-center justify-between ${groupedCardFilter === 'inStock' ? 'text-emerald-100' : 'text-emerald-700'}`}>
                            <span>在仓数</span>
                            <span className="text-[11px]">{groupedCardCounts.inStock}行</span>
                          </div>
                          <div className={`text-base font-bold ${groupedCardFilter === 'inStock' ? 'text-white' : 'text-emerald-900'}`}>
                            {activeOrderGroup.totalStock}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setGroupedCardFilter((prev) => (prev === 'unfulfilled' ? 'all' : 'unfulfilled'))}
                          className={`text-left rounded-lg px-3 py-2 border transition-all cursor-pointer col-span-2 sm:col-span-1 ${
                            groupedCardFilter === 'unfulfilled'
                              ? 'bg-amber-600 text-white border-amber-700 ring-2 ring-amber-300 shadow-xs'
                              : 'bg-amber-50/90 border-amber-200 hover:border-amber-400 hover:bg-amber-100/80'
                          }`}
                        >
                          <div className={`text-xs font-medium flex items-center justify-between ${groupedCardFilter === 'unfulfilled' ? 'text-amber-100' : 'text-amber-800'}`}>
                            <span>未交欠数</span>
                            <span className="text-[11px]">{groupedCardCounts.unfulfilled}行</span>
                          </div>
                          <div className={`text-base font-bold ${groupedCardFilter === 'unfulfilled' ? 'text-white' : 'text-amber-950'}`}>
                            {activeOrderGroup.totalUnfulfilled}
                          </div>
                        </button>
                      </div>

                      {hasActiveGroupedControls && (
                        <div className="flex items-center justify-between text-xs text-slate-600 pt-0.5">
                          <span>
                            当前显示 <strong className="text-slate-900">{groupedDetailItems.length}</strong> /{' '}
                            {activeOrderGroup.items.length} 行型号
                            {groupedCardFilter !== 'all' && (
                              <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold">
                                {groupedCardFilter === 'hasIn'
                                  ? '仅已入仓'
                                  : groupedCardFilter === 'hasOut'
                                    ? '仅已装柜'
                                    : groupedCardFilter === 'inStock'
                                      ? '仅在仓有货'
                                      : '仅未交欠数'}
                              </span>
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setGroupedCardFilter('all');
                              setGroupedFilters({});
                              setGroupedSort(null);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-blue-300 bg-blue-50 text-blue-800 font-semibold hover:bg-blue-100 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            清除筛选
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="max-h-[calc(100vh-230px)] min-h-[240px] overflow-auto flex-1 snap-x snap-proximity">
                      <table className="w-full text-center border-collapse">
                        <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 text-xs font-semibold shadow-[0_1px_0_0_rgb(203,213,225)]">
                          <tr>
                            <th className="snap-start align-top pt-2 pb-1.5 px-2 border-b border-slate-200 text-center whitespace-nowrap">
                              <ColumnHeaderControl
                                label="型号"
                                sortKey="modelCode"
                                currentSort={groupedSort}
                                onSortChange={setGroupedSort}
                                filterOptions={groupedColFilterOptions.modelCode}
                                filterCounts={groupedColFilterCounts.modelCode}
                                selectedValues={groupedFilters.modelCode}
                                onFilterChange={(v) =>
                                  setGroupedFilters((prev) => ({ ...prev, modelCode: v }))
                                }
                                align="center"
                              />
                            </th>
                            <th className="align-top pt-2 pb-1.5 px-2 border-b border-slate-200 text-center whitespace-nowrap">
                              <ColumnHeaderControl
                                label="项目"
                                sortKey="projectCode"
                                currentSort={groupedSort}
                                onSortChange={setGroupedSort}
                                filterOptions={groupedColFilterOptions.projectCode}
                                filterCounts={groupedColFilterCounts.projectCode}
                                selectedValues={groupedFilters.projectCode}
                                onFilterChange={(v) =>
                                  setGroupedFilters((prev) => ({ ...prev, projectCode: v }))
                                }
                                align="center"
                              />
                            </th>
                            <th className="align-top pt-2 pb-1.5 px-2 border-b border-slate-200 text-center whitespace-nowrap">
                              <ColumnHeaderControl
                                label="订单数"
                                sortKey="orderQty"
                                currentSort={groupedSort}
                                onSortChange={setGroupedSort}
                                align="center"
                              />
                            </th>
                            <th className="align-top pt-2 pb-1.5 px-2 border-b border-slate-200 bg-blue-50/80 text-blue-900 text-center whitespace-nowrap">
                              <ColumnHeaderControl
                                label="已入仓"
                                sortKey="totalIn"
                                currentSort={groupedSort}
                                onSortChange={setGroupedSort}
                                align="center"
                              />
                            </th>
                            <th className="align-top pt-2 pb-1.5 px-2 border-b border-slate-200 text-center whitespace-nowrap">
                              <ColumnHeaderControl
                                label="已装柜"
                                sortKey="totalOut"
                                currentSort={groupedSort}
                                onSortChange={setGroupedSort}
                                align="center"
                              />
                            </th>
                            <th className="align-top pt-2 pb-1.5 px-2 border-b border-slate-200 bg-emerald-50/80 text-emerald-900 text-center whitespace-nowrap">
                              <ColumnHeaderControl
                                label="库存"
                                sortKey="currentStock"
                                currentSort={groupedSort}
                                onSortChange={setGroupedSort}
                                align="center"
                              />
                            </th>
                            <th className="align-top pt-2 pb-1.5 px-2 border-b border-slate-200 bg-amber-50/90 text-amber-900 text-center whitespace-nowrap">
                              <ColumnHeaderControl
                                label="未交数"
                                sortKey="unfulfilledQty"
                                currentSort={groupedSort}
                                onSortChange={setGroupedSort}
                                align="center"
                              />
                            </th>
                            <th className="align-top pt-2 pb-1.5 px-2 border-b border-slate-200 text-center whitespace-nowrap">
                              <ColumnHeaderControl
                                label="状态"
                                sortKey="status"
                                currentSort={groupedSort}
                                onSortChange={setGroupedSort}
                                filterOptions={groupedColFilterOptions.status}
                                filterCounts={groupedColFilterCounts.status}
                                selectedValues={groupedFilters.status}
                                onFilterChange={(v) =>
                                  setGroupedFilters((prev) => ({ ...prev, status: v }))
                                }
                                align="center"
                              />
                            </th>
                            <th className="align-top pt-2 pb-1.5 px-2 border-b border-slate-200 text-center whitespace-nowrap">
                              <span className="inline-block text-xs font-semibold leading-tight">操作</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                          {groupedDetailItems.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="py-12 text-center text-slate-500 text-sm">
                                当前筛选条件下没有匹配的型号。
                              </td>
                            </tr>
                          ) : (
                            groupedDetailItems.map((c) => (
                              <tr key={c.item.id} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-2 font-mono font-semibold text-slate-900 text-center whitespace-nowrap">
                                  <div className="flex justify-center">
                                    <CopyableCode value={c.item.modelCode} label="型号" />
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 font-mono text-slate-700 text-center whitespace-nowrap">
                                  {c.item.projectCode || '—'}
                                </td>
                                <td className="py-2.5 px-2 font-mono tabular-nums text-center whitespace-nowrap">
                                  {c.item.orderQty}
                                  {c.item.cancelledQty > 0 && (
                                    <span className="block text-[11px] font-sans text-purple-800">
                                      已取消 {c.item.cancelledQty}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-2 font-mono tabular-nums text-center text-blue-800 whitespace-nowrap">
                                  {c.totalIn}
                                </td>
                                <td className="py-2.5 px-2 font-mono tabular-nums text-center text-slate-700 whitespace-nowrap">
                                  {c.totalOut}
                                </td>
                                <td className="py-2.5 px-2 font-mono tabular-nums text-center text-emerald-800 font-semibold whitespace-nowrap">
                                  {c.currentStock}
                                </td>
                                <td className="py-2.5 px-2 font-mono tabular-nums text-center font-bold text-amber-900 whitespace-nowrap">
                                  {c.unfulfilledQty}
                                </td>
                                <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                  <div className="inline-flex justify-center">
                                    <StatusBlock
                                      status={c.status}
                                      overDeliveryQty={c.overDeliveryQty}
                                      currentStock={c.currentStock}
                                      compact
                                    />
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                  <div className="inline-flex justify-center">
                                    <OrderRowActionMenu
                                      orderNo={c.item.orderNo}
                                      modelCode={c.item.modelCode}
                                      canCancelTail={canEditOrders && c.unfulfilledQty > 0}
                                      canDeleteOrder={canDeleteOrders}
                                      onCancelTail={() => onCancelTail(c)}
                                      onDeleteOrder={() => setConfirmDeleteOrderId(c.item.orderId)}
                                    />
                                  </div>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <div className="py-20 text-center text-slate-500 text-base">
                    请从左侧选择一张订单查看型号明细。
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}

      <ExportSupplierModal
        open={exportOpen}
        supplierName={activeSupplier?.name || '全部供应商'}
        items={filteredItems}
        onClose={() => setExportOpen(false)}
      />

      <POOriginalUploadModal
        open={poUploadModalOpen}
        onClose={() => setPoUploadModalOpen(false)}
      />

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />

      <ConfirmModal
        open={Boolean(confirmDeleteOrderId)}
        title="确认删除订单"
        message={(() => {
          if (!confirmDeleteOrderId) return '';
          const order = data.orders.find((o) => o.id === confirmDeleteOrderId);
          const itemCount = data.orderItems.filter((i) => i.orderId === confirmDeleteOrderId).length;
          const moveCount = data.stockMovements.filter((m) => m.orderId === confirmDeleteOrderId).length;
          const label = order ? ` ${order.orderNo}` : '';
          if (moveCount > 0) {
            return `订单${label} 包含 ${itemCount} 行型号及 ${moveCount} 条入仓/装柜流水，删除后这些关联数据将一并清除且无法恢复，确定删除吗？`;
          }
          return `确定删除订单${label}（共 ${itemCount} 行型号）吗？删除后无法恢复。`;
        })()}
        danger
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDeleteOrderId(null)}
      />
    </div>
  );
};
