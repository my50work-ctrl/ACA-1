import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  buildPackingListExcelBuffer,
  buildProjectPackingListDrafts,
  computeBoxMultipleQty,
  formatCartonRange,
} from './packingListBuilder';
import { EMPTY_PRODUCT_SPECS } from './productCatalog';
import type { ComputedOrderItem, ProductMaster, ProductSkuEntry, Supplier } from '../types';

test('formatCartonRange and computeBoxMultipleQty follow exact user rules', () => {
  assert.equal(formatCartonRange('AQ', '0023A', 1, 2).label, 'AQ-0023A-01-02');
  assert.equal(formatCartonRange('AQ', '0023A', 1, 3).label, 'AQ-0023A-01-03');
  assert.equal(formatCartonRange('AQ', '0023A', 11, 1).label, 'AQ-0023A-11');

  assert.deepEqual(computeBoxMultipleQty(1, 50, 200), { qty: 50, capped: false });
  assert.deepEqual(computeBoxMultipleQty(2, 50, 200), { qty: 100, capped: false });
  assert.deepEqual(computeBoxMultipleQty(5, 50, 180), { qty: 180, capped: true });
});

test('buildProjectPackingListDrafts splits multi-project selections into separate packing lists and exports styled Excel', async () => {
  const suppliers: Supplier[] = [
    {
      workspaceId: 'main',
      id: 'sup_cx',
      code: '0023A',
      name: '创想',
      fullName: '创想卫浴',
      contact: '',
      phone: '',
      note: '',
      active: true,
      createdBy: 'admin',
    },
  ];

  const master: ProductMaster = {
    ...EMPTY_PRODUCT_SPECS,
    id: 'pm_ac6302',
    masterCode: 'AC6302',
    material: '304',
    productName: '衣钩',
    invoiceUnit: '套',
    packQty: 50,
    netWeightPerBox: 3,
    grossWeightPerBox: 5.4,
    outerLengthCm: 42,
    outerWidthCm: 32,
    outerHeightCm: 19,
    innerLengthMm: 8,
    innerWidthMm: 6,
    innerHeightMm: 8.5,
    packagingNote: '拉丝金/标准包装',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };

  const skus: ProductSkuEntry[] = [
    {
      id: 'sku_mhw',
      masterId: 'pm_ac6302',
      projectCode: 'MHW',
      modelCode: 'AC6302',
      source: 'order_auto',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'sku_mac',
      masterId: 'pm_ac6302',
      projectCode: 'MAC',
      modelCode: 'AC6302',
      source: 'order_auto',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ];

  const makeComputed = (id: string, orderNo: string, projectCode: string): ComputedOrderItem => ({
    item: {
      workspaceId: 'main',
      id,
      orderId: `ord_${id}`,
      supplierId: 'sup_cx',
      supplierName: '创想',
      orderNo,
      projectCode,
      modelCode: 'AC6302',
      orderQty: 200,
      cancelledQty: 0,
      status: '全未交',
      note: '',
      importBatchId: '',
      createdBy: 'admin',
    },
    effectiveQty: 200,
    totalIn: 0,
    totalOut: 0,
    currentStock: 0,
    unfulfilledQty: 200,
    overDeliveryQty: 0,
    overdueDays: 0,
    status: '全未交',
    lastInDate: '',
    lastOutDate: '',
    movements: [],
    hasAnomaly: false,
  });

  const computedItems = [
    makeComputed('itm_mhw', 'CTN-20251224', 'MHW'),
    makeComputed('itm_mac', 'MAC-PO20260924', 'MAC'),
  ];

  const drafts = buildProjectPackingListDrafts({
    selections: [
      { orderItemId: 'itm_mhw', shipQty: 150 }, // 3 boxes -> MHW-0023A-01-03
      { orderItemId: 'itm_mac', shipQty: 100 }, // 2 boxes -> MAC-0023A-01-02
    ],
    computedItems,
    suppliers,
    productSkus: skus,
    productMasters: [master],
    loadingDate: '2026-12-15',
  });

  assert.equal(drafts.length, 2);
  const macDoc = drafts.find((d) => d.projectCode === 'MAC')!;
  const mhwDoc = drafts.find((d) => d.projectCode === 'MHW')!;

  assert.equal(macDoc.title, 'MAC装箱单');
  assert.equal(macDoc.items[0].cartonNoLabel, 'MAC-0023A-01-02');
  assert.equal(macDoc.totalBoxes, 2);

  assert.equal(mhwDoc.title, 'MHW装箱单');
  assert.equal(mhwDoc.items[0].cartonNoLabel, 'MHW-0023A-01-03');
  assert.equal(mhwDoc.totalBoxes, 3);
  assert.equal(mhwDoc.totalVolumeCbm, 0.08); // 42*32*19/1e6 * 3 = 0.0766 -> 0.08
  assert.equal(mhwDoc.totalNetWeight, 9);
  assert.equal(mhwDoc.totalGrossWeight, 16.2);

  // Verify real ExcelJS output workbook
  const buf = await buildPackingListExcelBuffer(mhwDoc);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  assert.equal(ws.getCell('A1').value, 'MHW装箱单');
  assert.equal(ws.getCell('A2').value, '供应商：创想卫浴');
  assert.equal(ws.getCell('O3').value, '对应PO单号');
  assert.equal(ws.getCell('D5').value, 'MHW-0023A-01-03');
  assert.equal(ws.getCell('E7').value && typeof ws.getCell('E7').value === 'object', true);
});

test('buildProjectPackingListDrafts caps shipQty by unfulfilledQty (未入仓欠数) instead of orderQty', () => {
  const suppliers: Supplier[] = [
    {
      workspaceId: 'main',
      id: 'sup_cx',
      code: '0023A',
      name: '创想',
      fullName: '创想卫浴',
      contact: '',
      phone: '',
      note: '',
      active: true,
      createdBy: 'admin',
    },
  ];

  const partialItem: ComputedOrderItem = {
    item: {
      workspaceId: 'main',
      id: 'itm_partial',
      orderId: 'ord_partial',
      supplierId: 'sup_cx',
      supplierName: '创想',
      orderNo: 'TSI-PO20251014',
      projectCode: 'TSI',
      modelCode: 'GM6501.TR',
      orderQty: 100,
      cancelledQty: 0,
      status: '有尾数',
      note: '',
      importBatchId: '',
      createdBy: 'admin',
    },
    effectiveQty: 100,
    totalIn: 60,
    totalOut: 20,
    currentStock: 40,
    unfulfilledQty: 40, // Only 40 left unfulfilled even though orderQty is 100
    overDeliveryQty: 0,
    overdueDays: 0,
    status: '有尾数',
    lastInDate: '2026-12-10',
    lastOutDate: '2026-12-12',
    movements: [],
    hasAnomaly: false,
  };

  const fulfilledItem: ComputedOrderItem = {
    ...partialItem,
    item: { ...partialItem.item, id: 'itm_done', orderNo: 'TSI-PO20250901', status: '已完结在仓' },
    totalIn: 100,
    unfulfilledQty: 0,
    status: '已完结在仓',
  };

  const drafts = buildProjectPackingListDrafts({
    selections: [
      { orderItemId: 'itm_partial', shipQty: 80, packQtyOverride: 40 },
      { orderItemId: 'itm_done', shipQty: 40, packQtyOverride: 40 },
    ],
    computedItems: [partialItem, fulfilledItem],
    suppliers,
    productSkus: [],
    productMasters: [],
    loadingDate: '2026-12-24',
  });

  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].items.length, 1);
  assert.equal(drafts[0].items[0].shipQty, 40); // Capped at unfulfilledQty=40, NOT orderQty=100!
  assert.equal(drafts[0].totalQty, 40);
});

