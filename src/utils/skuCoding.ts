import type {
  ColorPriceSpec,
  ProductColorKey,
  ProductMaster,
  ProductSkuEntry,
  SkuCodingSystem,
} from '../types';
import { DEFAULT_TAX_RATE, hasAnyPerColorPrice, normalizePriceSpec } from './productPricing';

export interface ProductColorMeta {
  key: ProductColorKey;
  label: string;
  shortLabel: string;
  swatchStyle: string; // Tailwind bg/gradient for metallic swatch dot
  cardBg: string;
  cardBorder: string;
  badgeCls: string;
  acaSuffix: string;
  aqPrefix: string;
  norSuffix: string;
  order: number;
}

export const PRODUCT_COLOR_CATALOG: ProductColorMeta[] = [
  {
    key: 'chrome',
    label: '镜光',
    shortLabel: '镜光',
    swatchStyle: 'bg-gradient-to-br from-slate-100 via-slate-300 to-slate-400 border border-slate-400',
    cardBg: 'bg-slate-50/90',
    cardBorder: 'border-slate-300',
    badgeCls: 'bg-slate-200 text-slate-900 border-slate-300',
    acaSuffix: '',
    aqPrefix: 'CH',
    norSuffix: '.01',
    order: 1,
  },
  {
    key: 'matte_black',
    label: '喷漆哑黑',
    shortLabel: '哑黑',
    swatchStyle: 'bg-slate-900 border border-slate-700',
    cardBg: 'bg-slate-900/[0.04]',
    cardBorder: 'border-slate-400/80',
    badgeCls: 'bg-slate-900 text-white border-slate-900',
    acaSuffix: 'B',
    aqPrefix: 'OX',
    norSuffix: '.02',
    order: 2,
  },
  {
    key: 'brushed_gold',
    label: '拉丝钛金封油',
    shortLabel: '拉丝钛金',
    swatchStyle: 'bg-gradient-to-br from-amber-300 via-yellow-500 to-amber-700 border border-amber-600',
    cardBg: 'bg-amber-50/80',
    cardBorder: 'border-amber-300',
    badgeCls: 'bg-amber-100 text-amber-950 border-amber-300',
    acaSuffix: 'BUYG',
    aqPrefix: 'BUYG',
    norSuffix: '.04',
    order: 3,
  },
  {
    key: 'brushed_nickel',
    label: '拉丝封油',
    shortLabel: '拉丝镍',
    swatchStyle: 'bg-gradient-to-br from-zinc-200 via-zinc-400 to-zinc-500 border border-zinc-400',
    cardBg: 'bg-zinc-50/90',
    cardBorder: 'border-zinc-300',
    badgeCls: 'bg-zinc-200 text-zinc-900 border-zinc-300',
    acaSuffix: 'BU',
    aqPrefix: 'BU',
    norSuffix: '.05',
    order: 4,
  },
  {
    key: 'gunmetal',
    label: '枪灰封油',
    shortLabel: '枪灰',
    swatchStyle: 'bg-gradient-to-br from-slate-500 via-slate-600 to-slate-800 border border-slate-700',
    cardBg: 'bg-slate-100/90',
    cardBorder: 'border-slate-400',
    badgeCls: 'bg-slate-700 text-slate-50 border-slate-700',
    acaSuffix: 'GMG',
    aqPrefix: 'GM',
    norSuffix: '.06',
    order: 5,
  },
  {
    key: 'light_gold',
    label: '拉丝金封油',
    shortLabel: '拉丝金',
    swatchStyle: 'bg-gradient-to-br from-yellow-200 via-amber-300 to-yellow-500 border border-yellow-500',
    cardBg: 'bg-yellow-50/80',
    cardBorder: 'border-yellow-300',
    badgeCls: 'bg-yellow-100 text-yellow-950 border-yellow-300',
    acaSuffix: 'LBG',
    aqPrefix: 'LBG',
    norSuffix: '',
    order: 6,
  },
  {
    key: 'rose_gold',
    label: '拉丝玫瑰金封油',
    shortLabel: '玫瑰金',
    swatchStyle: 'bg-gradient-to-br from-rose-200 via-orange-300 to-rose-500 border border-rose-400',
    cardBg: 'bg-rose-50/75',
    cardBorder: 'border-rose-300',
    badgeCls: 'bg-rose-100 text-rose-950 border-rose-300',
    acaSuffix: 'BUCP',
    aqPrefix: 'BUCP',
    norSuffix: '',
    order: 7,
  },
  {
    key: 'mocha',
    label: '巧克力色',
    shortLabel: '巧克力',
    swatchStyle: 'bg-gradient-to-br from-amber-800 via-amber-900 to-stone-900 border border-amber-950',
    cardBg: 'bg-amber-950/[0.06]',
    cardBorder: 'border-amber-800/35',
    badgeCls: 'bg-amber-900/15 text-amber-950 border-amber-800/40',
    acaSuffix: '',
    aqPrefix: 'MOCA',
    norSuffix: '',
    order: 8,
  },
  {
    key: 'other',
    label: '常规 / 其他',
    shortLabel: '其他',
    swatchStyle: 'bg-sky-200 border border-sky-400',
    cardBg: 'bg-sky-50/50',
    cardBorder: 'border-sky-200',
    badgeCls: 'bg-sky-100 text-sky-900 border-sky-200',
    acaSuffix: '',
    aqPrefix: '',
    norSuffix: '',
    order: 99,
  },
];

export const COLOR_META_BY_KEY: Record<ProductColorKey, ProductColorMeta> =
  PRODUCT_COLOR_CATALOG.reduce(
    (acc, item) => {
      acc[item.key] = item;
      return acc;
    },
    {} as Record<ProductColorKey, ProductColorMeta>
  );

export function getColorMeta(key?: ProductColorKey): ProductColorMeta {
  return (key && COLOR_META_BY_KEY[key]) || COLOR_META_BY_KEY.other;
}

export interface ParsedSkuIdentity {
  rawModelCode: string;
  codingSystem: SkuCodingSystem;
  baseModel: string;
  colorKey: ProductColorKey;
  colorLabel: string;
  projectFamilyLabel: string;
}

const AQ_PREFIX_RULES: { prefix: string; colorKey: ProductColorKey }[] = [
  { prefix: 'BUYG', colorKey: 'brushed_gold' },
  { prefix: 'BUCP', colorKey: 'rose_gold' },
  { prefix: 'BUGM', colorKey: 'gunmetal' },
  { prefix: 'MOCA', colorKey: 'mocha' },
  { prefix: 'LBG', colorKey: 'light_gold' },
  { prefix: 'GMG', colorKey: 'gunmetal' },
  { prefix: 'CH', colorKey: 'chrome' },
  { prefix: 'OX', colorKey: 'matte_black' },
  { prefix: 'BU', colorKey: 'brushed_nickel' },
  { prefix: 'GM', colorKey: 'gunmetal' },
];

const ACA_SUFFIX_RULES: { suffix: string; colorKey: ProductColorKey }[] = [
  { suffix: 'BUYG', colorKey: 'brushed_gold' },
  { suffix: 'BUCP', colorKey: 'rose_gold' },
  { suffix: 'BUGM', colorKey: 'gunmetal' },
  { suffix: 'GMG', colorKey: 'gunmetal' },
  { suffix: 'LBG', colorKey: 'light_gold' },
  { suffix: 'BU', colorKey: 'brushed_nickel' },
  { suffix: 'GM', colorKey: 'gunmetal' },
  { suffix: 'B', colorKey: 'matte_black' },
];

const NOR_COLOR_SUFFIX_MAP: Record<string, ProductColorKey> = {
  '01': 'chrome',
  '02': 'matte_black',
  '04': 'brushed_gold',
  '05': 'brushed_nickel',
  '06': 'gunmetal',
  '07': 'light_gold',
  '08': 'rose_gold',
};

const ACA_PROJECTS = new Set(['MAC', 'NZ', 'MHW', 'ACA']);
const AQ_PROJECTS = new Set(['AQ', 'TSI']);
const NOR_PROJECTS = new Set(['NOR', 'NORICO']);

export function getCodingSystemFamilyLabel(system: SkuCodingSystem): string {
  switch (system) {
    case 'ACA':
      return 'MAC / NZ / MHW';
    case 'AQ':
      return 'AQ / TSI';
    case 'NOR':
      return 'NOR';
    default:
      return '其他项目';
  }
}

export function inferCodingSystemFromProject(projectCode?: string): SkuCodingSystem | null {
  const p = (projectCode || '').trim().toUpperCase();
  if (!p) return null;
  if (ACA_PROJECTS.has(p)) return 'ACA';
  if (AQ_PROJECTS.has(p)) return 'AQ';
  if (NOR_PROJECTS.has(p)) return 'NOR';
  return null;
}

/**
 * Parse a product SKU code into its canonical coding system (ACA / AQ / NOR / OTHER),
 * shared base model (e.g. "6501-8", "2147-1.SH.N", "2147-1.SH", "2147-1.WIC"), and color key.
 *
 * Coding rules:
 * - Project code ALWAYS takes priority for codingSystem (e.g. project NOR + CH2147-1.WIC => system NOR).
 * - ACA (MAC / NZ / MHW): `AC` or `SS` + baseModel + optional variant (`-N` -> `.SH.N`, `-WIC` -> `.WIC`) + color suffix
 * - AQ  (AQ / TSI):       color prefix (`CH`, `OX`, `BUYG`, `BU`, `GM`/`BUGM`, `LBG`, `BUCP`, `MOCA`) + baseModel + variant suffix (preserve `.SH.N`, `.SH`, `.WIC`; strip pure category `.TR`/`.SA`/`.TH`)
 * - NOR (NORICO):         own series (e.g. `AR51-8.01`, `SR47-1-N.01`) OR shared AQ-style code under project NOR (e.g. `CH2147-1.WIC`, `BUCP2147-1.SH`)
 */
export function parseSkuCoding(modelCode: string, projectCode?: string): ParsedSkuIdentity {
  const raw = modelCode.trim();
  const upper = raw.toUpperCase().replace(/\s+/g, '');
  const projHint = inferCodingSystemFromProject(projectCode);

  if (!upper) {
    return {
      rawModelCode: raw,
      codingSystem: projHint || 'OTHER',
      baseModel: '',
      colorKey: 'other',
      colorLabel: COLOR_META_BY_KEY.other.label,
      projectFamilyLabel: getCodingSystemFamilyLabel(projHint || 'OTHER'),
    };
  }

  // 1. NOR numeric-color suffix pattern: e.g., AR51-8.01, SR47-1-N.01, SR47-1.05
  const norMatch = upper.match(/^([A-Z]{1,4}\d+(?:-\d+)?(?:-N|-WIC)?)\.(0[1-9])$/);
  if (norMatch && (projHint === 'NOR' || /^(AR|SR)\d/.test(upper))) {
    const colorKey = NOR_COLOR_SUFFIX_MAP[norMatch[2]] || 'other';
    return {
      rawModelCode: raw,
      codingSystem: 'NOR',
      baseModel: norMatch[1],
      colorKey,
      colorLabel: COLOR_META_BY_KEY[colorKey].label,
      projectFamilyLabel: getCodingSystemFamilyLabel('NOR'),
    };
  }

  // 2. ACA coding system (MAC / NZ / MHW): starts with AC, SS, or KS followed by digits
  if (/^(AC|SS|KS)\d/.test(upper)) {
    const prefix2 = upper.slice(0, 2);
    let rest = upper.slice(2);
    let variantSuffix = '';
    if (rest.endsWith('-WIC')) {
      variantSuffix = '.WIC';
      rest = rest.slice(0, -4);
    } else if (rest.endsWith('.WIC')) {
      variantSuffix = '.WIC';
      rest = rest.slice(0, -4);
    }

    let colorKey: ProductColorKey = 'chrome';
    let core = rest;
    let matchedColor = false;
    for (const rule of ACA_SUFFIX_RULES) {
      if (rest.endsWith(`-${rule.suffix}`) && rest.length > rule.suffix.length + 1) {
        const candidate = rest.slice(0, -(rule.suffix.length + 1));
        if (/(\d|-N)$/.test(candidate)) {
          core = candidate;
          colorKey = rule.colorKey;
          matchedColor = true;
          break;
        }
      }
      if (rest.endsWith(rule.suffix) && rest.length > rule.suffix.length) {
        const candidate = rest.slice(0, -rule.suffix.length);
        // Ensure stripped core ends in a digit (e.g. 6501-8 or 6501 or 2147-1)
        if (/\d$/.test(candidate)) {
          core = candidate;
          colorKey = rule.colorKey;
          matchedColor = true;
          break;
        }
      }
    }

    // Handle infix color before trailing numeric variant segment (e.g. KS6845B-1 -> KS6845-1 matte_black, KS6845BUYG-1 -> KS6845-1 brushed_gold)
    if (!matchedColor) {
      const dashIdx = rest.lastIndexOf('-');
      if (dashIdx > 0) {
        const leftPart = rest.slice(0, dashIdx);
        const rightPart = rest.slice(dashIdx); // e.g. "-1" or "-8"
        if (/^-\d+$/.test(rightPart)) {
          for (const rule of ACA_SUFFIX_RULES) {
            if (leftPart.endsWith(rule.suffix) && leftPart.length > rule.suffix.length) {
              const strippedLeft = leftPart.slice(0, -rule.suffix.length);
              if (/\d$/.test(strippedLeft)) {
                core = `${strippedLeft}${rightPart}`;
                colorKey = rule.colorKey;
                matchedColor = true;
                break;
              }
            }
          }
        }
      }
    }

    if (core.endsWith('-N') && !variantSuffix) {
      variantSuffix = '.SH.N';
      core = core.slice(0, -2);
    }

    // Keep "KS" prefix on KS-series baseModel (e.g. KS6845-1) so KS6845-1 & KS6845B-1 merge together without colliding with AC6845-1
    const basePrefix = prefix2 === 'KS' ? 'KS' : '';
    const baseModel = `${basePrefix}${core.replace(/\./g, '-')}${variantSuffix}`;
    const codingSystem: SkuCodingSystem = projHint || 'ACA';
    return {
      rawModelCode: raw,
      codingSystem,
      baseModel,
      colorKey,
      colorLabel: COLOR_META_BY_KEY[colorKey].label,
      projectFamilyLabel: getCodingSystemFamilyLabel(codingSystem),
    };
  }

  // 3. Prefix-based color coding (AQ / TSI, AND also NOR when NOR reuses codes like CH2147-1.WIC / BUCP2147-1.SH!)
  for (const rule of AQ_PREFIX_RULES) {
    if (upper.startsWith(rule.prefix)) {
      const afterPrefix = upper.slice(rule.prefix.length);
      if (/^\d/.test(afterPrefix)) {
        // Preserve functional product variant suffixes (.SH.N, .SH, .WIC) so distinct products stay separate!
        let variantSuffix = '';
        let body = afterPrefix;
        const variantMatch = afterPrefix.match(/\.(SH\.N|SH|WIC)$/);
        if (variantMatch) {
          variantSuffix = `.${variantMatch[1]}`;
          body = afterPrefix.slice(0, -variantMatch[0].length);
        } else {
          // Strip pure project/category finish codes like .TR, .SA, .TH
          body = afterPrefix.replace(/(?:\.(?:TR|SA|TH))+$/, '');
          // Strip any other unknown trailing alpha-only category segment only if it's not a variant
          if (body === afterPrefix) {
            const unknownCat = afterPrefix.match(/(\.[A-Z]+)+$/);
            if (unknownCat && !/\.WIC|\.SH/.test(unknownCat[0])) {
              body = afterPrefix.slice(0, -unknownCat[0].length);
            }
          }
        }
        // Convert numeric dots (6501.8 -> 6501-8) so it equals ACA's AC6501-8!
        const baseModel = `${body.replace(/\./g, '-')}${variantSuffix}`;
        // Project code ALWAYS wins (fixes NOR CH2147-1.WIC wrongly placed in AQ column!)
        const codingSystem: SkuCodingSystem = projHint === 'NOR' ? 'NOR' : projHint === 'ACA' ? 'ACA' : 'AQ';
        return {
          rawModelCode: raw,
          codingSystem,
          baseModel,
          colorKey: rule.colorKey,
          colorLabel: COLOR_META_BY_KEY[rule.colorKey].label,
          projectFamilyLabel: getCodingSystemFamilyLabel(codingSystem),
        };
      }
    }
  }

  // 4. Fallback: infer coding system from project code if available
  const fallbackSystem: SkuCodingSystem = projHint || 'OTHER';
  return {
    rawModelCode: raw,
    codingSystem: fallbackSystem,
    baseModel: upper,
    colorKey: 'other',
    colorLabel: COLOR_META_BY_KEY.other.label,
    projectFamilyLabel: getCodingSystemFamilyLabel(fallbackSystem),
  };
}

/**
 * Derive a master's canonical baseModel: prefer explicit master.baseModel,
 * otherwise inspect its SKUs (preferring ACA/AQ shared numeric baseModels like "6501-8"),
 * falling back to parsing master.masterCode.
 */
export function resolveMasterBaseModel(
  master: Pick<ProductMaster, 'masterCode' | 'baseModel'>,
  skus: Pick<ProductSkuEntry, 'modelCode' | 'projectCode'>[] = []
): string {
  if (master.baseModel?.trim()) return master.baseModel.trim().toUpperCase();
  for (const s of skus) {
    const parsed = parseSkuCoding(s.modelCode, s.projectCode);
    if ((parsed.codingSystem === 'ACA' || parsed.codingSystem === 'AQ') && parsed.baseModel) {
      return parsed.baseModel;
    }
  }
  const fromCode = parseSkuCoding(master.masterCode);
  return fromCode.baseModel || master.masterCode.trim().toUpperCase();
}

/**
 * Re-group & split ProductMasters strictly by parsed SKU baseModel:
 * - Merges same-baseModel masters (e.g. AC6313 + AC6313B -> single 6313 master) while preserving distinct per-color AND per-supplier prices.
 * - Splits legacy over-merged masters (e.g. old 2147-1 containing .SH.N, .SH, and .WIC -> 3 separate masters: 2147-1.SH.N, 2147-1.SH, 2147-1.WIC).
 * - Always refreshes each SKU's codingSystem, colorKey, and colorLabel so NOR project SKUs sit in the NOR column.
 */
export function autoGroupMastersBySkuCoding(
  masters: ProductMaster[],
  skus: ProductSkuEntry[],
  nowIso = new Date().toISOString()
): {
  masters: ProductMaster[];
  skus: ProductSkuEntry[];
  mergedGroupsCount: number;
  reducedMastersCount: number;
} {
  const masterById = new Map(masters.map((m) => [m.id, m]));

  // Re-parse every SKU fresh so codingSystem / baseModel / colorLabel are always up-to-date
  // while strictly honoring user-created manual merges (manualMerged) and manual colors (manualColorKey).
  const enrichedSkus: Array<{ sku: ProductSkuEntry; targetBase: string }> = skus.map((s) => {
    const parsed = parseSkuCoding(s.modelCode, s.projectCode);
    const parent = masterById.get(s.masterId);
    const parentBase = parent?.baseModel?.trim().toUpperCase() || '';
    // NOR AR-series codes (e.g. AR41.01, AR41-8.01) have an independent numbering system from ACA/AQ (6401, 6401-8).
    // When already bound to a shared ACA/AQ master (e.g. via quote import or manual link), keep them on that master!
    const isBoundIndependentNor =
      parsed.codingSystem === 'NOR' &&
      Boolean(parentBase) &&
      parentBase !== parsed.baseModel &&
      !/^\d{4}/.test(parsed.baseModel);
    const isManualBound = Boolean(s.manualMerged && parentBase);
    const targetBase =
      isManualBound || isBoundIndependentNor
        ? parentBase
        : parsed.baseModel ||
          (parent ? resolveMasterBaseModel(parent, [s]) : s.modelCode.trim().toUpperCase());
    const finalColorKey = s.manualColorKey || parsed.colorKey;
    const finalColorLabel = (COLOR_META_BY_KEY[finalColorKey] || COLOR_META_BY_KEY.other).label;
    return {
      targetBase,
      sku: {
        ...s,
        codingSystem: parsed.codingSystem,
        colorKey: finalColorKey,
        colorLabel: finalColorLabel,
      },
    };
  });

  // Track which parent masters contribute to each targetBase bucket
  const skusByTargetBase = new Map<string, Array<{ sku: ProductSkuEntry; sourceMasterId: string }>>();
  const sourceMastersByTargetBase = new Map<string, Set<string>>();

  for (const item of enrichedSkus) {
    const base = item.targetBase;
    const list = skusByTargetBase.get(base) || [];
    list.push({ sku: item.sku, sourceMasterId: item.sku.masterId });
    skusByTargetBase.set(base, list);

    const set = sourceMastersByTargetBase.get(base) || new Set<string>();
    if (masterById.has(item.sku.masterId)) set.add(item.sku.masterId);
    sourceMastersByTargetBase.set(base, set);
  }

  // Keep any orphan masters (zero SKUs) in their own bucket
  const referencedMasterIds = new Set(enrichedSkus.map((e) => e.sku.masterId));
  for (const m of masters) {
    if (!referencedMasterIds.has(m.id)) {
      const base = resolveMasterBaseModel(m, []);
      if (!sourceMastersByTargetBase.has(base)) {
        sourceMastersByTargetBase.set(base, new Set([m.id]));
      } else {
        sourceMastersByTargetBase.get(base)!.add(m.id);
      }
    }
  }

  const specRichness = (m: ProductMaster): number => {
    let score = 0;
    if (m.imageDataUrl) score += 3;
    if (m.productName?.trim()) score += 2;
    if (m.invoiceProductName?.trim()) score += 2;
    if ((m.unitPriceExclTax && m.unitPriceExclTax > 0) || (m.invoiceUnitPrice && m.invoiceUnitPrice > 0)) score += 2;
    if (m.colorPrices) {
      score +=
        Object.values(m.colorPrices).filter(
          (cp) =>
            (cp?.unitPriceExclTax && cp.unitPriceExclTax > 0) ||
            (cp?.invoiceUnitPrice && cp.invoiceUnitPrice > 0)
        ).length * 2;
    }
    if (m.packQty && m.packQty > 0) score += 2;
    if (m.netWeightPerBox && m.netWeightPerBox > 0) score += 1;
    if (m.grossWeightPerBox && m.grossWeightPerBox > 0) score += 1;
    if (m.outerLengthCm && m.outerWidthCm && m.outerHeightCm) score += 2;
    if (m.innerLengthMm && m.innerWidthMm && m.innerHeightMm) score += 1;
    if (m.packagingNote?.trim()) score += 1;
    return score;
  };

  const hasPrice = (cp?: { unitPriceExclTax?: number; invoiceUnitPrice?: number }): boolean =>
    Boolean(
      cp &&
        ((cp.unitPriceExclTax !== undefined && cp.unitPriceExclTax > 0) ||
          (cp.invoiceUnitPrice !== undefined && cp.invoiceUnitPrice > 0))
    );

  const nextMasters: ProductMaster[] = [];
  const usedMasterIds = new Set<string>();
  const targetBaseToMasterId = new Map<string, string>();
  let mergedGroupsCount = 0;

  for (const [baseKey, sourceIdSet] of sourceMastersByTargetBase.entries()) {
    const groupMasters = Array.from(sourceIdSet)
      .map((id) => masterById.get(id))
      .filter((m): m is ProductMaster => Boolean(m));
    if (groupMasters.length === 0) continue;
    if (groupMasters.length > 1) mergedGroupsCount += 1;

    const sorted = [...groupMasters].sort((a, b) => specRichness(b) - specRichness(a));
    const primary = sorted[0];

    // If primary.id was already claimed by another split variant, allocate a clean deterministic id
    let targetMasterId = primary.id;
    if (usedMasterIds.has(targetMasterId)) {
      const slug = baseKey.replace(/[^A-Za-z0-9_-]/g, '_');
      targetMasterId = `${primary.id}__${slug}`;
      let suffix = 2;
      while (usedMasterIds.has(targetMasterId)) {
        targetMasterId = `${primary.id}__${slug}_${suffix++}`;
      }
    }
    usedMasterIds.add(targetMasterId);
    targetBaseToMasterId.set(baseKey, targetMasterId);

    const bucketSkus = skusByTargetBase.get(baseKey) || [];
    const allowedColors = new Set<ProductColorKey>(
      bucketSkus.map((x) => x.sku.colorKey || 'other')
    );

    const mergedColorPrices: Partial<Record<ProductColorKey, ColorPriceSpec>> = {};
    for (const m of sorted) {
      if (m.colorPrices) {
        const mSkusInBucket = bucketSkus.filter((x) => x.sourceMasterId === m.id);
        const mUniqueColors = Array.from(
          new Set(mSkusInBucket.map((x) => x.sku.colorKey || 'other'))
        );
        for (const [rawCk, spec] of Object.entries(m.colorPrices) as [
          ProductColorKey,
          ColorPriceSpec,
        ][]) {
          // If a previously unrecognized SKU (stored under color 'other', e.g. KS6845-1 / KS6845B-1)
          // now parses to a single specific color (chrome / matte_black), migrate its 'other' price cleanly!
          const ck: ProductColorKey =
            rawCk === 'other' && !allowedColors.has('other') && mUniqueColors.length === 1
              ? mUniqueColors[0]
              : rawCk;
          if (bucketSkus.length > 0 && !allowedColors.has(ck)) continue;
          const prev = mergedColorPrices[ck];
          if (spec?.supplierPrices && Object.keys(spec.supplierPrices).length > 0) {
            const nextSupPrices = {
              ...(prev?.supplierPrices || {}),
              ...spec.supplierPrices,
            };
            const first = Object.values(nextSupPrices).find((e) => hasPrice(e));
            mergedColorPrices[ck] = {
              unitPriceExclTax: first?.unitPriceExclTax ?? prev?.unitPriceExclTax,
              taxRate: first?.taxRate ?? prev?.taxRate ?? DEFAULT_TAX_RATE,
              invoiceUnitPrice: first?.invoiceUnitPrice ?? prev?.invoiceUnitPrice,
              supplierPrices: nextSupPrices,
            };
          } else if (hasPrice(spec) && !hasPrice(prev)) {
            mergedColorPrices[ck] = normalizePriceSpec(spec);
          }
        }
      }

      // CRITICAL: Only migrate legacy master-level price if m has NO per-color prices
      // AND owns strictly ONE color in this bucket (never smear one color's price across 7 colors!).
      if (hasPrice(m) && !hasAnyPerColorPrice(m.colorPrices)) {
        const mSkusInBucket = bucketSkus.filter((x) => x.sourceMasterId === m.id);
        const uniqueColors = Array.from(
          new Set(mSkusInBucket.map((x) => x.sku.colorKey || 'other'))
        );
        if (uniqueColors.length === 1) {
          const ck = uniqueColors[0];
          if (!hasPrice(mergedColorPrices[ck])) {
            const normMaster = normalizePriceSpec({
              unitPriceExclTax: m.unitPriceExclTax,
              taxRate: m.taxRate,
              invoiceUnitPrice: m.invoiceUnitPrice,
            });
            mergedColorPrices[ck] = normMaster;
          }
        }
      }
    }

    const hasMergedColorPrices = hasAnyPerColorPrice(mergedColorPrices);

    let merged: ProductMaster = {
      ...primary,
      id: targetMasterId,
      masterCode: baseKey,
      baseModel: baseKey,
      unitPriceExclTax: hasMergedColorPrices ? undefined : primary.unitPriceExclTax,
      taxRate: primary.taxRate ?? DEFAULT_TAX_RATE,
      invoiceUnitPrice: hasMergedColorPrices ? undefined : primary.invoiceUnitPrice,
      colorPrices:
        Object.keys(mergedColorPrices).length > 0 ? mergedColorPrices : primary.colorPrices,
      updatedAt: groupMasters.length > 1 || targetMasterId !== primary.id ? nowIso : primary.updatedAt,
    };

    for (let i = 1; i < sorted.length; i += 1) {
      const other = sorted[i];
      merged = {
        ...merged,
        material: merged.material || other.material || '304',
        productName: merged.productName || other.productName || '',
        invoiceProductName: merged.invoiceProductName || other.invoiceProductName || '',
        invoiceUnit: merged.invoiceUnit || other.invoiceUnit || '套',
        unitPriceExclTax: hasMergedColorPrices
          ? undefined
          : (merged.unitPriceExclTax ?? other.unitPriceExclTax),
        taxRate: merged.taxRate ?? other.taxRate ?? DEFAULT_TAX_RATE,
        invoiceUnitPrice: hasMergedColorPrices
          ? undefined
          : (merged.invoiceUnitPrice ?? other.invoiceUnitPrice),
        packQty: merged.packQty ?? other.packQty,
        netWeightPerBox: merged.netWeightPerBox ?? other.netWeightPerBox,
        grossWeightPerBox: merged.grossWeightPerBox ?? other.grossWeightPerBox,
        outerLengthCm: merged.outerLengthCm ?? other.outerLengthCm,
        outerWidthCm: merged.outerWidthCm ?? other.outerWidthCm,
        outerHeightCm: merged.outerHeightCm ?? other.outerHeightCm,
        innerLengthMm: merged.innerLengthMm ?? other.innerLengthMm,
        innerWidthMm: merged.innerWidthMm ?? other.innerWidthMm,
        innerHeightMm: merged.innerHeightMm ?? other.innerHeightMm,
        packagingNote: merged.packagingNote || other.packagingNote || '',
        supplierId: merged.supplierId || other.supplierId,
        supplierName: merged.supplierName || other.supplierName,
        imageFileId: merged.imageFileId || other.imageFileId,
        imageDataUrl: merged.imageDataUrl || other.imageDataUrl,
        note: merged.note || other.note,
      };
    }

    nextMasters.push(merged);
  }

  const nextSkus: ProductSkuEntry[] = enrichedSkus.map(({ sku, targetBase }) => {
    const newMasterId = targetBaseToMasterId.get(targetBase) || sku.masterId;
    return {
      ...sku,
      masterId: newMasterId,
      updatedAt: newMasterId !== sku.masterId ? nowIso : sku.updatedAt,
    };
  });

  return {
    masters: nextMasters,
    skus: nextSkus,
    mergedGroupsCount,
    reducedMastersCount: Math.max(0, masters.length - nextMasters.length),
  };
}
