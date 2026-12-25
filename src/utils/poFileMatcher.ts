import type { OrderItem, PurchaseOrder } from '../types';
import { parseOrderMatrix } from './poExcelParser';

export interface POAlignedLineSummary {
  modelCode: string;
  qty: number;
}

export interface POFileMismatchDetail {
  type: 'missing_in_file' | 'extra_in_file' | 'qty_mismatch';
  modelCode: string;
  systemQty: number;
  fileQty: number;
  message: string;
}

export type POFileMatchStatus =
  | 'matched'
  | 'unmatched_order'
  | 'mismatch'
  | 'parse_error';

export interface POFileMatchResult {
  fileName: string;
  status: POFileMatchStatus;
  recognizedOrderNo: string;
  recognizedSupplierName: string;
  recognizedProjectCode: string;
  matchedOrderId?: string;
  matchedOrderNo?: string;
  matchedSupplierName?: string;
  matchedProjectCode?: string;
  alreadyHasOriginal: boolean;
  parsedItems: POAlignedLineSummary[];
  systemItems: POAlignedLineSummary[];
  diffs: POFileMismatchDetail[];
  summaryMessage: string;
}

function normCode(raw: string | undefined | null): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

function parsePositiveNumber(raw: string): number {
  const cleaned = String(raw ?? '')
    .replace(/[,，\s]/g, '')
    .trim();
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function aggregateByModel(
  items: { modelCode: string; qty: number }[]
): Map<string, { displayCode: string; qty: number }> {
  const map = new Map<string, { displayCode: string; qty: number }>();
  for (const item of items) {
    const key = normCode(item.modelCode);
    if (!key) continue;
    const prev = map.get(key);
    if (prev) {
      prev.qty += item.qty;
    } else {
      map.set(key, { displayCode: item.modelCode.trim(), qty: item.qty });
    }
  }
  return map;
}

function compareLineMaps(
  systemMap: Map<string, { displayCode: string; qty: number }>,
  fileMap: Map<string, { displayCode: string; qty: number }>
): POFileMismatchDetail[] {
  const diffs: POFileMismatchDetail[] = [];

  for (const [key, sys] of systemMap.entries()) {
    const fileEntry = fileMap.get(key);
    if (!fileEntry) {
      diffs.push({
        type: 'missing_in_file',
        modelCode: sys.displayCode,
        systemQty: sys.qty,
        fileQty: 0,
        message: `原单缺少型号「${sys.displayCode}」（系统订单数量 ${sys.qty}）`,
      });
    } else if (Math.abs(fileEntry.qty - sys.qty) > 1e-6) {
      diffs.push({
        type: 'qty_mismatch',
        modelCode: sys.displayCode,
        systemQty: sys.qty,
        fileQty: fileEntry.qty,
        message: `型号「${sys.displayCode}」数量不一致（系统 ${sys.qty} ≠ 原单 ${fileEntry.qty}）`,
      });
    }
  }

  for (const [key, fileEntry] of fileMap.entries()) {
    if (!systemMap.has(key)) {
      diffs.push({
        type: 'extra_in_file',
        modelCode: fileEntry.displayCode,
        systemQty: 0,
        fileQty: fileEntry.qty,
        message: `原单多出型号「${fileEntry.displayCode}」（文件数量 ${fileEntry.qty}，系统订单中无此型号）`,
      });
    }
  }

  return diffs;
}

function extractParsedPOInfo(fileName: string, matrix: unknown[][]) {
  const parsed = parseOrderMatrix(matrix, fileName);
  const validRows = parsed.rows
    .map((r) => ({
      orderNo: r.orderNo.trim(),
      modelCode: r.modelCode.trim(),
      qty: parsePositiveNumber(r.orderQtyRaw),
      supplierName: r.supplierName.trim(),
      projectCode: r.projectCode.trim(),
    }))
    .filter((r) => r.modelCode !== '' && r.qty > 0);

  const distinctOrderNos = Array.from(
    new Set(
      [parsed.meta.orderNo, ...validRows.map((r) => r.orderNo)]
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );

  // Prefer header/filename orderNo, otherwise first row's orderNo
  const recognizedOrderNo =
    parsed.meta.orderNo.trim() || validRows.find((r) => r.orderNo)?.orderNo || '';
  const recognizedSupplierName =
    parsed.meta.supplierName.trim() || validRows.find((r) => r.supplierName)?.supplierName || '';
  const recognizedProjectCode =
    parsed.meta.projectCode.trim() || validRows.find((r) => r.projectCode)?.projectCode || '';

  return {
    recognizedOrderNo,
    distinctOrderNos,
    recognizedSupplierName,
    recognizedProjectCode,
    validRows,
  };
}

/**
 * 自动识别单个采购订单 Excel 原件，在系统总订单中定位对应订单，
 * 并严格审查：订单号、所有产品型号、各型号采购数量是否 100% 完全匹配对齐。
 */
export function verifyPOOriginalFileAgainstOrders(
  fileName: string,
  matrix: unknown[][],
  orders: PurchaseOrder[],
  orderItems: OrderItem[],
  archivedOrderIds: Set<string> = new Set()
): POFileMatchResult {
  const {
    recognizedOrderNo,
    distinctOrderNos,
    recognizedSupplierName,
    recognizedProjectCode,
    validRows,
  } = extractParsedPOInfo(fileName, matrix);

  if (validRows.length === 0) {
    return {
      fileName,
      status: 'parse_error',
      recognizedOrderNo,
      recognizedSupplierName,
      recognizedProjectCode,
      alreadyHasOriginal: false,
      parsedItems: [],
      systemItems: [],
      diffs: [],
      summaryMessage:
        '未能从该 Excel 中识别到有效的「产品型号 + 采购数量」明细行，已拦截绑定。',
    };
  }

  const fileMap = aggregateByModel(validRows);
  const parsedItems: POAlignedLineSummary[] = Array.from(fileMap.values()).map((v) => ({
    modelCode: v.displayCode,
    qty: v.qty,
  }));

  if (!recognizedOrderNo) {
    return {
      fileName,
      status: 'unmatched_order',
      recognizedOrderNo: '',
      recognizedSupplierName,
      recognizedProjectCode,
      alreadyHasOriginal: false,
      parsedItems,
      systemItems: [],
      diffs: [],
      summaryMessage: '未能从文件名或表头中识别到采购单号，无法自动分配至对应订单。',
    };
  }

  // Reject multi-order spreadsheets uploaded as a single PO original
  const normDistinct = new Set(distinctOrderNos.map(normCode).filter(Boolean));
  if (normDistinct.size > 1) {
    return {
      fileName,
      status: 'parse_error',
      recognizedOrderNo,
      recognizedSupplierName,
      recognizedProjectCode,
      alreadyHasOriginal: false,
      parsedItems,
      systemItems: [],
      diffs: [],
      summaryMessage: `该文件包含多个采购单号（${distinctOrderNos.join('、')}），请上传单张采购订单原件。`,
    };
  }

  const targetKey = normCode(recognizedOrderNo);
  const matchedOrder = orders.find((o) => normCode(o.orderNo) === targetKey);
  if (!matchedOrder) {
    return {
      fileName,
      status: 'unmatched_order',
      recognizedOrderNo,
      recognizedSupplierName,
      recognizedProjectCode,
      alreadyHasOriginal: false,
      parsedItems,
      systemItems: [],
      diffs: [],
      summaryMessage: `系统总订单表中未找到采购单号「${recognizedOrderNo}」，请先导入并审批该订单。`,
    };
  }

  const sysRows = orderItems
    .filter((i) => i.orderId === matchedOrder.id)
    .map((i) => ({ modelCode: i.modelCode, qty: i.orderQty }));
  const systemMap = aggregateByModel(sysRows);
  const systemItems: POAlignedLineSummary[] = Array.from(systemMap.values()).map((v) => ({
    modelCode: v.displayCode,
    qty: v.qty,
  }));

  const diffs = compareLineMaps(systemMap, fileMap);
  const alreadyHasOriginal =
    archivedOrderIds.has(matchedOrder.id) || Boolean(matchedOrder.sourceFileId);

  if (diffs.length > 0) {
    return {
      fileName,
      status: 'mismatch',
      recognizedOrderNo,
      recognizedSupplierName,
      recognizedProjectCode,
      matchedOrderId: matchedOrder.id,
      matchedOrderNo: matchedOrder.orderNo,
      matchedSupplierName: matchedOrder.supplierName,
      matchedProjectCode: matchedOrder.projectCode,
      alreadyHasOriginal,
      parsedItems,
      systemItems,
      diffs,
      summaryMessage: `订单号「${matchedOrder.orderNo}」已定位，但有 ${diffs.length} 项型号或采购数量不对齐，已拦截上传。`,
    };
  }

  const totalQty = parsedItems.reduce((s, r) => s + r.qty, 0);
  return {
    fileName,
    status: 'matched',
    recognizedOrderNo,
    recognizedSupplierName,
    recognizedProjectCode,
    matchedOrderId: matchedOrder.id,
    matchedOrderNo: matchedOrder.orderNo,
    matchedSupplierName: matchedOrder.supplierName,
    matchedProjectCode: matchedOrder.projectCode,
    alreadyHasOriginal,
    parsedItems,
    systemItems,
    diffs: [],
    summaryMessage: `已自动匹配订单「${matchedOrder.orderNo}」（${parsedItems.length} 个型号 · 共 ${totalQty} 件 100% 校验对齐）${
      alreadyHasOriginal ? ' · 将更新原归档文件' : ''
    }`,
  };
}

/**
 * 针对指定订单（例如在采购订单库点击「替换原文件」）做严格一致性审查：
 * 订单号、型号、数量必须与目标订单 100% 一致，防止错传其他订单的 Excel。
 */
export function verifyPOOriginalFileForSpecificOrder(
  fileName: string,
  matrix: unknown[][],
  targetOrder: PurchaseOrder,
  targetOrderItems: OrderItem[]
): POFileMatchResult {
  const { recognizedOrderNo, recognizedSupplierName, recognizedProjectCode, validRows } =
    extractParsedPOInfo(fileName, matrix);

  if (validRows.length === 0) {
    return {
      fileName,
      status: 'parse_error',
      recognizedOrderNo,
      recognizedSupplierName,
      recognizedProjectCode,
      matchedOrderId: targetOrder.id,
      matchedOrderNo: targetOrder.orderNo,
      matchedSupplierName: targetOrder.supplierName,
      matchedProjectCode: targetOrder.projectCode,
      alreadyHasOriginal: true,
      parsedItems: [],
      systemItems: [],
      diffs: [],
      summaryMessage: '未能从上传文件中识别到有效的型号与数量明细，已拒绝替换。',
    };
  }

  const fileMap = aggregateByModel(validRows);
  const parsedItems: POAlignedLineSummary[] = Array.from(fileMap.values()).map((v) => ({
    modelCode: v.displayCode,
    qty: v.qty,
  }));
  const systemMap = aggregateByModel(
    targetOrderItems.map((i) => ({ modelCode: i.modelCode, qty: i.orderQty }))
  );
  const systemItems: POAlignedLineSummary[] = Array.from(systemMap.values()).map((v) => ({
    modelCode: v.displayCode,
    qty: v.qty,
  }));

  if (!recognizedOrderNo || normCode(recognizedOrderNo) !== normCode(targetOrder.orderNo)) {
    return {
      fileName,
      status: 'unmatched_order',
      recognizedOrderNo,
      recognizedSupplierName,
      recognizedProjectCode,
      matchedOrderId: targetOrder.id,
      matchedOrderNo: targetOrder.orderNo,
      matchedSupplierName: targetOrder.supplierName,
      matchedProjectCode: targetOrder.projectCode,
      alreadyHasOriginal: true,
      parsedItems,
      systemItems,
      diffs: [],
      summaryMessage: `文件识别订单号为「${recognizedOrderNo || '未识别'}」，与当前归档订单「${targetOrder.orderNo}」不匹配，已拦截替换！`,
    };
  }

  const diffs = compareLineMaps(systemMap, fileMap);
  if (diffs.length > 0) {
    return {
      fileName,
      status: 'mismatch',
      recognizedOrderNo,
      recognizedSupplierName,
      recognizedProjectCode,
      matchedOrderId: targetOrder.id,
      matchedOrderNo: targetOrder.orderNo,
      matchedSupplierName: targetOrder.supplierName,
      matchedProjectCode: targetOrder.projectCode,
      alreadyHasOriginal: true,
      parsedItems,
      systemItems,
      diffs,
      summaryMessage: `订单「${targetOrder.orderNo}」的型号或采购数量存在 ${diffs.length} 处不对齐，已拦截替换！`,
    };
  }

  return {
    fileName,
    status: 'matched',
    recognizedOrderNo,
    recognizedSupplierName,
    recognizedProjectCode,
    matchedOrderId: targetOrder.id,
    matchedOrderNo: targetOrder.orderNo,
    matchedSupplierName: targetOrder.supplierName,
    matchedProjectCode: targetOrder.projectCode,
    alreadyHasOriginal: true,
    parsedItems,
    systemItems,
    diffs: [],
    summaryMessage: `校验通过：订单号、${parsedItems.length} 个型号及采购数量 100% 一致。`,
  };
}
