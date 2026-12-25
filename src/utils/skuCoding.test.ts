import assert from 'node:assert/strict';
import test from 'node:test';
import {
  autoGroupMastersBySkuCoding,
  parseSkuCoding,
} from './skuCoding.ts';
import type { ProductMaster, ProductSkuEntry } from '../types.ts';

test('parseSkuCoding maps all 7+ finishes across ACA, AQ, and NOR to exact colors and shared baseModel', () => {
  const cases: {
    sku: string;
    project: string;
    system: 'ACA' | 'AQ' | 'NOR';
    baseModel: string;
    colorKey: string;
    colorLabel: string;
  }[] = [
    // 镜光
    { sku: 'AC6501-8', project: 'MAC', system: 'ACA', baseModel: '6501-8', colorKey: 'chrome', colorLabel: '镜光' },
    { sku: 'CH6501.8.TR', project: 'AQ', system: 'AQ', baseModel: '6501-8', colorKey: 'chrome', colorLabel: '镜光' },
    { sku: 'AR51-8.01', project: 'NOR', system: 'NOR', baseModel: 'AR51-8', colorKey: 'chrome', colorLabel: '镜光' },
    // 喷漆哑黑
    { sku: 'AC6501-8B', project: 'NZ', system: 'ACA', baseModel: '6501-8', colorKey: 'matte_black', colorLabel: '喷漆哑黑' },
    { sku: 'OX6501.8.TR', project: 'TSI', system: 'AQ', baseModel: '6501-8', colorKey: 'matte_black', colorLabel: '喷漆哑黑' },
    { sku: 'AR51-8.02', project: 'NOR', system: 'NOR', baseModel: 'AR51-8', colorKey: 'matte_black', colorLabel: '喷漆哑黑' },
    // 拉丝钛金封油
    { sku: 'AC6501-8BUYG', project: 'MHW', system: 'ACA', baseModel: '6501-8', colorKey: 'brushed_gold', colorLabel: '拉丝钛金封油' },
    { sku: 'BUYG6501.8.TR', project: 'AQ', system: 'AQ', baseModel: '6501-8', colorKey: 'brushed_gold', colorLabel: '拉丝钛金封油' },
    { sku: 'AR51-8.04', project: 'NOR', system: 'NOR', baseModel: 'AR51-8', colorKey: 'brushed_gold', colorLabel: '拉丝钛金封油' },
    // 拉丝封油
    { sku: 'AC6501-8BU', project: 'MAC', system: 'ACA', baseModel: '6501-8', colorKey: 'brushed_nickel', colorLabel: '拉丝封油' },
    { sku: 'BU6501.8.TR', project: 'AQ', system: 'AQ', baseModel: '6501-8', colorKey: 'brushed_nickel', colorLabel: '拉丝封油' },
    { sku: 'AR51-8.05', project: 'NOR', system: 'NOR', baseModel: 'AR51-8', colorKey: 'brushed_nickel', colorLabel: '拉丝封油' },
    // 枪灰封油
    { sku: 'AC6501-8GMG', project: 'MAC', system: 'ACA', baseModel: '6501-8', colorKey: 'gunmetal', colorLabel: '枪灰封油' },
    { sku: 'GM6501.8.TR', project: 'TSI', system: 'AQ', baseModel: '6501-8', colorKey: 'gunmetal', colorLabel: '枪灰封油' },
    { sku: 'AR51-8.06', project: 'NOR', system: 'NOR', baseModel: 'AR51-8', colorKey: 'gunmetal', colorLabel: '枪灰封油' },
    // 拉丝金封油
    { sku: 'AC6501-8LBG', project: 'MAC', system: 'ACA', baseModel: '6501-8', colorKey: 'light_gold', colorLabel: '拉丝金封油' },
    { sku: 'LBG6501.8.TR', project: 'AQ', system: 'AQ', baseModel: '6501-8', colorKey: 'light_gold', colorLabel: '拉丝金封油' },
    // 拉丝玫瑰金封油
    { sku: 'AC6501-8BUCP', project: 'NZ', system: 'ACA', baseModel: '6501-8', colorKey: 'rose_gold', colorLabel: '拉丝玫瑰金封油' },
    { sku: 'BUCP6501.8.TR', project: 'AQ', system: 'AQ', baseModel: '6501-8', colorKey: 'rose_gold', colorLabel: '拉丝玫瑰金封油' },
    // 巧克力色
    { sku: 'MOCA6501.8.TR', project: 'AQ', system: 'AQ', baseModel: '6501-8', colorKey: 'mocha', colorLabel: '巧克力色' },
    // 600mm single bar (no -8 length suffix)
    { sku: 'AC6501', project: 'MAC', system: 'ACA', baseModel: '6501', colorKey: 'chrome', colorLabel: '镜光' },
    { sku: 'CH6501.TR', project: 'AQ', system: 'AQ', baseModel: '6501', colorKey: 'chrome', colorLabel: '镜光' },
    // Multi-segment AQ category suffix (.SH.N) stays distinct from .SH and .WIC
    { sku: 'BUYG2151.SH.N', project: 'AQ', system: 'AQ', baseModel: '2151.SH.N', colorKey: 'brushed_gold', colorLabel: '拉丝钛金封油' },
  ];

  for (const c of cases) {
    const parsed = parseSkuCoding(c.sku, c.project);
    assert.equal(parsed.codingSystem, c.system, `system mismatch for ${c.sku}`);
    assert.equal(parsed.baseModel, c.baseModel, `baseModel mismatch for ${c.sku}`);
    assert.equal(parsed.colorKey, c.colorKey, `colorKey mismatch for ${c.sku}`);
    assert.equal(parsed.colorLabel, c.colorLabel, `colorLabel mismatch for ${c.sku}`);
  }
});

test('autoGroupMastersBySkuCoding merges equivalent ACA and AQ finishes into one shared 6501-8 master while preserving richest specs', () => {
  const now = '2026-12-23T00:00:00Z';
  const masters: ProductMaster[] = [
    {
      id: 'm1',
      masterCode: 'AC6501-8',
      material: '304',
      productName: '',
      invoiceProductName: '',
      invoiceUnit: '套',
      packagingNote: '',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'm2',
      masterCode: 'CH6501.8.TR',
      material: '304',
      productName: '800mm65系列单杆',
      invoiceProductName: '毛巾杆',
      invoiceUnit: '套',
      invoiceUnitPrice: 45,
      packQty: 20,
      outerLengthCm: 83.5,
      outerWidthCm: 34.5,
      outerHeightCm: 56,
      packagingNote: '中性包装',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'm3',
      masterCode: 'AC6501-8BUYG',
      material: '304',
      productName: '',
      invoiceProductName: '',
      invoiceUnit: '套',
      netWeightPerBox: 9.6,
      grossWeightPerBox: 15.8,
      packagingNote: '',
      createdAt: now,
      updatedAt: now,
    },
  ];
  const skus: ProductSkuEntry[] = [
    { id: 's1', masterId: 'm1', projectCode: 'MAC', modelCode: 'AC6501-8', source: 'order_auto', createdAt: now, updatedAt: now },
    { id: 's2', masterId: 'm2', projectCode: 'AQ', modelCode: 'CH6501.8.TR', source: 'order_auto', createdAt: now, updatedAt: now },
    { id: 's3', masterId: 'm3', projectCode: 'MHW', modelCode: 'AC6501-8BUYG', source: 'order_auto', createdAt: now, updatedAt: now },
  ];

  const grouped = autoGroupMastersBySkuCoding(masters, skus, now);
  assert.equal(grouped.masters.length, 1);
  assert.equal(grouped.reducedMastersCount, 2);
  assert.equal(grouped.masters[0].baseModel, '6501-8');
  assert.equal(grouped.masters[0].productName, '800mm65系列单杆');
  assert.equal(grouped.masters[0].invoiceUnitPrice, undefined);
  assert.equal(grouped.masters[0].colorPrices?.chrome?.invoiceUnitPrice, 45);
  assert.equal(grouped.masters[0].colorPrices?.brushed_gold, undefined);
  assert.equal(grouped.masters[0].netWeightPerBox, 9.6);
  assert.equal(grouped.masters[0].grossWeightPerBox, 15.8);
  assert.equal(grouped.skus.every((s) => s.masterId === grouped.masters[0].id), true);
  assert.equal(grouped.skus.find((s) => s.id === 's3')?.colorKey, 'brushed_gold');
});

test('autoGroupMastersBySkuCoding merges AC6313 and AC6313B into single 6313 master while keeping distinct per-color pre-tax prices', () => {
  const now = '2026-12-23T00:00:00Z';
  const masters: ProductMaster[] = [
    {
      id: 'm_chrome',
      masterCode: '6313',
      baseModel: '6313',
      material: '304',
      productName: '毛巾架',
      invoiceProductName: '不锈钢毛巾架',
      invoiceUnit: '套',
      unitPriceExclTax: 22,
      taxRate: 13,
      invoiceUnitPrice: 24.86,
      packQty: 20,
      outerLengthCm: 65,
      outerWidthCm: 32,
      outerHeightCm: 40,
      packagingNote: '中性包装',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'm_black',
      masterCode: '6313',
      baseModel: '6313',
      material: '304',
      productName: '毛巾架',
      invoiceProductName: '不锈钢毛巾架',
      invoiceUnit: '套',
      unitPriceExclTax: 26,
      taxRate: 13,
      invoiceUnitPrice: 29.38,
      packQty: 20,
      packagingNote: '中性包装',
      createdAt: now,
      updatedAt: now,
    },
  ];
  const skus: ProductSkuEntry[] = [
    { id: 's_c1', masterId: 'm_chrome', projectCode: 'MAC', modelCode: 'AC6313', source: 'order_auto', createdAt: now, updatedAt: now },
    { id: 's_b1', masterId: 'm_black', projectCode: 'MAC', modelCode: 'AC6313B', source: 'order_auto', createdAt: now, updatedAt: now },
  ];

  const grouped = autoGroupMastersBySkuCoding(masters, skus, now);
  assert.equal(grouped.masters.length, 1);
  assert.equal(grouped.reducedMastersCount, 1);
  assert.equal(grouped.masters[0].colorPrices?.chrome?.unitPriceExclTax, 22);
  assert.equal(grouped.masters[0].colorPrices?.chrome?.invoiceUnitPrice, 24.86);
  assert.equal(grouped.masters[0].colorPrices?.matte_black?.unitPriceExclTax, 26);
  assert.equal(grouped.masters[0].colorPrices?.matte_black?.invoiceUnitPrice, 29.38);
});

test('parseSkuCoding separates 2147-1.SH.N, 2147-1.SH, 2147-1.WIC and routes NOR project SKUs to NOR column', () => {
  // NOR reuses CH2147-1.WIC / OX2147-1.WIC / BUCP2147-1.SH — project NOR must win!
  const norWic = parseSkuCoding('CH2147-1.WIC', 'NOR');
  assert.equal(norWic.codingSystem, 'NOR');
  assert.equal(norWic.baseModel, '2147-1.WIC');
  assert.equal(norWic.colorKey, 'chrome');

  const aqWic = parseSkuCoding('CH2147-1.WIC', 'AQ');
  assert.equal(aqWic.codingSystem, 'AQ');
  assert.equal(aqWic.baseModel, '2147-1.WIC');

  const shN = parseSkuCoding('CH2147-1.SH.N', 'AQ');
  assert.equal(shN.baseModel, '2147-1.SH.N');

  const sh = parseSkuCoding('BUYG2147-1.SH', 'AQ');
  assert.equal(sh.baseModel, '2147-1.SH');
  assert.equal(sh.colorKey, 'brushed_gold');

  const ssN = parseSkuCoding('SS2147-1-N-BUYG', 'MAC');
  assert.equal(ssN.codingSystem, 'ACA');
  assert.equal(ssN.baseModel, '2147-1.SH.N');
  assert.equal(ssN.colorKey, 'brushed_gold');

  const ssWic = parseSkuCoding('SS2147-1B-WIC', 'NZ');
  assert.equal(ssWic.codingSystem, 'ACA');
  assert.equal(ssWic.baseModel, '2147-1.WIC');
  assert.equal(ssWic.colorKey, 'matte_black');

  // Legacy over-merged 2147-1 master must auto-split into 3 distinct masters!
  const now = '2026-12-23T00:00:00Z';
  const legacyMaster: ProductMaster = {
    id: 'm_2147',
    masterCode: '2147-1',
    baseModel: '2147-1',
    material: '304',
    productName: '置物架',
    invoiceProductName: '五金挂件',
    invoiceUnit: '套',
    packQty: 12,
    packagingNote: '',
    createdAt: now,
    updatedAt: now,
  };
  const legacySkus: ProductSkuEntry[] = [
    { id: 's1', masterId: 'm_2147', projectCode: 'AQ', modelCode: 'CH2147-1.SH.N', codingSystem: 'AQ', source: 'order_auto', createdAt: now, updatedAt: now },
    { id: 's2', masterId: 'm_2147', projectCode: 'AQ', modelCode: 'BUYG2147-1.SH', codingSystem: 'AQ', source: 'order_auto', createdAt: now, updatedAt: now },
    { id: 's3', masterId: 'm_2147', projectCode: 'NOR', modelCode: 'CH2147-1.WIC', codingSystem: 'AQ', source: 'order_auto', createdAt: now, updatedAt: now },
  ];

  const result = autoGroupMastersBySkuCoding([legacyMaster], legacySkus, now);
  assert.equal(result.masters.length, 3);
  const bases = result.masters.map((m) => m.baseModel).sort();
  assert.deepEqual(bases, ['2147-1.SH', '2147-1.SH.N', '2147-1.WIC']);
  assert.equal(result.skus.find((s) => s.id === 's3')?.codingSystem, 'NOR');
});

test('autoGroupMastersBySkuCoding NEVER copies a single color price onto unpriced sibling colors', () => {
  const now = '2026-12-24T00:00:00Z';
  const master6610: ProductMaster = {
    id: 'm_6610',
    masterCode: '6610',
    baseModel: '6610',
    material: '304',
    productName: '毛巾架',
    invoiceProductName: '毛巾架',
    invoiceUnit: '套',
    unitPriceExclTax: 12,
    taxRate: 13,
    invoiceUnitPrice: 13.56,
    colorPrices: {
      chrome: {
        unitPriceExclTax: 12,
        taxRate: 13,
        invoiceUnitPrice: 13.56,
        supplierPrices: {
          sup_cx: {
            supplierId: 'sup_cx',
            supplierName: '创想',
            unitPriceExclTax: 12,
            taxRate: 13,
            invoiceUnitPrice: 13.56,
          },
        },
      },
    },
    packQty: 20,
    packagingNote: '',
    supplierId: 'sup_cx',
    supplierName: '创想',
    createdAt: now,
    updatedAt: now,
  };
  const skus: ProductSkuEntry[] = [
    { id: 's1', masterId: 'm_6610', projectCode: 'NZ', modelCode: 'AC6610', colorKey: 'chrome', source: 'order_auto', createdAt: now, updatedAt: now },
    { id: 's2', masterId: 'm_6610', projectCode: 'AQ', modelCode: 'OX6610.TR', colorKey: 'matte_black', source: 'order_auto', createdAt: now, updatedAt: now },
    { id: 's3', masterId: 'm_6610', projectCode: 'AQ', modelCode: 'BUYG6610.TR', colorKey: 'brushed_gold', source: 'order_auto', createdAt: now, updatedAt: now },
  ];

  const grouped = autoGroupMastersBySkuCoding([master6610], skus, now);
  assert.equal(grouped.masters.length, 1);
  assert.equal(grouped.masters[0].unitPriceExclTax, undefined);
  assert.equal(grouped.masters[0].invoiceUnitPrice, undefined);
  assert.equal(grouped.masters[0].colorPrices?.chrome?.supplierPrices?.sup_cx?.unitPriceExclTax, 12);
  assert.equal(grouped.masters[0].colorPrices?.matte_black, undefined);
  assert.equal(grouped.masters[0].colorPrices?.brushed_gold, undefined);
});

test('autoGroupMastersBySkuCoding preserves independent NOR AR-series SKU bound to shared 6401 master', () => {
  const now = '2026-12-24T00:00:00Z';
  const master6401: ProductMaster = {
    id: 'm_6401',
    masterCode: '6401',
    baseModel: '6401',
    material: '304',
    productName: '',
    invoiceProductName: '',
    invoiceUnit: '套',
    packagingNote: '',
    createdAt: now,
    updatedAt: now,
  };
  const skus: ProductSkuEntry[] = [
    { id: 's1', masterId: 'm_6401', projectCode: 'MAC', modelCode: 'AC6401', source: 'manual', createdAt: now, updatedAt: now },
    { id: 's2', masterId: 'm_6401', projectCode: 'AQ', modelCode: 'CH6401.TR', source: 'manual', createdAt: now, updatedAt: now },
    { id: 's3', masterId: 'm_6401', projectCode: 'NOR', modelCode: 'AR41.01', source: 'manual', createdAt: now, updatedAt: now },
  ];

  const grouped = autoGroupMastersBySkuCoding([master6401], skus, now);
  assert.equal(grouped.masters.length, 1);
  assert.equal(grouped.masters[0].baseModel, '6401');
  assert.equal(grouped.skus.length, 3);
  assert.equal(grouped.skus.find((s) => s.modelCode === 'AR41.01')?.masterId, grouped.masters[0].id);
  assert.equal(grouped.skus.find((s) => s.modelCode === 'AR41.01')?.codingSystem, 'NOR');
});

test('parseSkuCoding recognizes KS-series infix color codes (KS6845-1 / KS6845B-1 / KS6845BUYG-1) and groups them into one shared master', () => {
  const c1 = parseSkuCoding('KS6845-1', 'MAC');
  const c2 = parseSkuCoding('KS6845B-1', 'MAC');
  const c3 = parseSkuCoding('KS6845BUYG-1', 'MAC');
  assert.equal(c1.codingSystem, 'ACA');
  assert.equal(c1.baseModel, 'KS6845-1');
  assert.equal(c1.colorKey, 'chrome');
  assert.equal(c2.baseModel, 'KS6845-1');
  assert.equal(c2.colorKey, 'matte_black');
  assert.equal(c3.baseModel, 'KS6845-1');
  assert.equal(c3.colorKey, 'brushed_gold');

  const now = '2026-12-24T00:00:00Z';
  const masters: ProductMaster[] = [
    {
      id: 'm_ks1',
      masterCode: 'KS6845-1',
      baseModel: 'KS6845-1',
      material: '304',
      productName: '',
      invoiceProductName: '',
      invoiceUnit: '套',
      packQty: 1,
      packagingNote: '',
      colorPrices: {
        other: {
          unitPriceExclTax: 340,
          taxRate: 13,
          invoiceUnitPrice: 384.2,
          supplierPrices: {
            s0099: { supplierId: 's0099', supplierName: '0099', unitPriceExclTax: 340, taxRate: 13, invoiceUnitPrice: 384.2 },
          },
        },
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'm_ks2',
      masterCode: 'KS6845B-1',
      baseModel: 'KS6845B-1',
      material: '304',
      productName: '',
      invoiceProductName: '',
      invoiceUnit: '套',
      packQty: 1,
      packagingNote: '',
      colorPrices: {
        other: {
          unitPriceExclTax: 385,
          taxRate: 13,
          invoiceUnitPrice: 435.05,
          supplierPrices: {
            s0099: { supplierId: 's0099', supplierName: '0099', unitPriceExclTax: 385, taxRate: 13, invoiceUnitPrice: 435.05 },
          },
        },
      },
      createdAt: now,
      updatedAt: now,
    },
  ];
  const skus: ProductSkuEntry[] = [
    { id: 's1', masterId: 'm_ks1', projectCode: 'MAC', modelCode: 'KS6845-1', source: 'order_auto', createdAt: now, updatedAt: now },
    { id: 's2', masterId: 'm_ks2', projectCode: 'MAC', modelCode: 'KS6845B-1', source: 'order_auto', createdAt: now, updatedAt: now },
  ];
  const grouped = autoGroupMastersBySkuCoding(masters, skus, now);
  assert.equal(grouped.masters.length, 1);
  assert.equal(grouped.masters[0].baseModel, 'KS6845-1');
  assert.equal(grouped.skus.find((s) => s.modelCode === 'KS6845-1')?.colorKey, 'chrome');
  assert.equal(grouped.skus.find((s) => s.modelCode === 'KS6845B-1')?.colorKey, 'matte_black');
  assert.equal(grouped.masters[0].colorPrices?.chrome?.supplierPrices?.s0099?.unitPriceExclTax, 340);
  assert.equal(grouped.masters[0].colorPrices?.matte_black?.supplierPrices?.s0099?.unitPriceExclTax, 385);
});





