import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFullBackupPackage,
  buildSupplierSubSystemPackage,
  FULL_BACKUP_FORMAT,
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
        name: '创想',
        contact: '陈经理',
        phone: '13800001111',
        note: '',
        active: true,
        createdBy: 'admin',
      },
      {
        workspaceId: 'main',
        id: 'sup_2',
        name: '宏达',
        contact: '林主管',
        phone: '13900002222',
        note: '',
        active: true,
        createdBy: 'admin',
      },
    ],
    projects: [
      { workspaceId: 'main', id: 'p1', code: 'TSI', name: 'TSI', note: '', createdBy: 'admin' },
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
        modelCode: 'M-100',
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
        modelCode: 'M-100',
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
    operationLogs: [],
    pendingImports: [],
    versionSnapshots: [],
    version: 3,
    lastUpdatedAt: '2026-12-21T10:00:00.000Z',
    adminPassword: null,
  };
}

test('full backup package exports and validates cleanly', () => {
  const state = makeFixtureState();
  const pkg = buildFullBackupPackage(state, '2026-12-21T10:00:00.000Z');
  assert.equal(pkg.format, FULL_BACKUP_FORMAT);
  assert.equal(pkg.version, 3);
  assert.equal(pkg.counts.suppliers, 2);
  assert.equal(pkg.counts.orders, 1);

  const parsed = parseFullBackupPackage(JSON.parse(JSON.stringify(pkg)));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.backup.payload.stockMovements.length, 1);
  }
});

test('parseFullBackupPackage rejects invalid format or missing arrays', () => {
  assert.equal(parseFullBackupPackage(null).ok, false);
  assert.equal(parseFullBackupPackage({ format: 'WRONG' }).ok, false);
  assert.equal(
    parseFullBackupPackage({ format: FULL_BACKUP_FORMAT, payload: { suppliers: [] } }).ok,
    false
  );
});

test('buildSupplierSubSystemPackage scopes data strictly to selected supplier with summary', () => {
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
  assert.equal(supPkg.supplier.name, '创想');
  assert.equal(supPkg.summary.totalOrderQty, 100);
  assert.equal(supPkg.summary.totalIn, 60);
  assert.equal(supPkg.summary.totalStock, 60);
  assert.equal(supPkg.summary.totalUnfulfilled, 40);
  assert.equal(supPkg.items[0].movements.length, 1);

  const missing = buildSupplierSubSystemPackage(state, computed, 'unknown');
  assert.equal(missing, null);
});
