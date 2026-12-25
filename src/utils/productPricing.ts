import type {
  ColorPriceSpec,
  OrderItem,
  ProductColorKey,
  ProductMaster,
  ProductSkuEntry,
  Supplier,
  SupplierColorPriceEntry,
} from '../types';
import { parseSkuCoding } from './skuCoding';

export const DEFAULT_TAX_RATE = 13;

export interface ResolvedSupplierDisplay {
  key: string;
  supplierId?: string;
  supplierName: string;
  code: string;
  hasCode: boolean;
  displayLabel: string; // Supplier code when configured in 供应商管理, otherwise name fallback
  tooltip: string;
  matched: boolean;
}

export function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function normalizeTaxRate(taxRate?: number | string): number {
  if (taxRate === undefined || taxRate === null || taxRate === '') {
    return DEFAULT_TAX_RATE;
  }
  const str = String(taxRate).trim().replace(/%$/, '');
  const n = Number(str);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    return DEFAULT_TAX_RATE;
  }
  return Math.round(n * 100) / 100;
}

export function makeSupplierPriceKey(supplierId?: string, supplierName?: string): string {
  const id = (supplierId || '').trim();
  if (id) return id;
  const name = (supplierName || '').trim();
  return name ? `name:${name}` : 'default';
}

export function matchSupplierRecord(
  suppliers: Supplier[],
  ref: { supplierId?: string; supplierName?: string }
): Supplier | undefined {
  const id = (ref.supplierId || '').trim();
  if (id) {
    const byId = suppliers.find((s) => s.id === id);
    if (byId) return byId;
  }
  const rawName = (ref.supplierName || '').trim();
  if (!rawName) return undefined;
  const lower = rawName.toLowerCase();
  return (
    suppliers.find((s) => (s.code || '').trim().toLowerCase() === lower) ||
    suppliers.find((s) => s.name === rawName || s.fullName === rawName) ||
    suppliers.find(
      (s) =>
        Boolean(s.name) &&
        (rawName.includes(s.name) || (s.fullName && rawName.includes(s.fullName)))
    )
  );
}

/**
 * Resolve supplier code & display label from 供应商管理.
 * Always prioritizes supplier.code when configured.
 */
export function resolveSupplierDisplay(
  suppliers: Supplier[],
  ref: { supplierId?: string; supplierName?: string }
): ResolvedSupplierDisplay {
  const matchedSup = matchSupplierRecord(suppliers, ref);
  if (matchedSup) {
    const code = (matchedSup.code || '').trim();
    const hasCode = code.length > 0;
    const tooltip = hasCode
      ? `${code} · ${matchedSup.name}${matchedSup.fullName ? `（${matchedSup.fullName}）` : ''}`
      : `${matchedSup.name}（未在供应商管理中设置编码）`;
    return {
      key: matchedSup.id,
      supplierId: matchedSup.id,
      supplierName: matchedSup.name,
      code,
      hasCode,
      displayLabel: hasCode ? code : matchedSup.name,
      tooltip,
      matched: true,
    };
  }
  const fallbackName = (ref.supplierName || '').trim();
  return {
    key: makeSupplierPriceKey(ref.supplierId, fallbackName),
    supplierId: ref.supplierId,
    supplierName: fallbackName,
    code: '',
    hasCode: false,
    displayLabel: fallbackName || '—',
    tooltip: fallbackName ? `${fallbackName}（未在供应商管理中建档）` : '未指定供应商',
    matched: false,
  };
}

/**
 * Resolve fixed factory tax rate (%) configured in 供应商管理 (defaults to 13%).
 */
export function getSupplierTaxRate(
  suppliers: Supplier[],
  ref: { supplierId?: string; supplierName?: string }
): number {
  const matched = matchSupplierRecord(suppliers, ref);
  if (matched && matched.taxRate !== undefined && Number.isFinite(Number(matched.taxRate))) {
    return normalizeTaxRate(matched.taxRate);
  }
  return DEFAULT_TAX_RATE;
}

/**
 * Collect every unique supplier that actually has orders in orderItems matching the given SKUs.
 * Matches by exact (projectCode + modelCode) first, then falls back to modelCode when projectCode is absent.
 */
export function collectOrderSuppliersForSkus(
  orderItems: Pick<OrderItem, 'projectCode' | 'modelCode' | 'supplierId' | 'supplierName'>[],
  skus: Pick<ProductSkuEntry, 'projectCode' | 'modelCode'>[],
  suppliers: Supplier[]
): ResolvedSupplierDisplay[] {
  if (!orderItems || orderItems.length === 0 || !skus || skus.length === 0) return [];
  const exactKeys = new Set<string>();
  const modelKeys = new Set<string>();
  for (const sku of skus) {
    const model = (sku.modelCode || '').trim().toUpperCase();
    if (!model) continue;
    const proj = (sku.projectCode || '').trim().toUpperCase();
    modelKeys.add(model);
    if (proj && proj !== '默认') {
      exactKeys.add(`${proj}::${model}`);
    }
  }
  if (modelKeys.size === 0) return [];

  const map = new Map<string, ResolvedSupplierDisplay>();
  const addMatch = (item: Pick<OrderItem, 'supplierId' | 'supplierName'>) => {
    const id = (item.supplierId || '').trim();
    const name = (item.supplierName || '').trim();
    if (!id && !name) return;
    if (name === '默认' && !id) return;
    const resolved = resolveSupplierDisplay(suppliers, {
      supplierId: id || undefined,
      supplierName: name || undefined,
    });
    if (!map.has(resolved.key)) {
      map.set(resolved.key, resolved);
    }
  };

  let matchedAnyExact = false;
  if (exactKeys.size > 0) {
    for (const item of orderItems) {
      const model = (item.modelCode || '').trim().toUpperCase();
      const proj = (item.projectCode || '').trim().toUpperCase();
      if (exactKeys.has(`${proj}::${model}`)) {
        addMatch(item);
        matchedAnyExact = true;
      }
    }
  }
  if (!matchedAnyExact) {
    for (const item of orderItems) {
      const model = (item.modelCode || '').trim().toUpperCase();
      if (modelKeys.has(model)) {
        addMatch(item);
      }
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    a.displayLabel.localeCompare(b.displayLabel, 'zh-CN')
  );
}

/**
 * Collect every unique supplier actually linked to a ProductMaster.
 * Priority when orderItems are provided:
 * 1) Suppliers with a real positive saved quote in colorPrices[*].supplierPrices
 * 2) Suppliers that actually ordered the product's SKUs in orderItems
 * 3) Fallback to SKU / master supplierId/supplierName ONLY if neither (1) nor (2) exists.
 * This prevents stale merged/legacy master.supplierName from polluting products like 0105.
 */
export function collectMasterLinkedSuppliers(
  master: Pick<ProductMaster, 'colorPrices' | 'supplierId' | 'supplierName'>,
  skus: Pick<ProductSkuEntry, 'supplierId' | 'supplierName' | 'projectCode' | 'modelCode'>[],
  suppliers: Supplier[],
  orderItems?: Pick<OrderItem, 'projectCode' | 'modelCode' | 'supplierId' | 'supplierName'>[]
): ResolvedSupplierDisplay[] {
  const map = new Map<string, ResolvedSupplierDisplay>();
  const addRef = (ref: { supplierId?: string; supplierName?: string }) => {
    const id = (ref.supplierId || '').trim();
    const name = (ref.supplierName || '').trim();
    if (!id && !name) return;
    if (name === '默认' && !id) return;
    const resolved = resolveSupplierDisplay(suppliers, ref);
    if (!map.has(resolved.key)) {
      map.set(resolved.key, resolved);
    }
  };

  // 1) Real positive quotes or explicit packing-list supplier links saved inside colorPrices[*].supplierPrices
  if (master.colorPrices) {
    for (const spec of Object.values(master.colorPrices)) {
      if (!spec?.supplierPrices) continue;
      for (const entry of Object.values(spec.supplierPrices)) {
        if (!entry) continue;
        if (hasPositivePrice(entry) || entry.linkedSource === 'packing_list') {
          addRef({ supplierId: entry.supplierId, supplierName: entry.supplierName });
        }
      }
    }
  }

  // 2) Live order suppliers when orderItems are passed
  if (orderItems && orderItems.length > 0) {
    const orderLinked = collectOrderSuppliersForSkus(orderItems, skus, suppliers);
    for (const item of orderLinked) {
      if (!map.has(item.key)) {
        map.set(item.key, item);
      }
    }
  }

  // 3) Fall back to SKU / master supplier metadata only when no saved quotes and no live orders matched
  if (map.size === 0 || !orderItems) {
    if (!orderItems && master.colorPrices) {
      for (const spec of Object.values(master.colorPrices)) {
        if (!spec?.supplierPrices) continue;
        for (const entry of Object.values(spec.supplierPrices)) {
          if (entry && (entry.supplierId || entry.supplierName)) {
            addRef({ supplierId: entry.supplierId, supplierName: entry.supplierName });
          }
        }
      }
    }
    for (const sku of skus) {
      addRef({ supplierId: sku.supplierId, supplierName: sku.supplierName });
    }
    addRef({ supplierId: master.supplierId, supplierName: master.supplierName });
  }

  return Array.from(map.values()).sort((a, b) =>
    a.displayLabel.localeCompare(b.displayLabel, 'zh-CN')
  );
}

export function masterMatchesSupplier(
  master: Pick<ProductMaster, 'colorPrices' | 'supplierId' | 'supplierName'>,
  skus: Pick<ProductSkuEntry, 'supplierId' | 'supplierName' | 'projectCode' | 'modelCode'>[],
  supplierId: string,
  suppliers: Supplier[],
  orderItems?: Pick<OrderItem, 'projectCode' | 'modelCode' | 'supplierId' | 'supplierName'>[]
): boolean {
  if (!supplierId || supplierId === 'ALL') return true;
  const linked = collectMasterLinkedSuppliers(master, skus, suppliers, orderItems);
  return linked.some((l) => l.supplierId === supplierId);
}

/**
 * Compute tax-included invoice unit price from pre-tax base price and tax rate (%).
 * Example: exclTax = 100, taxRate = 13 => 113.00
 */
export function computeTaxIncludedPrice(
  unitPriceExclTax?: number,
  taxRate: number = DEFAULT_TAX_RATE
): number | undefined {
  if (
    unitPriceExclTax === undefined ||
    !Number.isFinite(unitPriceExclTax) ||
    unitPriceExclTax <= 0
  ) {
    return undefined;
  }
  const rate = normalizeTaxRate(taxRate);
  return roundMoney(unitPriceExclTax * (1 + rate / 100));
}

/**
 * Back-calculate pre-tax base price from a legacy tax-included invoice unit price.
 */
export function deriveExclTaxFromInclTax(
  invoiceUnitPrice?: number,
  taxRate: number = DEFAULT_TAX_RATE
): number | undefined {
  if (
    invoiceUnitPrice === undefined ||
    !Number.isFinite(invoiceUnitPrice) ||
    invoiceUnitPrice <= 0
  ) {
    return undefined;
  }
  const rate = normalizeTaxRate(taxRate);
  return roundMoney(invoiceUnitPrice / (1 + rate / 100));
}

/**
 * Normalize a pricing triple with pre-tax price as the primary source of truth.
 */
export function normalizePriceSpec(input: {
  unitPriceExclTax?: number;
  taxRate?: number;
  invoiceUnitPrice?: number;
}): ColorPriceSpec {
  const taxRate = normalizeTaxRate(input.taxRate);
  const hasExcl =
    input.unitPriceExclTax !== undefined &&
    Number.isFinite(input.unitPriceExclTax) &&
    input.unitPriceExclTax > 0;
  const hasIncl =
    input.invoiceUnitPrice !== undefined &&
    Number.isFinite(input.invoiceUnitPrice) &&
    input.invoiceUnitPrice > 0;

  if (hasExcl) {
    const excl = roundMoney(input.unitPriceExclTax!);
    return {
      unitPriceExclTax: excl,
      taxRate,
      invoiceUnitPrice: computeTaxIncludedPrice(excl, taxRate),
    };
  }
  if (hasIncl) {
    const incl = roundMoney(input.invoiceUnitPrice!);
    return {
      unitPriceExclTax: deriveExclTaxFromInclTax(incl, taxRate),
      taxRate,
      invoiceUnitPrice: incl,
    };
  }
  return {
    unitPriceExclTax: undefined,
    taxRate,
    invoiceUnitPrice: undefined,
  };
}

export function hasPositivePrice(spec?: {
  unitPriceExclTax?: number;
  invoiceUnitPrice?: number;
}): boolean {
  return Boolean(
    spec &&
      ((spec.unitPriceExclTax !== undefined && spec.unitPriceExclTax > 0) ||
        (spec.invoiceUnitPrice !== undefined && spec.invoiceUnitPrice > 0))
  );
}

/**
 * Return true if ANY color inside master.colorPrices has an explicit positive price
 * (either direct color price or any supplier-specific entry).
 * When true, other unpriced colors must NEVER inherit master.unitPriceExclTax.
 */
export function hasAnyPerColorPrice(colorPrices?: ProductMaster['colorPrices']): boolean {
  if (!colorPrices) return false;
  return Object.values(colorPrices).some(
    (spec) =>
      Boolean(spec) &&
      (hasPositivePrice(spec) ||
        Boolean(
          spec?.supplierPrices &&
            Object.values(spec.supplierPrices).some((entry) => hasPositivePrice(entry))
        ))
  );
}

/**
 * Return normalized list of supplier-specific prices for a color row.
 * Never duplicates the same entry twice; falls back to legacy single color/master price when supplierPrices is empty.
 */
export function listColorSupplierPrices(
  master: Pick<
    ProductMaster,
    'colorPrices' | 'unitPriceExclTax' | 'taxRate' | 'invoiceUnitPrice' | 'supplierId' | 'supplierName'
  >,
  colorKey: ProductColorKey
): Array<SupplierColorPriceEntry & { key: string }> {
  const cp = master.colorPrices?.[colorKey];
  if (cp?.supplierPrices && Object.keys(cp.supplierPrices).length > 0) {
    return Object.entries(cp.supplierPrices)
      .filter(
        ([, entry]) =>
          entry && (hasPositivePrice(entry) || entry.linkedSource === 'packing_list')
      )
      .map(([key, entry]) => {
        const norm = normalizePriceSpec(entry);
        return {
          key,
          supplierId: entry.supplierId,
          supplierName: entry.supplierName || master.supplierName || '未指定',
          unitPriceExclTax: norm.unitPriceExclTax,
          taxRate: norm.taxRate,
          invoiceUnitPrice: norm.invoiceUnitPrice,
          updatedAt: entry.updatedAt,
          linkedSource: entry.linkedSource,
        };
      })
      .sort((a, b) => a.supplierName.localeCompare(b.supplierName, 'zh-CN'));
  }

  if (hasPositivePrice(cp)) {
    const base = normalizePriceSpec(cp!);
    return [
      {
        key: makeSupplierPriceKey(master.supplierId, master.supplierName),
        supplierId: master.supplierId,
        supplierName: master.supplierName || '',
        unitPriceExclTax: base.unitPriceExclTax,
        taxRate: base.taxRate,
        invoiceUnitPrice: base.invoiceUnitPrice,
      },
    ];
  }

  // CRITICAL isolation rule: once ANY color has an explicit per-color price,
  // never leak master.unitPriceExclTax onto other unpriced colors!
  if (hasAnyPerColorPrice(master.colorPrices)) {
    return [];
  }

  const base = normalizePriceSpec({
    unitPriceExclTax: master.unitPriceExclTax,
    taxRate: master.taxRate,
    invoiceUnitPrice: master.invoiceUnitPrice,
  });

  if (!hasPositivePrice(base)) return [];
  return [
    {
      key: makeSupplierPriceKey(master.supplierId, master.supplierName),
      supplierId: master.supplierId,
      supplierName: master.supplierName || '',
      unitPriceExclTax: base.unitPriceExclTax,
      taxRate: base.taxRate,
      invoiceUnitPrice: base.invoiceUnitPrice,
    },
  ];
}

/**
 * Upsert a single supplier's price inside a ColorPriceSpec without overwriting other suppliers' quotes.
 */
export function upsertColorSupplierPrice(
  existing: ColorPriceSpec | undefined,
  entry: SupplierColorPriceEntry,
  fallbackSupplier?: { supplierId?: string; supplierName?: string }
): ColorPriceSpec {
  const norm = normalizePriceSpec(entry);
  const nextSuppliers: Record<string, SupplierColorPriceEntry> = {
    ...(existing?.supplierPrices || {}),
  };

  // Preserve an existing single-supplier default price when transitioning to multi-supplier map
  if (
    Object.keys(nextSuppliers).length === 0 &&
    hasPositivePrice(existing) &&
    (fallbackSupplier?.supplierId || fallbackSupplier?.supplierName)
  ) {
    const legacyKey = makeSupplierPriceKey(
      fallbackSupplier.supplierId,
      fallbackSupplier.supplierName
    );
    const legacyNorm = normalizePriceSpec(existing!);
    nextSuppliers[legacyKey] = {
      supplierId: fallbackSupplier.supplierId,
      supplierName: fallbackSupplier.supplierName || '默认',
      unitPriceExclTax: legacyNorm.unitPriceExclTax,
      taxRate: legacyNorm.taxRate,
      invoiceUnitPrice: legacyNorm.invoiceUnitPrice,
    };
  }

  const key = makeSupplierPriceKey(entry.supplierId, entry.supplierName);
  if (hasPositivePrice(norm)) {
    nextSuppliers[key] = {
      supplierId: entry.supplierId,
      supplierName: entry.supplierName || '默认',
      unitPriceExclTax: norm.unitPriceExclTax,
      taxRate: norm.taxRate,
      invoiceUnitPrice: norm.invoiceUnitPrice,
      updatedAt: entry.updatedAt || new Date().toISOString(),
      linkedSource: entry.linkedSource ?? nextSuppliers[key]?.linkedSource,
    };
  } else {
    delete nextSuppliers[key];
  }

  const first = Object.values(nextSuppliers).find((s) => hasPositivePrice(s));
  return {
    unitPriceExclTax: first?.unitPriceExclTax ?? (Object.keys(nextSuppliers).length === 0 ? undefined : norm.unitPriceExclTax),
    taxRate: first?.taxRate ?? norm.taxRate ?? DEFAULT_TAX_RATE,
    invoiceUnitPrice: first?.invoiceUnitPrice ?? (Object.keys(nextSuppliers).length === 0 ? undefined : norm.invoiceUnitPrice),
    supplierPrices: Object.keys(nextSuppliers).length > 0 ? nextSuppliers : undefined,
  };
}

/**
 * Link a supplier (e.g. from an imported packing list) onto a specific color row
 * WITHOUT overwriting any existing saved price for that supplier or any sibling supplier.
 * If the supplier has no price yet, records a blank entry (`unitPriceExclTax: undefined`)
 * with `linkedSource: 'packing_list'` so the product card renders that supplier row ready for pricing.
 */
export function linkColorSupplierWithoutOverwritingPrice(
  existing: ColorPriceSpec | undefined,
  ref: {
    supplierId?: string;
    supplierName: string;
    taxRate?: number;
    linkedSource?: 'quote' | 'packing_list' | 'order' | 'manual';
    updatedAt?: string;
  },
  fallbackSupplier?: { supplierId?: string; supplierName?: string }
): ColorPriceSpec {
  const supName = (ref.supplierName || '').trim();
  const supId = (ref.supplierId || '').trim() || undefined;
  const nextSuppliers: Record<string, SupplierColorPriceEntry> = {
    ...(existing?.supplierPrices || {}),
  };

  if (
    Object.keys(nextSuppliers).length === 0 &&
    hasPositivePrice(existing) &&
    (fallbackSupplier?.supplierId || fallbackSupplier?.supplierName)
  ) {
    const legacyKey = makeSupplierPriceKey(
      fallbackSupplier.supplierId,
      fallbackSupplier.supplierName
    );
    const legacyNorm = normalizePriceSpec(existing!);
    nextSuppliers[legacyKey] = {
      supplierId: fallbackSupplier.supplierId,
      supplierName: fallbackSupplier.supplierName || '默认',
      unitPriceExclTax: legacyNorm.unitPriceExclTax,
      taxRate: legacyNorm.taxRate,
      invoiceUnitPrice: legacyNorm.invoiceUnitPrice,
    };
  }

  if (supId || supName) {
    const key = makeSupplierPriceKey(supId, supName);
    const existingEntry =
      nextSuppliers[key] ||
      Object.values(nextSuppliers).find(
        (e) =>
          (supId && e.supplierId === supId) ||
          (supName && e.supplierName.trim() === supName)
      );
    if (!existingEntry) {
      nextSuppliers[key] = {
        supplierId: supId,
        supplierName: supName || '默认',
        unitPriceExclTax: undefined,
        taxRate: normalizeTaxRate(ref.taxRate),
        invoiceUnitPrice: undefined,
        updatedAt: ref.updatedAt || new Date().toISOString(),
        linkedSource: ref.linkedSource || 'packing_list',
      };
    }
  }

  const first = Object.values(nextSuppliers).find((s) => hasPositivePrice(s));
  return {
    unitPriceExclTax: first?.unitPriceExclTax,
    taxRate: first?.taxRate ?? existing?.taxRate ?? normalizeTaxRate(ref.taxRate),
    invoiceUnitPrice: first?.invoiceUnitPrice,
    supplierPrices: Object.keys(nextSuppliers).length > 0 ? nextSuppliers : undefined,
  };
}

/**
 * Resolve effective pricing for a specific color (and optional supplier) on a ProductMaster.
 *
 * CRITICAL isolation rule:
 * When `supplierFilter` is provided (e.g. Monthly Reconciliation for 创想 vs 润德),
 * NEVER fall back to another supplier's price (neither sibling `supplierPrices` entries
 * nor legacy master/color fallback prices that belong to a different supplier).
 */
export function resolveMasterColorPricing(
  master: Pick<
    ProductMaster,
    'colorPrices' | 'unitPriceExclTax' | 'taxRate' | 'invoiceUnitPrice' | 'supplierId' | 'supplierName'
  >,
  colorKey: ProductColorKey,
  supplierFilter?: { supplierId?: string; supplierName?: string; supplierCode?: string }
): ColorPriceSpec {
  const cp = master.colorPrices?.[colorKey];
  const hasSupplierFilter = Boolean(
    supplierFilter &&
      (supplierFilter.supplierId?.trim() ||
        supplierFilter.supplierName?.trim() ||
        supplierFilter.supplierCode?.trim())
  );

  if (hasSupplierFilter && supplierFilter) {
    const filterId = (supplierFilter.supplierId || '').trim();
    const filterName = (supplierFilter.supplierName || '').trim();
    const filterCode = (supplierFilter.supplierCode || '').trim().toLowerCase();
    const fallbackRate = normalizeTaxRate(cp?.taxRate ?? master.taxRate ?? DEFAULT_TAX_RATE);

    const matchesRef = (refId?: string, refName?: string): boolean => {
      const rid = (refId || '').trim();
      const rname = (refName || '').trim();
      if (filterId && rid && rid === filterId) return true;
      if (filterCode && rname && rname.toLowerCase() === filterCode) return true;
      if (
        filterName &&
        rname &&
        (rname === filterName || rname.includes(filterName) || filterName.includes(rname))
      ) {
        return true;
      }
      return false;
    };

    // 1. Multi-supplier price map present: strict match ONLY (no cross-supplier fallback)
    if (cp?.supplierPrices && Object.keys(cp.supplierPrices).length > 0) {
      const entries = Object.values(cp.supplierPrices);
      const matched = entries.find((e) => matchesRef(e.supplierId, e.supplierName));
      if (matched && hasPositivePrice(matched)) {
        return normalizePriceSpec(matched);
      }
      return {
        unitPriceExclTax: undefined,
        taxRate: fallbackRate,
        invoiceUnitPrice: undefined,
      };
    }

    // 2. Legacy single-price master: allow fallback ONLY if master belongs to this supplier or has no supplier assigned
    const masterId = (master.supplierId || '').trim();
    const masterName = (master.supplierName || '').trim();
    if (masterId || masterName) {
      if (!matchesRef(masterId, masterName)) {
        return {
          unitPriceExclTax: undefined,
          taxRate: fallbackRate,
          invoiceUnitPrice: undefined,
        };
      }
    }
  }

  if (hasPositivePrice(cp)) {
    return normalizePriceSpec(cp!);
  }
  // CRITICAL isolation rule: once ANY color has an explicit per-color price,
  // never leak master.unitPriceExclTax onto other unpriced colors!
  if (hasAnyPerColorPrice(master.colorPrices)) {
    return {
      unitPriceExclTax: undefined,
      taxRate: normalizeTaxRate(cp?.taxRate ?? master.taxRate ?? DEFAULT_TAX_RATE),
      invoiceUnitPrice: undefined,
    };
  }
  return normalizePriceSpec({
    unitPriceExclTax: master.unitPriceExclTax,
    taxRate: master.taxRate,
    invoiceUnitPrice: master.invoiceUnitPrice,
  });
}

export const resolveColorPrice = resolveMasterColorPricing;

/**
 * Resolve effective pricing for a concrete SKU modelCode + projectCode (+ optional supplier) on a ProductMaster.
 */
export function resolveSkuPricing(
  master: Pick<
    ProductMaster,
    'colorPrices' | 'unitPriceExclTax' | 'taxRate' | 'invoiceUnitPrice' | 'supplierId' | 'supplierName'
  >,
  modelCode: string,
  projectCode?: string,
  supplierFilter?: { supplierId?: string; supplierName?: string; supplierCode?: string }
): ColorPriceSpec {
  const parsed = parseSkuCoding(modelCode, projectCode);
  return resolveMasterColorPricing(master, parsed.colorKey, supplierFilter);
}
