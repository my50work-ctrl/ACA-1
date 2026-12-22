import { getTodayDateStr, isValidDateStr, parseOrderFileName } from './orderMath';

export interface ParsedPOHeaderMeta {
  orderNo: string;
  supplierName: string;
  projectCode: string;
  plannedDeliveryDate: string;
  orderDate: string;
  warehouseNote: string;
  explainNote: string;
  orderNote: string;
  headerRowIndex: number; // 1-indexed Excel row number, 0 if not detected
  headerMatchedColumns: string[];
  sheetDeclaredTotal: number | null;
  isPurchaseOrderLayout: boolean;
}

export interface ParsedPORow {
  rowIndex: number; // 1-indexed Excel row number
  supplierName: string;
  orderNo: string;
  orderDate: string;
  projectCode: string;
  modelCode: string;
  orderQtyRaw: string;
  plannedDeliveryDate: string;
  spec: string;
  packCapacity: string;
  boxCount: string;
  rawNote: string;
  note: string;
}

export interface ParsedPOMatrixResult {
  meta: ParsedPOHeaderMeta;
  rows: ParsedPORow[];
}

type ColumnKey =
  | 'modelCode'
  | 'qty'
  | 'spec'
  | 'packCapacity'
  | 'note'
  | 'supplierName'
  | 'orderNo'
  | 'boxCount'
  | 'orderDate'
  | 'plannedDeliveryDate'
  | 'projectCode';

const HEADER_ALIASES: Record<ColumnKey, string[]> = {
  modelCode: ['sku', '型号', '产品编号', '货号', '产品型号', '物料编码', '编码', '品号'],
  qty: ['数量套', '数量', '订单数量', '采购数量', '订购数量', '总数', 'qty', 'quantity'],
  spec: ['规格及要求', '规格要求', '规格', '要求', '产品规格', '说明及要求'],
  packCapacity: ['箱容', '每箱数量', '装箱数', '单箱数量', '每箱', 'pcs/ctn'],
  note: ['备注', '说明', 'remark', 'remarks', 'note'],
  supplierName: ['厂商', '供应商', '工厂', '供应厂商', '厂家', 'supplier', 'vendor'],
  orderNo: ['订单号', '采购单号', '订购单号', 'po号', 'po', 'pono', 'orderno'],
  boxCount: ['箱数', '总箱数', '件数', 'ctn', 'ctns'],
  orderDate: ['下单日期', '订购日期', '采购日期', '订单日期'],
  plannedDeliveryDate: ['计划交货日期', '交货日期', '交期', 'deliverydate', 'delivery'],
  projectCode: ['项目', '买方', '项目编码', '团队', 'buyer'],
};

function normalizeHeaderLabel(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s()（）【】\[\]:：_—\-·.]/g, '');
}

function normalizeCellText(raw: unknown): string {
  return String(raw ?? '').trim();
}

export function normalizeFlexibleDate(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';

  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && isValidDateStr(s)) return s;

  // YYYY. 12. 15 / YYYY.12.15 / YYYY / 12 / 15 / YYYY-12-5
  const ymd = s.match(/(\d{4})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})/);
  if (ymd) {
    const candidate = `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
    if (isValidDateStr(candidate)) return candidate;
  }

  // YYYY年12月15日
  const cn = s.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
  if (cn) {
    const candidate = `${cn[1]}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}`;
    if (isValidDateStr(candidate)) return candidate;
  }

  // M/D/YYYY or D/M/YYYY (prefer M/D/YYYY when first <= 12, swap if first > 12)
  const mdy4 = s.match(/^(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4})$/);
  if (mdy4) {
    const p1 = Number(mdy4[1]);
    const p2 = Number(mdy4[2]);
    const year = mdy4[3];
    const m = p1 > 12 && p2 <= 12 ? p2 : p1;
    const d = p1 > 12 && p2 <= 12 ? p1 : p2;
    const candidate = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (isValidDateStr(candidate)) return candidate;
  }

  // M/D/YY (SheetJS default US short date output such as "8/7/25", "8/13/25", "9/26/25")
  const mdy2 = s.match(/^(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{2})$/);
  if (mdy2) {
    const p1 = Number(mdy2[1]);
    const p2 = Number(mdy2[2]);
    const yy = Number(mdy2[3]);
    const fullYear = yy >= 70 ? 1900 + yy : 2000 + yy;
    const m = p1 > 12 && p2 <= 12 ? p2 : p1;
    const d = p1 > 12 && p2 <= 12 ? p1 : p2;
    const candidate = `${fullYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (isValidDateStr(candidate)) return candidate;
  }

  // Excel serial number (e.g. 46371 or 45876.5)
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const serial = Number(s);
    const utcDays = Math.floor(serial - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    const candidate = `${y}-${m}-${d}`;
    if (isValidDateStr(candidate)) return candidate;
  }

  return s;
}

function matchHeaderColumn(cellText: string): ColumnKey | null {
  const norm = normalizeHeaderLabel(cellText);
  if (!norm) return null;

  // Exact normalized alias match first
  for (const key of Object.keys(HEADER_ALIASES) as ColumnKey[]) {
    if (HEADER_ALIASES[key].includes(norm)) {
      return key;
    }
  }

  // Partial match for common variants like "数量(PCS)" or "数量(套)" or "SKU型号"
  if (norm.startsWith('数量') || norm.startsWith('订单数量') || norm.startsWith('采购数量')) {
    return 'qty';
  }
  if (norm.includes('sku') || norm.includes('产品编号') || norm.includes('型号')) {
    return 'modelCode';
  }
  if (norm.includes('规格')) {
    return 'spec';
  }
  if (norm.includes('箱容')) {
    return 'packCapacity';
  }
  if (norm.includes('箱数')) {
    return 'boxCount';
  }
  if (norm.includes('供应商') || norm.includes('厂商')) {
    return 'supplierName';
  }
  if (norm.includes('采购单号') || norm.includes('订单号')) {
    return 'orderNo';
  }
  if (norm.includes('计划交货') || norm.includes('交货日期')) {
    return 'plannedDeliveryDate';
  }
  if (norm.includes('下单日期') || norm.includes('采购日期')) {
    return 'orderDate';
  }
  if (norm.includes('备注')) {
    return 'note';
  }
  return null;
}

export function detectPOHeaderRow(matrix: unknown[][]): {
  rowIdx: number;
  columnMap: Partial<Record<ColumnKey, number>>;
  matchedLabels: string[];
} | null {
  const maxScan = Math.min(matrix.length, 35);
  let best: {
    rowIdx: number;
    score: number;
    columnMap: Partial<Record<ColumnKey, number>>;
    matchedLabels: string[];
  } | null = null;

  for (let r = 0; r < maxScan; r += 1) {
    const row = matrix[r] || [];
    const columnMap: Partial<Record<ColumnKey, number>> = {};
    const matchedLabels: string[] = [];

    for (let c = 0; c < row.length; c += 1) {
      const text = normalizeCellText(row[c]);
      if (!text || text.length > 24) continue;
      const key = matchHeaderColumn(text);
      if (key && columnMap[key] === undefined) {
        columnMap[key] = c;
        matchedLabels.push(text);
      }
    }

    const hasModel = columnMap.modelCode !== undefined;
    const hasQty = columnMap.qty !== undefined;
    const score = matchedLabels.length + (hasModel ? 3 : 0) + (hasQty ? 3 : 0);

    if (hasModel && hasQty) {
      if (!best || score > best.score) {
        best = { rowIdx: r, score, columnMap, matchedLabels };
      }
    }
  }

  if (!best) return null;
  return {
    rowIdx: best.rowIdx,
    columnMap: best.columnMap,
    matchedLabels: best.matchedLabels,
  };
}

function findNextNonEmpty(row: unknown[], startCol: number): string {
  for (let c = startCol + 1; c < row.length; c += 1) {
    const v = normalizeCellText(row[c]);
    if (v) return v;
  }
  return '';
}

function extractNumericValue(raw: unknown): number | null {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/,/g, '')
    .replace(/套|个|件|pcs/gi, '')
    .trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function isSummaryOrFooterRow(row: unknown[], modelCell: string): 'total' | 'stop' | null {
  const firstNonEmpty = row.map((v) => normalizeCellText(v)).find(Boolean) || '';
  const compactFirst = firstNonEmpty.replace(/[\s:：]/g, '');
  const compactModel = modelCell.replace(/[\s:：]/g, '');

  if (/^(合计|总计|小计|total|subtotal)$/i.test(compactFirst) || /^(合计|总计|小计|total|subtotal)$/i.test(compactModel)) {
    return 'total';
  }
  if (/^(注[:：]|注意[:：]|备注[:：]|条款[:：]|条款$)/.test(firstNonEmpty) || /^(注|条款)$/.test(compactFirst)) {
    return 'stop';
  }
  // Numbered legal terms / footer paragraphs below table
  if (/^[1-9]\d*[、.]/.test(firstNonEmpty) && firstNonEmpty.length > 18) {
    return 'stop';
  }
  // Summary label with embedded colon like "合计: 5738"
  if (/^(合计|总计|小计)\s*[:：]/.test(firstNonEmpty)) {
    return 'total';
  }
  return null;
}

export function buildItemDetailNote(parts: {
  spec?: string;
  packCapacity?: string;
  boxCount?: string;
  rawNote?: string;
}): string {
  const segments: string[] = [];
  if (parts.spec?.trim()) segments.push(`规格：${parts.spec.trim()}`);
  if (parts.packCapacity?.trim()) segments.push(`箱容：${parts.packCapacity.trim()}`);
  if (parts.boxCount?.trim()) segments.push(`箱数：${parts.boxCount.trim()}`);
  if (parts.rawNote?.trim()) segments.push(`备注：${parts.rawNote.trim()}`);
  return segments.join('；').slice(0, 500);
}

function extractTopMetadata(matrix: unknown[][], headerRowIdx: number): {
  topOrderNo: string;
  buyerCode: string;
  deliveryDate: string;
  orderDate: string;
  warehouseNote: string;
  explainNote: string;
} {
  let topOrderNo = '';
  let buyerCode = '';
  let deliveryDate = '';
  let orderDate = '';
  let warehouseNote = '';
  let explainNote = '';

  const poPattern = /\b([A-Za-z0-9]{2,}-[A-Za-z0-9]*PO[A-Za-z0-9-]*)\b/i;

  for (let r = 0; r < headerRowIdx; r += 1) {
    const row = matrix[r] || [];
    for (let c = 0; c < row.length; c += 1) {
      const cell = normalizeCellText(row[c]);
      if (!cell) continue;

      if (!topOrderNo) {
        const poMatch = cell.match(poPattern);
        if (poMatch) {
          topOrderNo = poMatch[1].toUpperCase();
        }
      }

      if (!buyerCode && /buyer|买方/i.test(cell)) {
        const inline = cell.match(/(?:buyer\s*)?(?:买方)?\s*[:：]\s*(.+)$/i);
        const val = inline?.[1]?.trim() || findNextNonEmpty(row, c);
        if (val) buyerCode = val.toUpperCase();
      }

      if (!deliveryDate && /delivery|交货日期|交期/i.test(cell) && !/三天前|请按/.test(cell)) {
        const inline = cell.match(/(?:delivery\s*)?(?:交货日期|交期)?\s*[:：]\s*(.+)$/i);
        const rawVal = inline?.[1]?.trim() || findNextNonEmpty(row, c);
        const parsed = normalizeFlexibleDate(rawVal);
        if (isValidDateStr(parsed)) deliveryDate = parsed;
      }

      if (!orderDate && /(?:下单日期|采购日期|订购日期|order\s*date)/i.test(cell)) {
        const inline = cell.match(/[:：]\s*(.+)$/);
        const rawVal = inline?.[1]?.trim() || findNextNonEmpty(row, c);
        const parsed = normalizeFlexibleDate(rawVal);
        if (isValidDateStr(parsed)) orderDate = parsed;
      }

      if (!explainNote && /explain|说明/i.test(cell)) {
        const inline = cell.match(/(?:explain\s*)?(?:说明)?\s*[:：]\s*(.+)$/i);
        const val = inline?.[1]?.trim() || findNextNonEmpty(row, c);
        if (val) explainNote = val;
      }

      if (!warehouseNote && /目的仓/.test(cell)) {
        const cleaned = cell.replace(/^\d+\s*[、.]\s*/, '').trim();
        warehouseNote = cleaned;
      }
    }
  }

  return { topOrderNo, buyerCode, deliveryDate, orderDate, warehouseNote, explainNote };
}

function extractDateFromOrderNo(orderNo: string): string {
  const m = String(orderNo || '').match(/PO(\d{4})(\d{2})(\d{2})/i);
  if (!m) return '';
  const candidate = `${m[1]}-${m[2]}-${m[3]}`;
  return isValidDateStr(candidate) ? candidate : '';
}

export function parseOrderMatrix(matrix: unknown[][], fileName: string): ParsedPOMatrixResult {
  const fileParsed = parseOrderFileName(fileName);
  const headerInfo = detectPOHeaderRow(matrix);

  if (!headerInfo) {
    return {
      meta: {
        orderNo: fileParsed.orderNo,
        supplierName: fileParsed.supplierName,
        projectCode: fileParsed.projectCode,
        plannedDeliveryDate: '',
        orderDate: extractDateFromOrderNo(fileParsed.orderNo) || getTodayDateStr(),
        warehouseNote: '',
        explainNote: '',
        orderNote: '',
        headerRowIndex: 0,
        headerMatchedColumns: [],
        sheetDeclaredTotal: null,
        isPurchaseOrderLayout: false,
      },
      rows: [],
    };
  }

  const { rowIdx, columnMap, matchedLabels } = headerInfo;
  const topMeta = extractTopMetadata(matrix, rowIdx);

  const rows: ParsedPORow[] = [];
  let sheetDeclaredTotal: number | null = null;
  let firstSupplierInRows = '';
  let firstOrderNoInRows = '';
  let firstProjectInRows = '';
  let firstOrderDateInRows = '';
  let firstDeliveryInRows = '';

  const getCell = (row: unknown[], key: ColumnKey): string => {
    const col = columnMap[key];
    if (col === undefined) return '';
    return normalizeCellText(row[col]);
  };

  for (let r = rowIdx + 1; r < matrix.length; r += 1) {
    const row = matrix[r] || [];
    const hasAnyValue = row.some((v) => normalizeCellText(v) !== '');
    if (!hasAnyValue) continue;

    const modelCode = getCell(row, 'modelCode');
    const footerKind = isSummaryOrFooterRow(row, modelCode);

    if (footerKind === 'total') {
      // Grab declared total from the qty column if present, otherwise first numeric cell after label.
      // Continue scanning instead of breaking so rows under intermediate subtotals/group totals are not lost.
      const firstLabel = (row.map((v) => normalizeCellText(v)).find(Boolean) || '').replace(/[\s:：]/g, '');
      const isSubtotal = /^(小计|subtotal)$/i.test(firstLabel) || /^(小计|subtotal)$/i.test(modelCode.replace(/[\s:：]/g, ''));
      if (!isSubtotal || sheetDeclaredTotal === null) {
        const qtyCol = columnMap.qty;
        const declaredFromQty = qtyCol !== undefined ? extractNumericValue(row[qtyCol]) : null;
        if (declaredFromQty !== null) {
          sheetDeclaredTotal = declaredFromQty;
        } else {
          for (const v of row) {
            const n = extractNumericValue(v);
            if (n !== null && n > 0) {
              sheetDeclaredTotal = n;
              break;
            }
          }
        }
      }
      continue;
    }

    if (footerKind === 'stop') {
      break;
    }

    const rawQty = getCell(row, 'qty');
    const spec = getCell(row, 'spec');
    const packCapacity = getCell(row, 'packCapacity');
    const boxCount = getCell(row, 'boxCount');
    const rawNote = getCell(row, 'note');
    const rowSupplier = getCell(row, 'supplierName');
    const rowOrderNo = getCell(row, 'orderNo').toUpperCase();
    const rowProject = getCell(row, 'projectCode').toUpperCase();
    const rowOrderDateRaw = getCell(row, 'orderDate');
    const rowDeliveryRaw = getCell(row, 'plannedDeliveryDate');

    // Skip rows with neither SKU nor quantity (e.g., stray border/note rows)
    if (!modelCode && !rawQty) continue;

    const rowOrderDate = normalizeFlexibleDate(rowOrderDateRaw);
    const rowDelivery = normalizeFlexibleDate(rowDeliveryRaw);

    if (!firstSupplierInRows && rowSupplier) firstSupplierInRows = rowSupplier;
    if (!firstOrderNoInRows && rowOrderNo) firstOrderNoInRows = rowOrderNo;
    if (!firstProjectInRows && rowProject) firstProjectInRows = rowProject;
    if (!firstOrderDateInRows && isValidDateStr(rowOrderDate)) firstOrderDateInRows = rowOrderDate;
    if (!firstDeliveryInRows && isValidDateStr(rowDelivery)) firstDeliveryInRows = rowDelivery;

    const resolvedSupplier = rowSupplier || fileParsed.supplierName || '';
    const resolvedOrderNo = rowOrderNo || topMeta.topOrderNo || fileParsed.orderNo || '';
    const resolvedProject = rowProject || topMeta.buyerCode || fileParsed.projectCode || '';
    const resolvedOrderDate = rowOrderDate || topMeta.orderDate || extractDateFromOrderNo(resolvedOrderNo) || '';
    const resolvedDelivery = rowDelivery || topMeta.deliveryDate || '';

    const note = buildItemDetailNote({
      spec,
      packCapacity,
      boxCount,
      rawNote,
    });

    rows.push({
      rowIndex: r + 1,
      supplierName: resolvedSupplier,
      orderNo: resolvedOrderNo,
      orderDate: resolvedOrderDate,
      projectCode: resolvedProject,
      modelCode,
      orderQtyRaw: rawQty.replace(/,/g, ''),
      plannedDeliveryDate: resolvedDelivery,
      spec,
      packCapacity,
      boxCount,
      rawNote,
      note,
    });
  }

  const orderNoteParts = [topMeta.warehouseNote, topMeta.explainNote].filter(Boolean);
  const resolvedTopOrderNo = firstOrderNoInRows || topMeta.topOrderNo || fileParsed.orderNo || '';
  const resolvedTopSupplier = firstSupplierInRows || fileParsed.supplierName || '';
  const resolvedTopProject = firstProjectInRows || topMeta.buyerCode || fileParsed.projectCode || '';
  const resolvedTopDelivery = firstDeliveryInRows || topMeta.deliveryDate || '';
  const resolvedTopOrderDate =
    firstOrderDateInRows ||
    topMeta.orderDate ||
    extractDateFromOrderNo(resolvedTopOrderNo) ||
    getTodayDateStr();

  return {
    meta: {
      orderNo: resolvedTopOrderNo,
      supplierName: resolvedTopSupplier,
      projectCode: resolvedTopProject,
      plannedDeliveryDate: resolvedTopDelivery,
      orderDate: resolvedTopOrderDate,
      warehouseNote: topMeta.warehouseNote,
      explainNote: topMeta.explainNote,
      orderNote: orderNoteParts.join('；').slice(0, 500),
      headerRowIndex: rowIdx + 1,
      headerMatchedColumns: matchedLabels,
      sheetDeclaredTotal,
      isPurchaseOrderLayout: rowIdx > 0,
    },
    rows,
  };
}
