import type { ProductColorKey, SkuCodingSystem, Supplier } from '../types';
import { DEFAULT_TAX_RATE, computeTaxIncludedPrice, normalizeTaxRate } from './productPricing';
import { parseSkuCoding } from './skuCoding';

export interface QuotePriceModelRef {
  modelCode: string;
  projectHint?: string;
  codingSystem: SkuCodingSystem;
  baseModel: string;
  colorKey: ProductColorKey;
  colorLabel: string;
}

export interface QuotePriceRow {
  rowIndex: number;
  supplierId?: string;
  supplierName: string;
  modelCodes: QuotePriceModelRef[];
  currentPrice?: number;
  newPrice?: number;
  unitPriceExclTax: number;
  taxRate: number;
  invoiceUnitPrice: number;
  priceSource: 'new' | 'current' | 'unit';
}

export interface QuotePriceParseResult {
  detected: boolean;
  isExclTax: boolean;
  supplierName: string;
  supplierId?: string;
  rows: QuotePriceRow[];
  skippedRowCount: number;
  fileName: string;
}

function normCell(v: unknown): string {
  return String(v ?? '')
    .replace(/\u00a0/g, ' ')
    .trim();
}

function normHeader(v: unknown): string {
  return normCell(v).replace(/\s+/g, '');
}

function parsePrice(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'number') {
    return Number.isFinite(v) && v > 0 ? Math.round(v * 10000) / 10000 : undefined;
  }
  const cleaned = String(v).replace(/[￥¥,，元\s]/g, '').trim();
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10000) / 10000 : undefined;
}

function matchSupplierByName(
  rawName: string,
  suppliers: Supplier[]
): { supplierId?: string; supplierName: string } {
  const clean = rawName.trim();
  if (!clean) return { supplierName: '' };
  const exact = suppliers.find(
    (s) => s.name === clean || s.fullName === clean
  );
  if (exact) return { supplierId: exact.id, supplierName: exact.name };
  const fuzzy = suppliers.find(
    (s) =>
      (s.name && clean.includes(s.name)) ||
      (s.name && s.name.includes(clean)) ||
      (s.fullName && s.fullName.includes(clean))
  );
  if (fuzzy) return { supplierId: fuzzy.id, supplierName: fuzzy.name };
  return { supplierName: clean };
}

function extractSupplierFromBanner(matrix: unknown[][], fileName: string): string {
  for (let r = 0; r < Math.min(4, matrix.length); r += 1) {
    const joined = (matrix[r] || []).map(normCell).filter(Boolean).join(' ');
    if (!joined) continue;
    const explicit = joined.match(/(?:供应商|生产企业|厂家)[：:]\s*([^\s|｜,，]+)/);
    if (explicit && explicit[1]) return explicit[1].trim();
    const spaceExplicit = joined.match(/(?:供应商|厂家)\s+([^\s|｜,，]+)/);
    if (
      spaceExplicit &&
      spaceExplicit[1] &&
      !/^(产品名称|品名|产品图片|图片|SKU|型号|规格|单位|数量|现价|新价|单价|未税价|备注|序号|名称)$/i.test(
        spaceExplicit[1].trim()
      )
    ) {
      return spaceExplicit[1].trim();
    }
    const titleMatch = joined.match(/^([^\s]+?)\s*(?:采购成本价表|采购价表|供价表|报价单|报价表|价格表|调价表)/);
    if (titleMatch && titleMatch[1]) return titleMatch[1].trim();
  }
  const fileMatch = fileName.match(/^([^_\-\s(（]+?)(?:总价表|采购成本价|供价|报价|价格)/);
  if (
    fileMatch &&
    fileMatch[1] &&
    !/^(产品|最新|更新|汇总|工厂|供应商|年度|月度|客户|全部|通用|标准|\d+月|\d{4}年?)$/.test(
      fileMatch[1].trim()
    )
  ) {
    return fileMatch[1].trim();
  }
  return '';
}

/**
 * Check whether a file name indicates a supplier quote / cost price sheet
 * (and is NOT explicitly a packing list).
 */
export function isLikelyQuoteFileName(fileName = ''): boolean {
  const clean = fileName.trim();
  if (!clean) return false;
  if (/装箱单|箱单/.test(clean)) return false;
  return /总价表|报价单|报价表|供价表|供价|成本价|采购价表|价格表|调价表|调价/.test(clean);
}

function extractProjectHintFromModelHeader(h: string): string | null {
  const m = h.match(/^(ACA|MAC|NZ|MHW|AQ|TSI|NOR|NORICO)(?:型号|SKU|编号|编码|款号)?$/i);
  if (!m) return null;
  const prefix = m[1].toUpperCase();
  if (prefix === 'NORICO') return 'NOR';
  if (prefix === 'ACA') return 'MAC';
  return prefix;
}

function isPriceHeaderCell(c: string): boolean {
  if (!c) return false;
  if (/总金额|开票金额|价税合计|小计|合计/.test(c)) return false;
  return (
    c === '新价' ||
    c === '现价' ||
    c === '价格' ||
    c === '单价' ||
    c.includes('未税') ||
    c.includes('不含税') ||
    c.includes('供价') ||
    c.includes('采购成本') ||
    c.includes('采购价') ||
    c.includes('报价') ||
    c.includes('单价') ||
    (c.includes('价格') && !c.includes('总价'))
  );
}

/**
 * Detect whether an Excel sheet matrix is a supplier quote / cost price sheet
 * (e.g. "润德 采购成本价表", "MAC型号/AQ型号/NOR型号/价格", etc., with NO packing or PO order columns).
 */
export function isQuotePriceSheet(matrix: unknown[][], fileName = ''): boolean {
  if (!Array.isArray(matrix) || matrix.length < 2) return false;

  const topText = matrix
    .slice(0, Math.min(12, matrix.length))
    .flat()
    .map(normHeader)
    .join('|');

  const hasPackingCols =
    topText.includes('外箱尺寸') ||
    topText.includes('内盒尺寸') ||
    topText.includes('内箱尺寸') ||
    topText.includes('箱容') ||
    topText.includes('套/箱') ||
    topText.includes('净重/箱') ||
    topText.includes('毛重/箱') ||
    topText.includes('装箱号') ||
    topText.includes('总箱数') ||
    topText.includes('总毛重') ||
    topText.includes('总净重');
  if (hasPackingCols) return false;

  const hasOrderOrStockCols =
    topText.includes('订单号') ||
    topText.includes('PO单号') ||
    topText.includes('订单数量') ||
    topText.includes('下单数量') ||
    topText.includes('要求交期') ||
    topText.includes('入仓数量') ||
    topText.includes('装柜数量');
  if (hasOrderOrStockCols) return false;

  const hasSku = /SKU|型号|产品编号|产品编码/i.test(topText);
  const hasPriceHeader = /新价|现价|供价|未税|不含税|采购成本|采购价|调价|报价|单价|价格/.test(topText);
  const fileHint = isLikelyQuoteFileName(fileName);

  return hasSku && (hasPriceHeader || fileHint);
}

/**
 * Parse a quote-only price matrix (like "润德 采购成本价表"):
 * - Intentionally ignores 产品名称 / 产品图片 / 调整原因
 * - Supports 2-row merged SKU header: SKU -> ACA | AQ | NORICO
 * - Prefers 新价 over 现价 (falls back to 现价 / 供价 / 未税价 / 单价)
 * - Outputs only supplier + modelCodes + unitPriceExclTax (+ default 13% taxRate & incl price)
 */
export function parseQuotePriceMatrix(
  matrix: unknown[][],
  fileName: string,
  suppliers: Supplier[] = [],
  defaultTaxRate: number = DEFAULT_TAX_RATE
): QuotePriceParseResult {
  const safeRate = normalizeTaxRate(defaultTaxRate);
  if (!Array.isArray(matrix) || matrix.length === 0) {
    return {
      detected: false,
      isExclTax: true,
      supplierName: '',
      rows: [],
      skippedRowCount: 0,
      fileName,
    };
  }

  const bannerText = matrix
    .slice(0, Math.min(5, matrix.length))
    .flat()
    .map(normCell)
    .join(' ');
  const isExclTax = !/含税(?!除外)/.test(bannerText) || /不含税|未税/.test(bannerText);
  const bannerSupplier = extractSupplierFromBanner(matrix, fileName);

  // Locate header row (contains 生产企业 / SKU / 现价 / 新价 / 供价 / 未税价)
  let headerRowIndex = -1;
  let subHeaderRowIndex = -1;
  const maxScan = Math.min(10, matrix.length);

  for (let r = 0; r < maxScan; r += 1) {
    const row = (matrix[r] || []).map(normHeader);
    const hasSku = row.some(
      (c) =>
        extractProjectHintFromModelHeader(c) !== null ||
        /^(sku|sku型号|型号|规格型号|产品编号|产品编码)$/i.test(c) ||
        c.includes('SKU') ||
        c.endsWith('型号')
    );
    const hasPrice = row.some((c) => isPriceHeaderCell(c));
    if (hasSku && hasPrice) {
      headerRowIndex = r;
      const nextRow = (matrix[r + 1] || []).map(normHeader);
      const subHits = nextRow.filter(
        (c) => extractProjectHintFromModelHeader(c) !== null
      ).length;
      if (subHits >= 2) {
        subHeaderRowIndex = r + 1;
      }
      break;
    }
  }

  if (headerRowIndex === -1) {
    return {
      detected: false,
      isExclTax,
      supplierName: bannerSupplier,
      supplierId: matchSupplierByName(bannerSupplier, suppliers).supplierId,
      rows: [],
      skippedRowCount: 0,
      fileName,
    };
  }

  const topHeaders = (matrix[headerRowIndex] || []).map(normHeader);
  const subHeaders =
    subHeaderRowIndex >= 0 ? (matrix[subHeaderRowIndex] || []).map(normHeader) : [];
  const maxCol = Math.max(topHeaders.length, subHeaders.length);

  let supplierCol = -1;
  let currentPriceCol = -1;
  let newPriceCol = -1;
  let fallbackPriceCol = -1;
  let taxRateCol = -1;
  const skuCols: { col: number; projectHint?: string }[] = [];

  let activeSkuGroup = false;

  for (let c = 0; c < maxCol; c += 1) {
    const h = topHeaders[c] || '';
    const sub = subHeaders[c] || '';

    if (h && /SKU/i.test(h)) {
      activeSkuGroup = true;
    } else if (h && !/^(ACA|MAC|NZ|MHW|AQ|TSI|NOR|NORICO)$/i.test(h)) {
      activeSkuGroup = false;
    }

    // Detect 2-row merged SKU family sub-columns (ACA | AQ | NORICO)
    const subHint = sub ? extractProjectHintFromModelHeader(sub) : null;
    if (subHint) {
      skuCols.push({ col: c, projectHint: subHint });
      continue;
    }

    // Detect single-row project-prefixed model headers (e.g. MAC型号 | AQ型号 | NOR型号 | ACA | AQ | NORICO)
    const topHint = subHeaderRowIndex === -1 ? extractProjectHintFromModelHeader(h) : null;
    if (topHint) {
      skuCols.push({ col: c, projectHint: topHint });
      continue;
    }

    if (activeSkuGroup && subHeaderRowIndex >= 0 && !sub && skuCols.length === 0) {
      skuCols.push({ col: c });
      continue;
    }

    if (supplierCol === -1 && (h.includes('生产企业') || h.includes('供应商') || h.includes('厂商') || h.includes('厂家'))) {
      supplierCol = c;
    } else if (newPriceCol === -1 && (h === '新价' || h.includes('新供价') || h.includes('调整后'))) {
      newPriceCol = c;
    } else if (currentPriceCol === -1 && (h === '现价' || h.includes('原价') || h.includes('旧价'))) {
      currentPriceCol = c;
    } else if (taxRateCol === -1 && (h.includes('税率') || h.includes('税点'))) {
      taxRateCol = c;
    } else if (fallbackPriceCol === -1 && isPriceHeaderCell(h)) {
      fallbackPriceCol = c;
    } else if (
      subHeaderRowIndex === -1 &&
      (h.includes('SKU') || h === '型号' || h === '规格型号' || h === '产品编号' || h === '产品编码' || h.endsWith('型号'))
    ) {
      skuCols.push({ col: c });
    }
  }

  // Fallback: if merged SKU header had empty subHeaders, capture the exact SKU column
  if (skuCols.length === 0) {
    const idx = topHeaders.findIndex((h) => /SKU|型号|产品编号/i.test(h));
    if (idx >= 0) skuCols.push({ col: idx });
  }

  if (skuCols.length === 0 || (newPriceCol === -1 && currentPriceCol === -1 && fallbackPriceCol === -1)) {
    return {
      detected: false,
      isExclTax,
      supplierName: bannerSupplier,
      supplierId: matchSupplierByName(bannerSupplier, suppliers).supplierId,
      rows: [],
      skippedRowCount: 0,
      fileName,
    };
  }

  const startDataRow = subHeaderRowIndex >= 0 ? subHeaderRowIndex + 1 : headerRowIndex + 1;
  const rows: QuotePriceRow[] = [];
  let skippedRowCount = 0;
  let lastSeenSupplier = bannerSupplier;

  for (let r = startDataRow; r < matrix.length; r += 1) {
    const row = matrix[r] || [];
    const joined = row.map(normCell).join('');
    if (!joined) continue;
    if (/合\s*计|总\s*计|制表|审批|签字|备注说明/.test(joined) && row.filter((c) => normCell(c)).length <= 3) {
      continue;
    }

    const rowSupplierRaw = supplierCol >= 0 ? normCell(row[supplierCol]) : '';
    if (rowSupplierRaw) {
      lastSeenSupplier = rowSupplierRaw;
    }
    const supMatch = matchSupplierByName(rowSupplierRaw || lastSeenSupplier, suppliers);

    const modelCodes: QuotePriceModelRef[] = [];
    const seenModels = new Set<string>();
    for (const sc of skuCols) {
      const code = normCell(row[sc.col]);
      if (!code || /^(sku|型号|aca|aq|norico|nor|-|—|\/)$/i.test(code)) continue;
      const upper = code.toUpperCase();
      if (seenModels.has(upper)) continue;
      seenModels.add(upper);
      const parsed = parseSkuCoding(code, sc.projectHint);
      modelCodes.push({
        modelCode: code,
        projectHint: sc.projectHint,
        codingSystem: parsed.codingSystem,
        baseModel: parsed.baseModel || upper,
        colorKey: parsed.colorKey,
        colorLabel: parsed.colorLabel,
      });
    }

    if (modelCodes.length === 0) continue;

    const newPrice = newPriceCol >= 0 ? parsePrice(row[newPriceCol]) : undefined;
    const currentPrice = currentPriceCol >= 0 ? parsePrice(row[currentPriceCol]) : undefined;
    const fallbackPrice = fallbackPriceCol >= 0 ? parsePrice(row[fallbackPriceCol]) : undefined;

    let unitPriceExclTax: number | undefined;
    let priceSource: 'new' | 'current' | 'unit' = 'new';
    if (newPrice && newPrice > 0) {
      unitPriceExclTax = newPrice;
      priceSource = 'new';
    } else if (currentPrice && currentPrice > 0) {
      unitPriceExclTax = currentPrice;
      priceSource = 'current';
    } else if (fallbackPrice && fallbackPrice > 0) {
      unitPriceExclTax = fallbackPrice;
      priceSource = 'unit';
    }

    if (!unitPriceExclTax || unitPriceExclTax <= 0) {
      skippedRowCount += 1;
      continue;
    }

    const rawTax = taxRateCol >= 0 ? normCell(row[taxRateCol]) : '';
    const taxRate = rawTax
      ? (() => {
          const n = Number(rawTax.replace(/%$/, ''));
          if (Number.isFinite(n) && n > 0 && n < 1) return Math.round(n * 10000) / 100;
          return normalizeTaxRate(rawTax);
        })()
      : safeRate;

    const invoiceUnitPrice = computeTaxIncludedPrice(unitPriceExclTax, taxRate) ?? unitPriceExclTax;

    rows.push({
      rowIndex: r + 1,
      supplierId: supMatch.supplierId,
      supplierName: supMatch.supplierName || '未指定',
      modelCodes,
      currentPrice,
      newPrice,
      unitPriceExclTax,
      taxRate,
      invoiceUnitPrice,
      priceSource,
    });
  }

  const seenRowSigs = new Set<string>();
  const dedupedRows: QuotePriceRow[] = [];
  for (const row of rows) {
    const sig = `${row.supplierId || row.supplierName}::${row.modelCodes
      .map((m) => m.modelCode.toUpperCase())
      .sort()
      .join(',')}::${row.unitPriceExclTax}`;
    if (seenRowSigs.has(sig)) continue;
    seenRowSigs.add(sig);
    dedupedRows.push(row);
  }

  const primarySupName = dedupedRows[0]?.supplierName || bannerSupplier;
  const primarySupMatch = matchSupplierByName(primarySupName, suppliers);

  return {
    detected: dedupedRows.length > 0,
    isExclTax,
    supplierName: primarySupMatch.supplierName,
    supplierId: primarySupMatch.supplierId,
    rows: dedupedRows,
    skippedRowCount,
    fileName,
  };
}
