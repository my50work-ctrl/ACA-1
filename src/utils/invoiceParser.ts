import type {
  InvoiceArchive,
  InvoiceLineItem,
  ReconciliationArchive,
  Supplier,
} from '../types';
import {
  DEFAULT_TAX_RATE,
  computeTaxIncludedPrice,
  normalizeTaxRate,
  roundMoney,
} from './productPricing';

export interface ParsedInvoiceDraft {
  invoiceNo: string;
  invoiceDate: string;
  yearMonth: string;
  supplierId: string;
  supplierName: string;
  supplierFullName: string;
  buyerName: string;
  totalAmountExclTax: number;
  totalTaxAmount: number;
  totalAmountInclTax: number;
  items: InvoiceLineItem[];
  rawTextSnippet: string;
  parseConfidence: 'high' | 'medium' | 'low';
  parseNotes: string[];
}

function makeInvoiceLineId(idx: number): string {
  return `invl_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
}

function parseMoney(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[￥¥,，\s]/g, '').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? roundMoney(n) : 0;
}

function normalizeDateStr(raw: string): string {
  const m = raw.match(/(\d{4})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }
  const mCompact = raw.match(/(20\d{2})(\d{2})(\d{2})/);
  if (mCompact) {
    return `${mCompact[1]}-${mCompact[2]}-${mCompact[3]}`;
  }
  return new Date().toISOString().slice(0, 10);
}

function stripTaxCategoryPrefix(name: string): string {
  return name.replace(/^\*[^*]+\*/, '').trim();
}

function normalizeModelToken(s: string): string {
  return s.trim().toUpperCase().replace(/\s+/g, '');
}

export function matchSupplierFromSellerName(
  sellerName: string,
  rawText: string,
  suppliers: Supplier[]
): Supplier | undefined {
  const cleanSeller = sellerName.trim();
  if (cleanSeller) {
    const exact = suppliers.find(
      (s) =>
        s.fullName?.trim() === cleanSeller ||
        s.name.trim() === cleanSeller ||
        (s.fullName && cleanSeller.includes(s.fullName.trim())) ||
        cleanSeller.includes(s.name.trim())
    );
    if (exact) return exact;
  }
  for (const s of suppliers) {
    if (s.fullName?.trim() && rawText.includes(s.fullName.trim())) return s;
  }
  for (const s of suppliers) {
    if (s.name.trim().length >= 2 && rawText.includes(s.name.trim())) return s;
  }
  return undefined;
}

/**
 * Parse extracted plain text from a Chinese VAT PDF invoice (数电票 / 增值税专用发票 / 增值税普通发票)
 * into a structured invoice draft ready for reconciliation matching and archival.
 */
export function parseInvoiceTextToDraft(
  rawText: string,
  fileName: string,
  suppliers: Supplier[] = [],
  reconciliationArchives: ReconciliationArchive[] = []
): ParsedInvoiceDraft {
  const text = rawText.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ');
  const linesText = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const parseNotes: string[] = [];

  // 1. Invoice Number
  let invoiceNo = '';
  const invNoMatch =
    text.match(/(?:数电票号码|发票号码|发\s*票\s*号\s*码)\s*[：:]\s*([0-9]{8,24})/) ||
    text.match(/(?:No\.?|NO\.?)\s*[：:\s]*([0-9]{8,20})/) ||
    text.match(/\b(2[0-9]{19})\b/);
  if (invNoMatch) {
    invoiceNo = invNoMatch[1].trim();
  } else {
    const fnMatch = fileName.match(/(\d{8,20})/);
    if (fnMatch) invoiceNo = fnMatch[1];
  }

  // 2. Invoice Date
  let invoiceDate = '';
  const dateMatch = text.match(
    /(?:开票日期|开\s*票\s*日\s*期)\s*[：:]\s*(\d{4}\s*[年\-/.]\s*\d{1,2}\s*[月\-/.]\s*\d{1,2}日?)/
  );
  if (dateMatch) {
    invoiceDate = normalizeDateStr(dateMatch[1]);
  } else {
    invoiceDate = normalizeDateStr(fileName);
  }
  const yearMonth = invoiceDate.slice(0, 7);

  // 3. Buyer & Seller Names
  let buyerName = '';
  let sellerName = '';

  const explicitSeller = text.match(
    /(?:销方名称|销售方名称|销\s*方[\s\S]{0,40}?名\s*称|销\s*售\s*方[\s\S]{0,40}?名\s*称)\s*[：:]\s*([^\n\r\s]{3,50})/
  );
  if (explicitSeller) sellerName = explicitSeller[1].trim();

  const explicitBuyer = text.match(
    /(?:购方名称|购买方名称|购\s*方[\s\S]{0,40}?名\s*称|购\s*买\s*方[\s\S]{0,40}?名\s*称)\s*[：:]\s*([^\n\r\s]{3,50})/
  );
  if (explicitBuyer) buyerName = explicitBuyer[1].trim();

  // Side-by-side "名称：购方公司  名称：销方公司" layout common in 数电票 PDFs
  if (!sellerName || !buyerName) {
    const allNameMatches = Array.from(
      text.matchAll(/名\s*称\s*[：:]\s*([\u4e00-\u9fa5A-Za-z0-9（）()·\-]{3,60})/g)
    ).map((m) => m[1].trim());
    if (allNameMatches.length >= 2) {
      if (!buyerName) buyerName = allNameMatches[0];
      if (!sellerName) sellerName = allNameMatches[1];
    } else if (allNameMatches.length === 1 && !sellerName) {
      if (allNameMatches[0].includes('澳享')) {
        buyerName = allNameMatches[0];
      } else {
        sellerName = allNameMatches[0];
      }
    }
  }

  if (!buyerName && text.includes('佛山市顺德区澳享商贸有限公司')) {
    buyerName = '佛山市顺德区澳享商贸有限公司';
  }

  const matchedSupplier = matchSupplierFromSellerName(sellerName, text, suppliers);
  if (!sellerName && matchedSupplier) {
    sellerName = matchedSupplier.fullName || matchedSupplier.name;
  }

  // 4. Totals
  let totalAmountInclTax = 0;
  let totalAmountExclTax = 0;
  let totalTaxAmount = 0;

  const grandTotalMatch =
    text.match(/(?:价税合计[\s\S]{0,60}?(?:小写|¥|￥)\s*[（(]?[￥¥]?[）)]?\s*)([0-9,]+\.\d{2})/) ||
    text.match(/(?:小写)\s*[：:（(]?\s*[￥¥]?\s*([0-9,]+\.\d{2})/);
  if (grandTotalMatch) {
    totalAmountInclTax = parseMoney(grandTotalMatch[1]);
  }

  const subTotalsMatch = text.match(
    /合\s*计\s*[￥¥]?\s*([0-9,]+\.\d{2})\s+[￥¥]?\s*([0-9,]+\.\d{2})/
  );
  if (subTotalsMatch) {
    totalAmountExclTax = parseMoney(subTotalsMatch[1]);
    totalTaxAmount = parseMoney(subTotalsMatch[2]);
  }

  // 5. Known model codes from reconciliation archives to help pinpoint specs
  const knownModels = new Set<string>();
  for (const arc of reconciliationArchives) {
    for (const l of arc.items) {
      if (l.modelCode?.trim()) knownModels.add(l.modelCode.trim().toUpperCase());
    }
  }

  // 6. Line items extraction
  const parsedItems: InvoiceLineItem[] = [];
  const lineRegex =
    /^(.+?)\s+([0-9]+(?:\.[0-9]+)?)\s+([0-9,]+\.[0-9]{2,6})\s+([0-9,]+\.[0-9]{2})\s+(\d{1,2}(?:\.\d+)?%)\s+([0-9,]+\.[0-9]{2})$/;

  const unitSet = new Set(['套', '个', '件', '支', '把', '组', '根', '条', '盒', '箱', 'PCS', 'SET']);

  for (const rawLine of linesText) {
    if (/^(项目名称|货物或应税劳务|合\s*计|价税合计|备注|开票人|收款人|复核)/.test(rawLine)) {
      continue;
    }
    const m = rawLine.match(lineRegex);
    if (!m) continue;

    const headPart = m[1].trim();
    const qty = Number(m[2]);
    const unitPriceExclTax = parseMoney(m[3]);
    const amountExclTax = parseMoney(m[4]);
    const taxRate = normalizeTaxRate(m[5]);
    const taxAmount = parseMoney(m[6]);
    const amountInclTax = roundMoney(amountExclTax + taxAmount);
    const unitPriceInclTax = computeTaxIncludedPrice(unitPriceExclTax, taxRate);

    const tokens = headPart.split(/\s+/).filter(Boolean);
    let unit = '套';
    if (tokens.length >= 2 && unitSet.has(tokens[tokens.length - 1].toUpperCase())) {
      unit = tokens.pop()!;
    }
    let specification = '';
    if (tokens.length >= 2) {
      const last = tokens[tokens.length - 1];
      const upperLast = last.toUpperCase();
      if (
        knownModels.has(upperLast) ||
        /^[A-Z0-9][A-Z0-9.\-_]{2,}$/.test(upperLast)
      ) {
        specification = tokens.pop()!;
      }
    }
    const productName = stripTaxCategoryPrefix(tokens.join(' '));
    if (!specification) {
      for (const km of knownModels) {
        if (headPart.toUpperCase().includes(km)) {
          specification = km;
          break;
        }
      }
    }

    parsedItems.push({
      id: makeInvoiceLineId(parsedItems.length),
      productName: productName || headPart,
      specification,
      unit,
      qty: Number.isFinite(qty) ? qty : 0,
      unitPriceExclTax,
      amountExclTax,
      taxRate,
      taxAmount,
      unitPriceInclTax,
      amountInclTax,
      matchStatus: 'unmatched',
    });
  }

  if (parsedItems.length > 0) {
    if (!totalAmountExclTax) {
      totalAmountExclTax = roundMoney(
        parsedItems.reduce((s, l) => s + (l.amountExclTax || 0), 0)
      );
    }
    if (!totalTaxAmount) {
      totalTaxAmount = roundMoney(parsedItems.reduce((s, l) => s + (l.taxAmount || 0), 0));
    }
    if (!totalAmountInclTax) {
      totalAmountInclTax = roundMoney(totalAmountExclTax + totalTaxAmount);
    }
  } else if (totalAmountInclTax > 0 && !totalAmountExclTax) {
    totalAmountExclTax = roundMoney(totalAmountInclTax / (1 + DEFAULT_TAX_RATE / 100));
    totalTaxAmount = roundMoney(totalAmountInclTax - totalAmountExclTax);
  }

  const matchedItems = matchInvoiceLinesToReconciliations(
    parsedItems,
    matchedSupplier?.id || '',
    sellerName,
    reconciliationArchives
  );

  if (!text.trim()) {
    parseNotes.push('该 PDF 未检测到可复制文本层（可能为纯扫描图片），系统已完整保留原始 PDF 文件，请手动补充或勾选对应对账型号后归档。');
  } else if (matchedItems.length === 0) {
    parseNotes.push('已识别发票头部信息，但未能自动拆分明细行，请在下方补充明细并关联对应对账型号。');
  }

  const parseConfidence: 'high' | 'medium' | 'low' =
    invoiceNo && matchedItems.length > 0 && totalAmountInclTax > 0
      ? 'high'
      : invoiceNo || totalAmountInclTax > 0 || matchedItems.length > 0
        ? 'medium'
        : 'low';

  return {
    invoiceNo,
    invoiceDate,
    yearMonth,
    supplierId: matchedSupplier?.id || '',
    supplierName: matchedSupplier?.name || sellerName || '',
    supplierFullName: sellerName || matchedSupplier?.fullName || matchedSupplier?.name || '',
    buyerName,
    totalAmountExclTax,
    totalTaxAmount,
    totalAmountInclTax,
    items: matchedItems,
    rawTextSnippet: text.slice(0, 1200),
    parseConfidence,
    parseNotes,
  };
}

function extractXmlTag(xml: string, tagNames: string[]): string {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const m = xml.match(re);
    if (m && m[1]?.trim()) return m[1].trim();
  }
  return '';
}

/**
 * Parse Chinese digital VAT e-invoice XML (数电发票 XML) into ParsedInvoiceDraft.
 */
export function parseInvoiceXmlToDraft(
  xmlText: string,
  fileName: string,
  suppliers: Supplier[] = [],
  reconciliationArchives: ReconciliationArchive[] = []
): ParsedInvoiceDraft {
  const invoiceNo =
    extractXmlTag(xmlText, ['InvoiceNumber', 'EIid', '发票号码', '数电票号码']) ||
    (fileName.match(/(\d{8,20})/)?.[1] ?? '');
  const rawDate = extractXmlTag(xmlText, ['IssueTime', 'InvoiceDate', '开票日期']);
  const invoiceDate = normalizeDateStr(rawDate || fileName);
  const yearMonth = invoiceDate.slice(0, 7);

  const sellerName = extractXmlTag(xmlText, ['SellerName', '销方名称', '销售方名称']);
  const buyerName = extractXmlTag(xmlText, ['BuyerName', '购方名称', '购买方名称']);
  const matchedSupplier = matchSupplierFromSellerName(sellerName, xmlText, suppliers);

  const totalAmountExclTax = parseMoney(
    extractXmlTag(xmlText, ['TotalAmWithoutTax', 'TotalAmount', '合计金额'])
  );
  const totalTaxAmount = parseMoney(
    extractXmlTag(xmlText, ['TotalTaxAm', 'TotalTax', '合计税额'])
  );
  const totalAmountInclTax = parseMoney(
    extractXmlTag(xmlText, ['TotalTax-includedAmount', 'TotalAmountWithTax', '价税合计'])
  );

  const itemBlocks: string[] = [];
  const blockRegex = /<(IssuItemInformation|Item|Detail|明细)[^>]*>([\s\S]*?)<\/\1>/gi;
  let bm: RegExpExecArray | null;
  while ((bm = blockRegex.exec(xmlText)) !== null) {
    itemBlocks.push(bm[2]);
  }

  const items: InvoiceLineItem[] = itemBlocks.map((block, idx) => {
    const rawName = extractXmlTag(block, [
      'ItemName',
      'GoodsName',
      '货物或应税劳务名称',
      '项目名称',
      '品名',
    ]);
    const specification = extractXmlTag(block, ['SpecMod', 'Model', '规格型号']);
    const unit = extractXmlTag(block, ['MeaUnits', 'Unit', '单位']) || '套';
    const qty = Number(extractXmlTag(block, ['Quantity', 'Num', '数量'])) || 0;
    const unitPriceExclTax = parseMoney(
      extractXmlTag(block, ['UnPrice', 'UnitPrice', '单价'])
    );
    const amountExclTax = parseMoney(extractXmlTag(block, ['Amount', '金额']));
    const rawTaxRate = extractXmlTag(block, ['TaxRate', '税率']);
    const taxRateNum = (() => {
      const cleaned = rawTaxRate.replace(/%$/, '').trim();
      const n = Number(cleaned);
      if (Number.isFinite(n) && n > 0 && n < 1) return Math.round(n * 10000) / 100;
      return normalizeTaxRate(rawTaxRate);
    })();
    const taxAmount = parseMoney(extractXmlTag(block, ['ComTaxAm', 'TaxAmount', '税额']));
    const amountInclTax = roundMoney(amountExclTax + taxAmount);
    const unitPriceInclTax = computeTaxIncludedPrice(unitPriceExclTax, taxRateNum);

    return {
      id: makeInvoiceLineId(idx),
      productName: stripTaxCategoryPrefix(rawName),
      specification,
      unit,
      qty,
      unitPriceExclTax,
      amountExclTax,
      taxRate: taxRateNum,
      taxAmount,
      unitPriceInclTax,
      amountInclTax,
      matchStatus: 'unmatched',
    };
  });

  const matchedItems = matchInvoiceLinesToReconciliations(
    items,
    matchedSupplier?.id || '',
    sellerName,
    reconciliationArchives
  );

  const computedExcl =
    totalAmountExclTax || roundMoney(matchedItems.reduce((s, l) => s + (l.amountExclTax || 0), 0));
  const computedTax =
    totalTaxAmount || roundMoney(matchedItems.reduce((s, l) => s + (l.taxAmount || 0), 0));
  const computedIncl = totalAmountInclTax || roundMoney(computedExcl + computedTax);

  return {
    invoiceNo,
    invoiceDate,
    yearMonth,
    supplierId: matchedSupplier?.id || '',
    supplierName: matchedSupplier?.name || sellerName || '',
    supplierFullName: sellerName || matchedSupplier?.fullName || matchedSupplier?.name || '',
    buyerName,
    totalAmountExclTax: computedExcl,
    totalTaxAmount: computedTax,
    totalAmountInclTax: computedIncl,
    items: matchedItems,
    rawTextSnippet: xmlText.slice(0, 1200),
    parseConfidence: invoiceNo && matchedItems.length > 0 ? 'high' : 'medium',
    parseNotes: [],
  };
}

/**
 * Automatically match parsed invoice lines to ReconciliationArchive line items
 * (preferring the same supplier and uninvoiced lines first).
 */
export function matchInvoiceLinesToReconciliations(
  items: InvoiceLineItem[],
  supplierId: string,
  sellerName: string,
  reconciliationArchives: ReconciliationArchive[]
): InvoiceLineItem[] {
  if (reconciliationArchives.length === 0) return items;

  const sortedArchives = [...reconciliationArchives].sort((a, b) => {
    const aSameSup =
      (supplierId && a.supplierId === supplierId) ||
      (sellerName &&
        (a.supplierFullName.includes(sellerName) ||
          sellerName.includes(a.supplierFullName) ||
          sellerName.includes(a.supplierName)));
    const bSameSup =
      (supplierId && b.supplierId === supplierId) ||
      (sellerName &&
        (b.supplierFullName.includes(sellerName) ||
          sellerName.includes(b.supplierFullName) ||
          sellerName.includes(b.supplierName)));
    if (aSameSup !== bSameSup) return aSameSup ? -1 : 1;
    return b.yearMonth.localeCompare(a.yearMonth) || b.generatedAt.localeCompare(a.generatedAt);
  });

  const claimed = new Set<string>();

  return items.map((line) => {
    const normModel = normalizeModelToken(line.specification);
    const normName = line.productName.trim();

    let bestMatch: {
      archive: ReconciliationArchive;
      recLine: ReconciliationArchive['items'][number];
      score: number;
    } | null = null;

    for (const arc of sortedArchives) {
      const sameSupplier =
        (supplierId && arc.supplierId === supplierId) ||
        (sellerName &&
          (arc.supplierFullName.includes(sellerName) ||
            sellerName.includes(arc.supplierFullName) ||
            sellerName.includes(arc.supplierName)));

      for (const recLine of arc.items) {
        const recModel = normalizeModelToken(recLine.modelCode);
        const claimKey = `${arc.id}::${recModel}`;
        if (claimed.has(claimKey)) continue;

        let score = 0;
        if (normModel && recModel === normModel) {
          score += 100;
        } else if (
          normModel &&
          (recModel.includes(normModel) || normModel.includes(recModel))
        ) {
          score += 65;
        } else if (
          !normModel &&
          normName &&
          recLine.productName &&
          (recLine.productName.trim() === normName ||
            recLine.productName.includes(normName) ||
            normName.includes(recLine.productName))
        ) {
          score += 55;
        } else {
          continue;
        }

        if (sameSupplier) score += 30;
        if (!recLine.invoiced) score += 20;
        if (line.qty > 0 && recLine.qty === line.qty) score += 15;
        if (
          line.amountInclTax &&
          line.amountInclTax > 0 &&
          Math.abs(line.amountInclTax - recLine.amount) <= 1
        ) {
          score += 10;
        }

        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { archive: arc, recLine, score };
        }
      }
    }

    if (bestMatch && bestMatch.score >= 70) {
      const recModel = normalizeModelToken(bestMatch.recLine.modelCode);
      claimed.add(`${bestMatch.archive.id}::${recModel}`);
      return {
        ...line,
        specification: line.specification || bestMatch.recLine.modelCode,
        matchedReconciliationId: bestMatch.archive.id,
        matchedReconciliationTitle: `${bestMatch.archive.title} (${bestMatch.archive.supplierName})`,
        matchedModelCode: bestMatch.recLine.modelCode,
        matchedOrderNos: bestMatch.recLine.orderNos || [],
        matchStatus: 'matched',
      };
    }

    return {
      ...line,
      matchStatus: 'unmatched',
    };
  });
}

export interface ReconciliationInvoiceStats {
  totalLines: number;
  invoicedLines: number;
  status: 'full' | 'partial' | 'none';
  invoiceNos: string[];
}

export function computeReconciliationInvoiceStats(
  archive: Pick<ReconciliationArchive, 'items'>
): ReconciliationInvoiceStats {
  const totalLines = archive.items.length;
  let invoicedLines = 0;
  const invSet = new Set<string>();
  for (const l of archive.items) {
    if (l.invoiced) {
      invoicedLines += 1;
      if (l.invoiceNo) invSet.add(l.invoiceNo);
    }
  }
  const status: 'full' | 'partial' | 'none' =
    totalLines > 0 && invoicedLines >= totalLines
      ? 'full'
      : invoicedLines > 0
        ? 'partial'
        : 'none';
  return {
    totalLines,
    invoicedLines,
    status,
    invoiceNos: Array.from(invSet),
  };
}

/**
 * Apply an archived invoice's matched lines onto reconciliationArchives,
 * marking the corresponding order models as invoiced.
 */
export function applyInvoiceMarksToReconciliations(
  reconciliationArchives: ReconciliationArchive[],
  invoice: InvoiceArchive
): ReconciliationArchive[] {
  const matchMap = new Map<string, InvoiceLineItem>();
  for (const line of invoice.items) {
    if (
      line.matchStatus === 'matched' &&
      line.matchedReconciliationId &&
      line.matchedModelCode
    ) {
      matchMap.set(
        `${line.matchedReconciliationId}::${normalizeModelToken(line.matchedModelCode)}`,
        line
      );
    }
  }
  if (matchMap.size === 0) return reconciliationArchives;

  return reconciliationArchives.map((arc) => {
    let changed = false;
    const nextItems = arc.items.map((rl) => {
      const key = `${arc.id}::${normalizeModelToken(rl.modelCode)}`;
      const matched = matchMap.get(key);
      if (!matched) return rl;
      changed = true;
      return {
        ...rl,
        invoiced: true,
        invoicedQty: matched.qty || rl.qty,
        invoiceId: invoice.id,
        invoiceNo: invoice.invoiceNo,
        invoicedAt: invoice.invoiceDate || invoice.uploadedAt.slice(0, 10),
      };
    });
    return changed ? { ...arc, items: nextItems } : arc;
  });
}

/**
 * Revert invoice marks on reconciliationArchives when an invoice is deleted.
 */
export function removeInvoiceMarksFromReconciliations(
  reconciliationArchives: ReconciliationArchive[],
  invoiceId: string
): ReconciliationArchive[] {
  return reconciliationArchives.map((arc) => {
    let changed = false;
    const nextItems = arc.items.map((rl) => {
      if (rl.invoiceId !== invoiceId) return rl;
      changed = true;
      return {
        ...rl,
        invoiced: false,
        invoicedQty: undefined,
        invoiceId: undefined,
        invoiceNo: undefined,
        invoicedAt: undefined,
      };
    });
    return changed ? { ...arc, items: nextItems } : arc;
  });
}
