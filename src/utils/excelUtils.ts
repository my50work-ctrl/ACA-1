import * as XLSX from 'xlsx';
import { parseInventoryMatrix } from './inventoryExcelParser';
import { detectPOHeaderRow, normalizeFlexibleDate } from './poExcelParser';

export interface ParsedSheetRow {
  rowIndex: number;
  cells: Record<string, string>;
}

function formatDateParts(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function dateSerialToIso(serial: number): string | null {
  const utcDays = Math.floor(serial - 25569);
  const dt = new Date(utcDays * 86400 * 1000);
  if (Number.isNaN(dt.getTime())) return null;
  const y = dt.getUTCFullYear();
  if (y < 1900 || y > 2199) return null;
  return formatDateParts(y, dt.getUTCMonth() + 1, dt.getUTCDate());
}

function isExcelDateFormatString(fmt: string): boolean {
  if (!fmt) return false;
  // Strip quoted literals and bracketed tags like [$-409] or [Red]
  const stripped = fmt.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
  if (/[#0?%]/.test(stripped) && !/[yYdDmM]/.test(stripped)) return false;
  return /[yY]{2,4}/.test(stripped) || (/[mM]/.test(stripped) && /[dD]/.test(stripped));
}

export interface SheetFilterMeta {
  hasAutoFilter: boolean;
  hiddenRowCount: number;
  hiddenColCount: number;
}

const EMPTY_FILTER_META: SheetFilterMeta = {
  hasAutoFilter: false,
  hiddenRowCount: 0,
  hiddenColCount: 0,
};

export function getSheetFilterMeta(sheet: XLSX.WorkSheet): SheetFilterMeta {
  const hasAutoFilter = Boolean(sheet['!autofilter']);
  const rowsMeta = Array.isArray(sheet['!rows']) ? sheet['!rows'] : [];
  let hiddenRowCount = 0;
  for (const row of rowsMeta) {
    if (row && row.hidden) hiddenRowCount += 1;
  }
  const colsMeta = Array.isArray(sheet['!cols']) ? sheet['!cols'] : [];
  let hiddenColCount = 0;
  for (const col of colsMeta) {
    if (col && col.hidden) hiddenColCount += 1;
  }
  return { hasAutoFilter, hiddenRowCount, hiddenColCount };
}

export function formatSheetFilterNotice(meta?: SheetFilterMeta | null): string | null {
  if (!meta) return null;
  if (!meta.hasAutoFilter && meta.hiddenRowCount === 0 && meta.hiddenColCount === 0) {
    return null;
  }
  const details: string[] = [];
  if (meta.hasAutoFilter) details.push('开启筛选');
  if (meta.hiddenRowCount > 0) details.push(`${meta.hiddenRowCount} 行隐藏/折叠`);
  if (meta.hiddenColCount > 0) details.push(`${meta.hiddenColCount} 列隐藏`);
  return `检测到原表存在${details.join('、')}，系统已自动忽略筛选与折叠状态，完整读取全部数据。`;
}

/**
 * Compute the true bounding range of a worksheet by combining `!fullref`,
 * `!ref`, and scanning every actual cell key (e.g. `A1`, `Z120`).
 * This prevents Excel/WPS stale `<dimension ref="..."/>` metadata, AutoFilters,
 * or shifted start rows from silently hiding/truncating data during import.
 */
export function getTrueSheetRange(sheet: XLSX.WorkSheet): XLSX.Range | null {
  let maxR = -1;
  let maxC = -1;

  const expandFromRef = (ref: unknown) => {
    if (typeof ref !== 'string' || !ref.trim()) return;
    try {
      const decoded = XLSX.utils.decode_range(ref);
      if (decoded.e.r > maxR) maxR = decoded.e.r;
      if (decoded.e.c > maxC) maxC = decoded.e.c;
    } catch {
      // Ignore malformed ref string
    }
  };

  expandFromRef(sheet['!fullref']);
  expandFromRef(sheet['!ref']);

  const cellKeyRe = /^[A-Za-z]+\d+$/;
  for (const key of Object.keys(sheet)) {
    if (key.startsWith('!') || !cellKeyRe.test(key)) continue;
    try {
      const pos = XLSX.utils.decode_cell(key);
      if (pos.r > maxR) maxR = pos.r;
      if (pos.c > maxC) maxC = pos.c;
    } catch {
      // Ignore invalid cell address
    }
  }

  if (maxR < 0 || maxC < 0) return null;
  return { s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } };
}

const EXCEL_READ_OPTIONS: XLSX.ParsingOptions = {
  type: 'array',
  cellDates: true,
  cellNF: true,
  sheetRows: 0,
  cellStyles: true,
};

export function sheetToMatrixWithIsoDates(sheet: XLSX.WorkSheet): unknown[][] {
  const range = getTrueSheetRange(sheet);
  if (!range) return [];
  const rows: unknown[][] = [];

  for (let r = range.s.r; r <= range.e.r; r += 1) {
    const row: unknown[] = [];
    for (let c = range.s.c; c <= range.e.c; c += 1) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[addr] as XLSX.CellObject | undefined;
      if (!cell || cell.v === undefined || cell.v === null) {
        row.push('');
        continue;
      }

      if (cell.t === 'd' && cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
        // SheetJS cellDates: true constructs local dates rounded to the nearest second/day;
        // read local getters with 1s drift guard.
        const dt = new Date(cell.v.getTime() + 1000);
        row.push(formatDateParts(dt.getFullYear(), dt.getMonth() + 1, dt.getDate()));
        continue;
      }

      if (cell.t === 'n' && typeof cell.v === 'number') {
        const fmt = cell.z ? String(cell.z) : '';
        const formatted = cell.w ? String(cell.w).trim() : '';
        const looksLikeDateText =
          cell.v >= 20000 &&
          cell.v <= 80000 &&
          /^\d{1,4}\s*[\/.\-年]\s*\d{1,2}\s*[\/.\-月]\s*\d{1,4}日?$/.test(formatted);
        if (
          (cell.v >= 20000 && cell.v <= 80000 && isExcelDateFormatString(fmt)) ||
          looksLikeDateText
        ) {
          const iso = dateSerialToIso(cell.v);
          if (iso) {
            row.push(iso);
            continue;
          }
        }
        // Keep clean numeric representation (avoid trailing .0 or scientific notation)
        row.push(Number.isInteger(cell.v) ? String(cell.v) : String(Number(cell.v.toFixed(6))));
        continue;
      }

      row.push(String(cell.w ?? cell.v ?? '').trim());
    }
    rows.push(row);
  }
  return rows;
}

export async function readInventorySpreadsheetMatrix(file: File): Promise<{
  sheetName: string;
  matrix: unknown[][];
  filterMeta: SheetFilterMeta;
}> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, EXCEL_READ_OPTIONS);
  if (!wb.SheetNames.length) return { sheetName: '', matrix: [], filterMeta: EMPTY_FILTER_META };

  let fallbackName = wb.SheetNames[0];
  let fallbackMatrix: unknown[][] = [];
  let fallbackFilterMeta: SheetFilterMeta = EMPTY_FILTER_META;

  for (let i = 0; i < wb.SheetNames.length; i += 1) {
    const name = wb.SheetNames[i];
    const sheet = wb.Sheets[name];
    if (!sheet) continue;
    const matrix = sheetToMatrixWithIsoDates(sheet);
    const filterMeta = getSheetFilterMeta(sheet);
    if (i === 0) {
      fallbackName = name;
      fallbackMatrix = matrix;
      fallbackFilterMeta = filterMeta;
    }
    if (parseInventoryMatrix(matrix).detected) {
      return { sheetName: name, matrix, filterMeta };
    }
  }

  return { sheetName: fallbackName, matrix: fallbackMatrix, filterMeta: fallbackFilterMeta };
}

export async function readSpreadsheetMatrix(file: File): Promise<{
  sheetName: string;
  matrix: unknown[][];
  filterMeta: SheetFilterMeta;
}> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, EXCEL_READ_OPTIONS);
  if (!wb.SheetNames.length) return { sheetName: '', matrix: [], filterMeta: EMPTY_FILTER_META };

  let fallbackName = wb.SheetNames[0];
  let fallbackMatrix: unknown[][] = [];
  let fallbackFilterMeta: SheetFilterMeta = EMPTY_FILTER_META;

  for (let i = 0; i < wb.SheetNames.length; i += 1) {
    const name = wb.SheetNames[i];
    const sheet = wb.Sheets[name];
    if (!sheet) continue;
    const matrix = sheetToMatrixWithIsoDates(sheet);
    const filterMeta = getSheetFilterMeta(sheet);
    if (i === 0) {
      fallbackName = name;
      fallbackMatrix = matrix;
      fallbackFilterMeta = filterMeta;
    }
    if (detectPOHeaderRow(matrix)) {
      return { sheetName: name, matrix, filterMeta };
    }
  }

  return { sheetName: fallbackName, matrix: fallbackMatrix, filterMeta: fallbackFilterMeta };
}

export async function readSpreadsheetFile(file: File): Promise<{
  headers: string[];
  rows: ParsedSheetRow[];
}> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, EXCEL_READ_OPTIONS);
  const sheetName = wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  if (!sheet) return { headers: [], rows: [] };

  const matrix = sheetToMatrixWithIsoDates(sheet);
  if (matrix.length === 0) return { headers: [], rows: [] };

  const headers = (matrix[0] || []).map((h) => String(h ?? '').trim());
  const rows: ParsedSheetRow[] = [];

  for (let i = 1; i < matrix.length; i += 1) {
    const arr = matrix[i] || [];
    const hasAnyValue = arr.some((v) => String(v ?? '').trim() !== '');
    if (!hasAnyValue) continue;
    const cells: Record<string, string> = {};
    headers.forEach((header, idx) => {
      if (!header) return;
      cells[header] = String(arr[idx] ?? '').trim();
    });
    rows.push({ rowIndex: i + 1, cells });
  }
  return { headers, rows };
}

export function normalizeExcelDate(raw: string): string {
  return normalizeFlexibleDate(raw);
}

export function exportRowsToExcel(params: {
  fileName: string;
  sheetName: string;
  rows: Record<string, string | number>[];
}): void {
  const ws = XLSX.utils.json_to_sheet(params.rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, params.sheetName.slice(0, 31));
  const safeName = params.fileName.endsWith('.xlsx')
    ? params.fileName
    : `${params.fileName}.xlsx`;
  XLSX.writeFile(wb, safeName);
}

export function downloadOrderImportTemplate(): void {
  exportRowsToExcel({
    fileName: '订单导入模板.xlsx',
    sheetName: '订单模板',
    rows: [
      {
        供应商: '创想',
        采购单号: 'AQ-PO20261020A',
        下单日期: '2026-10-20',
        项目: 'AQ',
        型号: 'AQ-MODEL-01',
        数量: 120,
        计划交货日期: '2027-01-18',
        备注: '示例行',
      },
    ],
  });
}

export function downloadMovementImportTemplate(): void {
  exportRowsToExcel({
    fileName: '库存流水导入模板.xlsx',
    sheetName: '库存流水模板',
    rows: [
      {
        供应商: '创想',
        采购单号: 'TSI-PO20260709',
        型号: 'BUYG8015.4.BL',
        类型: '入仓',
        日期: '2026-12-20',
        数量: 20,
        备注: '补送尾数',
      },
    ],
  });
}

export function exportUnfulfilledWorkbook(params: {
  fileName: string;
  summaryRows: (string | number)[][];
  detailRows: (string | number)[][];
}): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: 按型号汇总欠货
  const wsSummary = XLSX.utils.aoa_to_sheet(params.summaryRows);
  wsSummary['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 10 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 10 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 10 } },
  ];
  wsSummary['!cols'] = [
    { wch: 6 },  // 序号
    { wch: 18 }, // 型号
    { wch: 10 }, // 供应商
    { wch: 11 }, // 涉及订单数
    { wch: 11 }, // 订单总数
    { wch: 12 }, // 已入仓总数
    { wch: 10 }, // 取消尾数
    { wch: 12 }, // 合计欠货数
    { wch: 13 }, // 最长逾期
    { wch: 13 }, // 最早交期
    { wch: 46 }, // 分配给哪些订单
  ];
  // Taller row heights for multi-line allocation cells
  wsSummary['!rows'] = params.summaryRows.map((row, idx) => {
    if (idx === 0) return { hpt: 28 };
    if (idx === 1 || idx === 2) return { hpt: 20 };
    if (idx === 3) return { hpt: 24 };
    const allocText = String(row[10] ?? '');
    const lines = allocText ? allocText.split('\n').length : 1;
    return { hpt: Math.max(22, lines * 16 + 6) };
  });
  XLSX.utils.book_append_sheet(wb, wsSummary, '按型号汇总欠货');

  // Sheet 2: 按型号拆订单明细
  const wsDetail = XLSX.utils.aoa_to_sheet(params.detailRows);
  wsDetail['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 13 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 13 } },
  ];
  wsDetail['!cols'] = [
    { wch: 20 }, // 型号
    { wch: 13 }, // 型号合计欠货
    { wch: 10 }, // 分配顺序
    { wch: 18 }, // 采购单号
    { wch: 10 }, // 供应商
    { wch: 8 },  // 项目
    { wch: 13 }, // 计划交货日期
    { wch: 10 }, // 订单数量
    { wch: 10 }, // 已入仓
    { wch: 10 }, // 取消尾数
    { wch: 10 }, // 本单欠货
    { wch: 14 }, // 逾期状态
    { wch: 11 }, // 产品状态
    { wch: 28 }, // 备注
  ];
  wsDetail['!rows'] = params.detailRows.map((_, idx) => {
    if (idx === 0) return { hpt: 28 };
    if (idx === 1) return { hpt: 20 };
    if (idx === 2) return { hpt: 24 };
    return { hpt: 20 };
  });
  XLSX.utils.book_append_sheet(wb, wsDetail, '按型号拆订单明细');

  const safeName = params.fileName.endsWith('.xlsx')
    ? params.fileName
    : `${params.fileName}.xlsx`;
  XLSX.writeFile(wb, safeName);
}

export function exportInventoryLedgerWorkbook(params: {
  fileName: string;
  aoa: (string | number)[][];
  merges: { s: { r: number; c: number }; e: { r: number; c: number } }[];
  colWidths: number[];
}): void {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(params.aoa);
  ws['!merges'] = params.merges;
  ws['!cols'] = params.colWidths.map((wch) => ({ wch }));
  ws['!rows'] = params.aoa.map((_, idx) => ({
    hpt: idx <= 1 ? 22 : 20,
  }));
  XLSX.utils.book_append_sheet(wb, ws, '库存统计表');
  const safeName = params.fileName.endsWith('.xlsx')
    ? params.fileName
    : `${params.fileName}.xlsx`;
  XLSX.writeFile(wb, safeName);
}

export function exportMultiSheetExcel(params: {
  fileName: string;
  sheets: { sheetName: string; rows: Record<string, string | number>[] }[];
}): void {
  const wb = XLSX.utils.book_new();
  let appended = 0;
  for (const sheet of params.sheets) {
    if (!sheet.rows || sheet.rows.length === 0) continue;
    const ws = XLSX.utils.json_to_sheet(sheet.rows);
    const keys = Object.keys(sheet.rows[0] || {});
    ws['!cols'] = keys.map((k) => ({ wch: Math.max(12, Math.min(34, k.length * 2 + 4)) }));
    const safeSheetName = (sheet.sheetName || `Sheet${appended + 1}`)
      .replace(/[\\/?*[\]:]/g, '_')
      .slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, safeSheetName || `Sheet${appended + 1}`);
    appended += 1;
  }
  if (appended === 0) {
    const ws = XLSX.utils.aoa_to_sheet([['暂无可导出数据']]);
    XLSX.utils.book_append_sheet(wb, ws, '数据明细');
  }
  const safeName = params.fileName.endsWith('.xlsx')
    ? params.fileName
    : `${params.fileName}.xlsx`;
  XLSX.writeFile(wb, safeName);
}


