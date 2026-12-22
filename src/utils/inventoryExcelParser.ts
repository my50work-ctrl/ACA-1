import { isValidDateStr } from './orderMath';
import { normalizeFlexibleDate } from './poExcelParser';

export interface ParsedInventoryMovementEntry {
  sourceRowIndex: number; // 1-indexed Excel row
  supplierName: string;
  modelCode: string;
  projectCode: string;
  orderNo: string;
  packCapacity: string;
  type: '入仓' | '装柜';
  date: string;
  qty: number;
  boxCount: string;
  isSample: boolean;
  note: string;
  sheetRowInboundTotal: number | null;
  sheetRowBalanceQty: number | null;
  sheetRowBalanceBoxes: number | null;
  sourceRowLabel?: string; // e.g. "6、7" when merged across multiple rows
  mergedCount?: number;
  mergedParts?: number[];
}

export interface ParsedInventoryRowSummary {
  sourceRowIndex: number;
  supplierName: string;
  modelCode: string;
  projectCode: string;
  packCapacity: string;
  orderNo: string;
  sheetInboundTotal: number | null;
  sheetBalanceBoxes: number | null;
  sheetBalanceQty: number | null;
  parsedInQty: number;
  parsedOutQty: number;
  entryCount: number;
  warnings: string[];
}

export interface ParsedInventoryMatrixResult {
  detected: boolean;
  isMultiRowTemplate: boolean;
  headerRowIndex: number; // 1-indexed Excel row of the top header
  inboundGroupCount: number;
  outboundGroupCount: number;
  sampleGroupCount: number;
  rowSummaries: ParsedInventoryRowSummary[];
  entries: ParsedInventoryMovementEntry[];
}

interface InboundSlot {
  dateCol: number;
  boxCol: number | null;
  qtyCol: number;
}

interface OutboundSlot {
  dateCol: number;
  qtyCol: number;
  isSample: boolean;
}

function normLabel(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s()（）【】\[\]:：_—\-·.]/g, '');
}

function cellText(raw: unknown): string {
  return String(raw ?? '').trim();
}

function parseQty(raw: unknown): number | null {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/,/g, '')
    .replace(/套|个|件|pcs|箱/gi, '')
    .trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Forward-fills merged Excel group header cells in row 1 so repeating sub-headers
 * (日期 / 外箱 / 数量) inherit their parent section (入库数量 / 装柜数量 / 抽样装柜 / 结余数量).
 */
function expandMergedGroupRow(groupRow: unknown[], width: number): string[] {
  const expanded: string[] = [];
  let current = '';
  for (let c = 0; c < width; c += 1) {
    const val = cellText(groupRow[c]);
    if (val) current = val;
    expanded.push(current);
  }
  return expanded;
}

function normMergeKeyPart(s: string): string {
  return String(s || '').trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * Merges duplicate entries for the same supplier + PO + model + movement type + date
 * (keeping sample vs regular outbound distinct) by summing quantities.
 * Fixes the real-world warehouse case where two separate inbound rows on different dates
 * are loaded into the same container on the same outbound date (e.g. 60 + 60 = 120).
 */
export function mergeInventoryEntriesByDate(
  rawEntries: ParsedInventoryMovementEntry[]
): ParsedInventoryMovementEntry[] {
  const map = new Map<
    string,
    {
      entry: ParsedInventoryMovementEntry;
      rows: number[];
      parts: number[];
      boxSum: number;
      hasNumericBox: boolean;
      notes: string[];
    }
  >();

  for (const e of rawEntries) {
    const key = [
      normMergeKeyPart(e.supplierName),
      normMergeKeyPart(e.orderNo),
      normMergeKeyPart(e.modelCode),
      e.type,
      e.date,
      e.isSample ? 'sample' : 'normal',
    ].join('::');

    const boxNum = e.boxCount ? Number(e.boxCount) : NaN;
    const isBoxNum = e.boxCount !== '' && Number.isFinite(boxNum);

    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        entry: { ...e },
        rows: [e.sourceRowIndex],
        parts: [e.qty],
        boxSum: isBoxNum ? boxNum : 0,
        hasNumericBox: isBoxNum,
        notes: e.note ? [e.note] : [],
      });
    } else {
      existing.entry.qty += e.qty;
      if (!existing.rows.includes(e.sourceRowIndex)) {
        existing.rows.push(e.sourceRowIndex);
      }
      existing.parts.push(e.qty);
      if (isBoxNum) {
        existing.boxSum += boxNum;
        existing.hasNumericBox = true;
      }
      if (e.note && !existing.notes.includes(e.note)) {
        existing.notes.push(e.note);
      }
      if (!existing.entry.packCapacity && e.packCapacity) {
        existing.entry.packCapacity = e.packCapacity;
      }
      if (!existing.entry.projectCode && e.projectCode) {
        existing.entry.projectCode = e.projectCode;
      }
    }
  }

  return Array.from(map.values()).map((bucket) => {
    const count = bucket.parts.length;
    const sortedRows = [...bucket.rows].sort((a, b) => a - b);
    const rowLabel = sortedRows.join('、');
    if (count === 1) {
      return {
        ...bucket.entry,
        sourceRowLabel: rowLabel,
        mergedCount: 1,
        mergedParts: bucket.parts,
      };
    }

    const partsText = bucket.parts.join(' + ');
    const baseNote = bucket.entry.isSample
      ? '库存表导入 · 抽样装柜'
      : `库存表导入${bucket.entry.type}`;
    const mergedBoxText = bucket.hasNumericBox
      ? String(Math.round(bucket.boxSum * 10) / 10)
      : bucket.entry.boxCount;
    const extraParts: string[] = [`合并 ${count} 笔（${partsText}）`, `第 ${rowLabel} 行`];
    if (bucket.entry.type === '入仓' && mergedBoxText) {
      extraParts.push(`外箱 ${mergedBoxText} 箱`);
    }
    if (bucket.entry.packCapacity) {
      extraParts.push(`箱容 ${bucket.entry.packCapacity}`);
    }

    return {
      ...bucket.entry,
      boxCount: mergedBoxText,
      note: `${baseNote} · ${extraParts.join(' · ')}`,
      sourceRowIndex: sortedRows[0],
      sourceRowLabel: rowLabel,
      mergedCount: count,
      mergedParts: bucket.parts,
    };
  });
}

/**
 * Detects the real warehouse inventory Excel layout shown in the user's screenshot:
 *   Row 1 (group header): 产品型号 | 项目 | 箱容 | 入库数量 | 对应PO单号 | 入库数量... | 装柜数量... | 抽样装柜 | 结余数量
 *   Row 2 (sub-header):                                           日期|外箱|数量... | 日期|数量... | 日期|数量 | 箱数|货物数量
 */
export function parseInventoryMatrix(matrix: unknown[][]): ParsedInventoryMatrixResult {
  if (!matrix || matrix.length < 2) {
    return {
      detected: false,
      isMultiRowTemplate: false,
      headerRowIndex: 0,
      inboundGroupCount: 0,
      outboundGroupCount: 0,
      sampleGroupCount: 0,
      rowSummaries: [],
      entries: [],
    };
  }

  const maxScan = Math.min(matrix.length - 1, 12);
  let foundGroupRow = -1;
  let foundSubRow = -1;

  for (let r = 0; r < maxScan; r += 1) {
    const row = matrix[r] || [];
    const next = matrix[r + 1] || [];
    const joined = row.map(normLabel).join('|');
    const nextJoined = next.map(normLabel).join('|');

    const hasModel = joined.includes('产品型号') || joined.includes('型号') || joined.includes('sku');
    const hasPo =
      joined.includes('对应po单号') ||
      joined.includes('po单号') ||
      joined.includes('对应po') ||
      joined.includes('po号') ||
      joined.includes('采购单号') ||
      joined.includes('订单号');
    const nextHasDate = nextJoined.includes('日期');
    const nextHasQty = nextJoined.includes('数量');

    if (hasModel && hasPo && nextHasDate && nextHasQty) {
      foundGroupRow = r;
      foundSubRow = r + 1;
      break;
    }
  }

  if (foundGroupRow !== -1) {
    return parseTwoRowInventorySheet(matrix, foundGroupRow, foundSubRow);
  }

  // Fallback: flat row-1 legacy movement format (供应商 | 采购单号 | 型号 | 类型 | 日期 | 数量 | 备注)
  return parseFlatMovementSheet(matrix);
}

function parseTwoRowInventorySheet(
  matrix: unknown[][],
  groupRowIdx: number,
  subRowIdx: number
): ParsedInventoryMatrixResult {
  const groupRow = matrix[groupRowIdx] || [];
  const subRow = matrix[subRowIdx] || [];
  const width = Math.max(groupRow.length, subRow.length);
  const expandedGroups = expandMergedGroupRow(groupRow, width);

  let supplierCol = -1;
  let modelCol = -1;
  let projectCol = -1;
  let packCol = -1;
  let poCol = -1;
  let rowInboundTotalCol = -1;
  let balanceBoxesCol = -1;
  let balanceQtyCol = -1;

  const inboundSlots: InboundSlot[] = [];
  const outboundSlots: OutboundSlot[] = [];

  for (let c = 0; c < width; c += 1) {
    const gRaw = cellText(groupRow[c]);
    const gNorm = normLabel(gRaw);
    const parentNorm = normLabel(expandedGroups[c]);
    const sNorm = normLabel(subRow[c]);

    // Fixed left metadata columns (where sub-header is empty)
    if (!sNorm) {
      if (
        supplierCol === -1 &&
        (gNorm.includes('供应商') || gNorm === '供方' || gNorm === '工厂' || gNorm.includes('supplier'))
      ) {
        supplierCol = c;
      } else if (modelCol === -1 && (gNorm.includes('产品型号') || gNorm === '型号' || gNorm === 'sku')) {
        modelCol = c;
      } else if (projectCol === -1 && (gNorm === '项目' || gNorm.includes('买方'))) {
        projectCol = c;
      } else if (packCol === -1 && gNorm.includes('箱容')) {
        packCol = c;
      } else if (
        poCol === -1 &&
        (gNorm.includes('对应po单号') || gNorm.includes('po单号') || gNorm.includes('采购单号') || gNorm.includes('订单号'))
      ) {
        poCol = c;
      } else if (
        rowInboundTotalCol === -1 &&
        (gNorm.includes('入库数量') || gNorm.includes('入仓数量') || gNorm === '总数')
      ) {
        rowInboundTotalCol = c;
      }
      continue;
    }

    // Balance columns at the right
    if (parentNorm.includes('结余') || parentNorm.includes('剩余') || parentNorm.includes('库存')) {
      if (sNorm.includes('箱数')) balanceBoxesCol = c;
      else if (sNorm.includes('货物数量') || sNorm.includes('数量')) balanceQtyCol = c;
      continue;
    }

    // Inbound repeating triplets: 日期 | [外箱] | 数量
    if (parentNorm.includes('入库') || parentNorm.includes('入仓')) {
      if (sNorm.includes('日期')) {
        let boxCol: number | null = null;
        let qtyCol = -1;
        for (let k = c + 1; k < Math.min(c + 4, width); k += 1) {
          const kn = normLabel(subRow[k]);
          if (kn.includes('日期')) break;
          if (kn.includes('外箱') || kn.includes('箱数')) boxCol = k;
          else if (kn.includes('数量')) {
            qtyCol = k;
            break;
          }
        }
        if (qtyCol !== -1) {
          inboundSlots.push({ dateCol: c, boxCol, qtyCol });
        }
      }
      continue;
    }

    // Outbound repeating pairs: 日期 | 数量 (both 装柜数量 and 抽样装柜)
    if (parentNorm.includes('装柜') || parentNorm.includes('出货') || parentNorm.includes('抽样')) {
      if (sNorm.includes('日期')) {
        let qtyCol = -1;
        for (let k = c + 1; k < Math.min(c + 3, width); k += 1) {
          const kn = normLabel(subRow[k]);
          if (kn.includes('日期')) break;
          if (kn.includes('数量')) {
            qtyCol = k;
            break;
          }
        }
        if (qtyCol !== -1) {
          outboundSlots.push({
            dateCol: c,
            qtyCol,
            isSample: parentNorm.includes('抽样'),
          });
        }
      }
    }
  }

  const rowSummaries: ParsedInventoryRowSummary[] = [];
  const entries: ParsedInventoryMovementEntry[] = [];

  for (let r = subRowIdx + 1; r < matrix.length; r += 1) {
    const row = matrix[r] || [];
    const modelCode = modelCol !== -1 ? cellText(row[modelCol]) : '';
    const orderNo = poCol !== -1 ? cellText(row[poCol]).toUpperCase() : '';

    // Skip blank, subtotal, or grand total rows (continue so rows below grouped subtotals are kept)
    if (!modelCode && !orderNo) continue;
    if (/^(合计|总计|小计|total|subtotal)/i.test(modelCode.replace(/\s+/g, ''))) continue;

    const supplierName = supplierCol !== -1 ? cellText(row[supplierCol]) : '';
    const projectCode = projectCol !== -1 ? cellText(row[projectCol]).toUpperCase() : '';
    const packCapacity = packCol !== -1 ? cellText(row[packCol]) : '';
    const sheetInboundTotal =
      rowInboundTotalCol !== -1 ? parseQty(row[rowInboundTotalCol]) : null;
    const sheetBalanceBoxes =
      balanceBoxesCol !== -1 ? parseQty(row[balanceBoxesCol]) : null;
    const sheetBalanceQty =
      balanceQtyCol !== -1 ? parseQty(row[balanceQtyCol]) : null;

    let parsedInQty = 0;
    let parsedOutQty = 0;
    let rowEntryCount = 0;
    const warnings: string[] = [];

    for (const slot of inboundSlots) {
      const rawDate = cellText(row[slot.dateCol]);
      const rawQty = parseQty(row[slot.qtyCol]);
      const boxCount = slot.boxCol !== null ? cellText(row[slot.boxCol]) : '';
      if (!rawDate && (rawQty === null || rawQty === 0)) continue;

      const date = normalizeFlexibleDate(rawDate);
      if (!isValidDateStr(date)) {
        warnings.push(`入库日期“${rawDate}”格式不对`);
        continue;
      }
      if (rawQty === null || rawQty <= 0) {
        warnings.push(`入库日期 ${date} 缺少有效数量`);
        continue;
      }

      const noteParts: string[] = ['库存表导入入仓'];
      if (boxCount) noteParts.push(`外箱 ${boxCount} 箱`);
      if (packCapacity) noteParts.push(`箱容 ${packCapacity}`);

      entries.push({
        sourceRowIndex: r + 1,
        supplierName,
        modelCode,
        projectCode,
        orderNo,
        packCapacity,
        type: '入仓',
        date,
        qty: rawQty,
        boxCount,
        isSample: false,
        note: noteParts.join(' · '),
        sheetRowInboundTotal: sheetInboundTotal,
        sheetRowBalanceQty: sheetBalanceQty,
        sheetRowBalanceBoxes: sheetBalanceBoxes,
      });
      parsedInQty += rawQty;
      rowEntryCount += 1;
    }

    for (const slot of outboundSlots) {
      const rawDate = cellText(row[slot.dateCol]);
      const rawQty = parseQty(row[slot.qtyCol]);
      if (!rawDate && (rawQty === null || rawQty === 0)) continue;

      const date = normalizeFlexibleDate(rawDate);
      if (!isValidDateStr(date)) {
        warnings.push(`${slot.isSample ? '抽样装柜' : '装柜'}日期“${rawDate}”格式不对`);
        continue;
      }
      if (rawQty === null || rawQty <= 0) {
        warnings.push(`${slot.isSample ? '抽样装柜' : '装柜'}日期 ${date} 缺少有效数量`);
        continue;
      }

      entries.push({
        sourceRowIndex: r + 1,
        supplierName,
        modelCode,
        projectCode,
        orderNo,
        packCapacity,
        type: '装柜',
        date,
        qty: rawQty,
        boxCount: '',
        isSample: slot.isSample,
        note: slot.isSample ? '库存表导入 · 抽样装柜' : '库存表导入装柜',
        sheetRowInboundTotal: sheetInboundTotal,
        sheetRowBalanceQty: sheetBalanceQty,
        sheetRowBalanceBoxes: sheetBalanceBoxes,
      });
      parsedOutQty += rawQty;
      rowEntryCount += 1;
    }

    if (sheetInboundTotal !== null && parsedInQty > 0 && Math.abs(sheetInboundTotal - parsedInQty) > 0.001) {
      warnings.push(`行内入库总数 ${sheetInboundTotal} 与分次之和 ${parsedInQty} 不一致`);
    }
    if (
      sheetBalanceQty !== null &&
      rowEntryCount > 0 &&
      Math.abs(parsedInQty - parsedOutQty - sheetBalanceQty) > 0.001
    ) {
      warnings.push(`行内结余 ${sheetBalanceQty} 与（入${parsedInQty}-装${parsedOutQty}）不一致`);
    }

    rowSummaries.push({
      sourceRowIndex: r + 1,
      supplierName,
      modelCode,
      projectCode,
      packCapacity,
      orderNo,
      sheetInboundTotal,
      sheetBalanceBoxes,
      sheetBalanceQty,
      parsedInQty,
      parsedOutQty,
      entryCount: rowEntryCount,
      warnings,
    });
  }

  return {
    detected: modelCol !== -1 && poCol !== -1 && (inboundSlots.length > 0 || outboundSlots.length > 0),
    isMultiRowTemplate: true,
    headerRowIndex: groupRowIdx + 1,
    inboundGroupCount: inboundSlots.length,
    outboundGroupCount: outboundSlots.filter((s) => !s.isSample).length,
    sampleGroupCount: outboundSlots.filter((s) => s.isSample).length,
    rowSummaries,
    entries: mergeInventoryEntriesByDate(entries),
  };
}

function parseFlatMovementSheet(matrix: unknown[][]): ParsedInventoryMatrixResult {
  const header = (matrix[0] || []).map(normLabel);
  const supplierCol = header.findIndex(
    (h) => h.includes('供应商') || h === '供方' || h === '工厂' || h.includes('supplier')
  );
  const poCol = header.findIndex((h) => h.includes('采购单号') || h.includes('订单号') || h === 'po');
  const modelCol = header.findIndex((h) => h.includes('型号') || h.includes('sku'));
  const typeCol = header.findIndex((h) => h.includes('类型'));
  const dateCol = header.findIndex((h) => h.includes('日期'));
  const qtyCol = header.findIndex((h) => h.includes('数量'));
  const noteCol = header.findIndex((h) => h.includes('备注'));

  if (poCol === -1 || modelCol === -1 || typeCol === -1 || dateCol === -1 || qtyCol === -1) {
    return {
      detected: false,
      isMultiRowTemplate: false,
      headerRowIndex: 0,
      inboundGroupCount: 0,
      outboundGroupCount: 0,
      sampleGroupCount: 0,
      rowSummaries: [],
      entries: [],
    };
  }

  const entries: ParsedInventoryMovementEntry[] = [];
  for (let r = 1; r < matrix.length; r += 1) {
    const row = matrix[r] || [];
    const supplierName = supplierCol !== -1 ? cellText(row[supplierCol]) : '';
    const orderNo = cellText(row[poCol]).toUpperCase();
    const modelCode = cellText(row[modelCol]);
    const typeRaw = cellText(row[typeCol]);
    const date = normalizeFlexibleDate(row[dateCol]);
    const qty = parseQty(row[qtyCol]);
    const note = noteCol !== -1 ? cellText(row[noteCol]) : '';

    if (!orderNo && !modelCode) continue;
    if ((typeRaw !== '入仓' && typeRaw !== '装柜') || !isValidDateStr(date) || !qty || qty <= 0) {
      continue;
    }
    entries.push({
      sourceRowIndex: r + 1,
      supplierName,
      modelCode,
      projectCode: '',
      orderNo,
      packCapacity: '',
      type: typeRaw,
      date,
      qty,
      boxCount: '',
      isSample: false,
      note: note || `库存表导入${typeRaw}`,
      sheetRowInboundTotal: null,
      sheetRowBalanceQty: null,
      sheetRowBalanceBoxes: null,
    });
  }

  return {
    detected: true,
    isMultiRowTemplate: false,
    headerRowIndex: 1,
    inboundGroupCount: 1,
    outboundGroupCount: 1,
    sampleGroupCount: 0,
    rowSummaries: [],
    entries: mergeInventoryEntriesByDate(entries),
  };
}
