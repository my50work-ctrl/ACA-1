import type {
  ColorPriceSpec,
  InvoiceCatalogEntry,
  OrderItem,
  PackingListArchive,
  PackingListLineItem,
  PendingProductReviewItem,
  ProductColorKey,
  ProductDimensionVariant,
  ProductFieldDiff,
  ProductMaster,
  ProductSkuEntry,
  ProductSpecs,
  StockMovement,
  Supplier,
} from '../types';
import { getColorMeta, parseSkuCoding } from './skuCoding';
import {
  DEFAULT_TAX_RATE,
  makeSupplierPriceKey,
  normalizePriceSpec,
  normalizeTaxRate,
  resolveSkuPricing,
  upsertColorSupplierPrice,
} from './productPricing';
import { isLikelyQuoteFileName, isQuotePriceSheet } from './quotePriceParser';

export const EMPTY_PRODUCT_SPECS: ProductSpecs = {
  material: '304',
  productName: '',
  invoiceProductName: '',
  invoiceUnit: '套',
  unitPriceExclTax: undefined,
  taxRate: DEFAULT_TAX_RATE,
  invoiceUnitPrice: undefined,
  packQty: undefined,
  netWeightPerBox: undefined,
  grossWeightPerBox: undefined,
  outerLengthCm: undefined,
  outerWidthCm: undefined,
  outerHeightCm: undefined,
  innerLengthMm: undefined,
  innerWidthMm: undefined,
  innerHeightMm: undefined,
  packagingNote: '',
};

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeText(v: unknown): string {
  return String(v ?? '')
    .replace(/\u00a0/g, ' ')
    .trim();
}

function parsePositiveNumber(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'number') {
    return Number.isFinite(v) && v > 0 ? Math.round(v * 10000) / 10000 : undefined;
  }
  const cleaned = String(v).replace(/[￥¥,，\s]/g, '').trim();
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10000) / 10000 : undefined;
}

function parseDimensionTriple(raw: unknown): [number?, number?, number?] {
  const s = normalizeText(raw);
  if (!s) return [];
  const parts = s
    .split(/[×xX*＊/／,\s]+/)
    .map((p) => parsePositiveNumber(p))
    .filter((n): n is number => n !== undefined);
  if (parts.length >= 3) return [parts[0], parts[1], parts[2]];
  return [];
}

export function formatDimensions(
  l?: number,
  w?: number,
  h?: number,
  unit: 'CM' | 'Cm' | 'mm' = 'CM'
): string {
  if (!l && !w && !h) return '—';
  return `${l ?? '?'}×${w ?? '?'}×${h ?? '?'} ${unit}`;
}

export function computeProductCompleteness(
  specs: ProductSpecs,
  colorPrices?: ProductMaster['colorPrices']
): {
  filled: number;
  total: number;
  isComplete: boolean;
  missingLabels: string[];
} {
  const hasAnyPrice =
    Boolean(specs.unitPriceExclTax && specs.unitPriceExclTax > 0) ||
    Boolean(specs.invoiceUnitPrice && specs.invoiceUnitPrice > 0) ||
    Boolean(
      colorPrices &&
        Object.values(colorPrices).some(
          (cp) =>
            (cp?.unitPriceExclTax && cp.unitPriceExclTax > 0) ||
            (cp?.invoiceUnitPrice && cp.invoiceUnitPrice > 0)
        )
    );
  const checks: [string, boolean][] = [
    ['产品名称', Boolean(specs.productName?.trim())],
    ['开票品名', Boolean(specs.invoiceProductName?.trim())],
    ['开票单位', Boolean(specs.invoiceUnit?.trim())],
    ['未税单价', hasAnyPrice],
    ['箱容', Boolean(specs.packQty && specs.packQty > 0)],
    ['净重/箱', Boolean(specs.netWeightPerBox && specs.netWeightPerBox > 0)],
    ['毛重/箱', Boolean(specs.grossWeightPerBox && specs.grossWeightPerBox > 0)],
    [
      '外箱尺寸',
      Boolean(specs.outerLengthCm && specs.outerWidthCm && specs.outerHeightCm),
    ],
    [
      '内箱尺寸',
      Boolean(specs.innerLengthMm && specs.innerWidthMm && specs.innerHeightMm),
    ],
    ['包装/颜色/备注', Boolean(specs.packagingNote?.trim())],
  ];
  const missingLabels = checks.filter(([, ok]) => !ok).map(([label]) => label);
  return {
    filled: checks.length - missingLabels.length,
    total: checks.length,
    isComplete: missingLabels.length === 0,
    missingLabels,
  };
}

/**
 * Resolve product master & specs for a given modelCode + optional projectCode.
 * Matches exact (projectCode, modelCode) first, then falls back to any project with same modelCode.
 */
export function lookupProductMasterForSku(
  modelCode: string,
  projectCode: string | undefined,
  productSkus: ProductSkuEntry[],
  productMasters: ProductMaster[]
): { sku?: ProductSkuEntry; master?: ProductMaster } {
  const normModel = modelCode.trim().toUpperCase();
  const normProj = (projectCode || '').trim().toUpperCase();
  if (!normModel) return {};

  const masterMap = new Map(productMasters.map((m) => [m.id, m]));

  let sku = normProj
    ? productSkus.find(
        (s) =>
          s.modelCode.trim().toUpperCase() === normModel &&
          s.projectCode.trim().toUpperCase() === normProj
      )
    : undefined;
  if (!sku) {
    sku = productSkus.find((s) => s.modelCode.trim().toUpperCase() === normModel);
  }
  if (!sku) return {};
  return { sku, master: masterMap.get(sku.masterId) };
}

/**
 * Extract packQty (套/箱) automatically from PO or stock import notes, e.g.
 *   "箱容：40；箱数：3"
 *   "库存表导入入仓 · 外箱 9 箱 · 箱容 20"
 */
export function extractPackQtyFromNote(note?: string): number | undefined {
  if (!note) return undefined;
  const m = String(note).match(/(?:箱容|套\/箱|每箱)\s*[:：]?\s*(\d+(?:\.\d+)?)/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10000) / 10000 : undefined;
}

/**
 * Automatically generate ProductSkuEntry + ProductMaster records for any (projectCode, modelCode)
 * present in orders that does not yet exist in the product catalog, AND backfill blank `packQty`
 * automatically from order item notes or stock movement notes (never overwriting existing values).
 */
export function syncOrderItemsToProductCatalog(
  orderItems: (Pick<
    OrderItem,
    'projectCode' | 'modelCode' | 'supplierId' | 'supplierName'
  > & { note?: string })[],
  existingMasters: ProductMaster[],
  existingSkus: ProductSkuEntry[],
  invoiceCatalog: Record<string, InvoiceCatalogEntry> = {},
  nowIso = new Date().toISOString(),
  stockMovements: Pick<StockMovement, 'modelCode' | 'supplierId' | 'note'>[] = []
): {
  masters: ProductMaster[];
  skus: ProductSkuEntry[];
  addedCount: number;
  enrichedPackQtyCount: number;
} {
  const masters = [...existingMasters];
  const skus = [...existingSkus];
  const seenKeys = new Set(
    skus.map(
      (s) =>
        `${s.projectCode.trim().toUpperCase()}::${s.modelCode.trim().toUpperCase()}`
    )
  );
  // Index existing SKUs by modelCode and also by canonical ACA/AQ baseModel so equivalent SKUs share one master automatically
  const modelToMasterId = new Map<string, string>();
  const baseModelToMasterId = new Map<string, string>();
  for (const m of masters) {
    const b = m.baseModel?.trim().toUpperCase();
    if (b && !baseModelToMasterId.has(b)) baseModelToMasterId.set(b, m.id);
    const mc = m.masterCode?.trim().toUpperCase();
    if (mc && !baseModelToMasterId.has(mc)) baseModelToMasterId.set(mc, m.id);
  }
  for (const s of skus) {
    const key = s.modelCode.trim().toUpperCase();
    if (!modelToMasterId.has(key)) modelToMasterId.set(key, s.masterId);
    const parsed = parseSkuCoding(s.modelCode, s.projectCode);
    if ((parsed.codingSystem === 'ACA' || parsed.codingSystem === 'AQ') && parsed.baseModel) {
      if (!baseModelToMasterId.has(parsed.baseModel)) {
        baseModelToMasterId.set(parsed.baseModel, s.masterId);
      }
    }
  }

  let addedCount = 0;

  for (const item of orderItems) {
    const modelCode = item.modelCode.trim();
    if (!modelCode) continue;
    const projectCode = (item.projectCode || '默认').trim().toUpperCase();
    const compositeKey = `${projectCode}::${modelCode.toUpperCase()}`;
    if (seenKeys.has(compositeKey)) continue;
    seenKeys.add(compositeKey);

    const parsedCoding = parseSkuCoding(modelCode, projectCode);
    const shareableBaseModel =
      parsedCoding.codingSystem === 'ACA' || parsedCoding.codingSystem === 'AQ'
        ? parsedCoding.baseModel
        : parsedCoding.codingSystem === 'NOR'
          ? parsedCoding.baseModel
          : '';

    const existingMasterId =
      modelToMasterId.get(modelCode.toUpperCase()) ||
      (shareableBaseModel ? baseModelToMasterId.get(shareableBaseModel) : undefined);
    let masterId = existingMasterId;

    if (!masterId) {
      const catKey = `${item.supplierId}::${modelCode.toUpperCase()}`;
      const ownCatEntry = invoiceCatalog[catKey];
      const sharedCatEntry =
        ownCatEntry ||
        Object.values(invoiceCatalog).find(
          (e) => e.modelCode.trim().toUpperCase() === modelCode.toUpperCase()
        );
      // NEVER copy another supplier's unit price into a new master
      const priceSpec = ownCatEntry
        ? normalizePriceSpec({
            unitPriceExclTax: ownCatEntry.unitPriceExclTax,
            taxRate: ownCatEntry.taxRate,
            invoiceUnitPrice: ownCatEntry.unitPrice,
          })
        : undefined;
      const hasCatPrice = Boolean(
        priceSpec &&
          ((priceSpec.unitPriceExclTax && priceSpec.unitPriceExclTax > 0) ||
            (priceSpec.invoiceUnitPrice && priceSpec.invoiceUnitPrice > 0))
      );

      const colorSpec =
        hasCatPrice && priceSpec
          ? upsertColorSupplierPrice(undefined, {
              supplierId: item.supplierId || undefined,
              supplierName: item.supplierName || '默认',
              unitPriceExclTax: priceSpec.unitPriceExclTax,
              taxRate: priceSpec.taxRate,
              invoiceUnitPrice: priceSpec.invoiceUnitPrice,
              updatedAt: nowIso,
            })
          : undefined;

      masterId = makeLocalId('pm');
      masters.push({
        ...EMPTY_PRODUCT_SPECS,
        id: masterId,
        masterCode: shareableBaseModel || modelCode,
        baseModel: shareableBaseModel || parsedCoding.baseModel || modelCode,
        productName: '',
        invoiceProductName: sharedCatEntry?.productName || '',
        invoiceUnit: sharedCatEntry?.unit || '套',
        taxRate: priceSpec?.taxRate ?? DEFAULT_TAX_RATE,
        colorPrices: colorSpec ? { [parsedCoding.colorKey]: colorSpec } : undefined,
        supplierId: item.supplierId || undefined,
        supplierName: item.supplierName || undefined,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      modelToMasterId.set(modelCode.toUpperCase(), masterId);
      if (shareableBaseModel) {
        baseModelToMasterId.set(shareableBaseModel, masterId);
      }
    }

    skus.push({
      id: makeLocalId('psku'),
      masterId,
      projectCode,
      modelCode,
      colorKey: parsedCoding.colorKey,
      colorLabel: parsedCoding.colorLabel,
      codingSystem: parsedCoding.codingSystem,
      supplierId: item.supplierId || undefined,
      supplierName: item.supplierName || undefined,
      source: 'order_auto',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    addedCount += 1;
  }

  // Build inferred packQty lookup from PO notes and stock movement notes
  const inferredPackByModel = new Map<string, number>();
  const inferredPackByBase = new Map<string, number>();
  const recordPackHint = (modelCode: string, note?: string, projectCode?: string) => {
    const qty = extractPackQtyFromNote(note);
    if (!qty || qty <= 0) return;
    const normModel = modelCode.trim().toUpperCase();
    if (!normModel) return;
    if (!inferredPackByModel.has(normModel)) {
      inferredPackByModel.set(normModel, qty);
    }
    const parsed = parseSkuCoding(normModel, projectCode);
    if (parsed.baseModel && !inferredPackByBase.has(parsed.baseModel)) {
      inferredPackByBase.set(parsed.baseModel, qty);
    }
  };

  for (const item of orderItems) {
    recordPackHint(item.modelCode, item.note, item.projectCode);
  }
  for (const mv of stockMovements) {
    recordPackHint(mv.modelCode, mv.note);
  }

  let enrichedPackQtyCount = 0;
  if (inferredPackByModel.size > 0 || inferredPackByBase.size > 0) {
    const skusByMasterId = new Map<string, ProductSkuEntry[]>();
    for (const s of skus) {
      const list = skusByMasterId.get(s.masterId) || [];
      list.push(s);
      skusByMasterId.set(s.masterId, list);
    }

    for (let i = 0; i < masters.length; i += 1) {
      const m = masters[i];
      if (m.packQty !== undefined && Number.isFinite(m.packQty) && m.packQty > 0) {
        continue; // Never overwrite an existing non-empty packQty
      }
      const boundSkus = skusByMasterId.get(m.id) || [];
      let found: number | undefined;
      for (const s of boundSkus) {
        const direct = inferredPackByModel.get(s.modelCode.trim().toUpperCase());
        if (direct && direct > 0) {
          found = direct;
          break;
        }
      }
      if (!found) {
        const baseKey = (m.baseModel || m.masterCode || '').trim().toUpperCase();
        if (baseKey && inferredPackByBase.has(baseKey)) {
          found = inferredPackByBase.get(baseKey);
        }
      }
      if (found && found > 0) {
        masters[i] = { ...m, packQty: found, updatedAt: nowIso };
        enrichedPackQtyCount += 1;
      }
    }
  }

  return { masters, skus, addedCount, enrichedPackQtyCount };
}

/**
 * Link multiple project SKUs to share one ProductMaster (e.g. 1 physical item sold under 6 project SKUs).
 * Removes orphaned masters that no longer have any SKU bindings.
 */
export interface LinkSharedMasterOptions {
  customBaseModel?: string;
  skuColorOverrides?: Record<string, ProductColorKey>;
}

export function linkSkusToSharedMaster(
  targetMasterId: string,
  skuIdsToLink: string[],
  masters: ProductMaster[],
  skus: ProductSkuEntry[],
  nowIso = new Date().toISOString(),
  options?: LinkSharedMasterOptions
): { masters: ProductMaster[]; skus: ProductSkuEntry[] } {
  const idSet = new Set(skuIdsToLink);
  const masterById = new Map(masters.map((m) => [m.id, m]));
  const targetMaster = masterById.get(targetMasterId);
  if (!targetMaster) {
    return { masters, skus };
  }

  const colorOverrides = options?.skuColorOverrides || {};

  // Track source masters & per-SKU color transitions before re-parenting
  const sourceMasterIds = new Set<string>([targetMasterId]);
  const skuTransitions: Array<{
    sku: ProductSkuEntry;
    sourceMasterId: string;
    oldColorKey: ProductColorKey;
    newColorKey: ProductColorKey;
  }> = [];

  for (const s of skus) {
    if (!idSet.has(s.id)) continue;
    sourceMasterIds.add(s.masterId);
    const parsed = parseSkuCoding(s.modelCode, s.projectCode);
    const oldColorKey: ProductColorKey = s.manualColorKey || s.colorKey || parsed.colorKey;
    const newColorKey: ProductColorKey = colorOverrides[s.id] || oldColorKey;
    skuTransitions.push({
      sku: s,
      sourceMasterId: s.masterId,
      oldColorKey,
      newColorKey,
    });
  }

  const nextSkus = skus.map((s) => {
    if (!idSet.has(s.id)) return s;
    const parsed = parseSkuCoding(s.modelCode, s.projectCode);
    const overrideColor = colorOverrides[s.id];
    const finalColorKey: ProductColorKey = overrideColor || s.manualColorKey || s.colorKey || parsed.colorKey;
    return {
      ...s,
      masterId: targetMasterId,
      manualMerged: true,
      manualColorKey: overrideColor || s.manualColorKey,
      colorKey: finalColorKey,
      colorLabel: getColorMeta(finalColorKey).label,
      codingSystem: s.codingSystem || parsed.codingSystem,
      updatedAt: nowIso,
    };
  });

  // Merge shared specs from targetMaster first, filling blank fields from absorbed masters
  const absorbedMasters = Array.from(sourceMasterIds)
    .filter((id) => id !== targetMasterId)
    .map((id) => masterById.get(id))
    .filter((m): m is ProductMaster => Boolean(m));
  const orderedMasters = [targetMaster, ...absorbedMasters];

  const pickStr = (getter: (m: ProductMaster) => string | undefined): string => {
    for (const m of orderedMasters) {
      const v = getter(m)?.trim();
      if (v) return v;
    }
    return '';
  };
  const pickPosNum = (getter: (m: ProductMaster) => number | undefined): number | undefined => {
    for (const m of orderedMasters) {
      const v = getter(m);
      if (v !== undefined && Number.isFinite(v) && v > 0) return v;
    }
    return undefined;
  };

  // Merge colorPrices across targetMaster and absorbed masters without losing any supplier/color quote
  const mergedColorPrices: Partial<Record<ProductColorKey, ColorPriceSpec>> = {};

  const mergeSpecIntoColor = (
    destColor: ProductColorKey,
    srcSpec: ColorPriceSpec | undefined,
    fallbackSup: { supplierId?: string; supplierName?: string }
  ) => {
    if (!srcSpec) return;
    let cur = mergedColorPrices[destColor];
    if (srcSpec.supplierPrices && Object.keys(srcSpec.supplierPrices).length > 0) {
      for (const entry of Object.values(srcSpec.supplierPrices)) {
        if (!entry) continue;
        const hasVal =
          (entry.unitPriceExclTax !== undefined && entry.unitPriceExclTax > 0) ||
          (entry.invoiceUnitPrice !== undefined && entry.invoiceUnitPrice > 0) ||
          entry.linkedSource === 'packing_list';
        if (!hasVal) continue;
        // Do not overwrite an already-present price for the same supplier on destColor
        const supKey = makeSupplierPriceKey(entry.supplierId, entry.supplierName);
        const existingEntry = cur?.supplierPrices?.[supKey];
        if (
          existingEntry &&
          ((existingEntry.unitPriceExclTax ?? 0) > 0 || (existingEntry.invoiceUnitPrice ?? 0) > 0)
        ) {
          continue;
        }
        cur = upsertColorSupplierPrice(
          cur,
          {
            supplierId: entry.supplierId,
            supplierName: entry.supplierName,
            unitPriceExclTax: entry.unitPriceExclTax,
            taxRate: entry.taxRate ?? srcSpec.taxRate ?? DEFAULT_TAX_RATE,
            invoiceUnitPrice: entry.invoiceUnitPrice,
            linkedSource: entry.linkedSource,
          },
          fallbackSup
        );
      }
    } else if (
      (srcSpec.unitPriceExclTax !== undefined && srcSpec.unitPriceExclTax > 0) ||
      (srcSpec.invoiceUnitPrice !== undefined && srcSpec.invoiceUnitPrice > 0)
    ) {
      cur = upsertColorSupplierPrice(
        cur,
        {
          supplierId: fallbackSup.supplierId,
          supplierName: fallbackSup.supplierName || '默认',
          unitPriceExclTax: srcSpec.unitPriceExclTax,
          taxRate: srcSpec.taxRate ?? DEFAULT_TAX_RATE,
          invoiceUnitPrice: srcSpec.invoiceUnitPrice,
        },
        fallbackSup
      );
    }
    if (cur) mergedColorPrices[destColor] = cur;
  };

  // Helper to get a source master's price spec for a given oldColorKey (including legacy master-level price fallback)
  const getSourceSpecForColor = (
    srcMaster: ProductMaster,
    oldColorKey: ProductColorKey
  ): ColorPriceSpec | undefined => {
    const direct = srcMaster.colorPrices?.[oldColorKey];
    if (direct) return direct;
    if (
      !srcMaster.colorPrices &&
      ((srcMaster.unitPriceExclTax ?? 0) > 0 || (srcMaster.invoiceUnitPrice ?? 0) > 0)
    ) {
      return {
        unitPriceExclTax: srcMaster.unitPriceExclTax,
        taxRate: srcMaster.taxRate ?? DEFAULT_TAX_RATE,
        invoiceUnitPrice: srcMaster.invoiceUnitPrice,
      };
    }
    return undefined;
  };

  // Track which (masterId, oldColorKey) specs were explicitly migrated via SKU color transitions
  const migratedPairs = new Set<string>();
  // Process targetMaster's transitions first so target prices win on true key collision
  const sortedTransitions = [
    ...skuTransitions.filter((t) => t.sourceMasterId === targetMasterId),
    ...skuTransitions.filter((t) => t.sourceMasterId !== targetMasterId),
  ];
  for (const t of sortedTransitions) {
    const srcMaster = masterById.get(t.sourceMasterId);
    if (!srcMaster) continue;
    const spec = getSourceSpecForColor(srcMaster, t.oldColorKey);
    if (spec) {
      mergeSpecIntoColor(t.newColorKey, spec, {
        supplierId: srcMaster.supplierId,
        supplierName: srcMaster.supplierName,
      });
      migratedPairs.add(`${t.sourceMasterId}::${t.oldColorKey}`);
    }
  }

  // Copy any remaining colorPrices on targetMaster and absorbed masters that weren't remapped
  for (const m of orderedMasters) {
    if (!m.colorPrices) continue;
    for (const [ck, spec] of Object.entries(m.colorPrices) as [ProductColorKey, ColorPriceSpec][]) {
      if (migratedPairs.has(`${m.id}::${ck}`)) continue;
      mergeSpecIntoColor(ck, spec, {
        supplierId: m.supplierId,
        supplierName: m.supplierName,
      });
    }
  }

  const customBase = options?.customBaseModel?.trim().toUpperCase();
  const nextBaseModel = customBase || targetMaster.baseModel || targetMaster.masterCode;
  const hasAnyMergedColorPrice = Object.keys(mergedColorPrices).length > 0;

  const updatedTarget: ProductMaster = {
    ...targetMaster,
    baseModel: nextBaseModel,
    masterCode: customBase || targetMaster.masterCode,
    material: pickStr((m) => m.material) || '304',
    productName: pickStr((m) => m.productName),
    invoiceProductName: pickStr((m) => m.invoiceProductName),
    invoiceUnit: pickStr((m) => m.invoiceUnit) || '套',
    packQty: pickPosNum((m) => m.packQty),
    netWeightPerBox: pickPosNum((m) => m.netWeightPerBox),
    grossWeightPerBox: pickPosNum((m) => m.grossWeightPerBox),
    outerLengthCm: pickPosNum((m) => m.outerLengthCm),
    outerWidthCm: pickPosNum((m) => m.outerWidthCm),
    outerHeightCm: pickPosNum((m) => m.outerHeightCm),
    innerLengthMm: pickPosNum((m) => m.innerLengthMm),
    innerWidthMm: pickPosNum((m) => m.innerWidthMm),
    innerHeightMm: pickPosNum((m) => m.innerHeightMm),
    packagingNote: pickStr((m) => m.packagingNote),
    imageDataUrl: targetMaster.imageDataUrl || absorbedMasters.find((m) => m.imageDataUrl)?.imageDataUrl,
    imageFileId: targetMaster.imageFileId || absorbedMasters.find((m) => m.imageFileId)?.imageFileId,
    supplierId: targetMaster.supplierId || absorbedMasters.find((m) => m.supplierId)?.supplierId,
    supplierName: targetMaster.supplierName || absorbedMasters.find((m) => m.supplierName)?.supplierName,
    colorPrices: hasAnyMergedColorPrice ? mergedColorPrices : targetMaster.colorPrices,
    unitPriceExclTax: hasAnyMergedColorPrice ? undefined : targetMaster.unitPriceExclTax,
    invoiceUnitPrice: hasAnyMergedColorPrice ? undefined : targetMaster.invoiceUnitPrice,
    updatedAt: nowIso,
  };

  const usedMasterIds = new Set(nextSkus.map((s) => s.masterId));
  const nextMasters = masters
    .filter((m) => m.id === targetMasterId || usedMasterIds.has(m.id))
    .map((m) => (m.id === targetMasterId ? updatedTarget : m));

  return { masters: nextMasters, skus: nextSkus };
}

const SPEC_DIFF_FIELDS: { key: keyof ProductSpecs; label: string }[] = [
  { key: 'material', label: '材质' },
  { key: 'productName', label: '产品名称' },
  { key: 'invoiceProductName', label: '开票品名' },
  { key: 'invoiceUnit', label: '开票单位' },
  { key: 'unitPriceExclTax', label: '未税单价' },
  { key: 'invoiceUnitPrice', label: '开票单价' },
  { key: 'packQty', label: '箱容(套/箱)' },
  { key: 'netWeightPerBox', label: '净重/箱' },
  { key: 'grossWeightPerBox', label: '毛重/箱' },
  { key: 'outerLengthCm', label: '外箱长(CM)' },
  { key: 'outerWidthCm', label: '外箱宽(CM)' },
  { key: 'outerHeightCm', label: '外箱高(CM)' },
  { key: 'innerLengthMm', label: '内盒长(CM)' },
  { key: 'innerWidthMm', label: '内盒宽(CM)' },
  { key: 'innerHeightMm', label: '内盒高(CM)' },
  { key: 'packagingNote', label: '包装/颜色/备注' },
];

function isFieldDifferent(existingVal: unknown, incomingVal: unknown): boolean {
  if (incomingVal === undefined || incomingVal === null || incomingVal === '') {
    return false;
  }
  if (existingVal === undefined || existingVal === null || existingVal === '') {
    return false; // Filling blank field is enrichment, not a mismatch conflict
  }
  if (typeof existingVal === 'number' || typeof incomingVal === 'number') {
    const a = Number(existingVal);
    const b = Number(incomingVal);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return Math.abs(a - b) > 0.009;
    }
  }
  return String(existingVal).trim() !== String(incomingVal).trim();
}

export function diffProductSpecs(
  existing: ProductSpecs,
  incoming: ProductSpecs
): ProductFieldDiff[] {
  const diffs: ProductFieldDiff[] = [];
  for (const { key, label } of SPEC_DIFF_FIELDS) {
    const ev = existing[key];
    const iv = incoming[key];
    if (isFieldDifferent(ev, iv)) {
      diffs.push({
        field: key,
        label,
        existingValue: String(ev ?? ''),
        incomingValue: String(iv ?? ''),
      });
    }
  }
  return diffs;
}

function buildDimensionSignature(v: {
  packQty?: number;
  netWeightPerBox?: number;
  grossWeightPerBox?: number;
  outerLengthCm?: number;
  outerWidthCm?: number;
  outerHeightCm?: number;
  innerLengthMm?: number;
  innerWidthMm?: number;
  innerHeightMm?: number;
}): string {
  return [
    v.packQty ?? '',
    v.netWeightPerBox ?? '',
    v.grossWeightPerBox ?? '',
    v.outerLengthCm ?? '',
    v.outerWidthCm ?? '',
    v.outerHeightCm ?? '',
    v.innerLengthMm ?? '',
    v.innerWidthMm ?? '',
    v.innerHeightMm ?? '',
  ].join('|');
}

function buildVariantLabel(v: {
  packQty?: number;
  netWeightPerBox?: number;
  grossWeightPerBox?: number;
  outerLengthCm?: number;
  outerWidthCm?: number;
  outerHeightCm?: number;
  innerLengthMm?: number;
  innerWidthMm?: number;
  innerHeightMm?: number;
}): string {
  const parts: string[] = [];
  if (v.outerLengthCm || v.outerWidthCm || v.outerHeightCm) {
    parts.push(`外箱 ${formatDimensions(v.outerLengthCm, v.outerWidthCm, v.outerHeightCm, 'CM')}`);
  }
  if (v.innerLengthMm || v.innerWidthMm || v.innerHeightMm) {
    parts.push(`内盒 ${formatDimensions(v.innerLengthMm, v.innerWidthMm, v.innerHeightMm, 'CM')}`);
  }
  if (v.packQty) parts.push(`箱容 ${v.packQty}`);
  if (v.netWeightPerBox || v.grossWeightPerBox) {
    parts.push(`净/毛 ${v.netWeightPerBox ?? '—'}/${v.grossWeightPerBox ?? '—'}KG`);
  }
  return parts.join(' · ') || '默认规格';
}

interface ParsedPackingRow {
  rowIndex: number;
  modelCode: string;
  projectCode: string;
  supplierName: string;
  specs: ProductSpecs;
}

/**
 * Parse an old packing list Excel matrix (matching the attached AQ装箱单 format)
 * or a total packing-list master info spreadsheet into PendingProductReviewItem[]
 * with automatic intra-import multi-dimension conflict detection AND existing-catalog diff detection.
 */
export function parsePackingListMatrixToReviewItems(
  matrix: unknown[][],
  fileName: string,
  existingMasters: ProductMaster[],
  existingSkus: ProductSkuEntry[],
  suppliers: Supplier[] = []
): {
  detected: boolean;
  headerRowIndex: number;
  items: PendingProductReviewItem[];
  conflictCount: number;
  mismatchCount: number;
  detectedSupplierName: string;
  detectedProjectCode: string;
} {
  if (!Array.isArray(matrix) || matrix.length === 0) {
    return {
      detected: false,
      headerRowIndex: -1,
      items: [],
      conflictCount: 0,
      mismatchCount: 0,
      detectedSupplierName: '',
      detectedProjectCode: '',
    };
  }

  // Extract top-banner metadata (e.g., "AQ装箱单", "供应商：创想卫浴")
  let bannerSupplier = '';
  let bannerProject = '';
  for (let r = 0; r < Math.min(5, matrix.length); r += 1) {
    const row = matrix[r] || [];
    for (const cell of row) {
      const txt = normalizeText(cell);
      if (!txt) continue;
      const supMatch = txt.match(/供应商[：:\s]+(.+)/);
      if (supMatch && !bannerSupplier) {
        bannerSupplier = supMatch[1].trim();
      }
      const projMatch = txt.match(/^([A-Z]{2,6})\s*装箱单/i);
      if (projMatch && !bannerProject) {
        bannerProject = projMatch[1].toUpperCase();
      }
    }
  }

  // Detect header row (contains SKU型号 / 型号 / 规格型号 + at least one of 品名/产品名称/套/箱/外箱/净重/毛重)
  let headerRowIndex = -1;
  let subHeaderRowIndex = -1;
  const maxScan = Math.min(12, matrix.length);

  for (let r = 0; r < maxScan; r += 1) {
    const row = (matrix[r] || []).map((c) => normalizeText(c).replace(/\s+/g, ''));
    const hasSku = row.some((c) => /^(sku型号|sku|产品型号|规格型号|产品编号|型号)$/i.test(c) || c.includes('SKU'));
    const hasSpecCol = row.some(
      (c) =>
        c.includes('产品名称') ||
        c.includes('品名') ||
        c.includes('套/箱') ||
        c.includes('箱容') ||
        c.includes('净重') ||
        c.includes('毛重') ||
        c.includes('外箱') ||
        c.includes('未税') ||
        c.includes('不含税') ||
        c.includes('含税') ||
        c.includes('成本价') ||
        c.includes('采购单价') ||
        c.includes('开票单价') ||
        c.includes('单价')
    );
    if (hasSku && hasSpecCol) {
      headerRowIndex = r;
      // Check if next row is a sub-header with 长 / 宽 / 高
      const nextRow = (matrix[r + 1] || []).map((c) => normalizeText(c).replace(/\s+/g, ''));
      const subHits = nextRow.filter((c) => c === '长' || c === '宽' || c === '高').length;
      if (subHits >= 2) {
        subHeaderRowIndex = r + 1;
      }
      break;
    }
  }

  if (headerRowIndex === -1) {
    return {
      detected: false,
      headerRowIndex: -1,
      items: [],
      conflictCount: 0,
      mismatchCount: 0,
      detectedSupplierName: bannerSupplier,
      detectedProjectCode: bannerProject,
    };
  }

  const topHeaders = (matrix[headerRowIndex] || []).map((c) =>
    normalizeText(c).replace(/\s+/g, '')
  );
  const subHeaders =
    subHeaderRowIndex >= 0
      ? (matrix[subHeaderRowIndex] || []).map((c) => normalizeText(c).replace(/\s+/g, ''))
      : [];

  const maxCol = Math.max(topHeaders.length, subHeaders.length);
  const colIdx = {
    material: -1,
    productName: -1,
    invoiceProductName: -1,
    sku: -1,
    packQty: -1,
    netWeight: -1,
    grossWeight: -1,
    packagingNote: -1,
    project: -1,
    orderNo: -1,
    supplier: -1,
    invoiceUnit: -1,
    unitPriceExclTax: -1,
    taxRate: -1,
    invoiceUnitPrice: -1,
    outerL: -1,
    outerW: -1,
    outerH: -1,
    outerCombined: -1,
    innerL: -1,
    innerW: -1,
    innerH: -1,
    innerCombined: -1,
  };

  const fileSuggestsCostTable = /成本|未税|不含税|采购价|总价表/.test(fileName);

  // Track active merged group label across topHeaders (for 外箱尺寸 / 内盒尺寸)
  let currentGroup: '' | 'outer' | 'inner' = '';

  for (let c = 0; c < maxCol; c += 1) {
    const h = topHeaders[c] || '';
    const sub = subHeaders[c] || '';

    if (h.includes('外箱尺寸') || h.includes('外箱')) {
      currentGroup = 'outer';
    } else if (h.includes('内盒尺寸') || h.includes('内箱尺寸') || h.includes('内盒') || h.includes('内箱')) {
      currentGroup = 'inner';
    } else if (h && !['长', '宽', '高'].includes(h)) {
      currentGroup = '';
    }

    if (sub === '长' || sub === '宽' || sub === '高') {
      if (currentGroup === 'outer') {
        if (sub === '长' && colIdx.outerL === -1) colIdx.outerL = c;
        if (sub === '宽' && colIdx.outerW === -1) colIdx.outerW = c;
        if (sub === '高' && colIdx.outerH === -1) colIdx.outerH = c;
        continue;
      }
      if (currentGroup === 'inner') {
        if (sub === '长' && colIdx.innerL === -1) colIdx.innerL = c;
        if (sub === '宽' && colIdx.innerW === -1) colIdx.innerW = c;
        if (sub === '高' && colIdx.innerH === -1) colIdx.innerH = c;
        continue;
      }
    }

    // Direct column header matching
    if (colIdx.material === -1 && h.includes('材质')) colIdx.material = c;
    else if (
      colIdx.invoiceProductName === -1 &&
      (h.includes('开票品名') || h.includes('报关品名') || h.includes('财务品名'))
    ) {
      colIdx.invoiceProductName = c;
    } else if (
      colIdx.productName === -1 &&
      (h.includes('产品名称') || h.includes('工厂名称') || h.includes('箱单名称') || h === '品名')
    ) {
      colIdx.productName = c;
    }
    else if (colIdx.sku === -1 && (h.includes('SKU') || h.includes('型号') || h.includes('产品编号'))) colIdx.sku = c;
    else if (colIdx.packQty === -1 && (h.includes('套/箱') || h.includes('箱容') || h.includes('装箱数') || h.includes('每箱'))) colIdx.packQty = c;
    else if (colIdx.netWeight === -1 && h.includes('净重') && !h.includes('总净重')) colIdx.netWeight = c;
    else if (colIdx.grossWeight === -1 && h.includes('毛重') && !h.includes('总毛重') && !h.includes('毛重/套')) colIdx.grossWeight = c;
    else if (colIdx.packagingNote === -1 && (h.includes('包装') || h.includes('颜色') || h.includes('备注'))) colIdx.packagingNote = c;
    else if (colIdx.project === -1 && (h.includes('目的仓库') || h === '项目' || h.includes('项目代码'))) colIdx.project = c;
    else if (colIdx.orderNo === -1 && (h.includes('PO单号') || h.includes('采购单号'))) colIdx.orderNo = c;
    else if (colIdx.supplier === -1 && (h.includes('供应商') || h.includes('厂商'))) colIdx.supplier = c;
    else if (colIdx.invoiceUnit === -1 && (h === '单位' || h.includes('开票单位'))) colIdx.invoiceUnit = c;
    else if (colIdx.taxRate === -1 && (h.includes('税率') || h.includes('税点'))) colIdx.taxRate = c;
    else if (
      colIdx.unitPriceExclTax === -1 &&
      (h.includes('未税') ||
        h.includes('不含税') ||
        h.includes('成本价') ||
        h.includes('采购单价') ||
        h.includes('采购价') ||
        h.includes('出厂价'))
    ) {
      colIdx.unitPriceExclTax = c;
    } else if (
      colIdx.invoiceUnitPrice === -1 &&
      (h.includes('开票单价') || h.includes('含税单价') || h.includes('含税价'))
    ) {
      colIdx.invoiceUnitPrice = c;
    } else if (h.includes('单价')) {
      if (fileSuggestsCostTable && colIdx.unitPriceExclTax === -1) {
        colIdx.unitPriceExclTax = c;
      } else if (colIdx.unitPriceExclTax === -1 && colIdx.invoiceUnitPrice === -1) {
        // Default bare "单价" column to pre-tax base price so tax rate (13%) computes invoice unit price cleanly
        colIdx.unitPriceExclTax = c;
      }
    }
    else if (colIdx.outerL === -1 && /外箱.*长/.test(h)) colIdx.outerL = c;
    else if (colIdx.outerW === -1 && /外箱.*宽/.test(h)) colIdx.outerW = c;
    else if (colIdx.outerH === -1 && /外箱.*高/.test(h)) colIdx.outerH = c;
    else if (colIdx.outerCombined === -1 && (h === '外箱尺寸' || /^外箱尺寸\s*\(cm\)$/i.test(h)) && subHeaderRowIndex === -1) colIdx.outerCombined = c;
    else if (colIdx.innerL === -1 && /(内盒|内箱).*长/.test(h)) colIdx.innerL = c;
    else if (colIdx.innerW === -1 && /(内盒|内箱).*宽/.test(h)) colIdx.innerW = c;
    else if (colIdx.innerH === -1 && /(内盒|内箱).*高/.test(h)) colIdx.innerH = c;
    else if (colIdx.innerCombined === -1 && (h.includes('内盒尺寸') || h.includes('内箱尺寸')) && subHeaderRowIndex === -1) colIdx.innerCombined = c;
  }

  if (colIdx.sku === -1) {
    return {
      detected: false,
      headerRowIndex,
      items: [],
      conflictCount: 0,
      mismatchCount: 0,
      detectedSupplierName: bannerSupplier,
      detectedProjectCode: bannerProject,
    };
  }

  const startDataRow = subHeaderRowIndex >= 0 ? subHeaderRowIndex + 1 : headerRowIndex + 1;
  const parsedRows: ParsedPackingRow[] = [];

  for (let r = startDataRow; r < matrix.length; r += 1) {
    const row = matrix[r] || [];
    const rawJoined = row.map((c) => normalizeText(c)).join('');
    if (!rawJoined) continue;
    if (/合\s*计|总\s*计/.test(rawJoined)) break;

    const modelCode = normalizeText(row[colIdx.sku]);
    if (!modelCode || /^(sku|型号|合计|总计)$/i.test(modelCode)) continue;

    let projectCode = colIdx.project >= 0 ? normalizeText(row[colIdx.project]).toUpperCase() : '';
    if (!projectCode && colIdx.orderNo >= 0) {
      const po = normalizeText(row[colIdx.orderNo]);
      const m = po.match(/^([A-Z]{2,6})[-_]/i);
      if (m) projectCode = m[1].toUpperCase();
    }
    if (!projectCode) projectCode = bannerProject || '默认';

    const supplierName =
      (colIdx.supplier >= 0 ? normalizeText(row[colIdx.supplier]) : '') || bannerSupplier;

    let outerL = colIdx.outerL >= 0 ? parsePositiveNumber(row[colIdx.outerL]) : undefined;
    let outerW = colIdx.outerW >= 0 ? parsePositiveNumber(row[colIdx.outerW]) : undefined;
    let outerH = colIdx.outerH >= 0 ? parsePositiveNumber(row[colIdx.outerH]) : undefined;
    if (!outerL && colIdx.outerCombined >= 0) {
      [outerL, outerW, outerH] = parseDimensionTriple(row[colIdx.outerCombined]);
    }

    let innerL = colIdx.innerL >= 0 ? parsePositiveNumber(row[colIdx.innerL]) : undefined;
    let innerW = colIdx.innerW >= 0 ? parsePositiveNumber(row[colIdx.innerW]) : undefined;
    let innerH = colIdx.innerH >= 0 ? parsePositiveNumber(row[colIdx.innerH]) : undefined;
    if (!innerL && colIdx.innerCombined >= 0) {
      [innerL, innerW, innerH] = parseDimensionTriple(row[colIdx.innerCombined]);
    }

    const rawExcl =
      colIdx.unitPriceExclTax >= 0 ? parsePositiveNumber(row[colIdx.unitPriceExclTax]) : undefined;
    const rawIncl =
      colIdx.invoiceUnitPrice >= 0 ? parsePositiveNumber(row[colIdx.invoiceUnitPrice]) : undefined;
    const rawTaxCell = colIdx.taxRate >= 0 ? normalizeText(row[colIdx.taxRate]) : '';
    const parsedTaxRate = rawTaxCell
      ? (() => {
          const cleaned = rawTaxCell.replace(/%$/, '');
          const n = Number(cleaned);
          if (Number.isFinite(n) && n > 0 && n < 1) return Math.round(n * 10000) / 100; // handle 0.13 -> 13%
          return normalizeTaxRate(rawTaxCell);
        })()
      : DEFAULT_TAX_RATE;
    const normalizedPrice = normalizePriceSpec({
      unitPriceExclTax: rawExcl,
      taxRate: parsedTaxRate,
      invoiceUnitPrice: rawIncl,
    });

    const specs: ProductSpecs = {
      material: colIdx.material >= 0 ? normalizeText(row[colIdx.material]) || '304' : '304',
      productName: colIdx.productName >= 0 ? normalizeText(row[colIdx.productName]) : '',
      invoiceProductName:
        colIdx.invoiceProductName >= 0 ? normalizeText(row[colIdx.invoiceProductName]) : '',
      invoiceUnit: colIdx.invoiceUnit >= 0 ? normalizeText(row[colIdx.invoiceUnit]) || '套' : '套',
      unitPriceExclTax: normalizedPrice.unitPriceExclTax,
      taxRate: normalizedPrice.taxRate,
      invoiceUnitPrice: normalizedPrice.invoiceUnitPrice,
      packQty: colIdx.packQty >= 0 ? parsePositiveNumber(row[colIdx.packQty]) : undefined,
      netWeightPerBox:
        colIdx.netWeight >= 0 ? parsePositiveNumber(row[colIdx.netWeight]) : undefined,
      grossWeightPerBox:
        colIdx.grossWeight >= 0 ? parsePositiveNumber(row[colIdx.grossWeight]) : undefined,
      outerLengthCm: outerL,
      outerWidthCm: outerW,
      outerHeightCm: outerH,
      innerLengthMm: innerL,
      innerWidthMm: innerW,
      innerHeightMm: innerH,
      packagingNote: colIdx.packagingNote >= 0 ? normalizeText(row[colIdx.packagingNote]) : '',
    };

    parsedRows.push({
      rowIndex: r + 1,
      modelCode,
      projectCode,
      supplierName,
      specs,
    });
  }

  // Group parsed rows by modelCode (uppercase) to detect multi-dimension conflicts on the same SKU
  const grouped = new Map<string, ParsedPackingRow[]>();
  for (const row of parsedRows) {
    const key = row.modelCode.toUpperCase();
    const list = grouped.get(key) || [];
    list.push(row);
    grouped.set(key, list);
  }

  const items: PendingProductReviewItem[] = [];
  let conflictCount = 0;
  let mismatchCount = 0;

  for (const rows of grouped.values()) {
    const primary = rows[0];
    const variantBySig = new Map<string, ProductDimensionVariant>();

    for (const r of rows) {
      const sig = buildDimensionSignature(r.specs);
      if (!variantBySig.has(sig)) {
        variantBySig.set(sig, {
          id: makeLocalId('pvar'),
          label: buildVariantLabel(r.specs),
          sourceRowIndex: r.rowIndex,
          sourceFileName: fileName,
          packQty: r.specs.packQty,
          netWeightPerBox: r.specs.netWeightPerBox,
          grossWeightPerBox: r.specs.grossWeightPerBox,
          outerLengthCm: r.specs.outerLengthCm,
          outerWidthCm: r.specs.outerWidthCm,
          outerHeightCm: r.specs.outerHeightCm,
          innerLengthMm: r.specs.innerLengthMm,
          innerWidthMm: r.specs.innerWidthMm,
          innerHeightMm: r.specs.innerHeightMm,
          packagingNote: r.specs.packagingNote,
        });
      }
    }

    const dimensionVariants = Array.from(variantBySig.values());
    const hasMultiDimensionConflict = dimensionVariants.length > 1;
    if (hasMultiDimensionConflict) conflictCount += 1;

    // Resolve supplier match
    const matchedSupplier = suppliers.find(
      (s) =>
        primary.supplierName &&
        (s.name === primary.supplierName ||
          s.fullName === primary.supplierName ||
          primary.supplierName.includes(s.name) ||
          s.name.includes(primary.supplierName))
    );

    // Compare against formal product catalog (resolve color-specific price so different colors never falsely conflict)
    const { sku: existingSku, master: existingMaster } = lookupProductMasterForSku(
      primary.modelCode,
      primary.projectCode,
      existingSkus,
      existingMasters
    );

    const existingSpecsForColor: ProductSpecs | undefined = existingMaster
      ? (() => {
          const colorPrice = resolveSkuPricing(
            existingMaster,
            primary.modelCode,
            primary.projectCode
          );
          return {
            ...existingMaster,
            unitPriceExclTax: colorPrice.unitPriceExclTax,
            taxRate: colorPrice.taxRate,
            invoiceUnitPrice: colorPrice.invoiceUnitPrice,
          };
        })()
      : undefined;

    const catalogDiffs = existingSpecsForColor
      ? diffProductSpecs(existingSpecsForColor, primary.specs)
      : [];
    const hasCatalogMismatch = catalogDiffs.length > 0;
    if (hasCatalogMismatch) mismatchCount += 1;

    items.push({
      id: makeLocalId('prev'),
      modelCode: primary.modelCode,
      projectCode: primary.projectCode,
      supplierId: matchedSupplier?.id,
      supplierName: matchedSupplier?.name || primary.supplierName || '',
      specs: primary.specs,
      sourceFileName: fileName,
      sourceRowCount: rows.length,
      hasMultiDimensionConflict,
      dimensionVariants,
      selectedVariantId: dimensionVariants[0]?.id,
      existingSkuId: existingSku?.id,
      existingMasterId: existingMaster?.id,
      hasCatalogMismatch,
      catalogDiffs,
      resolution: 'approve_overwrite',
      status: 'pending',
    });
  }

  return {
    detected: true,
    headerRowIndex,
    items,
    conflictCount,
    mismatchCount,
    detectedSupplierName: bannerSupplier,
    detectedProjectCode: bannerProject,
  };
}

/**
 * Sample old packing-list matrix modeled on the user's attached AQ装箱单 screenshot,
 * including one intentional multi-dimension conflict on BUYG6507.TR so reviewers can test highlighting immediately.
 */
export function buildSampleOldPackingListMatrix(): unknown[][] {
  return [
    ['', '', '', 'AQ装箱单', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['供应商：创想卫浴', '', '', '', '', '', '', '', '', '', '', '', '装柜日期：', '2026/12/15', '', '', '', '', '', '', '', ''],
    [
      '材质',
      '产品名称',
      'SKU型号',
      '装箱号',
      '箱数',
      '套/箱',
      '发货数量',
      '体积',
      '净重/箱',
      '总净重(KG)',
      '毛重/箱',
      '总毛重(KG)',
      '包装/颜色/备注',
      '目的仓库',
      '对应PO单号',
      '外箱尺寸(CM)',
      '',
      '',
      '内盒尺寸(CM)',
      '',
      '',
      '毛重/套',
    ],
    [
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '长',
      '宽',
      '高',
      '长',
      '宽',
      '高',
      '',
    ],
    ['304', '衣钩', 'BUYG6507.TR', 'AQ-0023A-01-03', 3, 50, 150, 0.08, 3, 9, 5.4, 16.2, '拉丝金/AQ包装', 'AQ', 'AQ-PO20260711A', 42, 32, 19, 8, 6, 8.5, 0.11],
    ['304', '衣钩', 'BUYG6507.TR', 'AQ-0023A-04-05', 2, 50, 100, 0.09, 3.2, 6.4, 5.8, 11.6, '拉丝金/AQ包装', 'AQ', 'AQ-PO20260711A', 44, 33, 20, 8.5, 6, 9, 0.12],
    ['304', '40cm圆七字管', 'BU0108.SA', 'AQ-0023A-06-07', 2, 30, 60, 0.13, 6.6, 13.2, 9.8, 19.6, '拉丝封哑油/AQ包装', 'AQ', 'AQ-PO20260416A', 47, 43, 32, 10, 4, 45, 0.33],
    ['304', '40cm圆七字管', 'CH0108.SA', 'AQ-0023A-08-09', 2, 30, 60, 0.13, 6.6, 13.2, 9.8, 19.6, '亮光/AQ包装', 'AQ', 'AQ-PO20260416A', 47, 43, 32, 10, 4, 45, 0.33],
    ['304', '毛巾架', 'BU6201.TR', 'AQ-0023A-10-12', 3, 20, 60, 0.18, 6, 18, 8.5, 25.5, '拉丝金/AQ包装', 'AQ', 'AQ-PO20261020A', 41.5, 37, 38, 9, 6.5, 40, 0.43],
    ['304', '80CM双杆', 'GM8013.TR', 'AQ-0023A-13-14', 2, 10, 20, 0.32, 9.6, 19.2, 15.8, 31.6, '枪灰/AQ包装', 'AQ', 'AQ-PO20261020A', 83.5, 34.5, 56, 13.5, 6.5, 82, 1.58],
    ['304', '毛巾环', 'OX8013.TR', 'AQ-0023A-15-16', 2, 40, 80, 0.08, 5.1, 10.2, 7.2, 14.4, '电泳哑黑/AQ包装', 'AQ', 'AQ-PO20261020A', 38, 37, 31, 9, 7, 29, 0.18],
    ['合 计', '', '', '', 16, '', 530, 1.01, '', 89.2, '', 138.5, '', '', '', '', '', '', '', '', '', ''],
  ];
}

function normalizePackingDate(raw: string): string {
  const s = raw.trim();
  const m = s.match(/(\d{4})[./年-](\d{1,2})[./月-](\d{1,2})/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }
  const mCompact = s.match(/(20\d{2})(\d{2})(\d{2})/);
  if (mCompact) {
    return `${mCompact[1]}-${mCompact[2]}-${mCompact[3]}`;
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Extract a structured PackingListArchive payload (source = 'imported_old') from an uploaded
 * old packing list Excel matrix so it can be archived right inside 装箱单库 with full preview & download.
 */
/**
 * Detect quote/price sheets that were previously mis-archived as "imported_old"
 * packing lists (e.g. 润德总价表.xlsx with 0 boxes, 0 qty, 0 CBM, 0 gross weight).
 */
export function isMisarchivedQuotePackingRecord(
  archive: Pick<
    PackingListArchive,
    'source' | 'fileName' | 'totalBoxes' | 'totalQty' | 'totalVolumeCbm' | 'totalGrossWeight'
  >
): boolean {
  if (archive.source !== 'imported_old') return false;
  if (isLikelyQuoteFileName(archive.fileName)) return true;
  const allZero =
    (archive.totalBoxes || 0) === 0 &&
    (archive.totalQty || 0) === 0 &&
    (archive.totalVolumeCbm || 0) === 0 &&
    (archive.totalGrossWeight || 0) === 0;
  return allZero && !/装箱单|箱单/.test(archive.fileName || '');
}

export function extractPackingListArchiveSummaryFromMatrix(
  matrix: unknown[][],
  fileName: string,
  suppliers: Supplier[] = []
): Omit<PackingListArchive, 'id' | 'fileId' | 'fileSize' | 'generatedAt' | 'generatedBy'> | null {
  if (!Array.isArray(matrix) || matrix.length === 0) return null;
  if (isLikelyQuoteFileName(fileName) || isQuotePriceSheet(matrix, fileName)) {
    return null;
  }

  let bannerTitle = '';
  let bannerSupplier = '';
  let bannerProject = '';
  let bannerDate = '';

  for (let r = 0; r < Math.min(5, matrix.length); r += 1) {
    const row = matrix[r] || [];
    for (let c = 0; c < row.length; c += 1) {
      const txt = normalizeText(row[c]);
      if (!txt) continue;
      if (!bannerTitle && /装箱单/.test(txt)) {
        bannerTitle = txt;
      }
      const projMatch = txt.match(/^([A-Z]{2,6})\s*装箱单/i);
      if (projMatch && !bannerProject) {
        bannerProject = projMatch[1].toUpperCase();
      }
      const supMatch = txt.match(/供应商[：:\s]+(.+)/);
      if (supMatch && !bannerSupplier) {
        bannerSupplier = supMatch[1].trim();
      }
      if (/装柜日期|日期/.test(txt) && !bannerDate) {
        const inlineDate = txt.replace(/.*?(装柜日期|日期)[：:\s]*/, '').trim();
        if (/\d{4}/.test(inlineDate)) {
          bannerDate = inlineDate;
        } else if (row[c + 1]) {
          bannerDate = normalizeText(row[c + 1]);
        }
      }
    }
  }

  let headerRowIndex = -1;
  let subHeaderRowIndex = -1;
  for (let r = 0; r < Math.min(12, matrix.length); r += 1) {
    const row = (matrix[r] || []).map((c) => normalizeText(c).replace(/\s+/g, ''));
    const hasSku = row.some((c) => /^(sku型号|sku|产品型号|规格型号|产品编号|型号)$/i.test(c) || c.includes('SKU'));
    const hasSpecCol = row.some(
      (c) =>
        c.includes('套/箱') ||
        c.includes('箱容') ||
        c === '箱数' ||
        c.includes('总箱') ||
        c.includes('装箱号') ||
        c.includes('外箱') ||
        c.includes('内盒') ||
        c.includes('内箱') ||
        c.includes('毛重') ||
        c.includes('净重') ||
        c.includes('体积') ||
        /CBM/i.test(c) ||
        c.includes('发货数量')
    );
    if (hasSku && hasSpecCol) {
      headerRowIndex = r;
      const nextRow = (matrix[r + 1] || []).map((c) => normalizeText(c).replace(/\s+/g, ''));
      if (nextRow.filter((c) => c === '长' || c === '宽' || c === '高').length >= 2) {
        subHeaderRowIndex = r + 1;
      }
      break;
    }
  }
  if (headerRowIndex === -1) return null;

  const topHeaders = (matrix[headerRowIndex] || []).map((c) => normalizeText(c).replace(/\s+/g, ''));
  const subHeaders =
    subHeaderRowIndex >= 0
      ? (matrix[subHeaderRowIndex] || []).map((c) => normalizeText(c).replace(/\s+/g, ''))
      : [];
  const maxCol = Math.max(topHeaders.length, subHeaders.length);

  const idx = {
    material: -1,
    productName: -1,
    sku: -1,
    cartonNo: -1,
    boxCount: -1,
    packQty: -1,
    shipQty: -1,
    volume: -1,
    netWeight: -1,
    totalNetWeight: -1,
    grossWeight: -1,
    totalGrossWeight: -1,
    packagingNote: -1,
    project: -1,
    orderNo: -1,
    outerL: -1,
    outerW: -1,
    outerH: -1,
    innerL: -1,
    innerW: -1,
    innerH: -1,
    grossPerUnit: -1,
  };

  let currentGroup: '' | 'outer' | 'inner' = '';
  for (let c = 0; c < maxCol; c += 1) {
    const h = topHeaders[c] || '';
    const sub = subHeaders[c] || '';
    if (h.includes('外箱')) currentGroup = 'outer';
    else if (h.includes('内盒') || h.includes('内箱')) currentGroup = 'inner';
    else if (h && !['长', '宽', '高'].includes(h)) currentGroup = '';

    if (sub === '长' || sub === '宽' || sub === '高') {
      if (currentGroup === 'outer') {
        if (sub === '长' && idx.outerL === -1) idx.outerL = c;
        if (sub === '宽' && idx.outerW === -1) idx.outerW = c;
        if (sub === '高' && idx.outerH === -1) idx.outerH = c;
        continue;
      }
      if (currentGroup === 'inner') {
        if (sub === '长' && idx.innerL === -1) idx.innerL = c;
        if (sub === '宽' && idx.innerW === -1) idx.innerW = c;
        if (sub === '高' && idx.innerH === -1) idx.innerH = c;
        continue;
      }
    }

    if (idx.material === -1 && h.includes('材质')) idx.material = c;
    else if (idx.productName === -1 && (h.includes('产品名称') || h === '品名')) idx.productName = c;
    else if (idx.sku === -1 && (h.includes('SKU') || h.includes('型号') || h.includes('产品编号'))) idx.sku = c;
    else if (idx.cartonNo === -1 && h.includes('装箱号')) idx.cartonNo = c;
    else if (idx.boxCount === -1 && (h === '箱数' || h.includes('总箱'))) idx.boxCount = c;
    else if (idx.packQty === -1 && (h.includes('套/箱') || h.includes('箱容'))) idx.packQty = c;
    else if (idx.shipQty === -1 && (h.includes('发货数量') || h === '数量')) idx.shipQty = c;
    else if (idx.volume === -1 && h.includes('体积')) idx.volume = c;
    else if (idx.totalNetWeight === -1 && h.includes('总净重')) idx.totalNetWeight = c;
    else if (idx.netWeight === -1 && h.includes('净重')) idx.netWeight = c;
    else if (idx.grossPerUnit === -1 && h.includes('毛重/套')) idx.grossPerUnit = c;
    else if (idx.totalGrossWeight === -1 && h.includes('总毛重')) idx.totalGrossWeight = c;
    else if (idx.grossWeight === -1 && h.includes('毛重')) idx.grossWeight = c;
    else if (idx.packagingNote === -1 && (h.includes('包装') || h.includes('颜色') || h.includes('备注'))) idx.packagingNote = c;
    else if (idx.project === -1 && (h.includes('目的仓库') || h === '项目')) idx.project = c;
    else if (idx.orderNo === -1 && (h.includes('PO单号') || h.includes('采购单号'))) idx.orderNo = c;
  }

  if (idx.sku === -1) return null;

  const matchedSup = suppliers.find(
    (s) =>
      bannerSupplier &&
      (s.name === bannerSupplier ||
        s.fullName === bannerSupplier ||
        bannerSupplier.includes(s.name) ||
        s.name.includes(bannerSupplier))
  );

  const startDataRow = subHeaderRowIndex >= 0 ? subHeaderRowIndex + 1 : headerRowIndex + 1;
  const items: PackingListLineItem[] = [];
  let runningBox = 1;

  for (let r = startDataRow; r < matrix.length; r += 1) {
    const row = matrix[r] || [];
    const joined = row.map((c) => normalizeText(c)).join('');
    if (!joined) continue;
    if (/合\s*计|总\s*计/.test(joined)) break;

    const modelCode = normalizeText(row[idx.sku]);
    if (!modelCode || /^(sku|型号|合计|总计)$/i.test(modelCode)) continue;

    const projectCode =
      (idx.project >= 0 ? normalizeText(row[idx.project]).toUpperCase() : '') ||
      bannerProject ||
      '默认';
    const packQty = (idx.packQty >= 0 ? parsePositiveNumber(row[idx.packQty]) : undefined) || 0;
    const rawShipQty = (idx.shipQty >= 0 ? parsePositiveNumber(row[idx.shipQty]) : undefined) || 0;
    const rawBoxCount = (idx.boxCount >= 0 ? parsePositiveNumber(row[idx.boxCount]) : undefined) || 0;
    const boxCount = rawBoxCount || (packQty > 0 && rawShipQty > 0 ? Math.ceil(rawShipQty / packQty) : 0);
    const shipQty = rawShipQty || (boxCount > 0 && packQty > 0 ? boxCount * packQty : 0);

    const outerL = (idx.outerL >= 0 ? parsePositiveNumber(row[idx.outerL]) : undefined) || 0;
    const outerW = (idx.outerW >= 0 ? parsePositiveNumber(row[idx.outerW]) : undefined) || 0;
    const outerH = (idx.outerH >= 0 ? parsePositiveNumber(row[idx.outerH]) : undefined) || 0;
    const innerL = (idx.innerL >= 0 ? parsePositiveNumber(row[idx.innerL]) : undefined) || 0;
    const innerW = (idx.innerW >= 0 ? parsePositiveNumber(row[idx.innerW]) : undefined) || 0;
    const innerH = (idx.innerH >= 0 ? parsePositiveNumber(row[idx.innerH]) : undefined) || 0;

    const netPerBox = (idx.netWeight >= 0 ? parsePositiveNumber(row[idx.netWeight]) : undefined) || 0;
    const grossPerBox = (idx.grossWeight >= 0 ? parsePositiveNumber(row[idx.grossWeight]) : undefined) || 0;
    const totalNet =
      (idx.totalNetWeight >= 0 ? parsePositiveNumber(row[idx.totalNetWeight]) : undefined) ||
      Math.round(netPerBox * boxCount * 100) / 100;
    const totalGross =
      (idx.totalGrossWeight >= 0 ? parsePositiveNumber(row[idx.totalGrossWeight]) : undefined) ||
      Math.round(grossPerBox * boxCount * 100) / 100;
    const vol =
      (idx.volume >= 0 ? parsePositiveNumber(row[idx.volume]) : undefined) ||
      (outerL && outerW && outerH && boxCount
        ? Math.round(((outerL * outerW * outerH) / 1_000_000) * boxCount * 100) / 100
        : 0);
    const grossPerUnit =
      (idx.grossPerUnit >= 0 ? parsePositiveNumber(row[idx.grossPerUnit]) : undefined) ||
      (packQty > 0 && grossPerBox > 0 ? Math.round((grossPerBox / packQty) * 100) / 100 : 0);

    const cartonStart = runningBox;
    const cartonEnd = boxCount > 0 ? runningBox + Math.max(1, Math.ceil(boxCount)) - 1 : runningBox;
    runningBox = cartonEnd + 1;

    items.push({
      orderItemId: `old_${r}`,
      orderId: '',
      orderNo: idx.orderNo >= 0 ? normalizeText(row[idx.orderNo]) : '',
      projectCode,
      supplierId: matchedSup?.id || '',
      supplierName: matchedSup?.name || bannerSupplier || '未识别供应商',
      material: (idx.material >= 0 ? normalizeText(row[idx.material]) : '') || '304',
      productName: idx.productName >= 0 ? normalizeText(row[idx.productName]) : '',
      modelCode,
      cartonNoLabel:
        (idx.cartonNo >= 0 ? normalizeText(row[idx.cartonNo]) : '') ||
        `${projectCode}-${String(cartonStart).padStart(2, '0')}`,
      cartonStart,
      cartonEnd,
      boxCount,
      packQty,
      shipQty,
      volumeCbm: vol,
      netWeightPerBox: netPerBox,
      totalNetWeight: totalNet,
      grossWeightPerBox: grossPerBox,
      totalGrossWeight: totalGross,
      packagingNote: idx.packagingNote >= 0 ? normalizeText(row[idx.packagingNote]) : '',
      outerLengthCm: outerL,
      outerWidthCm: outerW,
      outerHeightCm: outerH,
      innerLengthMm: innerL,
      innerWidthMm: innerW,
      innerHeightMm: innerH,
      grossWeightPerUnit: grossPerUnit,
    });
  }

  if (items.length === 0) return null;

  const projectCode = bannerProject || items[0]?.projectCode || '默认';
  const loadingDate = normalizePackingDate(bannerDate || fileName);
  const yearMonth = loadingDate.slice(0, 7);
  const totalBoxes = Math.round(items.reduce((s, i) => s + i.boxCount, 0) * 100) / 100;
  const totalQty = items.reduce((s, i) => s + i.shipQty, 0);
  const totalVolumeCbm = Math.round(items.reduce((s, i) => s + i.volumeCbm, 0) * 100) / 100;
  const totalNetWeight = Math.round(items.reduce((s, i) => s + i.totalNetWeight, 0) * 100) / 100;
  const totalGrossWeight = Math.round(items.reduce((s, i) => s + i.totalGrossWeight, 0) * 100) / 100;

  // Reject sheets that carry zero boxes, zero shipment qty, zero volume, and zero weight
  if (totalBoxes === 0 && totalQty === 0 && totalVolumeCbm === 0 && totalGrossWeight === 0) {
    return null;
  }

  return {
    title: bannerTitle || `${projectCode}装箱单`,
    projectCode,
    supplierId: matchedSup?.id || `old_${bannerSupplier || 'unknown'}`,
    supplierName: matchedSup?.name || bannerSupplier || '旧箱单导入',
    supplierFullName: matchedSup?.fullName || bannerSupplier || matchedSup?.name || '旧箱单导入',
    supplierCode: matchedSup?.code || '',
    loadingDate,
    yearMonth,
    items,
    totalBoxes,
    totalQty,
    totalVolumeCbm,
    totalNetWeight,
    totalGrossWeight,
    fileName,
    source: 'imported_old',
    note: '由产品库导入旧装箱单自动归档',
  };
}

