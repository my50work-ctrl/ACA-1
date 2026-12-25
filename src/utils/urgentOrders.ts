import ExcelJS from 'exceljs';
import type { ComputedOrderItem, UrgentPriority } from '../types';

export type UrgentImportRowStatus =
  | 'matched_unfulfilled'
  | 'matched_completed'
  | 'not_found'
  | 'duplicate_in_file';

export interface ParsedUrgentImportRow {
  rowIndex: number; // 1-indexed Excel row number
  orderNo: string;
  modelCode: string;
  priority: UrgentPriority;
  note: string;
  status: UrgentImportRowStatus;
  alreadyUrgent: boolean;
  matchedItem?: ComputedOrderItem;
  reason?: string;
}

export interface ParsedUrgentImportSummary {
  rows: ParsedUrgentImportRow[];
  matchedUnfulfilledCount: number;
  matchedCompletedCount: number;
  notFoundCount: number;
  duplicateCount: number;
  detectedHeaders: string[];
}

export interface UrgentExportRow {
  priority: UrgentPriority;
  projectCode: string;
  supplierName: string;
  orderNo: string;
  modelCode: string;
  orderQty: number;
  totalIn: number;
  currentStock: number;
  unfulfilledQty: number;
  plannedDeliveryDate: string;
  overdueDays: number;
  note: string;
  sourceLabel: string;
}

function normHeader(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s()（）【】\[\]:：_—\-·.]/g, '');
}

function normCode(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

const ORDER_NO_ALIASES = [
  '订单号',
  '采购单号',
  '订购单号',
  'po号',
  'po单号',
  '对应po单号',
  'pono',
  'po',
  'orderno',
];
const MODEL_ALIASES = [
  '型号',
  '产品型号',
  '规格型号',
  'sku',
  'sku型号',
  '产品编号',
  '货号',
  '物料编码',
  'model',
];
const PRIORITY_ALIASES = ['优先级', '紧急程度', '加急等级', '级别', 'priority'];
const NOTE_ALIASES = ['备注', '急货说明', '说明', '工厂要求', '要求', 'note', 'remark'];

function matchAlias(norm: string, aliases: string[]): boolean {
  if (!norm) return false;
  return aliases.some((a) => norm === a || norm.includes(a));
}

function parsePriority(raw: unknown): UrgentPriority {
  const s = String(raw ?? '').trim();
  if (!s) return '特急';
  if (s.includes('高') && !s.includes('特')) return '高';
  return '特急';
}

/**
 * 解析导入的「急货表」Excel（只需包含 订单号 + 型号，可选优先级/备注），
 * 自动关联总订单表与未交数表数据，识别出对应项目、供应商、采购数、已入仓、在仓及未交欠货数。
 */
export function parseUrgentExcelMatrix(
  matrix: unknown[][],
  computedItems: ComputedOrderItem[],
  existingUrgentItemIds: Set<string> = new Set()
): ParsedUrgentImportSummary {
  let headerRowIdx = -1;
  let orderNoCol = -1;
  let modelCol = -1;
  let priorityCol = -1;
  let noteCol = -1;
  const detectedHeaders: string[] = [];

  const scanLimit = Math.min(matrix.length, 25);
  for (let r = 0; r < scanLimit; r += 1) {
    const row = matrix[r] || [];
    let candOrder = -1;
    let candModel = -1;
    let candPriority = -1;
    let candNote = -1;
    for (let c = 0; c < row.length; c += 1) {
      const h = normHeader(row[c]);
      if (!h) continue;
      if (candOrder === -1 && matchAlias(h, ORDER_NO_ALIASES)) candOrder = c;
      else if (candModel === -1 && matchAlias(h, MODEL_ALIASES)) candModel = c;
      else if (candPriority === -1 && matchAlias(h, PRIORITY_ALIASES)) candPriority = c;
      else if (candNote === -1 && matchAlias(h, NOTE_ALIASES)) candNote = c;
    }
    if (candOrder !== -1 && candModel !== -1) {
      headerRowIdx = r;
      orderNoCol = candOrder;
      modelCol = candModel;
      priorityCol = candPriority;
      noteCol = candNote;
      for (const cell of row) {
        const s = String(cell ?? '').trim();
        if (s) detectedHeaders.push(s);
      }
      break;
    }
  }

  // Fallback: if no header found, treat col 0 = orderNo, col 1 = modelCode from row 0
  if (headerRowIdx === -1) {
    orderNoCol = 0;
    modelCol = 1;
    priorityCol = 2;
    noteCol = 3;
  }

  // Build lookup map keyed by `${normOrderNo}::${normModelCode}`
  const lookup = new Map<string, ComputedOrderItem[]>();
  for (const c of computedItems) {
    const key = `${normCode(c.item.orderNo)}::${normCode(c.item.modelCode)}`;
    const list = lookup.get(key);
    if (list) list.push(c);
    else lookup.set(key, [c]);
  }

  const seenKeys = new Set<string>();
  const rows: ParsedUrgentImportRow[] = [];
  let matchedUnfulfilledCount = 0;
  let matchedCompletedCount = 0;
  let notFoundCount = 0;
  let duplicateCount = 0;

  const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
  for (let r = startRow; r < matrix.length; r += 1) {
    const row = matrix[r] || [];
    const orderNo = String(row[orderNoCol] ?? '').trim();
    const modelCode = String(row[modelCol] ?? '').trim();
    if (!orderNo && !modelCode) continue;

    // Skip footer/summary lines
    if (/^(合计|总计|小计|total)/i.test(orderNo) || /^(合计|总计|小计|total)/i.test(modelCode)) {
      continue;
    }

    const priority = priorityCol >= 0 ? parsePriority(row[priorityCol]) : '特急';
    const note = noteCol >= 0 ? String(row[noteCol] ?? '').trim() : '';
    const key = `${normCode(orderNo)}::${normCode(modelCode)}`;

    if (!orderNo || !modelCode) {
      notFoundCount += 1;
      rows.push({
        rowIndex: r + 1,
        orderNo,
        modelCode,
        priority,
        note,
        status: 'not_found',
        alreadyUrgent: false,
        reason: !orderNo ? '缺少订单号' : '缺少产品型号',
      });
      continue;
    }

    if (seenKeys.has(key)) {
      duplicateCount += 1;
      rows.push({
        rowIndex: r + 1,
        orderNo,
        modelCode,
        priority,
        note,
        status: 'duplicate_in_file',
        alreadyUrgent: false,
        reason: '导入文件中重复出现相同订单号与型号',
      });
      continue;
    }
    seenKeys.add(key);

    const candidates = lookup.get(key) || [];
    if (candidates.length === 0) {
      notFoundCount += 1;
      rows.push({
        rowIndex: r + 1,
        orderNo,
        modelCode,
        priority,
        note,
        status: 'not_found',
        alreadyUrgent: false,
        reason: '总订单表中未找到该「订单号 + 型号」记录',
      });
      continue;
    }

    // Prefer an unfulfilled row if multiple items share the same orderNo+modelCode
    const best = candidates.find((c) => c.unfulfilledQty > 0 && c.status !== '取消尾数') || candidates[0];
    const isUnfulfilled = best.unfulfilledQty > 0 && best.status !== '取消尾数';
    const alreadyUrgent = existingUrgentItemIds.has(best.item.id);

    if (isUnfulfilled) {
      matchedUnfulfilledCount += 1;
      rows.push({
        rowIndex: r + 1,
        orderNo: best.item.orderNo,
        modelCode: best.item.modelCode,
        priority,
        note,
        status: 'matched_unfulfilled',
        alreadyUrgent,
        matchedItem: best,
      });
    } else {
      matchedCompletedCount += 1;
      rows.push({
        rowIndex: r + 1,
        orderNo: best.item.orderNo,
        modelCode: best.item.modelCode,
        priority,
        note,
        status: 'matched_completed',
        alreadyUrgent,
        matchedItem: best,
        reason: `已匹配订单，但当前状态为「${best.status}」（未交欠数为 0）`,
      });
    }
  }

  return {
    rows,
    matchedUnfulfilledCount,
    matchedCompletedCount,
    notFoundCount,
    duplicateCount,
    detectedHeaders,
  };
}

/**
 * 导出给工厂优先排产的「急货优先生产单」Excel
 */
export async function buildUrgentExcelBuffer(
  rows: UrgentExportRow[],
  title = '工厂急货优先生产单'
): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('急货优先生产单');

  ws.mergeCells('A1:M1');
  const titleCell = ws.getCell('A1');
  titleCell.value = title;
  titleCell.font = { name: '等线', size: 15, bold: true, color: { argb: 'FF991B1B' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  const headers = [
    '优先级',
    '项目',
    '供应商',
    '采购单号',
    '产品型号',
    '采购总数',
    '已入仓',
    '在仓',
    '优先生产欠数',
    '计划交期',
    '逾期天数',
    '急货备注',
    '来源',
  ];

  const headerRow = ws.getRow(2);
  headerRow.height = 24;
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: '等线', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB91C1C' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
  });

  rows.forEach((r, i) => {
    const row = ws.getRow(3 + i);
    row.height = 21;
    const vals = [
      r.priority,
      r.projectCode || '—',
      r.supplierName,
      r.orderNo,
      r.modelCode,
      r.orderQty,
      r.totalIn,
      r.currentStock,
      r.unfulfilledQty,
      r.plannedDeliveryDate || '—',
      r.overdueDays > 0 ? `${r.overdueDays}天` : '正常',
      r.note || '',
      r.sourceLabel,
    ];
    vals.forEach((val, idx) => {
      const cell = row.getCell(idx + 1);
      cell.value = val;
      cell.font = {
        name: '等线',
        size: 10.5,
        bold: idx === 0 || idx === 4 || idx === 8,
        color:
          idx === 0 && r.priority === '特急'
            ? { argb: 'FFDC2626' }
            : idx === 8
              ? { argb: 'FFB45309' }
              : { argb: 'FF0F172A' },
      };
      if (idx === 8) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      }
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
    });
  });

  // Total row
  const totalRowIdx = 3 + rows.length;
  const totalRow = ws.getRow(totalRowIdx);
  totalRow.height = 23;
  ws.mergeCells(`A${totalRowIdx}:E${totalRowIdx}`);
  totalRow.getCell(1).value = `合 计（共 ${rows.length} 条急货）`;
  totalRow.getCell(6).value = rows.reduce((s, r) => s + r.orderQty, 0);
  totalRow.getCell(7).value = rows.reduce((s, r) => s + r.totalIn, 0);
  totalRow.getCell(8).value = rows.reduce((s, r) => s + r.currentStock, 0);
  totalRow.getCell(9).value = rows.reduce((s, r) => s + r.unfulfilledQty, 0);
  for (let c = 1; c <= 13; c += 1) {
    const cell = totalRow.getCell(c);
    cell.font = { name: '等线', size: 11, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = {
      top: { style: 'medium' },
      left: { style: 'thin' },
      bottom: { style: 'medium' },
      right: { style: 'thin' },
    };
  }

  ws.columns = [
    { width: 10 },
    { width: 10 },
    { width: 16 },
    { width: 20 },
    { width: 18 },
    { width: 11 },
    { width: 10 },
    { width: 10 },
    { width: 14 },
    { width: 13 },
    { width: 10 },
    { width: 24 },
    { width: 12 },
  ];

  const out = await wb.xlsx.writeBuffer();
  if (out instanceof ArrayBuffer) return out;
  const u8 = new Uint8Array(out as ArrayBufferLike);
  return u8.slice().buffer;
}

/**
 * 生成急货导入模板 Excel（包含 订单号、型号、优先级(选填)、备注(选填)）
 */
export async function buildUrgentTemplateBuffer(): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('急货导入模板');
  const headers = ['订单号', '型号', '优先级（特急/高，选填）', '急货备注（选填）'];
  ws.getRow(1).values = headers;
  ws.getRow(1).height = 24;
  headers.forEach((_, i) => {
    const cell = ws.getRow(1).getCell(i + 1);
    cell.font = { name: '等线', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB91C1C' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  ws.getRow(2).values = ['CTN-20251224', 'AC6302', '特急', '本月装柜急需，请优先安排生产'];
  ws.getRow(3).values = ['MAC-PO20260924', 'AC6302', '高', '客户催货'];
  ws.columns = [{ width: 22 }, { width: 20 }, { width: 22 }, { width: 32 }];
  const out = await wb.xlsx.writeBuffer();
  if (out instanceof ArrayBuffer) return out;
  return new Uint8Array(out as ArrayBufferLike).slice().buffer;
}
