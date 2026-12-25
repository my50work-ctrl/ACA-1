import test from 'node:test';
import assert from 'node:assert/strict';
import type { Supplier } from '../types';
import {
  collectMasterLinkedSuppliers,
  collectOrderSuppliersForSkus,
  computeTaxIncludedPrice,
  DEFAULT_TAX_RATE,
  deriveExclTaxFromInclTax,
  getSupplierTaxRate,
  hasAnyPerColorPrice,
  linkColorSupplierWithoutOverwritingPrice,
  listColorSupplierPrices,
  masterMatchesSupplier,
  normalizePriceSpec,
  resolveMasterColorPricing,
  resolveSkuPricing,
  resolveSupplierDisplay,
} from './productPricing';

const TEST_SUPPLIERS: Supplier[] = [
  {
    workspaceId: 'main',
    id: 'sup_rd',
    code: '001RD',
    name: '润德',
    fullName: '开平市润德五金有限公司',
    contact: '',
    phone: '',
    note: '',
    active: true,
    createdBy: 'test',
  },
  {
    workspaceId: 'main',
    id: 'sup_cx',
    code: '002CX',
    name: '创想',
    fullName: '创想卫浴厂',
    contact: '',
    phone: '',
    note: '',
    active: true,
    createdBy: 'test',
  },
  {
    workspaceId: 'main',
    id: 'sup_nocode',
    code: '',
    name: '未编码厂',
    contact: '',
    phone: '',
    note: '',
    active: true,
    createdBy: 'test',
  },
];

test('computeTaxIncludedPrice applies default 13% and custom tax rates cleanly', () => {
  assert.equal(DEFAULT_TAX_RATE, 13);
  assert.equal(computeTaxIncludedPrice(100), 113);
  assert.equal(computeTaxIncludedPrice(25.5, 13), 28.82);
  assert.equal(computeTaxIncludedPrice(25.5, 9), 27.8);
  assert.equal(computeTaxIncludedPrice(25.5, 0), 25.5);
  assert.equal(computeTaxIncludedPrice(0, 13), undefined);
});

test('normalizePriceSpec prioritizes pre-tax base price and back-calculates legacy tax-included prices', () => {
  const fromExcl = normalizePriceSpec({ unitPriceExclTax: 30, taxRate: 13 });
  assert.equal(fromExcl.unitPriceExclTax, 30);
  assert.equal(fromExcl.taxRate, 13);
  assert.equal(fromExcl.invoiceUnitPrice, 33.9);

  const fromLegacyIncl = normalizePriceSpec({ invoiceUnitPrice: 113, taxRate: 13 });
  assert.equal(fromLegacyIncl.unitPriceExclTax, 100);
  assert.equal(fromLegacyIncl.invoiceUnitPrice, 113);
  assert.equal(deriveExclTaxFromInclTax(113, 13), 100);
});

test('resolveSkuPricing returns distinct color prices for AC6313 (chrome) vs AC6313B (matte black) on shared master', () => {
  const sharedMaster = {
    unitPriceExclTax: 20,
    taxRate: 13,
    invoiceUnitPrice: 22.6,
    colorPrices: {
      chrome: { unitPriceExclTax: 22, taxRate: 13, invoiceUnitPrice: 24.86 },
      matte_black: { unitPriceExclTax: 26, taxRate: 13, invoiceUnitPrice: 29.38 },
    },
  };

  const chromePrice = resolveSkuPricing(sharedMaster, 'AC6313', 'MAC');
  const blackPrice = resolveSkuPricing(sharedMaster, 'AC6313B', 'MAC');
  const goldFallback = resolveMasterColorPricing(sharedMaster, 'brushed_gold');

  assert.equal(chromePrice.unitPriceExclTax, 22);
  assert.equal(chromePrice.invoiceUnitPrice, 24.86);
  assert.equal(blackPrice.unitPriceExclTax, 26);
  assert.equal(blackPrice.invoiceUnitPrice, 29.38);
  // Unpriced sibling color must NOT inherit master-level fallback price when per-color prices exist
  assert.equal(goldFallback.unitPriceExclTax, undefined);
  assert.equal(goldFallback.invoiceUnitPrice, undefined);
});

test('resolveSupplierDisplay resolves supplier code from master data and falls back to name when code missing', () => {
  const byId = resolveSupplierDisplay(TEST_SUPPLIERS, { supplierId: 'sup_cx', supplierName: '旧名' });
  assert.equal(byId.displayLabel, '002CX');
  assert.equal(byId.hasCode, true);

  const byName = resolveSupplierDisplay(TEST_SUPPLIERS, { supplierName: '润德' });
  assert.equal(byName.displayLabel, '001RD');
  assert.equal(byName.supplierId, 'sup_rd');

  const noCode = resolveSupplierDisplay(TEST_SUPPLIERS, { supplierId: 'sup_nocode' });
  assert.equal(noCode.displayLabel, '未编码厂');
  assert.equal(noCode.hasCode, false);
});

test('collectMasterLinkedSuppliers & masterMatchesSupplier include all suppliers quoting a product', () => {
  const master = {
    supplierId: 'sup_rd',
    supplierName: '润德',
    colorPrices: {
      chrome: {
        unitPriceExclTax: 11,
        taxRate: 13,
        invoiceUnitPrice: 12.43,
        supplierPrices: {
          sup_rd: { supplierId: 'sup_rd', supplierName: '润德', unitPriceExclTax: 11, taxRate: 13, invoiceUnitPrice: 12.43 },
          'name:创想': { supplierName: '创想', unitPriceExclTax: 12, taxRate: 13, invoiceUnitPrice: 13.56 },
        },
      },
    },
  };
  const skus = [
    { projectCode: 'AQ', modelCode: 'CH6611.TR', supplierId: 'sup_rd', supplierName: '润德' },
  ];

  const linked = collectMasterLinkedSuppliers(master, skus, TEST_SUPPLIERS);
  assert.deepEqual(
    linked.map((l) => l.displayLabel),
    ['001RD', '002CX']
  );

  assert.equal(masterMatchesSupplier(master, skus, 'sup_rd', TEST_SUPPLIERS), true);
  assert.equal(masterMatchesSupplier(master, skus, 'sup_cx', TEST_SUPPLIERS), true);
  assert.equal(masterMatchesSupplier(master, skus, 'sup_nocode', TEST_SUPPLIERS), false);
});

test('resolveSkuPricing strictly isolates prices by supplier and never leaks 润德 price to 创想', () => {
  // Case 1: multi-supplier map contains ONLY 润德 (79)
  const multiMapMaster = {
    supplierId: 'sup_rd',
    supplierName: '润德',
    unitPriceExclTax: 79,
    taxRate: 13,
    invoiceUnitPrice: 89.27,
    colorPrices: {
      chrome: {
        unitPriceExclTax: 79,
        taxRate: 13,
        invoiceUnitPrice: 89.27,
        supplierPrices: {
          sup_rd: {
            supplierId: 'sup_rd',
            supplierName: '润德',
            unitPriceExclTax: 79,
            taxRate: 13,
            invoiceUnitPrice: 89.27,
          },
        },
      },
    },
  };

  const rundePrice = resolveSkuPricing(multiMapMaster, 'CH6514.TR', 'AQ', {
    supplierId: 'sup_rd',
    supplierName: '润德',
  });
  const chuangxiangPrice = resolveSkuPricing(multiMapMaster, 'CH6514.TR', 'AQ', {
    supplierId: 'sup_cx',
    supplierName: '创想',
  });

  assert.equal(rundePrice.unitPriceExclTax, 79);
  assert.equal(rundePrice.invoiceUnitPrice, 89.27);
  assert.equal(chuangxiangPrice.unitPriceExclTax, undefined);
  assert.equal(chuangxiangPrice.invoiceUnitPrice, undefined);

  // Case 2: legacy single-price master owned by 润德 (no supplierPrices map)
  const legacyMaster = {
    supplierId: 'sup_rd',
    supplierName: '润德',
    unitPriceExclTax: 79,
    taxRate: 13,
    invoiceUnitPrice: 89.27,
    colorPrices: {
      chrome: { unitPriceExclTax: 79, taxRate: 13, invoiceUnitPrice: 89.27 },
    },
  };

  assert.equal(
    resolveSkuPricing(legacyMaster, 'CH6514.TR', 'AQ', {
      supplierId: 'sup_rd',
      supplierName: '润德',
    }).unitPriceExclTax,
    79
  );
  assert.equal(
    resolveSkuPricing(legacyMaster, 'CH6514.TR', 'AQ', {
      supplierId: 'sup_cx',
      supplierName: '创想',
    }).unitPriceExclTax,
    undefined
  );
});

test('getSupplierTaxRate uses factory fixed taxRate from supplier management and defaults to 13%', () => {
  const suppliersWithTax: Supplier[] = [
    { ...TEST_SUPPLIERS[0], taxRate: 13 },
    { ...TEST_SUPPLIERS[1], taxRate: 9 },
    TEST_SUPPLIERS[2],
  ];

  assert.equal(getSupplierTaxRate(suppliersWithTax, { supplierId: 'sup_rd' }), 13);
  assert.equal(getSupplierTaxRate(suppliersWithTax, { supplierId: 'sup_cx' }), 9);
  assert.equal(getSupplierTaxRate(suppliersWithTax, { supplierName: '002CX' }), 9);
  assert.equal(getSupplierTaxRate(suppliersWithTax, { supplierId: 'sup_nocode' }), DEFAULT_TAX_RATE);
  assert.equal(getSupplierTaxRate(suppliersWithTax, { supplierName: '未知厂' }), DEFAULT_TAX_RATE);
});

test('collectOrderSuppliersForSkus matches exact project+model and discovers all ordered suppliers for 6610', () => {
  const skus = [
    { projectCode: 'AQ', modelCode: 'CH6610.TR' },
    { projectCode: 'TSI', modelCode: 'CH6610.TR' },
    { projectCode: 'NZ', modelCode: 'AC6610' },
  ];
  const orderItems = [
    { projectCode: 'AQ', modelCode: 'CH6610.TR', supplierId: 'sup_rd', supplierName: '润德' },
    { projectCode: 'TSI', modelCode: 'CH6610.TR', supplierId: 'sup_cx', supplierName: '创想' },
    // Different project with same model shouldn't pollute when exact keys matched
    { projectCode: 'OTHER', modelCode: 'CH6610.TR', supplierId: 'sup_nocode', supplierName: '未编码厂' },
  ];

  const found = collectOrderSuppliersForSkus(orderItems, skus, TEST_SUPPLIERS);
  assert.deepEqual(
    found.map((s) => s.displayLabel),
    ['001RD', '002CX']
  );

  // Fallback to modelCode when exact projectCode has no hit
  const fallbackFound = collectOrderSuppliersForSkus(
    [{ projectCode: 'MHW', modelCode: 'AC6610', supplierId: 'sup_cx', supplierName: '创想' }],
    [{ projectCode: 'MAC', modelCode: 'AC6610' }],
    TEST_SUPPLIERS
  );
  assert.deepEqual(
    fallbackFound.map((s) => s.displayLabel),
    ['002CX']
  );
});

test('collectMasterLinkedSuppliers excludes stale master supplier when orderItems only contain 创想 (0105 case)', () => {
  const master0105 = {
    supplierId: 'sup_rd',
    supplierName: '润德',
    colorPrices: {
      chrome: {
        taxRate: 13,
        supplierPrices: {
          // Empty/zero placeholder must NOT count as a quoted supplier when orderItems are passed
          sup_rd: { supplierId: 'sup_rd', supplierName: '润德', taxRate: 13 },
        },
      },
    },
  };
  const skus0105 = [
    { projectCode: 'AQ', modelCode: 'CH0105.TR', supplierId: 'sup_rd', supplierName: '润德' },
  ];
  const orderItemsOnlyCx = [
    { projectCode: 'AQ', modelCode: 'CH0105.TR', supplierId: 'sup_cx', supplierName: '创想' },
  ];

  const linked0105 = collectMasterLinkedSuppliers(
    master0105,
    skus0105,
    TEST_SUPPLIERS,
    orderItemsOnlyCx
  );
  assert.deepEqual(
    linked0105.map((s) => s.displayLabel),
    ['002CX']
  );
  assert.equal(
    masterMatchesSupplier(master0105, skus0105, 'sup_rd', TEST_SUPPLIERS, orderItemsOnlyCx),
    false
  );
  assert.equal(
    masterMatchesSupplier(master0105, skus0105, 'sup_cx', TEST_SUPPLIERS, orderItemsOnlyCx),
    true
  );

  // When both orders exist (6610 case), both suppliers are automatically linked
  const linked6610 = collectMasterLinkedSuppliers(
    { supplierId: 'sup_cx', supplierName: '创想', colorPrices: {} },
    [{ projectCode: 'AQ', modelCode: 'CH6610.TR', supplierId: 'sup_cx', supplierName: '创想' }],
    TEST_SUPPLIERS,
    [
      { projectCode: 'AQ', modelCode: 'CH6610.TR', supplierId: 'sup_cx', supplierName: '创想' },
      { projectCode: 'AQ', modelCode: 'CH6610.TR', supplierId: 'sup_rd', supplierName: '润德' },
    ]
  );
  assert.deepEqual(
    linked6610.map((s) => s.displayLabel),
    ['001RD', '002CX']
  );

  // When neither saved positive quotes nor orders exist, fall back cleanly to master/SKU metadata
  const linkedFallback = collectMasterLinkedSuppliers(
    { supplierId: 'sup_rd', supplierName: '润德', colorPrices: {} },
    [{ projectCode: 'AQ', modelCode: 'CH9999.TR', supplierId: 'sup_rd', supplierName: '润德' }],
    TEST_SUPPLIERS,
    orderItemsOnlyCx
  );
  assert.deepEqual(
    linkedFallback.map((s) => s.displayLabel),
    ['001RD']
  );
});

test('AC6610 saved chrome price NEVER leaks to other colors even if legacy master.unitPriceExclTax was populated', () => {
  const poisonedMaster6610 = {
    supplierId: 'sup_cx',
    supplierName: '创想',
    // Simulate legacy bug where saving chrome=12 also wrote master.unitPriceExclTax=12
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
  };

  assert.equal(hasAnyPerColorPrice(poisonedMaster6610.colorPrices), true);

  // Chrome keeps its real saved price
  assert.deepEqual(
    listColorSupplierPrices(poisonedMaster6610, 'chrome').map((r) => ({
      supplierName: r.supplierName,
      unitPriceExclTax: r.unitPriceExclTax,
    })),
    [{ supplierName: '创想', unitPriceExclTax: 12 }]
  );
  assert.equal(
    resolveSkuPricing(poisonedMaster6610, 'AC6610', 'NZ').unitPriceExclTax,
    12
  );

  // Every other color stays completely blank (no 12 leaked!)
  for (const other of [
    'matte_black',
    'brushed_gold',
    'brushed_nickel',
    'gunmetal',
    'light_gold',
    'rose_gold',
    'mocha',
  ] as const) {
    assert.deepEqual(listColorSupplierPrices(poisonedMaster6610, other), []);
    assert.equal(resolveMasterColorPricing(poisonedMaster6610, other).unitPriceExclTax, undefined);
  }
  assert.equal(
    resolveSkuPricing(poisonedMaster6610, 'OX6610.TR', 'AQ').unitPriceExclTax,
    undefined
  );

  // Genuine legacy single-price master with NO colorPrices entries still resolves cleanly
  const legacyOnly = {
    supplierId: 'sup_rd',
    supplierName: '润德',
    unitPriceExclTax: 50,
    taxRate: 13,
    invoiceUnitPrice: 56.5,
  };
  assert.equal(hasAnyPerColorPrice(undefined), false);
  assert.equal(resolveMasterColorPricing(legacyOnly, 'chrome').unitPriceExclTax, 50);
  assert.equal(listColorSupplierPrices(legacyOnly, 'chrome')[0]?.unitPriceExclTax, 50);
});

test('linkColorSupplierWithoutOverwritingPrice links 润德 from packing list to 6507 exact color with blank price and preserves existing quotes', () => {
  const chromeAfterPacking = linkColorSupplierWithoutOverwritingPrice(undefined, {
    supplierId: 'sup_rd',
    supplierName: '润德',
    taxRate: 13,
    linkedSource: 'packing_list',
  });

  const master6507 = {
    supplierId: 'sup_cx',
    supplierName: '创想',
    colorPrices: {
      chrome: chromeAfterPacking,
    },
  };
  const skus6507 = [
    { projectCode: 'AQ', modelCode: 'OX6507.TR', supplierId: 'sup_cx', supplierName: '创想' },
    { projectCode: 'AQ', modelCode: 'CH6507.TR', supplierId: 'sup_rd', supplierName: '润德' },
  ];
  const orderItems6507 = [
    { projectCode: 'AQ', modelCode: 'OX6507.TR', supplierId: 'sup_cx', supplierName: '创想' },
  ];

  // Initial master 6507 now links BOTH 创想 (from order) and 润德 (from packing list)
  const linked = collectMasterLinkedSuppliers(
    master6507,
    skus6507,
    TEST_SUPPLIERS,
    orderItems6507
  );
  assert.deepEqual(
    linked.map((l) => l.displayLabel),
    ['001RD', '002CX']
  );

  // Chrome row automatically displays 润德 with blank price waiting to be filled
  const chromeRows = listColorSupplierPrices(master6507, 'chrome');
  assert.equal(chromeRows.length, 1);
  assert.equal(chromeRows[0].supplierName, '润德');
  assert.equal(chromeRows[0].unitPriceExclTax, undefined);
  assert.equal(chromeRows[0].linkedSource, 'packing_list');

  // Matte black row is completely untouched
  assert.deepEqual(listColorSupplierPrices(master6507, 'matte_black'), []);

  // Re-linking 润德 when 润德 ALREADY has a saved quote preserves the saved quote!
  const withQuote = {
    unitPriceExclTax: 35,
    taxRate: 13,
    invoiceUnitPrice: 39.55,
    supplierPrices: {
      sup_rd: {
        supplierId: 'sup_rd',
        supplierName: '润德',
        unitPriceExclTax: 35,
        taxRate: 13,
        invoiceUnitPrice: 39.55,
      },
    },
  };
  const afterSecondPacking = linkColorSupplierWithoutOverwritingPrice(withQuote, {
    supplierId: 'sup_rd',
    supplierName: '润德',
    taxRate: 13,
    linkedSource: 'packing_list',
  });
  assert.equal(afterSecondPacking.supplierPrices?.sup_rd?.unitPriceExclTax, 35);
});


