import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterAndSortPOArchives,
  filterAndSortPackingListArchives,
  filterAndSortReconciliationArchives,
} from './archiveFilters';
import type {
  PackingListArchive,
  PurchaseOrderArchive,
  ReconciliationArchive,
} from '../types';

const samplePOArchives: PurchaseOrderArchive[] = [
  {
    id: 'poa_1',
    orderId: 'ord_1',
    orderNo: 'AQ-PO20261001',
    supplierId: 'sup_1',
    supplierName: '创想',
    projectCode: 'AQ',
    orderDate: '2026-10-01',
    orderMonth: '2026-10',
    plannedDeliveryDate: '2026-12-30',
    itemCount: 5,
    totalQty: 500,
    fileId: 'f1',
    fileName: 'AQ-PO20261001-创想.xlsx',
    fileSize: 20480,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    archivedAt: '2026-10-02T08:00:00Z',
    archivedBy: '管理员',
  },
  {
    id: 'poa_2',
    orderId: 'ord_2',
    orderNo: 'MAC-PO20261105',
    supplierId: 'sup_2',
    supplierName: '润德',
    projectCode: 'MAC',
    orderDate: '2026-11-05',
    orderMonth: '2026-11',
    plannedDeliveryDate: '2027-02-03',
    itemCount: 10,
    totalQty: 1730,
    fileId: 'f2',
    fileName: 'MAC-PO20261105-润德.xlsx',
    fileSize: 31200,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    archivedAt: '2026-11-06T09:00:00Z',
    archivedBy: '管理员',
  },
];

const sampleReconArchives: ReconciliationArchive[] = [
  {
    id: 'rec_1',
    yearMonth: '2026-10',
    title: '2026年10月份入库-澳享退税',
    supplierId: 'sup_2',
    supplierName: '润德',
    supplierFullName: '开平市润德五金有限公司',
    projectCodes: ['AQ', 'MAC'],
    items: [
      {
        modelCode: 'BUCP6611.TR',
        productName: '毛巾架',
        unit: '套',
        qty: 440,
        unitPrice: 30.51,
        amount: 13424.4,
        projectCodes: ['AQ'],
        orderNos: ['AQ-PO1'],
        movementCount: 1,
      },
    ],
    totalQty: 440,
    totalAmount: 13424.4,
    fileId: 'rf_1',
    fileName: '2026年10月份入库-澳享退税-开平市润德五金有限公司.xlsx',
    fileSize: 15000,
    generatedAt: '2026-11-01T01:00:00Z',
    generatedBy: '管理员',
    triggerMode: 'auto_monthly',
  },
  {
    id: 'rec_2',
    yearMonth: '2026-09',
    title: '2026年09月份入库-澳享退税',
    supplierId: 'sup_1',
    supplierName: '创想',
    supplierFullName: '佛山市创想五金厂',
    projectCodes: ['NOR'],
    items: [],
    totalQty: 100,
    totalAmount: 2500,
    fileId: 'rf_2',
    fileName: '2026年09月份入库-澳享退税-佛山市创想五金厂.xlsx',
    fileSize: 12000,
    generatedAt: '2026-10-01T01:00:00Z',
    generatedBy: '管理员',
    triggerMode: 'manual',
  },
];

test('filterAndSortPOArchives defaults to all records and filters by project, month, supplier and sorts', () => {
  const all = filterAndSortPOArchives(
    samplePOArchives,
    { supplierId: 'ALL', projectCode: 'ALL', month: 'ALL', search: '' },
    'orderDate',
    'desc'
  );
  assert.equal(all.length, 2);
  assert.equal(all[0].id, 'poa_2');

  const byProj = filterAndSortPOArchives(
    samplePOArchives,
    { supplierId: 'ALL', projectCode: 'AQ', month: 'ALL', search: '' },
    'orderDate',
    'desc'
  );
  assert.equal(byProj.length, 1);
  assert.equal(byProj[0].orderNo, 'AQ-PO20261001');

  const byMonth = filterAndSortPOArchives(
    samplePOArchives,
    { supplierId: 'ALL', projectCode: 'ALL', month: '2026-11', search: '' },
    'totalQty',
    'asc'
  );
  assert.equal(byMonth.length, 1);
  assert.equal(byMonth[0].id, 'poa_2');

  const bySup = filterAndSortPOArchives(
    samplePOArchives,
    { supplierId: 'sup_1', projectCode: 'ALL', month: 'ALL', search: '' },
    'orderNo',
    'asc'
  );
  assert.equal(bySup.length, 1);
  assert.equal(bySup[0].supplierName, '创想');
});

test('filterAndSortReconciliationArchives filters by supplier, month, project and sorts by amount', () => {
  const all = filterAndSortReconciliationArchives(
    sampleReconArchives,
    { supplierId: 'ALL', projectCode: 'ALL', month: 'ALL', search: '' },
    'totalAmount',
    'desc'
  );
  assert.equal(all.length, 2);
  assert.equal(all[0].id, 'rec_1');

  const byProj = filterAndSortReconciliationArchives(
    sampleReconArchives,
    { supplierId: 'ALL', projectCode: 'NOR', month: 'ALL', search: '' },
    'yearMonth',
    'desc'
  );
  assert.equal(byProj.length, 1);
  assert.equal(byProj[0].supplierName, '创想');

  const bySearch = filterAndSortReconciliationArchives(
    sampleReconArchives,
    { supplierId: 'ALL', projectCode: 'ALL', month: 'ALL', search: '毛巾架' },
    'yearMonth',
    'desc'
  );
  assert.equal(bySearch.length, 1);
  assert.equal(bySearch[0].id, 'rec_1');
});

test('filterAndSortPackingListArchives defaults to ALL and separates system_generated vs imported_old', () => {
  const samplePacking: PackingListArchive[] = [
    {
      id: 'pl_1',
      title: 'AQ装箱单',
      projectCode: 'AQ',
      supplierId: 'sup_1',
      supplierName: '创想',
      supplierFullName: '创想卫浴',
      supplierCode: '0023A',
      loadingDate: '2026-12-20',
      yearMonth: '2026-12',
      items: [],
      totalBoxes: 5,
      totalQty: 120,
      totalVolumeCbm: 0.8,
      totalNetWeight: 32,
      totalGrossWeight: 45,
      fileId: 'pf_1',
      fileName: '创想-AQ装箱单20261220.xlsx',
      fileSize: 12000,
      generatedAt: '2026-12-20T10:00:00Z',
      generatedBy: '管理员',
      source: 'system_generated',
    },
    {
      id: 'pl_2',
      title: 'AQ旧装箱单',
      projectCode: 'AQ',
      supplierId: 'sup_1',
      supplierName: '创想',
      supplierFullName: '创想卫浴',
      supplierCode: '',
      loadingDate: '2026-12-15',
      yearMonth: '2026-12',
      items: [],
      totalBoxes: 16,
      totalQty: 530,
      totalVolumeCbm: 1.01,
      totalNetWeight: 89.2,
      totalGrossWeight: 138.5,
      fileId: 'pf_2',
      fileName: '创想-AQ旧箱单样例_20261215.xlsx',
      fileSize: 15000,
      generatedAt: '2026-12-21T10:00:00Z',
      generatedBy: '管理员',
      source: 'imported_old',
    },
  ];

  const all = filterAndSortPackingListArchives(samplePacking, {
    supplierId: 'ALL',
    projectCode: 'ALL',
    month: 'ALL',
    search: '',
    source: 'ALL',
  });
  assert.equal(all.length, 2);

  const onlyGenerated = filterAndSortPackingListArchives(samplePacking, {
    supplierId: 'ALL',
    projectCode: 'ALL',
    month: 'ALL',
    search: '',
    source: 'system_generated',
  });
  assert.equal(onlyGenerated.length, 1);
  assert.equal(onlyGenerated[0].id, 'pl_1');

  const onlyOld = filterAndSortPackingListArchives(samplePacking, {
    supplierId: 'ALL',
    projectCode: 'ALL',
    month: 'ALL',
    search: '',
    source: 'imported_old',
  });
  assert.equal(onlyOld.length, 1);
  assert.equal(onlyOld[0].id, 'pl_2');
});

