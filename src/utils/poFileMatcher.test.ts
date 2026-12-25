import test from 'node:test';
import assert from 'node:assert/strict';
import type { OrderItem, PurchaseOrder } from '../types';
import {
  verifyPOOriginalFileAgainstOrders,
  verifyPOOriginalFileForSpecificOrder,
} from './poFileMatcher';

const sampleOrders: PurchaseOrder[] = [
  {
    workspaceId: 'main',
    id: 'ord-mac',
    orderNo: 'MAC-20261106',
    supplierId: 'sup-1',
    supplierName: '润德',
    projectCode: 'MAC',
    orderDate: '2026-11-06',
    plannedDeliveryDate: '2027-02-04',
    note: '',
    importBatchId: '',
    createdBy: 'admin',
  },
  {
    workspaceId: 'main',
    id: 'ord-aq',
    orderNo: 'AQ-PO20260613A',
    supplierId: 'sup-2',
    supplierName: '创想',
    projectCode: 'AQ',
    orderDate: '2026-06-13',
    plannedDeliveryDate: '2026-09-11',
    note: '',
    importBatchId: '',
    createdBy: 'admin',
  },
];

const sampleOrderItems: OrderItem[] = [
  {
    workspaceId: 'main',
    id: 'oi-1',
    orderId: 'ord-mac',
    orderNo: 'MAC-20261106',
    supplierId: 'sup-1',
    supplierName: '润德',
    projectCode: 'MAC',
    modelCode: 'AC6302',
    orderQty: 50,
    cancelledQty: 0,
    status: '全未交',
    note: '',
    importBatchId: '',
    createdBy: 'admin',
  },
  {
    workspaceId: 'main',
    id: 'oi-2',
    orderId: 'ord-aq',
    orderNo: 'AQ-PO20260613A',
    supplierId: 'sup-2',
    supplierName: '创想',
    projectCode: 'AQ',
    modelCode: 'BUYG6507.TR',
    orderQty: 150,
    cancelledQty: 0,
    status: '全未交',
    note: '',
    importBatchId: '',
    createdBy: 'admin',
  },
  {
    workspaceId: 'main',
    id: 'oi-3',
    orderId: 'ord-aq',
    orderNo: 'AQ-PO20260613A',
    supplierId: 'sup-2',
    supplierName: '创想',
    projectCode: 'AQ',
    modelCode: 'BU0108.SA',
    orderQty: 60,
    cancelledQty: 0,
    status: '全未交',
    note: '',
    importBatchId: '',
    createdBy: 'admin',
  },
];

test('verifyPOOriginalFileAgainstOrders auto-matches aligned PO file and aggregates duplicate SKU rows', () => {
  const matrix = [
    ['采购订单'],
    ['采购单号：', 'AQ-PO20260613A', '供应商：', '创想'],
    ['SKU', '数量', '备注'],
    ['BUYG6507.TR', 100, ''],
    ['BUYG6507.TR', 50, '分批行合并校验'],
    ['BU0108.SA', 60, ''],
  ];

  const res = verifyPOOriginalFileAgainstOrders(
    'AQ-PO20260613A -创想.xlsx',
    matrix,
    sampleOrders,
    sampleOrderItems
  );

  assert.equal(res.status, 'matched');
  assert.equal(res.matchedOrderId, 'ord-aq');
  assert.equal(res.matchedOrderNo, 'AQ-PO20260613A');
  assert.equal(res.diffs.length, 0);
});

test('verifyPOOriginalFileAgainstOrders blocks unknown orderNo, model mismatch, and quantity mismatch', () => {
  // 1. Unknown order number
  const unknownMatrix = [
    ['订单号', '型号', '数量'],
    ['UNKNOWN-PO-999', 'AC6302', 50],
  ];
  const r1 = verifyPOOriginalFileAgainstOrders(
    'UNKNOWN-PO-999.xlsx',
    unknownMatrix,
    sampleOrders,
    sampleOrderItems
  );
  assert.equal(r1.status, 'unmatched_order');

  // 2. Quantity mismatch & missing/extra model
  const mismatchMatrix = [
    ['SKU', '数量'],
    ['BUYG6507.TR', 120], // system is 150
    ['EXTRA-MODEL', 30], // extra model, and missing BU0108.SA
  ];
  const r2 = verifyPOOriginalFileAgainstOrders(
    'AQ-PO20260613A -创想.xlsx',
    mismatchMatrix,
    sampleOrders,
    sampleOrderItems
  );
  assert.equal(r2.status, 'mismatch');
  assert.equal(r2.diffs.length, 3);
  assert.ok(r2.diffs.some((d) => d.type === 'qty_mismatch' && d.modelCode === 'BUYG6507.TR'));
  assert.ok(r2.diffs.some((d) => d.type === 'missing_in_file' && d.modelCode === 'BU0108.SA'));
  assert.ok(r2.diffs.some((d) => d.type === 'extra_in_file' && d.modelCode === 'EXTRA-MODEL'));
});

test('verifyPOOriginalFileForSpecificOrder rejects wrong PO uploaded onto another order (screenshot bug)', () => {
  const wrongMatrix = [
    ['SKU', '数量'],
    ['BUYG6507.TR', 150],
    ['BU0108.SA', 60],
  ];
  // Attempting to upload AQ-PO20260613A onto MAC-20261106 must be blocked!
  const res = verifyPOOriginalFileForSpecificOrder(
    'AQ-PO20260613A -创想.xlsx',
    wrongMatrix,
    sampleOrders[0],
    sampleOrderItems.filter((i) => i.orderId === 'ord-mac')
  );
  assert.equal(res.status, 'unmatched_order');
  assert.ok(res.summaryMessage.includes('MAC-20261106'));
});
