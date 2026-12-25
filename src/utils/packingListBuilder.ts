import ExcelJS from 'exceljs';
import type {
  ComputedOrderItem,
  PackingListLineItem,
  ProductMaster,
  ProductSkuEntry,
  Supplier,
} from '../types';
import { extractPackQtyFromNote, lookupProductMasterForSku } from './productCatalog';

export interface PackingListSelectionInput {
  orderItemId: string;
  shipQty: number;
  packQtyOverride?: number;
}

export interface PackingListDraftDocument {
  groupKey: string; // `${projectCode}::${supplierId}`
  title: string; // e.g. AQ装箱单
  projectCode: string;
  supplierId: string;
  supplierName: string;
  supplierFullName: string;
  supplierCode: string;
  loadingDate: string; // YYYY-MM-DD
  items: PackingListLineItem[];
  totalBoxes: number;
  totalQty: number;
  totalVolumeCbm: number;
  totalNetWeight: number;
  totalGrossWeight: number;
  missingSpecsModels: string[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function padCartonNo(n: number): string {
  return String(Math.max(1, Math.floor(n))).padStart(2, '0');
}

/**
 * Generate carton numbering matching:
 *   （项目）AQ-0023A（供应商代码）-01-02 (for 2 boxes)
 *   （项目）AQ-0023A（供应商代码）-11    (for 1 box)
 */
export function formatCartonRange(
  projectCode: string,
  supplierCode: string,
  startCarton: number,
  boxCount: number
): { label: string; cartonStart: number; cartonEnd: number } {
  const proj = (projectCode || 'PRJ').trim().toUpperCase();
  const supCode = (supplierCode || '').trim().toUpperCase();
  const prefix = supCode ? `${proj}-${supCode}` : proj;
  const safeStart = Math.max(1, Math.floor(startCarton));
  const safeBoxes = Math.max(1, Math.floor(boxCount));
  const endCarton = safeStart + safeBoxes - 1;
  const label =
    safeBoxes === 1
      ? `${prefix}-${padCartonNo(safeStart)}`
      : `${prefix}-${padCartonNo(safeStart)}-${padCartonNo(endCarton)}`;
  return { label, cartonStart: safeStart, cartonEnd: endCarton };
}

/**
 * Compute quick-fill quantity for N whole cartons (1箱 / 2箱 / 5箱),
 * strictly capped so it NEVER exceeds the order quantity limit.
 */
export function computeBoxMultipleQty(
  boxMultiple: number,
  packQty: number,
  maxAllowedQty: number
): { qty: number; capped: boolean } {
  const safeMax = Math.max(0, Math.floor(maxAllowedQty));
  if (safeMax <= 0 || !Number.isFinite(packQty) || packQty <= 0 || boxMultiple <= 0) {
    return { qty: 0, capped: false };
  }
  const desired = Math.floor(boxMultiple * packQty);
  if (desired > safeMax) {
    return { qty: safeMax, capped: true };
  }
  return { qty: desired, capped: false };
}

/**
 * Build one or more project-separated packing lists from selected unfulfilled order items.
 * Example: selecting AC6302 across CTN-20251224 (MHW) and MAC-PO20260924 (MAC)
 * automatically produces 2 independent packing lists (MHW装箱单 & MAC装箱单).
 * NEVER mutates stock or order quantities.
 */
export function buildProjectPackingListDrafts(params: {
  selections: PackingListSelectionInput[];
  computedItems: ComputedOrderItem[];
  suppliers: Supplier[];
  productSkus: ProductSkuEntry[];
  productMasters: ProductMaster[];
  loadingDate: string;
  customSupplierCodes?: Record<string, string>;
}): PackingListDraftDocument[] {
  const {
    selections,
    computedItems,
    suppliers,
    productSkus,
    productMasters,
    loadingDate,
    customSupplierCodes = {},
  } = params;

  const itemMap = new Map(computedItems.map((c) => [c.item.id, c]));
  const supplierMap = new Map(suppliers.map((s) => [s.id, s]));

  // Group valid selections by (projectCode, supplierId)
  const groups = new Map<
    string,
    {
      projectCode: string;
      supplierId: string;
      supplierName: string;
      entries: { computed: ComputedOrderItem; shipQty: number; packQtyOverride?: number }[];
    }
  >();

  for (const sel of selections) {
    const computed = itemMap.get(sel.orderItemId);
    if (!computed) continue;
    const rawQty = Math.floor(Number(sel.shipQty) || 0);
    if (rawQty <= 0) continue;
    // Clamp defensively to unfulfilled qty (未入仓欠数)
    const maxUnfulfilledQty = Math.max(0, computed.unfulfilledQty);
    const shipQty = Math.min(rawQty, maxUnfulfilledQty);
    if (shipQty <= 0) continue;

    const projectCode = (computed.item.projectCode || '默认').trim().toUpperCase();
    const supplierId = computed.item.supplierId;
    const groupKey = `${projectCode}::${supplierId}`;

    let grp = groups.get(groupKey);
    if (!grp) {
      grp = {
        projectCode,
        supplierId,
        supplierName: computed.item.supplierName,
        entries: [],
      };
      groups.set(groupKey, grp);
    }
    grp.entries.push({
      computed,
      shipQty,
      packQtyOverride: sel.packQtyOverride,
    });
  }

  const docs: PackingListDraftDocument[] = [];

  for (const [groupKey, grp] of groups.entries()) {
    const supplier = supplierMap.get(grp.supplierId);
    const supplierCode = (
      customSupplierCodes[grp.supplierId] ??
      supplier?.code ??
      ''
    ).trim();
    const supplierFullName =
      supplier?.fullName?.trim() || supplier?.name || grp.supplierName;

    // Sort lines deterministically by PO date -> PO no -> SKU
    const sorted = [...grp.entries].sort(
      (a, b) =>
        (a.computed.order?.plannedDeliveryDate || '9999-99-99').localeCompare(
          b.computed.order?.plannedDeliveryDate || '9999-99-99'
        ) ||
        a.computed.item.orderNo.localeCompare(b.computed.item.orderNo, 'zh-CN') ||
        a.computed.item.modelCode.localeCompare(b.computed.item.modelCode, 'zh-CN')
    );

    let cartonCursor = 1;
    const lines: PackingListLineItem[] = [];
    const missingSpecsSet = new Set<string>();

    for (const entry of sorted) {
      const { computed, shipQty, packQtyOverride } = entry;
      const { master } = lookupProductMasterForSku(
        computed.item.modelCode,
        grp.projectCode,
        productSkus,
        productMasters
      );

      const notePackQty = extractPackQtyFromNote(computed.item.note);
      const packQty =
        packQtyOverride && packQtyOverride > 0
          ? packQtyOverride
          : master?.packQty && master.packQty > 0
            ? master.packQty
            : notePackQty && notePackQty > 0
              ? notePackQty
              : shipQty;

      const boxCount = Math.max(1, Math.ceil(shipQty / Math.max(1, packQty)));
      const { label: cartonNoLabel, cartonStart, cartonEnd } = formatCartonRange(
        grp.projectCode,
        supplierCode,
        cartonCursor,
        boxCount
      );
      cartonCursor = cartonEnd + 1;

      const outerL = master?.outerLengthCm || 0;
      const outerW = master?.outerWidthCm || 0;
      const outerH = master?.outerHeightCm || 0;
      const innerL = master?.innerLengthMm || 0;
      const innerW = master?.innerWidthMm || 0;
      const innerH = master?.innerHeightMm || 0;
      const netPerBox = master?.netWeightPerBox || 0;
      const grossPerBox = master?.grossWeightPerBox || 0;

      if (!master || !master.packQty || !outerL || !grossPerBox) {
        missingSpecsSet.add(computed.item.modelCode);
      }

      const volumeCbm = round2(((outerL * outerW * outerH) / 1_000_000) * boxCount);
      const totalNetWeight = round2(netPerBox * boxCount);
      const totalGrossWeight = round2(grossPerBox * boxCount);
      const grossWeightPerUnit = packQty > 0 ? round2(grossPerBox / packQty) : 0;

      lines.push({
        orderItemId: computed.item.id,
        orderId: computed.item.orderId,
        orderNo: computed.item.orderNo,
        projectCode: grp.projectCode,
        supplierId: grp.supplierId,
        supplierName: grp.supplierName,
        material: master?.material || '304',
        productName: master?.productName || '',
        modelCode: computed.item.modelCode,
        cartonNoLabel,
        cartonStart,
        cartonEnd,
        boxCount,
        packQty,
        shipQty,
        volumeCbm,
        netWeightPerBox: netPerBox,
        totalNetWeight,
        grossWeightPerBox: grossPerBox,
        totalGrossWeight,
        packagingNote: master?.packagingNote || '',
        outerLengthCm: outerL,
        outerWidthCm: outerW,
        outerHeightCm: outerH,
        innerLengthMm: innerL,
        innerWidthMm: innerW,
        innerHeightMm: innerH,
        grossWeightPerUnit,
      });
    }

    const totalBoxes = lines.reduce((s, l) => s + l.boxCount, 0);
    const totalQty = lines.reduce((s, l) => s + l.shipQty, 0);
    const totalVolumeCbm = round2(lines.reduce((s, l) => s + l.volumeCbm, 0));
    const totalNetWeight = round2(lines.reduce((s, l) => s + l.totalNetWeight, 0));
    const totalGrossWeight = round2(lines.reduce((s, l) => s + l.totalGrossWeight, 0));

    docs.push({
      groupKey,
      title: `${grp.projectCode}装箱单`,
      projectCode: grp.projectCode,
      supplierId: grp.supplierId,
      supplierName: grp.supplierName,
      supplierFullName,
      supplierCode,
      loadingDate,
      items: lines,
      totalBoxes,
      totalQty,
      totalVolumeCbm,
      totalNetWeight,
      totalGrossWeight,
      missingSpecsModels: Array.from(missingSpecsSet),
    });
  }

  return docs.sort((a, b) => a.projectCode.localeCompare(b.projectCode, 'zh-CN'));
}

export function formatSlashDate(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  return `${m[1]}/${Number(m[2])}/${Number(m[3])}`;
}

/**
 * Generate styled Packing List Excel (.xlsx) matching the exact attached AQ装箱单 screenshot:
 * - Row 1: "{projectCode}装箱单" centered bold
 * - Row 2: "供应商：{supplierFullName}" + "装柜日期：" + red date
 * - Row 3-4: 2-row #B4C6E7 header with bright yellow #FFFF00 "对应PO单号" & grouped 外箱尺寸(CM) / 内盒尺寸(CM)
 * - Data rows with formulas for CBM, Total Net Weight, Total Gross Weight, Weight/Set
 * - Footer "合 计" row with bright yellow #FFFF00 total CBM cell
 */
export async function buildPackingListExcelBuffer(
  doc: Pick<
    PackingListDraftDocument,
    | 'title'
    | 'projectCode'
    | 'supplierFullName'
    | 'supplierName'
    | 'loadingDate'
    | 'items'
    | 'totalBoxes'
    | 'totalQty'
    | 'totalVolumeCbm'
    | 'totalNetWeight'
    | 'totalGrossWeight'
  >
): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = '订单管理系统';
  wb.created = new Date();

  const sheetName = (doc.title || `${doc.projectCode}装箱单`).slice(0, 31);
  const ws = wb.addWorksheet(sheetName, {
    views: [{ showGridLines: true }],
  });

  const colWidths = [
    7, // A 材质
    15, // B 产品名称
    16, // C SKU型号
    18, // D 装箱号
    7, // E 箱数
    7, // F 套/箱
    10, // G 发货数量
    9, // H 体积
    9, // I 净重/箱
    11, // J 总净重(KG)
    9, // K 毛重/箱
    11, // L 总毛重(KG)
    20, // M 包装/颜色/备注
    9, // N 目的仓库
    18, // O 对应PO单号
    6.5, // P 外箱长
    6.5, // Q 外箱宽
    6.5, // R 外箱高
    6.5, // S 内盒长
    6.5, // T 内盒宽
    6.5, // U 内盒高
    8, // V 毛重/套
  ];
  colWidths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  const thinBorder: Partial<ExcelJS.Border> = {
    style: 'thin',
    color: { argb: 'FF000000' },
  };
  const allThinBorders: Partial<ExcelJS.Borders> = {
    top: thinBorder,
    bottom: thinBorder,
    left: thinBorder,
    right: thinBorder,
  };
  const headerFill: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFB4C6E7' },
  };
  const yellowFill: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFFFFF00' },
  };

  // Row 1: Title
  ws.mergeCells('A1:V1');
  const titleCell = ws.getCell('A1');
  titleCell.value = doc.title || `${doc.projectCode}装箱单`;
  titleCell.font = { name: '宋体', size: 16, bold: true };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  // Row 2: Supplier & Loading Date
  ws.mergeCells('A2:J2');
  const supCell = ws.getCell('A2');
  supCell.value = `供应商：${doc.supplierFullName || doc.supplierName}`;
  supCell.font = { name: '宋体', size: 12, bold: true };
  supCell.alignment = { horizontal: 'left', vertical: 'middle' };

  ws.mergeCells('L2:M2');
  const dateLabelCell = ws.getCell('L2');
  dateLabelCell.value = '装柜日期：';
  dateLabelCell.font = { name: '宋体', size: 12, bold: true };
  dateLabelCell.alignment = { horizontal: 'right', vertical: 'middle' };

  ws.mergeCells('N2:O2');
  const dateValCell = ws.getCell('N2');
  dateValCell.value = formatSlashDate(doc.loadingDate);
  dateValCell.font = {
    name: 'Calibri',
    size: 11,
    bold: true,
    color: { argb: 'FFFF0000' },
  };
  dateValCell.alignment = { horizontal: 'left', vertical: 'middle' };
  ws.getRow(2).height = 22;

  // Row 3-4: 2-row Header
  const singleHeaders: [string, string][] = [
    ['A', '材质'],
    ['B', '产品名称'],
    ['C', 'SKU型号'],
    ['D', '装箱号'],
    ['E', '箱数'],
    ['F', '套/箱'],
    ['G', '发货数量'],
    ['H', '体积'],
    ['I', '净重/箱'],
    ['J', '总净重\n(KG)'],
    ['K', '毛重/\n箱'],
    ['L', '总毛重\n(KG)'],
    ['M', '包装/颜色/备注'],
    ['N', '目的仓库'],
    ['O', '对应PO单号'],
    ['V', '毛重/\n套'],
  ];

  for (const [col, text] of singleHeaders) {
    ws.mergeCells(`${col}3:${col}4`);
    const cell = ws.getCell(`${col}3`);
    cell.value = text;
    cell.font = { name: '宋体', size: 10, bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = col === 'O' ? yellowFill : headerFill;
    cell.border = allThinBorders;
    ws.getCell(`${col}4`).border = allThinBorders;
  }

  ws.mergeCells('P3:R3');
  const outerHeader = ws.getCell('P3');
  outerHeader.value = '外箱尺寸(CM)';
  outerHeader.font = { name: '宋体', size: 10, bold: true };
  outerHeader.alignment = { horizontal: 'center', vertical: 'middle' };
  outerHeader.fill = headerFill;

  ws.mergeCells('S3:U3');
  const innerHeader = ws.getCell('S3');
  innerHeader.value = '内盒尺寸(CM)';
  innerHeader.font = { name: '宋体', size: 10, bold: true };
  innerHeader.alignment = { horizontal: 'center', vertical: 'middle' };
  innerHeader.fill = headerFill;

  const subDims: [string, string][] = [
    ['P', '长'],
    ['Q', '宽'],
    ['R', '高'],
    ['S', '长'],
    ['T', '宽'],
    ['U', '高'],
  ];
  for (const [col, label] of subDims) {
    const topCell = ws.getCell(`${col}3`);
    topCell.border = allThinBorders;
    const subCell = ws.getCell(`${col}4`);
    subCell.value = label;
    subCell.font = { name: '宋体', size: 10, bold: true };
    subCell.alignment = { horizontal: 'center', vertical: 'middle' };
    subCell.fill = headerFill;
    subCell.border = allThinBorders;
  }

  ws.getRow(3).height = 20;
  ws.getRow(4).height = 18;

  // Data Rows starting at Row 5
  const dataStartRow = 5;
  doc.items.forEach((line, idx) => {
    const r = dataStartRow + idx;
    const row = ws.getRow(r);
    row.height = 24;

    const values: unknown[] = [
      line.material || '304',
      line.productName || '',
      line.modelCode,
      line.cartonNoLabel,
      line.boxCount,
      line.packQty,
      line.shipQty,
      { formula: `ROUND(P${r}*Q${r}*R${r}/1000000*E${r},2)`, result: line.volumeCbm },
      line.netWeightPerBox || 0,
      { formula: `ROUND(E${r}*I${r},2)`, result: line.totalNetWeight },
      line.grossWeightPerBox || 0,
      { formula: `ROUND(E${r}*K${r},2)`, result: line.totalGrossWeight },
      line.packagingNote || '',
      line.projectCode,
      line.orderNo,
      line.outerLengthCm || '',
      line.outerWidthCm || '',
      line.outerHeightCm || '',
      line.innerLengthMm || '',
      line.innerWidthMm || '',
      line.innerHeightMm || '',
      line.packQty > 0
        ? { formula: `ROUND(K${r}/F${r},2)`, result: line.grossWeightPerUnit }
        : 0,
    ];

    values.forEach((val, colZero) => {
      const cell = row.getCell(colZero + 1);
      cell.value = val as ExcelJS.CellValue;
      cell.font = {
        name: colZero === 2 || colZero === 3 ? 'Calibri' : '宋体',
        size: 10,
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = allThinBorders;
      if (colZero === 7 || colZero === 9 || colZero === 11 || colZero === 21) {
        cell.numFmt = '0.00';
      }
    });
  });

  const dataEndRow = dataStartRow + doc.items.length - 1;

  // Blank buffer row before Total (matching screenshot)
  const blankRowIdx = dataEndRow + 1;
  const blankRow = ws.getRow(blankRowIdx);
  blankRow.height = 20;
  for (let c = 1; c <= 22; c += 1) {
    const cell = blankRow.getCell(c);
    cell.border = allThinBorders;
  }

  // Total Row ("合 计")
  const totalRowIdx = blankRowIdx + 1;
  const totalRow = ws.getRow(totalRowIdx);
  totalRow.height = 26;

  ws.mergeCells(`A${totalRowIdx}:D${totalRowIdx}`);
  const totalLabel = ws.getCell(`A${totalRowIdx}`);
  totalLabel.value = '合   计';
  totalLabel.font = { name: '宋体', size: 13, bold: true };
  totalLabel.alignment = { horizontal: 'center', vertical: 'middle' };

  for (let c = 1; c <= 22; c += 1) {
    const cell = totalRow.getCell(c);
    cell.border = allThinBorders;
    if (c > 4) {
      cell.font = { name: 'Calibri', size: 10, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    }
  }

  if (doc.items.length > 0) {
    totalRow.getCell(5).value = {
      formula: `SUM(E${dataStartRow}:E${dataEndRow})`,
      result: doc.totalBoxes,
    };
    totalRow.getCell(7).value = {
      formula: `SUM(G${dataStartRow}:G${dataEndRow})`,
      result: doc.totalQty,
    };
    const cbmTotalCell = totalRow.getCell(8);
    cbmTotalCell.value = {
      formula: `SUM(H${dataStartRow}:H${dataEndRow})`,
      result: doc.totalVolumeCbm,
    };
    cbmTotalCell.numFmt = '0.00';
    cbmTotalCell.fill = yellowFill;

    const netTotalCell = totalRow.getCell(10);
    netTotalCell.value = {
      formula: `SUM(J${dataStartRow}:J${dataEndRow})`,
      result: doc.totalNetWeight,
    };
    netTotalCell.numFmt = '0.00';

    const grossTotalCell = totalRow.getCell(12);
    grossTotalCell.value = {
      formula: `SUM(L${dataStartRow}:L${dataEndRow})`,
      result: doc.totalGrossWeight,
    };
    grossTotalCell.numFmt = '0.00';
  }

  const buffer = await wb.xlsx.writeBuffer();
  if (buffer instanceof ArrayBuffer) return buffer;
  const bytes = new Uint8Array(buffer);
  return bytes.slice().buffer;
}
