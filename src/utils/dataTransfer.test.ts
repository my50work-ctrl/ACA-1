import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFullBackupPackage,
  buildSupplierExcelSheets,
  buildSupplierSubSystemPackage,
  FULL_BACKUP_FORMAT,
  LEGACY_FULL_BACKUP_FORMAT,
  parseFullBackupPackage,
  SUPPLIER_PACKAGE_FORMAT,
} from './dataTransfer.ts';
import type { AppDataState, ComputedOrderItem } from '../types.ts';

function makeFixtureState(): AppDataState {
  return {
    suppliers: [
      {
        workspaceId: 'main',
        id: 'sup_1',
        code: '0099',
        name: '创想',
        fullName: '佛山市创想卫浴有限公司',
        taxRate: 13,
        contact: '陈经理',
        phone: '13800001111',
        note: '',
        active: true,
        createdBy: 'admin',
      },
      {
        workspaceId: 'main',
        id: 'sup_2',
        code: '0028',
        name: '润德',
        fullName: '开平市润德五金有限公司',
        taxRate: 9,
        contact: '林主管',
        phone: '13900002222',
        note: '',
        active: true,
        createdBy: 'admin',
      },
    ],
    projects: [
      { workspaceId: 'main', id: 'p1', code: 'TSI', name: 'TSI', note: '', createdBy: 'admin' },
      { workspaceId: 'main', id: 'p2', code: 'MAC', name: 'MAC', note: '', createdBy: 'admin' },
    ],
    orders: [
      {
        workspaceId: 'main',
        id: 'ord_1',
        supplierId: 'sup_1',
        supplierName: '创想',
        orderNo: 'TSI-PO1',
        orderDate: '2026-10-01',
        plannedDeliveryDate: '2026-12-30',
        projectCode: 'TSI',
        note: '',
        importBatchId: '',
        createdBy: 'admin',
      },
    ],
    orderItems: [
      {
        workspaceId: 'main',
        id: 'itm_1',
        orderId: 'ord_1',
        supplierId: 'sup_1',
        supplierName: '创想',
        orderNo: 'TSI-PO1',
        projectCode: 'TSI',
        modelCode: 'CH6514.TR',
        orderQty: 100,
        cancelledQty: 0,
        status: '有尾数',
        note: '',
        importBatchId: '',
        createdBy: 'admin',
      },
    ],
    stockMovements: [
      {
        workspaceId: 'main',
        id: 'mv_1',
        orderItemId: 'itm_1',
        orderId: 'ord_1',
        supplierId: 'sup_1',
        supplierName: '创想',
        orderNo: 'TSI-PO1',
        modelCode: 'CH6514.TR',
        type: '入仓',
        date: '2026-11-01',
        qty: 60,
        note: '',
        isAnomaly: false,
        anomalyType: '',
        importBatchId: '',
        createdBy: 'admin',
        createdByName: '管理员',
      },
    ],
    tailCancellations: [],
    alerts: [],
    importBatches: [],
    operationLogs: [
      {
        workspaceId: 'main',
        id: 'log_1',
        operatorId: 'admin',
        operatorName: '系统管理员',
        operatorRole: 'admin',
        action: '导入报价',
        targetType: '产品库',
        targetLabel: '创想报价表',
        oldValue: '',
        newValue: '更新 2 个报价',
        createdAt: '2026-12-20T10:00:00.000Z',
      },
    ],
    pendingImports: [],
    poArchives: [
      {
        id: 'poa_1',
        orderId: 'ord_1',
        orderNo: 'TSI-PO1',
        supplierId: 'sup_1',
        supplierName: '创想',
        projectCode: 'TSI',
        orderDate: '2026-10-01',
        orderMonth: '2026-10',
        plannedDeliveryDate: '2026-12-30',
        itemCount: 1,
        totalQty: 100,
        fileId: 'pofile_1',
        fileName: 'TSI-PO1.xlsx',
        fileSize: 1024,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        archivedAt: '2026-10-01T08:00:00.000Z',
        archivedBy: 'admin',
      },
    ],
    reconciliationArchives: [
      {
        id: 'rec_1',
        yearMonth: '2026-11',
        title: '2026年11月份入库-澳享退税',
        supplierId: 'sup_1',
        supplierName: '创想',
        supplierFullName: '佛山市创想卫浴有限公司',
        projectCodes: ['TSI'],
        items: [],
        totalQty: 60,
        totalAmount: 5424,
        fileId: 'recfile_1',
        fileName: '创想_2026-11.xlsx',
        fileSize: 2048,
        generatedAt: '2026-12-01T09:00:00.000Z',
        generatedBy: 'admin',
        triggerMode: 'manual',
      },
    ],
    invoiceCatalog: {
      'sup_1::CH6514.TR': {
        key: 'sup_1::CH6514.TR',
        supplierId: 'sup_1',
        modelCode: 'CH6514.TR',
        productName: '双层毛巾架',
        unit: '套',
        unitPriceExclTax: 80,
        taxRate: 13,
        unitPrice: 90.4,
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
      'sup_2::CH6514.TR': {
        key: 'sup_2::CH6514.TR',
        supplierId: 'sup_2',
        modelCode: 'CH6514.TR',
        productName: '双层毛巾架',
        unit: '套',
        unitPriceExclTax: 79,
        taxRate: 9,
        unitPrice: 86.11,
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
    },
    accounts: [],
    productMasters: [
      {
        id: 'pm_6514',
        masterCode: '6514',
        baseModel: '6514',
        material: '304',
        productName: '60CM毛巾架',
        invoiceProductName: '双层毛巾架',
        invoiceUnit: '套',
        packQty: 10,
        netWeightPerBox: 12,
        grossWeightPerBox: 14,
        outerLengthCm: 65,
        outerWidthCm: 35,
        outerHeightCm: 40,
        innerLengthMm: 62,
        innerWidthMm: 16,
        innerHeightMm: 7,
        packagingNote: '中性彩盒',
        supplierId: 'sup_1',
        supplierName: '创想',
        colorPrices: {
          chrome: {
            supplierPrices: {
              sup_1: {
                supplierId: 'sup_1',
                supplierName: '创想',
                unitPriceExclTax: 80,
                taxRate: 13,
                invoiceUnitPrice: 90.4,
              },
              sup_2: {
                supplierId: 'sup_2',
                supplierName: '润德',
                unitPriceExclTax: 79,
                taxRate: 9,
                invoiceUnitPrice: 86.11,
              },
            },
          },
          matte_black: {
            supplierPrices: {
              sup_2: {
                supplierId: 'sup_2',
                supplierName: '润德',
                unitPriceExclTax: 85,
                taxRate: 9,
                invoiceUnitPrice: 92.65,
              },
            },
          },
        },
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-21T00:00:00.000Z',
      },
    ],
    productSkus: [
      {
        id: 'sku_1',
        masterId: 'pm_6514',
        projectCode: 'TSI',
        modelCode: 'CH6514.TR',
        colorKey: 'chrome',
        codingSystem: 'AQ',
        supplierId: 'sup_1',
        supplierName: '创想',
        source: 'order_auto',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-21T00:00:00.000Z',
      },
      {
        id: 'sku_2',
        masterId: 'pm_6514',
        projectCode: 'MAC',
        modelCode: 'CUSTOM-6514-BLK',
        colorKey: 'matte_black',
        manualMerged: true,
        manualColorKey: 'matte_black',
        codingSystem: 'ACA',
        supplierId: 'sup_2',
        supplierName: '润德',
        source: 'manual',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-21T00:00:00.000Z',
      },
    ],
    pendingProductBatches: [],
    packingListArchives: [],
    invoiceArchives: [],
    urgentOrders: [
      {
        id: 'urg_1',
        orderItemId: 'itm_1',
        orderId: 'ord_1',
        orderNo: 'TSI-PO1',
        modelCode: 'CH6514.TR',
        projectCode: 'TSI',
        supplierId: 'sup_1',
        supplierName: '创想',
        priority: '特急',
        note: '客户催货',
        source: 'manual_unfulfilled',
        addedAt: '2026-12-20T00:00:00.000Z',
        addedBy: 'admin',
      },
    ],
    versionSnapshots: [
      {
        id: 'snap_1',
        version: 2,
        timestamp: '2026-12-20T10:00:00.000Z',
        action: '导入报价',
        summary: '快照 v2',
        operatorName: '系统管理员',
        data: {
          suppliers: [],
          projects: [],
          orders: [],
          orderItems: [],
          stockMovements: [],
          tailCancellations: [],
        },
      },
    ],
    version: 3,
    lastUpdatedAt: '2026-12-21T10:00:00.000Z',
    adminPassword: {
      salt: 'salt123',
      hash: 'hash456',
      updatedAt: '2026-12-20T00:00:00.000Z',
    },
  };
}

test('full backup V2 exports and parses all new fields including color prices, manual merges, logs, snapshots, and adminPassword', () => {
  const state = makeFixtureState();
  const sampleBytes = new Uint8Array([80, 75, 3, 4, 20, 0, 6, 0, 99, 100]);
  const sampleBase64 = Buffer.from(sampleBytes).toString('base64');
  const pkg = buildFullBackupPackage(state, '2026-12-21T10:00:00.000Z', [
    {
      id: 'pofile_1',
      fileName: 'TSI-PO1.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: sampleBytes.byteLength,
      savedAt: '2026-12-21T10:00:00.000Z',
      base64: sampleBase64,
    },
  ]);
  assert.equal(pkg.format, FULL_BACKUP_FORMAT);
  assert.equal(pkg.schemaVersion, 2);
  assert.equal(pkg.version, 3);
  assert.equal(pkg.counts.suppliers, 2);
  assert.equal(pkg.counts.orders, 1);
  assert.equal(pkg.counts.colorPriceCount, 3);
  assert.equal(pkg.counts.manualMergedSkuCount, 1);
  assert.equal(pkg.counts.invoiceCatalog, 2);
  assert.equal(pkg.counts.operationLogs, 1);
  assert.equal(pkg.counts.versionSnapshots, 1);
  assert.equal(pkg.counts.hasAdminPassword, true);
  assert.equal(pkg.counts.vaultFiles, 1);
  assert.equal(pkg.counts.vaultTotalBytes, sampleBytes.byteLength);

  const parsed = parseFullBackupPackage(JSON.parse(JSON.stringify(pkg)));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.backup.schemaVersion, 2);
    assert.equal(parsed.backup.payload.stockMovements.length, 1);
    assert.equal(parsed.backup.payload.operationLogs.length, 1);
    assert.equal(parsed.backup.payload.versionSnapshots?.length, 1);
    assert.equal(parsed.backup.payload.adminPassword?.hash, 'hash456');
    assert.equal(parsed.backup.payload.productSkus?.[1].manualMerged, true);
    assert.equal(parsed.backup.payload.productSkus?.[1].manualColorKey, 'matte_black');
    assert.equal(parsed.backup.counts.colorPriceCount, 3);
    assert.equal(parsed.backup.counts.manualMergedSkuCount, 1);
    assert.equal(parsed.backup.payload.vaultFiles?.[0].base64, sampleBase64);
  }
});

test('parseFullBackupPackage remains backward-compatible with legacy V1 backups and rejects invalid payloads', () => {
  const legacyRaw = {
    format: LEGACY_FULL_BACKUP_FORMAT,
    exportedAt: '2026-12-01T00:00:00.000Z',
    version: 2,
    payload: {
      suppliers: [],
      projects: [],
      orders: [],
      orderItems: [],
      stockMovements: [],
    },
  };
  const parsed = parseFullBackupPackage(legacyRaw);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.backup.format, LEGACY_FULL_BACKUP_FORMAT);
    assert.equal(parsed.backup.schemaVersion, 1);
    assert.equal(parsed.backup.counts.hasAdminPassword, false);
  }

  assert.equal(parseFullBackupPackage(null).ok, false);
  assert.equal(parseFullBackupPackage({ format: 'WRONG' }).ok, false);
  assert.equal(
    parseFullBackupPackage({ format: FULL_BACKUP_FORMAT, payload: { suppliers: [] } }).ok,
    false
  );
});

test('buildSupplierSubSystemPackage strictly isolates supplier prices, includes code/taxRate/products/urgent/archives, and builds multi-sheet Excel', () => {
  const state = makeFixtureState();
  const computed: ComputedOrderItem[] = [
    {
      item: state.orderItems[0],
      order: state.orders[0],
      effectiveQty: 100,
      totalIn: 60,
      totalOut: 0,
      currentStock: 60,
      unfulfilledQty: 40,
      overDeliveryQty: 0,
      overdueDays: 0,
      status: '有尾数',
      lastInDate: '2026-11-01',
      lastOutDate: '',
      movements: state.stockMovements,
      hasAnomaly: false,
    },
  ];

  const supPkg = buildSupplierSubSystemPackage(state, computed, 'sup_1');
  assert.ok(supPkg);
  assert.equal(supPkg.format, SUPPLIER_PACKAGE_FORMAT);
  assert.equal(supPkg.supplier.code, '0099');
  assert.equal(supPkg.supplier.name, '创想');
  assert.equal(supPkg.supplier.fullName, '佛山市创想卫浴有限公司');
  assert.equal(supPkg.supplier.taxRate, 13);
  assert.equal(supPkg.summary.urgentCount, 1);
  assert.equal(supPkg.summary.productMasterCount, 1);
  assert.equal(supPkg.summary.colorQuoteCount, 1); // ONLY 创想's chrome ¥80, NEVER 润德's matte_black ¥85!
  assert.equal(supPkg.summary.poArchiveCount, 1);
  assert.equal(supPkg.summary.reconciliationArchiveCount, 1);

  // Strict supplier price isolation check
  const prod = supPkg.products[0];
  assert.equal(prod.innerLengthCm, 62);
  const chromeQuote = prod.colorQuotes.find((c) => c.colorKey === 'chrome');
  const blackQuote = prod.colorQuotes.find((c) => c.colorKey === 'matte_black');
  assert.equal(chromeQuote?.unitPriceExclTax, 80);
  assert.equal(chromeQuote?.invoiceUnitPrice, 90.4);
  assert.equal(blackQuote?.unitPriceExclTax, undefined); // 润德's ¥85 MUST NOT leak to 创想!

  // Invoice catalog isolation
  assert.equal(supPkg.invoiceCatalog.length, 1);
  assert.equal(supPkg.invoiceCatalog[0].supplierId, 'sup_1');

  // Order item carries urgent priority & supplier-specific price
  assert.equal(supPkg.items[0].urgentPriority, '特急');
  assert.equal(supPkg.items[0].unitPriceExclTax, 80);
  assert.equal(supPkg.items[0].invoiceUnitPrice, 90.4);

  // Multi-sheet Excel export contains all 4 sheets
  const sheets = buildSupplierExcelSheets(supPkg);
  assert.deepEqual(
    sheets.map((s) => s.sheetName),
    ['订单与库存明细', '产品参数与分色报价', '急货清单', '对账与发票汇总']
  );

  const missing = buildSupplierSubSystemPackage(state, computed, 'unknown');
  assert.equal(missing, null);
});
