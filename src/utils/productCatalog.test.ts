import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSampleOldPackingListMatrix,
  diffProductSpecs,
  EMPTY_PRODUCT_SPECS,
  extractPackingListArchiveSummaryFromMatrix,
  formatDimensions,
  isMisarchivedQuotePackingRecord,
  linkSkusToSharedMaster,
  lookupProductMasterForSku,
  parsePackingListMatrixToReviewItems,
  syncOrderItemsToProductCatalog,
} from './productCatalog';
import type { ProductMaster, ProductSkuEntry } from '../types';

test('syncOrderItemsToProductCatalog auto-generates missing SKUs and links multi-project SKUs to shared master', () => {
  const synced = syncOrderItemsToProductCatalog(
    [
      { projectCode: 'AQ', modelCode: 'BUYG6507.TR', supplierId: 's1', supplierName: '创想' },
      { projectCode: 'MHW', modelCode: 'AC6302', supplierId: 's1', supplierName: '创想' },
      { projectCode: 'MAC', modelCode: 'MAC6302', supplierId: 's1', supplierName: '创想' },
    ],
    [],
    [],
    {
      's1::BUYG6507.TR': {
        key: 's1::BUYG6507.TR',
        supplierId: 's1',
        modelCode: 'BUYG6507.TR',
        productName: '毛巾架',
        unit: '套',
        unitPrice: 12.5,
        updatedAt: '2026-12-23T00:00:00Z',
      },
    }
  );

  assert.equal(synced.addedCount, 3);
  assert.equal(synced.skus.length, 3);
  assert.equal(synced.masters.length, 3);

  const aqLookup = lookupProductMasterForSku('BUYG6507.TR', 'AQ', synced.skus, synced.masters);
  // Tax invoice catalog populates invoiceProductName, leaving factory productName separate/empty
  assert.equal(aqLookup.master?.invoiceProductName, '毛巾架');
  assert.equal(aqLookup.master?.productName, '');
  assert.equal(aqLookup.master?.invoiceUnitPrice, undefined);
  assert.equal(
    aqLookup.master?.colorPrices?.brushed_gold?.supplierPrices?.s1?.invoiceUnitPrice,
    12.5
  );

  // Link MHW AC6302 and MAC MAC6302 to share the AQ BUYG6507.TR master (1 physical item -> 3 project SKUs)
  const targetMasterId = aqLookup.master!.id;
  const linked = linkSkusToSharedMaster(
    targetMasterId,
    synced.skus.map((s) => s.id),
    synced.masters,
    synced.skus
  );
  assert.equal(linked.masters.length, 1);
  assert.equal(
    lookupProductMasterForSku('MAC6302', 'MAC', linked.skus, linked.masters).master?.invoiceProductName,
    '毛巾架'
  );
});

test('parsePackingListMatrixToReviewItems places packing-list 产品名称 into productName without conflicting with 开票品名', () => {
  const existingMaster: ProductMaster = {
    ...EMPTY_PRODUCT_SPECS,
    id: 'pm_existing',
    masterCode: 'BU0108.SA',
    productName: '40cm圆七字管',
    invoiceProductName: '毛巾架', // Different tax invoice name must NOT trigger false mismatch
    packQty: 25, // Differs from packing list's 30
    outerLengthCm: 50, // Differs from packing list's 47
    outerWidthCm: 43,
    outerHeightCm: 32,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const existingSku: ProductSkuEntry = {
    id: 'psku_existing',
    masterId: 'pm_existing',
    projectCode: 'AQ',
    modelCode: 'BU0108.SA',
    source: 'manual',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };

  const parsed = parsePackingListMatrixToReviewItems(
    buildSampleOldPackingListMatrix(),
    'AQ旧箱单.xlsx',
    [existingMaster],
    [existingSku],
    []
  );

  assert.equal(parsed.detected, true);
  assert.equal(parsed.detectedProjectCode, 'AQ');
  assert.equal(parsed.conflictCount, 1); // BUYG6507.TR appears with 2 different outer box sizes
  assert.equal(parsed.mismatchCount, 1); // BU0108.SA differs from existing catalog

  const conflictItem = parsed.items.find((i) => i.modelCode === 'BUYG6507.TR');
  assert.ok(conflictItem);
  assert.equal(conflictItem.specs.productName, '衣钩');
  assert.equal(conflictItem.specs.invoiceProductName, '');
  assert.equal(conflictItem.hasMultiDimensionConflict, true);
  assert.equal(conflictItem.dimensionVariants.length, 2);

  const mismatchItem = parsed.items.find((i) => i.modelCode === 'BU0108.SA');
  assert.ok(mismatchItem);
  assert.equal(mismatchItem.hasCatalogMismatch, true);
  assert.equal(mismatchItem.specs.productName, '40cm圆七字管');
  assert.equal(mismatchItem.specs.invoiceProductName, '');
  assert.ok(mismatchItem.catalogDiffs.some((d) => d.field === 'packQty'));
  assert.ok(mismatchItem.catalogDiffs.some((d) => d.field === 'outerLengthCm'));
  assert.ok(!mismatchItem.catalogDiffs.some((d) => d.field === 'invoiceProductName'));

  // Also verify explicit 产品名称 + 开票品名 columns in a master spreadsheet are parsed separately
  const masterSheet = [
    ['项目', 'SKU型号', '产品名称', '开票品名', '开票单价', '套/箱'],
    ['AQ', 'GM9901', '80CM双杆', '毛巾架', 45.2, 20],
  ];
  const parsedMaster = parsePackingListMatrixToReviewItems(masterSheet, '产品总表.xlsx', [], [], []);
  assert.equal(parsedMaster.detected, true);
  assert.equal(parsedMaster.items[0].specs.productName, '80CM双杆');
  assert.equal(parsedMaster.items[0].specs.invoiceProductName, '毛巾架');
  assert.equal(parsedMaster.items[0].specs.invoiceUnitPrice, 45.2);
});

test('dimension display, diff labels, and sample headers uniformly use CM for both outer box and inner box', () => {
  assert.equal(formatDimensions(65.5, 34.5, 56), '65.5×34.5×56 CM');
  assert.equal(formatDimensions(13.5, 6.5, 54, 'CM'), '13.5×6.5×54 CM');

  const diffs = diffProductSpecs(
    { ...EMPTY_PRODUCT_SPECS, outerLengthCm: 60, innerLengthMm: 12 },
    { ...EMPTY_PRODUCT_SPECS, outerLengthCm: 65.5, innerLengthMm: 13.5 }
  );
  assert.equal(diffs.find((d) => d.field === 'outerLengthCm')?.label, '外箱长(CM)');
  assert.equal(diffs.find((d) => d.field === 'innerLengthMm')?.label, '内盒长(CM)');

  const headerRow = buildSampleOldPackingListMatrix()[2];
  assert.ok(headerRow.includes('外箱尺寸(CM)'));
  assert.ok(headerRow.includes('内盒尺寸(CM)'));
});

test('quote price sheets are rejected from packing list archiving and legacy mis-archived records are flagged', () => {
  const quoteMatrix = [
    ['润德 采购成本价表', '', '', '', '', ''],
    ['生产企业', '产品名称', 'SKU', '现价', '新价', '备注'],
    ['润德', '浴室挂件', 'CH6202.TR', 38, 42, '调价'],
  ];
  assert.equal(
    extractPackingListArchiveSummaryFromMatrix(quoteMatrix, '润德总价表.xlsx', []),
    null
  );
  // Even without quote filename hint, SKU + 产品名称 + price without packing cols must NOT archive
  assert.equal(
    extractPackingListArchiveSummaryFromMatrix(quoteMatrix, '表格.xlsx', []),
    null
  );
  // Genuine old packing list must still archive cleanly
  const genuine = extractPackingListArchiveSummaryFromMatrix(
    buildSampleOldPackingListMatrix(),
    'AQ装箱单.xls',
    []
  );
  assert.ok(genuine);
  assert.ok(genuine.totalBoxes > 0);
  assert.ok(genuine.totalQty > 0);

  // Legacy mis-archived quote record flagged; genuine packing list preserved
  assert.equal(
    isMisarchivedQuotePackingRecord({
      source: 'imported_old',
      fileName: '润德总价表.xlsx',
      totalBoxes: 0,
      totalQty: 0,
      totalVolumeCbm: 0,
      totalGrossWeight: 0,
    }),
    true
  );
  assert.equal(
    isMisarchivedQuotePackingRecord({
      source: 'imported_old',
      fileName: 'AQ装箱单.xls',
      totalBoxes: 1,
      totalQty: 102,
      totalVolumeCbm: 0,
      totalGrossWeight: 0,
    }),
    false
  );
});

test('linkSkusToSharedMaster manually merges unrecognized models, preserves per-color prices & specs, and stays merged after autoGroupMastersBySkuCoding', async () => {
  const { autoGroupMastersBySkuCoding } = await import('./skuCoding');
  const now = '2026-12-24T00:00:00Z';
  const mA: ProductMaster = {
    ...EMPTY_PRODUCT_SPECS,
    id: 'm_a',
    masterCode: 'SPEC-A1',
    baseModel: 'SPEC-A1',
    productName: '定制花洒',
    invoiceProductName: '',
    packQty: 1,
    outerLengthCm: 60,
    outerWidthCm: 40,
    outerHeightCm: 30,
    supplierId: 'sup_99',
    supplierName: '0099',
    colorPrices: {
      other: {
        unitPriceExclTax: 340,
        taxRate: 13,
        invoiceUnitPrice: 384.2,
        supplierPrices: {
          sup_99: { supplierId: 'sup_99', supplierName: '0099', unitPriceExclTax: 340, taxRate: 13, invoiceUnitPrice: 384.2 },
        },
      },
    },
    createdAt: now,
    updatedAt: now,
  };
  const mB: ProductMaster = {
    ...EMPTY_PRODUCT_SPECS,
    id: 'm_b',
    masterCode: 'SPEC-B9',
    baseModel: 'SPEC-B9',
    productName: '',
    invoiceProductName: '不锈钢花洒',
    packQty: 1,
    innerLengthMm: 28,
    innerWidthMm: 18,
    innerHeightMm: 10,
    supplierId: 'sup_99',
    supplierName: '0099',
    colorPrices: {
      other: {
        unitPriceExclTax: 385,
        taxRate: 13,
        invoiceUnitPrice: 435.05,
        supplierPrices: {
          sup_99: { supplierId: 'sup_99', supplierName: '0099', unitPriceExclTax: 385, taxRate: 13, invoiceUnitPrice: 435.05 },
        },
      },
    },
    createdAt: now,
    updatedAt: now,
  };
  const skus: ProductSkuEntry[] = [
    { id: 'sku_a', masterId: 'm_a', projectCode: 'MAC', modelCode: 'SPEC-A1', colorKey: 'other', source: 'order_auto', createdAt: now, updatedAt: now },
    { id: 'sku_b', masterId: 'm_b', projectCode: 'MAC', modelCode: 'SPEC-B9', colorKey: 'other', source: 'order_auto', createdAt: now, updatedAt: now },
  ];

  const merged = linkSkusToSharedMaster(
    'm_a',
    ['sku_a', 'sku_b'],
    [mA, mB],
    skus,
    now,
    {
      customBaseModel: 'SPEC-SERIES',
      skuColorOverrides: { sku_a: 'chrome', sku_b: 'matte_black' },
    }
  );
  assert.equal(merged.masters.length, 1);
  assert.equal(merged.masters[0].baseModel, 'SPEC-SERIES');
  assert.equal(merged.masters[0].productName, '定制花洒');
  assert.equal(merged.masters[0].invoiceProductName, '不锈钢花洒');
  assert.equal(merged.masters[0].outerLengthCm, 60);
  assert.equal(merged.masters[0].innerLengthMm, 28);
  assert.equal(merged.masters[0].colorPrices?.chrome?.supplierPrices?.sup_99?.unitPriceExclTax, 340);
  assert.equal(merged.masters[0].colorPrices?.matte_black?.supplierPrices?.sup_99?.unitPriceExclTax, 385);

  // Must NOT be split apart on reload / autoGroupMastersBySkuCoding!
  const regrouped = autoGroupMastersBySkuCoding(merged.masters, merged.skus, now);
  assert.equal(regrouped.masters.length, 1);
  assert.equal(regrouped.masters[0].baseModel, 'SPEC-SERIES');
  assert.equal(regrouped.skus.length, 2);
  assert.equal(regrouped.skus.find((s) => s.id === 'sku_a')?.colorKey, 'chrome');
  assert.equal(regrouped.skus.find((s) => s.id === 'sku_b')?.colorKey, 'matte_black');
  assert.equal(regrouped.masters[0].colorPrices?.chrome?.supplierPrices?.sup_99?.unitPriceExclTax, 340);
  assert.equal(regrouped.masters[0].colorPrices?.matte_black?.supplierPrices?.sup_99?.unitPriceExclTax, 385);
});




