import type { ComputedOrderItem, StockMovement } from '../types';

export interface MatrixMonthFilters {
  outMonthFilter?: string;
  inMonthFilter?: string;
}

export interface ReconciliationDateColumns {
  availableMonths: string[];
  outAvailableMonths: string[];
  inAvailableMonths: string[];
  inDates: string[];
  outDates: string[];
}

export interface ScopedMatrixItem {
  item: ComputedOrderItem;
  scopedTotalOut: number;
  scopedTotalIn: number;
}

export interface DateActivitySummary {
  dates: string[]; // sorted YYYY-MM-DD ascending
  months: string[]; // sorted YYYY-MM descending
  qtyByDate: Record<string, number>;
  countByDate: Record<string, number>;
}

export interface AuditTimelineRow {
  movement: StockMovement;
  runningIn: number;
  runningOut: number;
  runningStock: number;
  runningUnfulfilled: number;
}

export interface GanttBarSegments {
  shippedPct: number;
  inStockPct: number;
  unfulfilledPct: number;
  overPct: number;
  baseQty: number;
}

/**
 * Formats YYYY-MM-DD as compact MM-DD (e.g. 2026-07-15 -> 07-15), or M月D日 when requested.
 */
export function formatShortMonthDay(dateStr: string, chinese = false): string {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateStr || '—';
  if (chinese) {
    return `${Number(m[2])}月${Number(m[3])}日`;
  }
  return `${m[2]}-${m[3]}`;
}

function resolveMonthFilters(
  monthFilterOrOptions: string | MatrixMonthFilters = 'ALL'
): { outMonthFilter: string; inMonthFilter: string } {
  if (typeof monthFilterOrOptions === 'string') {
    const val = monthFilterOrOptions || 'ALL';
    return { outMonthFilter: val, inMonthFilter: val };
  }
  return {
    outMonthFilter: monthFilterOrOptions.outMonthFilter || 'ALL',
    inMonthFilter: monthFilterOrOptions.inMonthFilter || 'ALL',
  };
}

/**
 * Matches a movement date (YYYY-MM-DD) against a filter that can be:
 * - 'ALL' / empty (matches everything)
 * - 'YYYY-MM' (matches whole month)
 * - 'YYYY-MM-DD' (matches exact day)
 */
export function matchesPeriodFilter(dateStr: string, filter: string = 'ALL'): boolean {
  if (!filter || filter === 'ALL') return true;
  if (!dateStr) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(filter)) {
    return dateStr === filter;
  }
  if (/^\d{4}-\d{2}$/.test(filter)) {
    return dateStr.slice(0, 7) === filter;
  }
  return dateStr.startsWith(filter);
}

/**
 * Formats a period filter ('ALL' | 'YYYY-MM' | 'YYYY-MM-DD') into human-readable Chinese text.
 */
export function formatPeriodFilterLabel(filter: string): string {
  if (!filter || filter === 'ALL') return '全部';
  const dayMatch = filter.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dayMatch) return `${dayMatch[1]}-${dayMatch[2]}-${dayMatch[3]}`;
  const monMatch = filter.match(/^(\d{4})-(\d{2})$/);
  if (monMatch) return `${monMatch[1]}年${Number(monMatch[2])}月`;
  return filter;
}

/**
 * Collects unique YYYY-MM months (combined and separately for 入仓/装柜) and sorted active
 * movement dates so the reconciliation matrix only shows dates that actually have activity.
 */
export function buildReconciliationDateColumns(
  items: ComputedOrderItem[],
  monthFilterOrOptions: string | MatrixMonthFilters = 'ALL'
): ReconciliationDateColumns {
  const { outMonthFilter, inMonthFilter } = resolveMonthFilters(monthFilterOrOptions);
  const months = new Set<string>();
  const outMonths = new Set<string>();
  const inMonths = new Set<string>();
  const inDates = new Set<string>();
  const outDates = new Set<string>();

  for (const c of items) {
    for (const mv of c.movements) {
      if (!mv.date) continue;
      const ym = mv.date.slice(0, 7);
      const validYm = /^\d{4}-\d{2}$/.test(ym);
      if (validYm) months.add(ym);

      if (mv.type === '入仓') {
        if (validYm) inMonths.add(ym);
        if (matchesPeriodFilter(mv.date, inMonthFilter)) {
          inDates.add(mv.date);
        }
      } else if (mv.type === '装柜') {
        if (validYm) outMonths.add(ym);
        if (matchesPeriodFilter(mv.date, outMonthFilter)) {
          outDates.add(mv.date);
        }
      }
    }
  }

  return {
    availableMonths: Array.from(months).sort((a, b) => b.localeCompare(a)),
    outAvailableMonths: Array.from(outMonths).sort((a, b) => b.localeCompare(a)),
    inAvailableMonths: Array.from(inMonths).sort((a, b) => b.localeCompare(a)),
    inDates: Array.from(inDates).sort((a, b) => a.localeCompare(b)),
    outDates: Array.from(outDates).sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * Builds an exact day-level activity summary (qty & distinct item count per YYYY-MM-DD)
 * for calendar pickers, allowing users to see every active date down to the day at a glance.
 */
export function buildDateActivitySummary(
  items: ComputedOrderItem[],
  type: '入仓' | '装柜'
): DateActivitySummary {
  const qtyByDate: Record<string, number> = {};
  const itemIdsByDate: Record<string, Set<string>> = {};
  const monthSet = new Set<string>();

  for (const c of items) {
    for (const mv of c.movements) {
      if (mv.type !== type || !mv.date) continue;
      const qty = Number(mv.qty) || 0;
      if (qty <= 0) continue;
      qtyByDate[mv.date] = (qtyByDate[mv.date] || 0) + qty;
      if (!itemIdsByDate[mv.date]) itemIdsByDate[mv.date] = new Set<string>();
      itemIdsByDate[mv.date].add(c.item.id);
      const ym = mv.date.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) monthSet.add(ym);
    }
  }

  const countByDate: Record<string, number> = {};
  for (const [d, set] of Object.entries(itemIdsByDate)) {
    countByDate[d] = set.size;
  }

  return {
    dates: Object.keys(qtyByDate).sort((a, b) => a.localeCompare(b)),
    months: Array.from(monthSet).sort((a, b) => b.localeCompare(a)),
    qtyByDate,
    countByDate,
  };
}

/**
 * Computes scoped outbound/inbound totals for a single order item based on independent
 * outbound and inbound period filters (each supporting 'ALL', 'YYYY-MM', or 'YYYY-MM-DD').
 */
export function computeScopedMovementTotals(
  c: ComputedOrderItem,
  monthFilters: MatrixMonthFilters = {}
): { scopedTotalOut: number; scopedTotalIn: number; hasOutMatch: boolean; hasInMatch: boolean } {
  const { outMonthFilter, inMonthFilter } = resolveMonthFilters(monthFilters);
  let scopedTotalOut = 0;
  let scopedTotalIn = 0;
  let hasOutMatch = false;
  let hasInMatch = false;

  for (const mv of c.movements) {
    if (!mv.date) continue;
    const qty = Number(mv.qty) || 0;
    if (mv.type === '装柜') {
      if (matchesPeriodFilter(mv.date, outMonthFilter)) {
        scopedTotalOut += qty;
        if (qty > 0) hasOutMatch = true;
      }
    } else if (mv.type === '入仓') {
      if (matchesPeriodFilter(mv.date, inMonthFilter)) {
        scopedTotalIn += qty;
        if (qty > 0) hasInMatch = true;
      }
    }
  }

  return { scopedTotalOut, scopedTotalIn, hasOutMatch, hasInMatch };
}

/**
 * Filters rows using independent multi-condition period filters (AND when both are active):
 * - If outMonthFilter is set (YYYY-MM or YYYY-MM-DD), keep only items with 装柜 in that period.
 * - If inMonthFilter is set (YYYY-MM or YYYY-MM-DD), keep only items with 入仓 in that period.
 * Also returns scopedTotalOut / scopedTotalIn reflecting each pane's own filter.
 */
export function filterAndScopeMatrixItems(
  items: ComputedOrderItem[],
  monthFilters: MatrixMonthFilters = {}
): ScopedMatrixItem[] {
  const { outMonthFilter, inMonthFilter } = resolveMonthFilters(monthFilters);
  const result: ScopedMatrixItem[] = [];

  for (const item of items) {
    const scoped = computeScopedMovementTotals(item, { outMonthFilter, inMonthFilter });
    if (outMonthFilter !== 'ALL' && !scoped.hasOutMatch) continue;
    if (inMonthFilter !== 'ALL' && !scoped.hasInMatch) continue;
    result.push({
      item,
      scopedTotalOut: scoped.scopedTotalOut,
      scopedTotalIn: scoped.scopedTotalIn,
    });
  }

  return result;
}

/**
 * Aggregates a single item's movements by YYYY-MM-DD for quick O(1) matrix cell lookup.
 * Multiple movements on the same day of the same type are summed together.
 */
export function aggregateMovementsByDate(movements: StockMovement[]): {
  inByDate: Record<string, number>;
  outByDate: Record<string, number>;
  inList: StockMovement[];
  outList: StockMovement[];
} {
  const inByDate: Record<string, number> = {};
  const outByDate: Record<string, number> = {};
  const inList: StockMovement[] = [];
  const outList: StockMovement[] = [];

  for (const mv of movements) {
    const qty = Number(mv.qty) || 0;
    if (mv.type === '入仓') {
      inList.push(mv);
      inByDate[mv.date] = (inByDate[mv.date] || 0) + qty;
    } else if (mv.type === '装柜') {
      outList.push(mv);
      outByDate[mv.date] = (outByDate[mv.date] || 0) + qty;
    }
  }

  return { inByDate, outByDate, inList, outList };
}

/**
 * Computes proportional Gantt-style stacked bar percentages for one order item.
 * Segments represent: shipped (已装柜), in-warehouse stock (在仓未装), remaining owed (未交欠数).
 */
export function computeGanttSegments(c: ComputedOrderItem): GanttBarSegments {
  const effQty = Math.max(0, c.effectiveQty);
  const baseQty = Math.max(effQty, c.totalIn, c.totalOut, 1);

  const shippedQty = Math.max(0, Math.min(c.totalOut, baseQty));
  const inStockQty = Math.max(0, Math.min(c.currentStock, baseQty - shippedQty));
  const unfulfilledQty = Math.max(0, Math.min(c.unfulfilledQty, baseQty - shippedQty - inStockQty));

  return {
    shippedPct: Math.round((shippedQty / baseQty) * 1000) / 10,
    inStockPct: Math.round((inStockQty / baseQty) * 1000) / 10,
    unfulfilledPct: Math.round((unfulfilledQty / baseQty) * 1000) / 10,
    overPct: c.overDeliveryQty > 0 ? Math.round((c.overDeliveryQty / Math.max(effQty, 1)) * 100) : 0,
    baseQty,
  };
}

/**
 * Builds a chronological running-balance audit ledger for the detail reconciliation modal.
 */
export function buildAuditTimeline(c: ComputedOrderItem): AuditTimelineRow[] {
  const effQty = Math.max(0, c.effectiveQty);
  let runningIn = 0;
  let runningOut = 0;

  return c.movements.map((mv) => {
    const qty = Number(mv.qty) || 0;
    if (mv.type === '入仓') runningIn += qty;
    else if (mv.type === '装柜') runningOut += qty;
    return {
      movement: mv,
      runningIn,
      runningOut,
      runningStock: runningIn - runningOut,
      runningUnfulfilled: Math.max(0, effQty - runningIn),
    };
  });
}

/**
 * Builds flat Excel rows matching the user's reconciliation spreadsheet (with dynamic active dates).
 * Supports independent outbound/inbound month filters and exports scoped totals.
 */
export function buildReconciliationExportRows(
  items: ComputedOrderItem[],
  monthFilterOrOptions: string | MatrixMonthFilters = 'ALL'
): Record<string, string | number>[] {
  const filters = resolveMonthFilters(monthFilterOrOptions);
  const scopedRows = filterAndScopeMatrixItems(items, filters);
  const filteredItems = scopedRows.map((s) => s.item);
  const { inDates, outDates } = buildReconciliationDateColumns(filteredItems, filters);

  return scopedRows.map(({ item: c, scopedTotalOut, scopedTotalIn }) => {
    const { inByDate, outByDate } = aggregateMovementsByDate(c.movements);
    const row: Record<string, string | number> = {
      下单日期: c.order?.orderDate || '',
      采购单号: c.item.orderNo,
      供应商: c.item.supplierName,
      产品状态: c.status,
      项目: c.item.projectCode,
      产品编号: c.item.modelCode,
      采购总数: c.item.orderQty,
      取消尾数: c.item.cancelledQty,
    };

    for (const d of outDates) {
      row[`装柜_${d}`] = outByDate[d] || '';
    }
    row['装柜总数'] = scopedTotalOut;

    for (const d of inDates) {
      row[`入仓_${d}`] = inByDate[d] || '';
    }
    row['入仓总数'] = scopedTotalIn;

    row['在仓数'] = c.currentStock;
    row['最新欠数'] = c.unfulfilledQty;
    row['超送数'] = c.overDeliveryQty;
    row['备注'] = c.item.note || '';
    return row;
  });
}

export interface MatrixDateSortOptions {
  /** Primary date clustering mode: 'out' groups by earliest 装柜 date; 'in' groups by earliest 入仓 date. */
  mode: 'out' | 'in';
  /** Optional clicked date header to pin products having activity on that exact day to the very top. */
  pinDate?: { type: 'out' | 'in'; date: string } | null;
  /** Optional legacy shared YYYY-MM filter. */
  monthFilter?: string;
  /** Independent outbound YYYY-MM filter. */
  outMonthFilter?: string;
  /** Independent inbound YYYY-MM filter. */
  inMonthFilter?: string;
}

function getEarliestMovementDate(
  c: ComputedOrderItem,
  type: '入仓' | '装柜',
  periodFilter: string = 'ALL'
): string {
  let earliest = '';
  for (const mv of c.movements) {
    if (mv.type !== type || !mv.date) continue;
    if (!matchesPeriodFilter(mv.date, periodFilter)) continue;
    if (!earliest || mv.date < earliest) earliest = mv.date;
  }
  return earliest;
}

function getMovementQtyOnDate(
  c: ComputedOrderItem,
  type: '入仓' | '装柜',
  date: string
): number {
  let sum = 0;
  for (const mv of c.movements) {
    if (mv.type === type && mv.date === date) {
      sum += Number(mv.qty) || 0;
    }
  }
  return sum;
}

/**
 * Clusters matrix rows chronologically by movement date so products shipped/received
 * on the same day appear together in order (e.g., all 12/4 items first, then 12/5 items).
 */
export function sortMatrixItemsByDateGroup(
  items: ComputedOrderItem[],
  options: MatrixDateSortOptions
): ComputedOrderItem[] {
  const { mode, pinDate = null, monthFilter = 'ALL' } = options;
  const outMonth = options.outMonthFilter ?? monthFilter;
  const inMonth = options.inMonthFilter ?? monthFilter;
  const primaryType: '装柜' | '入仓' = mode === 'out' ? '装柜' : '入仓';
  const primaryMonth = mode === 'out' ? outMonth : inMonth;
  const secondaryType: '装柜' | '入仓' = mode === 'out' ? '入仓' : '装柜';
  const secondaryMonth = mode === 'out' ? inMonth : outMonth;

  return [...items].sort((a, b) => {
    if (pinDate) {
      const targetType: '装柜' | '入仓' = pinDate.type === 'out' ? '装柜' : '入仓';
      const qa = getMovementQtyOnDate(a, targetType, pinDate.date);
      const qb = getMovementQtyOnDate(b, targetType, pinDate.date);
      const ha = qa > 0 ? 0 : 1;
      const hb = qb > 0 ? 0 : 1;
      if (ha !== hb) return ha - hb;
      if (ha === 0 && qa !== qb) return qb - qa;
    }

    const pa = getEarliestMovementDate(a, primaryType, primaryMonth);
    const pb = getEarliestMovementDate(b, primaryType, primaryMonth);
    if (pa && !pb) return -1;
    if (!pa && pb) return 1;
    if (pa !== pb) return pa.localeCompare(pb);

    const sa = getEarliestMovementDate(a, secondaryType, secondaryMonth);
    const sb = getEarliestMovementDate(b, secondaryType, secondaryMonth);
    if (sa && !sb) return -1;
    if (!sa && sb) return 1;
    if (sa !== sb) return sa.localeCompare(sb);

    const ordCmp = a.item.orderNo.localeCompare(b.item.orderNo, 'zh-CN');
    if (ordCmp !== 0) return ordCmp;
    return a.item.modelCode.localeCompare(b.item.modelCode, 'zh-CN');
  });
}

