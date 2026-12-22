import { addDaysToDate, getTodayDateStr, isValidDateStr } from './orderMath';
import { normalizeFlexibleDate } from './poExcelParser';

export interface ParsedMasterMovement {
  type: '入仓' | '装柜';
  date: string;
  qty: number;
  note: string;
}

export interface ParsedMasterRow {
  rowIndex: number; // 1-indexed Excel row number
  orderDate: string;
  plannedDeliveryDate: string;
  orderNo: string;
  supplierName: string;
  projectCode: string;
  modelCode: string;
  orderQty: number;
  cancelledQty: number;
  statusRaw: string;
  unfulfilledRaw: string;
  declaredTotalIn: number;
  declaredTotalOut: number;
  declaredStock: number | null;
  note: string;
  movements: ParsedMasterMovement[];
  warnings: string[];
}

export interface ParsedMasterLedgerResult {
  detected: boolean;
  headerRowIndex: number; // 1-indexed
  orderCount: number;
  rowCount: number;
  inboundMoveCount: number;
  outboundMoveCount: number;
  cancelledTailCount: number;
  matchedColumns: string[];
  rows: ParsedMasterRow[];
  outDateColCount: number;
  inDateColCount: number;
}

function normLabel(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s()（）【】\[\]:：_—\-·./]/g, '');
}

function parsePositiveNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }
  const s = String(raw ?? '').trim().replace(/,/g, '');
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseOptionalNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw ?? '').trim().replace(/,/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

interface DateHeaderInfo {
  month: number;
  day: number;
  year?: number;
  rawLabel: string;
}

/**
 * Parses a date column header such as:
 * - "5月17日" / "12月17日"
 * - "2026/7/22" / "2026-07-22" / "2026年9月7日"
 * - "7/22" / "7.22"
 * - Excel serial number (e.g., 46218)
 */
function parseDateHeader(raw: unknown): DateHeaderInfo | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;

  // Full date (including Excel serial)
  const full = normalizeFlexibleDate(s);
  const fullMatch = full.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (fullMatch) {
    return {
      year: Number(fullMatch[1]),
      month: Number(fullMatch[2]),
      day: Number(fullMatch[3]),
      rawLabel: s,
    };
  }

  // Chinese short date: "5月17日" or "5月17"
  const cnShort = s.match(/^(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
  if (cnShort) {
    const m = Number(cnShort[1]);
    const d = Number(cnShort[2]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return { month: m, day: d, rawLabel: s };
    }
  }

  // Slash/dot short date: "7/22" or "7.22" or "7-22"
  const mdShort = s.match(/^(\d{1,2})\s*[\/\-.]\s*(\d{1,2})$/);
  if (mdShort) {
    const m = Number(mdShort[1]);
    const d = Number(mdShort[2]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return { month: m, day: d, rawLabel: s };
    }
  }

  return null;
}

function buildIsoDate(year: number, month: number, day: number): string {
  const cand = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (isValidDateStr(cand)) return cand;
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

function extractFullDatesFromCells(cells: unknown[]): { year: number; month: number; day: number; iso: string }[] {
  const results: { year: number; month: number; day: number; iso: string }[] = [];
  for (const raw of cells) {
    const s = String(raw ?? '').trim();
    if (!s) continue;
    const normalized = normalizeFlexibleDate(s);
    const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      results.push({
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        iso: normalized,
      });
    }
  }
  return results;
}

function resolveMovementDate(
  header: DateHeaderInfo,
  orderDate: string,
  rowHintDates: { year: number; month: number; day: number; iso: string }[],
  fallbackYear: number
): string {
  if (header.year) {
    return buildIsoDate(header.year, header.month, header.day);
  }
  // Prefer exact month+day match from the row's full date columns (e.g. 入库日期 / 装柜日期)
  const exactHint = rowHintDates.find((h) => h.month === header.month && h.day === header.day);
  if (exactHint) {
    return exactHint.iso;
  }
  // Otherwise infer year from orderDate (handle year rollover, e.g. Dec 2025 order shipped Jan 2026)
  const orderMatch = orderDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (orderMatch) {
    const oYear = Number(orderMatch[1]);
    const oMonth = Number(orderMatch[2]);
    const inferredYear = header.month < oMonth - 1 ? oYear + 1 : oYear;
    return buildIsoDate(inferredYear, header.month, header.day);
  }
  return buildIsoDate(fallbackYear, header.month, header.day);
}

/**
 * Parses the user's wide manual Excel reconciliation master sheet (`订单总表` / 对账总表).
 * Supports both 2-row merged headers (`入库日期`, `装柜日期`, `装柜数（实出数）`) and flat 1-row headers.
 */
export function parseMasterOrderMatrix(
  matrix: unknown[][],
  defaultYear = Number(getTodayDateStr().slice(0, 4))
): ParsedMasterLedgerResult {
  const empty: ParsedMasterLedgerResult = {
    detected: false,
    headerRowIndex: 0,
    orderCount: 0,
    rowCount: 0,
    inboundMoveCount: 0,
    outboundMoveCount: 0,
    cancelledTailCount: 0,
    matchedColumns: [],
    rows: [],
    outDateColCount: 0,
    inDateColCount: 0,
  };

  if (!matrix || matrix.length < 2) return empty;

  const maxScan = Math.min(6, matrix.length);
  let headerRowIdx = -1;
  let colOrderDate = -1;
  let colOrderNo = -1;
  let colSupplier = -1;
  let colStatus = -1;
  let colProject = -1;
  let colModel = -1;
  let colOrderQty = -1;
  let colOutTotal = -1;
  let colInTotal = -1;
  let colStock = -1;
  let colUnfulfilled = -1;
  let colNote = -1;

  for (let r = 0; r < maxScan; r++) {
    const row = matrix[r] || [];
    let tmpOrderNo = -1;
    let tmpModel = -1;
    let tmpQty = -1;
    let tmpDate = -1;
    let tmpSupplier = -1;
    let tmpStatus = -1;
    let tmpProject = -1;
    let tmpOutTotal = -1;
    let tmpInTotal = -1;
    let tmpStock = -1;
    let tmpUnfulfilled = -1;
    let tmpNote = -1;

    for (let c = 0; c < row.length; c++) {
      const n = normLabel(row[c]);
      if (!n) continue;
      if (tmpOrderNo === -1 && (n === '采购单号' || n === '订单号' || n === '订购单号' || n === 'po号')) {
        tmpOrderNo = c;
      } else if (
        tmpModel === -1 &&
        (n === '产品编号' || n === '产品型号' || n === '型号' || n === 'sku' || n === '货号')
      ) {
        tmpModel = c;
      } else if (
        tmpQty === -1 &&
        (n === '采购总数' || n === '总数量' || n === '采购数量' || n === '订单数量' || n === '数量')
      ) {
        tmpQty = c;
      } else if (
        tmpDate === -1 &&
        (n === '日期' || n === '下单日期' || n === '采购日期' || n === '订单日期')
      ) {
        tmpDate = c;
      } else if (
        tmpSupplier === -1 &&
        (n === '供应商' || n === '厂商' || n === '工厂' || n === '厂家')
      ) {
        tmpSupplier = c;
      } else if (tmpStatus === -1 && (n === '产品状态' || n === '状态')) {
        tmpStatus = c;
      } else if (tmpProject === -1 && (n === '项目' || n === '项目编码' || n === '买方')) {
        tmpProject = c;
      } else if (n === '装柜总数' || n === '累计装柜' || n === '出货总数' || n === '实出总数') {
        tmpOutTotal = c;
      } else if (n === '入仓总数' || n === '入库总数' || n === '累计入仓' || n === '累计入库') {
        tmpInTotal = c;
      } else if (tmpStock === -1 && (n === '在仓数' || n === '库存数' || n === '当前库存' || n.endsWith('在仓数'))) {
        tmpStock = c;
      } else if (
        tmpUnfulfilled === -1 &&
        (n === '最新欠数' || n === '最新总欠数' || n === '未交欠数' || n === '未交数' || n === '欠数')
      ) {
        tmpUnfulfilled = c;
      } else if (n === '备注' || n === '说明') {
        tmpNote = c; // take rightmost note if duplicated
      }
    }

    if (tmpOrderNo !== -1 && tmpModel !== -1 && tmpQty !== -1) {
      headerRowIdx = r;
      colOrderDate = tmpDate;
      colOrderNo = tmpOrderNo;
      colSupplier = tmpSupplier;
      colStatus = tmpStatus;
      colProject = tmpProject;
      colModel = tmpModel;
      colOrderQty = tmpQty;
      colOutTotal = tmpOutTotal;
      colInTotal = tmpInTotal;
      colStock = tmpStock;
      colUnfulfilled = tmpUnfulfilled;
      colNote = tmpNote;
      break;
    }
  }

  if (headerRowIdx === -1) return empty;

  // Check if sub-header row exists right below headerRowIdx (e.g., merged row 1 has "入库日期" / "装柜数（实出数）" / "在仓数" / "最新欠数")
  // Never treat a row that already holds an orderNo or modelCode value as a sub-header row.
  const subRow = matrix[headerRowIdx + 1] || [];
  let dataStartIdx = headerRowIdx + 1;
  let subRowHasLabels = false;
  const subHasDataKey =
    Boolean(String(subRow[colOrderNo] ?? '').trim()) ||
    Boolean(String(subRow[colModel] ?? '').trim());
  if (!subHasDataKey) {
    for (let c = 0; c < subRow.length; c++) {
      const n = normLabel(subRow[c]);
      if (
        n === '一次' ||
        n === '二次' ||
        n === '三次' ||
        n === '总数量' ||
        n === '最新总欠数' ||
        n.endsWith('在仓数') ||
        parseDateHeader(subRow[c]) !== null
      ) {
        subRowHasLabels = true;
        break;
      }
    }
  }
  if (subRowHasLabels) {
    dataStartIdx = headerRowIdx + 2;
    // Also check if `总数量` / `最新总欠数` / `在仓数` live on subRow instead of headerRow
    for (let c = 0; c < subRow.length; c++) {
      const n = normLabel(subRow[c]);
      if (!n) continue;
      if (colOutTotal === -1 && (n === '装柜总数' || n === '累计装柜')) colOutTotal = c;
      if (colInTotal === -1 && (n === '入仓总数' || n === '入库总数' || n === '累计入仓')) colInTotal = c;
      if (colStock === -1 && (n === '在仓数' || n.endsWith('在仓数'))) colStock = c;
      if (colUnfulfilled === -1 && (n === '最新总欠数' || n === '最新欠数')) colUnfulfilled = c;
    }
  }

  const headerRow = matrix[headerRowIdx] || [];
  const labelRow = subRowHasLabels ? subRow : headerRow;

  // Identify "入库日期" and "装柜日期" text-date hint columns (values like "一次", "二次", "三次"...)
  const inDateHintCols: number[] = [];
  const outDateHintCols: number[] = [];
  if (subRowHasLabels) {
    let activeGroup: 'inDate' | 'outDate' | 'outQty' | 'other' = 'other';
    const maxCols = Math.max(headerRow.length, subRow.length);
    for (let c = 0; c < maxCols; c++) {
      const top = normLabel(headerRow[c]);
      if (top) {
        if (top.includes('入库日期') || top.includes('入仓日期')) activeGroup = 'inDate';
        else if (top.includes('装柜日期') || top.includes('出货日期')) activeGroup = 'outDate';
        else if (top.includes('装柜数') || top.includes('实出数') || top.includes('出货数')) activeGroup = 'outQty';
        else activeGroup = 'other';
      }
      const sub = normLabel(subRow[c]);
      if (sub.includes('次') || sub === '第一次' || sub === '第二次') {
        if (activeGroup === 'inDate') inDateHintCols.push(c);
        else if (activeGroup === 'outDate') outDateHintCols.push(c);
      }
    }
  }

  // Identify outbound (装柜数) and inbound (入仓数) date-matrix columns
  // - Outbound matrix: date headers left of `colOutTotal` (or before `colInTotal` if no `colOutTotal`)
  // - Inbound matrix: date headers between `colOutTotal` and `colInTotal`
  const outDateCols: { col: number; info: DateHeaderInfo }[] = [];
  const inDateCols: { col: number; info: DateHeaderInfo }[] = [];
  const rightBoundOut = colOutTotal !== -1 ? colOutTotal : colInTotal !== -1 ? colInTotal : 0;

  for (let c = 0; c < Math.max(headerRow.length, labelRow.length); c++) {
    // Skip hint columns & core fixed columns
    if (
      inDateHintCols.includes(c) ||
      outDateHintCols.includes(c) ||
      c === colOrderDate ||
      c === colOrderNo ||
      c === colSupplier ||
      c === colStatus ||
      c === colProject ||
      c === colModel ||
      c === colOrderQty ||
      c === colOutTotal ||
      c === colInTotal ||
      c === colStock ||
      c === colUnfulfilled ||
      c === colNote
    ) {
      continue;
    }

    const info = parseDateHeader(labelRow[c]) || parseDateHeader(headerRow[c]);
    if (!info) continue;

    if (colOutTotal !== -1 && c < colOutTotal) {
      outDateCols.push({ col: c, info });
    } else if (colOutTotal !== -1 && colInTotal !== -1 && c > colOutTotal && c < colInTotal) {
      inDateCols.push({ col: c, info });
    } else if (colOutTotal === -1 && colInTotal !== -1 && c < rightBoundOut) {
      inDateCols.push({ col: c, info });
    }
  }

  const matchedColumns: string[] = [];
  if (colOrderDate !== -1) matchedColumns.push('日期');
  if (colOrderNo !== -1) matchedColumns.push('采购单号');
  if (colSupplier !== -1) matchedColumns.push('供应商');
  if (colStatus !== -1) matchedColumns.push('产品状态');
  if (colProject !== -1) matchedColumns.push('项目');
  if (colModel !== -1) matchedColumns.push('产品编号');
  if (colOrderQty !== -1) matchedColumns.push('采购总数');
  if (outDateCols.length > 0) matchedColumns.push(`装柜日期列(${outDateCols.length})`);
  if (colOutTotal !== -1) matchedColumns.push('装柜总数');
  if (inDateCols.length > 0) matchedColumns.push(`入仓日期列(${inDateCols.length})`);
  if (colInTotal !== -1) matchedColumns.push('入仓总数');
  if (colStock !== -1) matchedColumns.push('在仓数');
  if (colUnfulfilled !== -1) matchedColumns.push('最新欠数');
  if (colNote !== -1) matchedColumns.push('备注');

  const rows: ParsedMasterRow[] = [];
  const orderSet = new Set<string>();
  let inboundMoveCount = 0;
  let outboundMoveCount = 0;
  let cancelledTailCount = 0;

  for (let r = dataStartIdx; r < matrix.length; r++) {
    const rawRow = matrix[r] || [];
    const orderNo = String(rawRow[colOrderNo] ?? '').trim().toUpperCase();
    const modelCode = String(rawRow[colModel] ?? '').trim();
    const orderQty = parsePositiveNumber(rawRow[colOrderQty]);

    // Skip empty or subtotal/footer rows
    if (!orderNo && !modelCode) continue;
    if (/^(合计|总计|小计|total)/i.test(orderNo) || /^(合计|总计|小计|total)/i.test(modelCode)) {
      continue;
    }
    if (!orderNo || !modelCode || orderQty <= 0) continue;

    const rawDate = colOrderDate !== -1 ? normalizeFlexibleDate(rawRow[colOrderDate]) : '';
    const orderDate = isValidDateStr(rawDate) ? rawDate : getTodayDateStr();
    const plannedDeliveryDate = addDaysToDate(orderDate, 90);
    const supplierName = colSupplier !== -1 ? String(rawRow[colSupplier] ?? '').trim() : '';
    const projectCode = colProject !== -1 ? String(rawRow[colProject] ?? '').trim().toUpperCase() : '';
    const statusRaw = colStatus !== -1 ? String(rawRow[colStatus] ?? '').trim() : '';
    const unfulfilledRaw = colUnfulfilled !== -1 ? String(rawRow[colUnfulfilled] ?? '').trim() : '';
    const note = colNote !== -1 ? String(rawRow[colNote] ?? '').trim() : '';

    const inHintDates = extractFullDatesFromCells(inDateHintCols.map((c) => rawRow[c]));
    const outHintDates = extractFullDatesFromCells(outDateHintCols.map((c) => rawRow[c]));

    const movements: ParsedMasterMovement[] = [];
    let matrixInSum = 0;
    let matrixOutSum = 0;

    for (const dc of inDateCols) {
      const q = parsePositiveNumber(rawRow[dc.col]);
      if (q > 0) {
        const dt = resolveMovementDate(dc.info, orderDate, inHintDates, defaultYear);
        movements.push({ type: '入仓', date: dt, qty: q, note: '总订单表导入' });
        matrixInSum += q;
      }
    }

    for (const dc of outDateCols) {
      const q = parsePositiveNumber(rawRow[dc.col]);
      if (q > 0) {
        const dt = resolveMovementDate(dc.info, orderDate, outHintDates, defaultYear);
        movements.push({ type: '装柜', date: dt, qty: q, note: '总订单表导入' });
        matrixOutSum += q;
      }
    }

    const declaredTotalIn = colInTotal !== -1 ? parsePositiveNumber(rawRow[colInTotal]) : matrixInSum;
    const declaredTotalOut = colOutTotal !== -1 ? parsePositiveNumber(rawRow[colOutTotal]) : matrixOutSum;
    const declaredStock = colStock !== -1 ? parseOptionalNumber(rawRow[colStock]) : null;
    const warnings: string[] = [];

    // Fallback when summary totals exist without date-column split quantities
    if (declaredTotalIn > 0 && matrixInSum === 0) {
      const dt = inHintDates[0]?.iso || orderDate;
      movements.push({ type: '入仓', date: dt, qty: declaredTotalIn, note: '总订单表入仓汇总' });
      matrixInSum = declaredTotalIn;
      warnings.push('按入仓总数补录 1 笔汇总流水');
    } else if (declaredTotalIn > 0 && Math.abs(declaredTotalIn - matrixInSum) > 0.001) {
      warnings.push(`入仓总数(${declaredTotalIn})与日期列合计(${matrixInSum})不一致`);
    }

    if (declaredTotalOut > 0 && matrixOutSum === 0) {
      const dt = outHintDates[0]?.iso || orderDate;
      movements.push({ type: '装柜', date: dt, qty: declaredTotalOut, note: '总订单表装柜汇总' });
      matrixOutSum = declaredTotalOut;
      warnings.push('按装柜总数补录 1 笔汇总流水');
    } else if (declaredTotalOut > 0 && Math.abs(declaredTotalOut - matrixOutSum) > 0.001) {
      warnings.push(`装柜总数(${declaredTotalOut})与日期列合计(${matrixOutSum})不一致`);
    }

    // If inbound wasn't recorded in matrix or total column, yet outbound > inbound (legacy Excel omitted inbound),
    // synthesize matching inbound so stock doesn't go negative and matches declared stock!
    if (matrixOutSum > matrixInSum && (declaredStock === null || declaredStock >= 0)) {
      const targetIn =
        declaredStock !== null && declaredStock >= 0
          ? matrixOutSum + declaredStock
          : matrixOutSum;
      const gap = targetIn - matrixInSum;
      if (gap > 0) {
        const dt = inHintDates[0]?.iso || orderDate;
        movements.push({ type: '入仓', date: dt, qty: gap, note: '按装柜/在仓数自动补齐入仓' });
        matrixInSum += gap;
        warnings.push(`自动补齐入仓 ${gap} 件以平衡装柜`);
      }
    }

    // Sort movements chronologically (入仓 before 装柜 on same day)
    movements.sort((a, b) => {
      const d = a.date.localeCompare(b.date);
      if (d !== 0) return d;
      if (a.type === b.type) return 0;
      return a.type === '入仓' ? -1 : 1;
    });

    // Detect "取消尾数" from status or unfulfilled column
    const isCancelledTail =
      statusRaw.includes('取消尾数') || unfulfilledRaw.includes('取消尾数');
    const cancelledQty = isCancelledTail ? Math.max(0, orderQty - matrixInSum) : 0;
    if (isCancelledTail && cancelledQty > 0) {
      cancelledTailCount += 1;
    }

    inboundMoveCount += movements.filter((m) => m.type === '入仓').length;
    outboundMoveCount += movements.filter((m) => m.type === '装柜').length;
    orderSet.add(orderNo);

    rows.push({
      rowIndex: r + 1,
      orderDate,
      plannedDeliveryDate,
      orderNo,
      supplierName,
      projectCode,
      modelCode,
      orderQty,
      cancelledQty,
      statusRaw,
      unfulfilledRaw,
      declaredTotalIn,
      declaredTotalOut,
      declaredStock,
      note,
      movements,
      warnings,
    });
  }

  return {
    detected: rows.length > 0 || (colOrderNo !== -1 && colModel !== -1 && colOrderQty !== -1),
    headerRowIndex: headerRowIdx + 1,
    orderCount: orderSet.size,
    rowCount: rows.length,
    inboundMoveCount,
    outboundMoveCount,
    cancelledTailCount,
    matchedColumns,
    rows,
    outDateColCount: outDateCols.length,
    inDateColCount: inDateCols.length,
  };
}
