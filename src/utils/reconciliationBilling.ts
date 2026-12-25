import ExcelJS from 'exceljs';
import type {
  InvoiceCatalogEntry,
  OrderItem,
  ReconciliationArchive,
  ReconciliationLineItem,
  StockMovement,
  Supplier,
} from '../types';
import {
  DEFAULT_TAX_RATE,
  computeTaxIncludedPrice,
  deriveExclTaxFromInclTax,
  normalizeTaxRate,
} from './productPricing';

export const RECONCILIATION_HEADERS = [
  '开票工厂',
  '品名',
  '规格型号',
  '单位',
  '数量',
  '开票单价RMB',
  '开票金额RMB',
] as const;

export const INVOICE_FOOTER_LINES = [
  '开 票 资 料',
  '公司名称：佛山市顺德区澳享商贸有限公司',
  '纳税人编号：914406063042133392',
  '地址及电话：佛山市顺德区容桂容里居委会昌宝西路39号天富来国际工业城一期一座301号之四      0757-22907898',
  '开户行及账号：中国银行股份有限公司顺德容里支行  634064801524',
] as const;

export function makeInvoiceCatalogKey(supplierId: string, modelCode: string): string {
  return `${supplierId.trim()}::${modelCode.trim().toUpperCase()}`;
}

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatRmbDisplay(value: number): string {
  const safe = roundCurrency(value);
  return `￥${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatReconciliationTitle(yearMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth.trim());
  if (!match) {
    return `${yearMonth}月份入库-澳享退税`;
  }
  const year = match[1];
  const monthNum = parseInt(match[2], 10);
  const monthLabel = monthNum >= 10 ? String(monthNum) : String(monthNum).padStart(2, '0');
  return `${year}年${monthLabel}月份入库-澳享退税`;
}

export function getPreviousYearMonth(now = new Date()): string {
  const y = now.getFullYear();
  const m = now.getMonth(); // 0-based current month; 0 = Jan -> prev is Dec of y-1
  const prevDate = new Date(y, m - 1, 1);
  const py = prevDate.getFullYear();
  const pm = String(prevDate.getMonth() + 1).padStart(2, '0');
  return `${py}-${pm}`;
}

export function isFirstDayOfMonth(now = new Date()): boolean {
  return now.getDate() === 1;
}

export function getAvailableInboundMonths(movements: StockMovement[]): string[] {
  const months = new Set<string>();
  for (const m of movements) {
    if (m.type !== '入仓') continue;
    if (/^\d{4}-\d{2}/.test(m.date)) {
      months.add(m.date.slice(0, 7));
    }
  }
  return Array.from(months).sort((a, b) => b.localeCompare(a));
}

export interface AutoMonthlyPendingSupplier {
  supplierId: string;
  supplierName: string;
  supplierFullName: string;
  yearMonth: string;
  modelCount: number;
  totalQty: number;
  movementCount: number;
  alreadyArchived: boolean;
}

/**
 * Computes monthly reconciliation status for the target month (defaults to previous calendar month).
 * On the 1st of every month (or any day reviewing last month), automatically surfaces all suppliers
 * with inbound movements that have not yet been archived.
 */
export function getMonthlySupplierInboundSummary(
  movements: StockMovement[],
  suppliers: Supplier[],
  archives: ReconciliationArchive[],
  targetYearMonth: string
): AutoMonthlyPendingSupplier[] {
  const supplierById = new Map<string, Supplier>();
  for (const s of suppliers) supplierById.set(s.id, s);

  const archivedSupplierIds = new Set(
    archives.filter((a) => a.yearMonth === targetYearMonth).map((a) => a.supplierId)
  );

  const grouped = new Map<
    string,
    {
      supplierId: string;
      supplierName: string;
      models: Set<string>;
      totalQty: number;
      movementCount: number;
    }
  >();

  for (const mv of movements) {
    if (mv.type !== '入仓') continue;
    if (!mv.date.startsWith(targetYearMonth)) continue;
    if (!Number.isFinite(mv.qty) || mv.qty <= 0) continue;

    const existing = grouped.get(mv.supplierId);
    if (existing) {
      existing.models.add(mv.modelCode.trim().toUpperCase());
      existing.totalQty += mv.qty;
      existing.movementCount += 1;
    } else {
      grouped.set(mv.supplierId, {
        supplierId: mv.supplierId,
        supplierName: mv.supplierName,
        models: new Set([mv.modelCode.trim().toUpperCase()]),
        totalQty: mv.qty,
        movementCount: 1,
      });
    }
  }

  return Array.from(grouped.values())
    .map((entry) => {
      const sup = supplierById.get(entry.supplierId);
      return {
        supplierId: entry.supplierId,
        supplierName: sup?.name || entry.supplierName,
        supplierFullName: sup?.fullName || sup?.name || entry.supplierName,
        yearMonth: targetYearMonth,
        modelCount: entry.models.size,
        totalQty: entry.totalQty,
        movementCount: entry.movementCount,
        alreadyArchived: archivedSupplierIds.has(entry.supplierId),
      };
    })
    .sort((a, b) => {
      if (a.alreadyArchived !== b.alreadyArchived) {
        return a.alreadyArchived ? 1 : -1;
      }
      return b.totalQty - a.totalQty;
    });
}

export interface DraftReconciliationLine {
  modelCode: string;
  productName: string;
  unit: string;
  qty: number;
  unitPriceExclTaxRaw?: string;
  taxRateRaw?: string;
  unitPriceRaw: string;
  projectCodes: string[];
  orderNos: string[];
  movementCount: number;
}

/**
 * Pulls inbound StockMovements for the given supplier & YYYY-MM, aggregates by modelCode,
 * and pre-fills productName / unit / unitPrice from the persisted invoiceCatalog.
 */
export function aggregateMonthlyInboundForSupplier(
  movements: StockMovement[],
  orderItems: OrderItem[],
  supplierId: string,
  yearMonth: string,
  invoiceCatalog: Record<string, InvoiceCatalogEntry>
): DraftReconciliationLine[] {
  if (!supplierId || !/^\d{4}-\d{2}$/.test(yearMonth)) return [];

  const itemProjectById = new Map<string, string>();
  for (const it of orderItems) {
    if (it.projectCode) itemProjectById.set(it.id, it.projectCode);
  }

  const byModel = new Map<
    string,
    {
      modelCode: string;
      qty: number;
      projects: Set<string>;
      orders: Set<string>;
      movementCount: number;
    }
  >();

  // Sort chronologically first so model ordering is stable and deterministic
  const relevant = movements
    .filter(
      (m) =>
        m.type === '入仓' &&
        m.supplierId === supplierId &&
        m.date.startsWith(yearMonth) &&
        Number.isFinite(m.qty) &&
        m.qty > 0
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.modelCode.localeCompare(b.modelCode));

  for (const mv of relevant) {
    const cleanModel = mv.modelCode.trim();
    const key = cleanModel.toUpperCase();
    const proj = itemProjectById.get(mv.orderItemId) || '';
    const existing = byModel.get(key);
    if (existing) {
      existing.qty += mv.qty;
      if (proj) existing.projects.add(proj);
      if (mv.orderNo) existing.orders.add(mv.orderNo);
      existing.movementCount += 1;
    } else {
      byModel.set(key, {
        modelCode: cleanModel,
        qty: mv.qty,
        projects: proj ? new Set([proj]) : new Set(),
        orders: mv.orderNo ? new Set([mv.orderNo]) : new Set(),
        movementCount: 1,
      });
    }
  }

  return Array.from(byModel.values()).map((row) => {
    const catKey = makeInvoiceCatalogKey(supplierId, row.modelCode);
    const catalog = invoiceCatalog[catKey];
    const taxRate = normalizeTaxRate(catalog?.taxRate ?? DEFAULT_TAX_RATE);
    const exclTax =
      catalog?.unitPriceExclTax && catalog.unitPriceExclTax > 0
        ? catalog.unitPriceExclTax
        : catalog?.unitPrice && catalog.unitPrice > 0
          ? deriveExclTaxFromInclTax(catalog.unitPrice, taxRate)
          : undefined;
    const inclTax =
      exclTax !== undefined
        ? computeTaxIncludedPrice(exclTax, taxRate)
        : catalog && Number.isFinite(catalog.unitPrice) && catalog.unitPrice > 0
          ? catalog.unitPrice
          : undefined;

    return {
      modelCode: row.modelCode,
      productName: catalog?.productName || '',
      unit: catalog?.unit || '',
      qty: row.qty,
      unitPriceExclTaxRaw: exclTax !== undefined ? String(exclTax) : '',
      taxRateRaw: String(taxRate),
      unitPriceRaw: inclTax !== undefined ? String(inclTax) : '',
      projectCodes: Array.from(row.projects).sort(),
      orderNos: Array.from(row.orders).sort(),
      movementCount: row.movementCount,
    };
  });
}

export interface ReconciliationValidationResult {
  valid: boolean;
  missingFactory: boolean;
  incompleteRowModels: string[];
  message: string;
  finalLines: ReconciliationLineItem[];
  totalQty: number;
  totalAmount: number;
}

export function validateReconciliationDraft(
  supplierFullName: string,
  draftLines: DraftReconciliationLine[]
): ReconciliationValidationResult {
  const cleanFactory = supplierFullName.trim();
  const missingFactory = !cleanFactory;
  const incompleteRowModels: string[] = [];
  const finalLines: ReconciliationLineItem[] = [];

  for (const row of draftLines) {
    const productName = row.productName.trim();
    const unit = row.unit.trim();
    const taxRate = normalizeTaxRate(row.taxRateRaw);
    const hasExclRaw =
      row.unitPriceExclTaxRaw !== undefined && row.unitPriceExclTaxRaw.trim() !== '';
    const exclNum = hasExclRaw ? Number(row.unitPriceExclTaxRaw) : NaN;

    let unitPrice: number;
    let unitPriceExclTax: number | undefined;
    if (hasExclRaw) {
      if (Number.isFinite(exclNum) && exclNum > 0) {
        unitPriceExclTax = roundCurrency(exclNum);
        unitPrice = computeTaxIncludedPrice(unitPriceExclTax, taxRate) ?? 0;
      } else {
        unitPrice = NaN;
      }
    } else {
      unitPrice = Number(row.unitPriceRaw);
      if (Number.isFinite(unitPrice) && unitPrice > 0) {
        unitPriceExclTax = deriveExclTaxFromInclTax(unitPrice, taxRate);
      }
    }

    const rowValid =
      Boolean(productName) &&
      Boolean(unit) &&
      Number.isFinite(unitPrice) &&
      unitPrice > 0 &&
      Number.isFinite(row.qty) &&
      row.qty > 0;

    if (!rowValid) {
      incompleteRowModels.push(row.modelCode);
    }

    const safePrice = Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : 0;
    const amount = roundCurrency(row.qty * safePrice);
    finalLines.push({
      modelCode: row.modelCode,
      productName,
      unit,
      qty: row.qty,
      unitPriceExclTax,
      taxRate,
      unitPrice: safePrice,
      amount,
      projectCodes: row.projectCodes,
      orderNos: row.orderNos,
      movementCount: row.movementCount,
    });
  }

  const totalQty = finalLines.reduce((s, r) => s + r.qty, 0);
  const totalAmount = roundCurrency(finalLines.reduce((s, r) => s + r.amount, 0));

  if (draftLines.length === 0) {
    return {
      valid: false,
      missingFactory,
      incompleteRowModels,
      message: '当前所选月份和供应商暂无入仓记录，无法生成对账单。',
      finalLines,
      totalQty,
      totalAmount,
    };
  }

  if (missingFactory) {
    return {
      valid: false,
      missingFactory: true,
      incompleteRowModels,
      message: '请先填写「开票供应商全称」（例如：开平市润德五金有限公司）。',
      finalLines,
      totalQty,
      totalAmount,
    };
  }

  if (incompleteRowModels.length > 0) {
    const sample = incompleteRowModels.slice(0, 3).join('、');
    const suffix = incompleteRowModels.length > 3 ? ` 等 ${incompleteRowModels.length} 项` : '';
    return {
      valid: false,
      missingFactory: false,
      incompleteRowModels,
      message: `开票前请补充齐全所有型号的「品名」「单位」「未税单价 / 开票单价RMB」（尚缺：${sample}${suffix}）。`,
      finalLines,
      totalQty,
      totalAmount,
    };
  }

  return {
    valid: true,
    missingFactory: false,
    incompleteRowModels: [],
    message: '开票信息已齐全，可以一键生成 Excel 并归档。',
    finalLines,
    totalQty,
    totalAmount,
  };
}

export interface BuildReconciliationExcelParams {
  yearMonth: string;
  supplierFullName: string;
  lines: ReconciliationLineItem[];
}

/**
 * Generates an exact-format Excel (.xlsx) buffer matching the mandatory tax-refund template:
 * - Row 1 (A1:G1 merged): `XXXX年XX月份入库-澳享退税`, 14pt Calibri Bold
 * - Row 2: blank spacer
 * - Row 3: Fixed 7-column header, 11pt 宋体, thick top/left/right outer borders
 * - Rows 4..3+N: Data rows with 11pt 等线; Col A merged across A4:A{4+N} with supplier full name in 11pt 宋体
 * - Row 4+N: Total row (`总计`, SUM qty, SUM amount formatted `￥#,##0.00`), 11pt 等线, thick bottom outer border
 * - Rows 5+N..9+N: Exact 5-line 澳享商贸开票资料 footer in 11pt 宋体
 */
export async function buildReconciliationExcelBuffer(
  params: BuildReconciliationExcelParams
): Promise<{
  buffer: ArrayBuffer;
  title: string;
  fileName: string;
  totalQty: number;
  totalAmount: number;
}> {
  const { yearMonth, supplierFullName, lines } = params;
  const title = formatReconciliationTitle(yearMonth);
  const safeFactory = supplierFullName.trim();
  const safeFileFactory = safeFactory.replace(/[\\/:*?"<>|]/g, '_');
  const fileName = `${title}-${safeFileFactory}.xlsx`;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = '订单管理系统';
  workbook.created = new Date();

  const sheetName = title.slice(0, 31);
  const ws = workbook.addWorksheet(sheetName, {
    views: [{ showGridLines: true }],
  });

  // Column widths tuned to closely match the reference screenshot proportions
  ws.columns = [
    { key: 'factory', width: 28 },
    { key: 'productName', width: 23 },
    { key: 'modelCode', width: 17 },
    { key: 'unit', width: 8 },
    { key: 'qty', width: 10 },
    { key: 'unitPrice', width: 14 },
    { key: 'amount', width: 15 },
  ];

  const FONT_TITLE: Partial<ExcelJS.Font> = { name: 'Calibri', size: 14, bold: true };
  const FONT_SONGTI: Partial<ExcelJS.Font> = { name: '宋体', size: 11 };
  const FONT_DENGXIAN: Partial<ExcelJS.Font> = { name: '等线', size: 11 };

  const THIN: ExcelJS.Border = { style: 'thin', color: { argb: 'FF000000' } };
  const MEDIUM: ExcelJS.Border = { style: 'medium', color: { argb: 'FF000000' } };

  // Row 1: Title (A1:G1)
  ws.mergeCells('A1:G1');
  const titleRow = ws.getRow(1);
  titleRow.height = 36;
  const titleCell = ws.getCell('A1');
  titleCell.value = title;
  titleCell.font = FONT_TITLE;
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };

  // Row 2: Blank spacer row
  const spacerRow = ws.getRow(2);
  spacerRow.height = 14;

  // Row 3: Table headers
  const headerRow = ws.getRow(3);
  headerRow.height = 34;
  RECONCILIATION_HEADERS.forEach((headerText, idx) => {
    const colNum = idx + 1;
    const cell = headerRow.getCell(colNum);
    cell.value = headerText;
    cell.font = FONT_SONGTI;
    cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    cell.border = {
      top: MEDIUM,
      bottom: THIN,
      left: colNum === 1 ? MEDIUM : THIN,
      right: colNum === 7 ? MEDIUM : THIN,
    };
  });

  // Rows 4 .. 3 + N: Data rows
  const firstDataRow = 4;
  const lastDataRow = firstDataRow + Math.max(1, lines.length) - 1;
  const totalRowNum = lastDataRow + 1;

  const totalQty = lines.reduce((s, r) => s + r.qty, 0);
  const totalAmount = roundCurrency(lines.reduce((s, r) => s + roundCurrency(r.qty * r.unitPrice), 0));

  lines.forEach((line, idx) => {
    const r = firstDataRow + idx;
    const row = ws.getRow(r);
    row.height = 30;
    const computedAmount = roundCurrency(line.qty * line.unitPrice);

    const bCell = row.getCell(2);
    bCell.value = line.productName;
    bCell.font = FONT_DENGXIAN;
    bCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    const cCell = row.getCell(3);
    cCell.value = line.modelCode;
    cCell.font = FONT_DENGXIAN;
    cCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const dCell = row.getCell(4);
    dCell.value = line.unit;
    dCell.font = FONT_DENGXIAN;
    dCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const eCell = row.getCell(5);
    eCell.value = line.qty;
    eCell.font = FONT_DENGXIAN;
    eCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const fCell = row.getCell(6);
    fCell.value = line.unitPrice;
    fCell.font = FONT_DENGXIAN;
    fCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const gCell = row.getCell(7);
    gCell.value = { formula: `ROUND(E${r}*F${r},2)`, result: computedAmount };
    gCell.font = FONT_DENGXIAN;
    gCell.alignment = { horizontal: 'center', vertical: 'middle' };

    for (let col = 1; col <= 7; col++) {
      row.getCell(col).border = {
        top: THIN,
        bottom: THIN,
        left: col === 1 ? MEDIUM : THIN,
        right: col === 7 ? MEDIUM : THIN,
      };
    }
  });

  // Total Row (4 + N)
  const totalRow = ws.getRow(totalRowNum);
  totalRow.height = 30;

  const totalLabelCell = totalRow.getCell(3);
  totalLabelCell.value = '总计';
  totalLabelCell.font = FONT_DENGXIAN;
  totalLabelCell.alignment = { horizontal: 'left', vertical: 'middle' };

  const totalQtyCell = totalRow.getCell(5);
  totalQtyCell.value = {
    formula: `SUM(E${firstDataRow}:E${lastDataRow})`,
    result: totalQty,
  };
  totalQtyCell.font = FONT_DENGXIAN;
  totalQtyCell.alignment = { horizontal: 'center', vertical: 'middle' };

  const totalAmtCell = totalRow.getCell(7);
  totalAmtCell.value = {
    formula: `SUM(G${firstDataRow}:G${lastDataRow})`,
    result: totalAmount,
  };
  totalAmtCell.font = FONT_DENGXIAN;
  totalAmtCell.numFmt = '￥#,##0.00';
  totalAmtCell.alignment = { horizontal: 'center', vertical: 'middle' };

  for (let col = 1; col <= 7; col++) {
    totalRow.getCell(col).border = {
      top: THIN,
      bottom: MEDIUM,
      left: col === 1 ? MEDIUM : THIN,
      right: col === 7 ? MEDIUM : THIN,
    };
  }

  // Merge Column A across all data rows AND total row (matching reference screenshot!)
  ws.mergeCells(`A${firstDataRow}:A${totalRowNum}`);
  const factoryCell = ws.getCell(`A${firstDataRow}`);
  factoryCell.value = safeFactory;
  factoryCell.font = FONT_SONGTI;
  factoryCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  // Ensure outer left/bottom/top border stays intact on merged range
  for (let r = firstDataRow; r <= totalRowNum; r++) {
    ws.getCell(`A${r}`).border = {
      top: r === firstDataRow ? THIN : undefined,
      bottom: r === totalRowNum ? MEDIUM : undefined,
      left: MEDIUM,
      right: THIN,
    };
  }

  // Fixed 5-line Invoice Footer (immediately below Total Row, 11pt 宋体, no borders)
  INVOICE_FOOTER_LINES.forEach((lineText, idx) => {
    const r = totalRowNum + 1 + idx;
    const row = ws.getRow(r);
    row.height = 20;
    const cell = row.getCell(1);
    cell.value = lineText;
    cell.font = FONT_SONGTI;
    cell.alignment = { horizontal: 'left', vertical: 'middle' };
  });

  const rawBuffer = await workbook.xlsx.writeBuffer();
  let arrayBuffer: ArrayBuffer;
  if (rawBuffer instanceof ArrayBuffer) {
    arrayBuffer = rawBuffer;
  } else {
    const u8 = new Uint8Array(rawBuffer as ArrayLike<number>);
    arrayBuffer = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  }

  return {
    buffer: arrayBuffer,
    title,
    fileName,
    totalQty,
    totalAmount,
  };
}
