import assert from 'node:assert/strict';
import test from 'node:test';
import type { ComputedOrderItem, StockMovement } from '../types';
import {
  buildInventoryLedgerExportMatrix,
  buildInventoryLedgerTable,
  formatCompactSlashDate,
  formatSlashDate,
} from './inventoryLedger';

function makeMovement(
  partial: Partial<StockMovement> & { id: string; type: '入仓' | '装柜'; date: string; qty: number }
): StockMovement {
  return {
    workspaceId: 'main',
    orderId: 'ord_1',
    orderItemId: 'item_1',
    supplierId: 'sup_1',
    supplierName: '创想',
    orderNo: 'PO-1',
    modelCode: 'M-1',
    note: '',
    importBatchId: '',
    createdBy: 'u1',
    createdByName: '李仓库',
    createdAt: '2026-12-01T00:00:00Z',
    isAnomaly: false,
    anomalyType: '',
    ...partial,
  };
}

function makeComputedItem(
  id: string,
  modelCode: string,
  projectCode: string,
  orderNo: string,
  movements: StockMovement[]
): ComputedOrderItem {
  const totalIn = movements.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
  const totalOut = movements.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
  return {
    item: {
      id,
      workspaceId: 'main',
      orderId: 'ord_1',
      orderNo,
      supplierId: 'sup_1',
      supplierName: '创想',
      projectCode,
      modelCode,
      orderQty: 300,
      cancelledQty: 0,
      note: '',
      importBatchId: '',
      createdBy: 'u1',
      status: '已完结在仓',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    },
    effectiveQty: 300,
    movements,
    totalIn,
    totalOut,
    currentStock: totalIn - totalOut,
    unfulfilledQty: Math.max(0, 300 - totalIn),
    overDeliveryQty: Math.max(0, totalIn - 300),
    overdueDays: 0,
    lastInDate: '',
    lastOutDate: '',
    hasAnomaly: false,
    status: '已完结在仓',
  };
}

test('formatSlashDate and formatCompactSlashDate format dates cleanly', () => {
  assert.equal(formatSlashDate('2026-10-07'), '2026/10/7');
  assert.equal(formatCompactSlashDate('2026-10-07', false), '10/7');
  assert.equal(formatCompactSlashDate('2026-01-05', true), '26/1/5');
});

test('buildInventoryLedgerTable merges sample shipments into outbound slots and removes separate sample column', () => {
  const itemA = makeComputedItem('i1', 'HD-LOCK-09C', 'MHW', 'CTN-PO20260815', [
    makeMovement({ id: 'm1', type: '入仓', date: '2026-12-01', qty: 180, note: '库存表导入入仓 · 外箱 9 箱 · 箱容 20', createdAt: '1' }),
    makeMovement({ id: 'm2', type: '入仓', date: '2026-12-19', qty: 120, note: '库存表导入入仓 · 外箱 6 箱 · 箱容 20', createdAt: '2' }),
    makeMovement({ id: 'm3', type: '装柜', date: '2026-12-20', qty: 100, note: '库存表导入装柜', createdAt: '3' }),
    makeMovement({ id: 'm4', type: '装柜', date: '2026-12-21', qty: 50, note: '库存表导入装柜', createdAt: '4' }),
    makeMovement({ id: 'm5', type: '装柜', date: '2026-12-22', qty: 10, note: '库存表导入 · 抽样装柜', createdAt: '5' }),
  ]);
  const itemB = makeComputedItem('i2', 'BUYG6602.TR', 'AQ', 'AQ-PO20251225A', [
    makeMovement({ id: 'm6', type: '入仓', date: '2026-10-07', qty: 20, note: '首批到货', createdAt: '1' }),
    makeMovement({ id: 'm7', type: '装柜', date: '2026-10-12', qty: 20, note: '发走', createdAt: '2' }),
  ]);

  const table = buildInventoryLedgerTable([itemA, itemB]);

  assert.equal(table.inboundSlots, 2);
  assert.equal(table.outboundSlots, 3);

  assert.equal(table.rows[0].packCapacity, '20');
  assert.equal(table.rows[0].inbounds[0].dateDisplay, '2026/12/1');
  assert.equal(table.rows[0].inbounds[0].dateShort, '12/1');
  assert.equal(table.rows[0].inbounds[0].boxCount, '9');
  assert.equal(table.rows[0].outbounds.length, 3);
  assert.equal(table.rows[0].outbounds[2].qty, 10);
  assert.equal(table.rows[0].outbounds[2].isSample, true);
  assert.equal(table.rows[0].balanceQty, 140);
  assert.equal(table.rows[0].balanceBoxes, '7');

  assert.equal(table.rows[1].balanceQty, 0);
  assert.equal(table.rows[1].balanceBoxes, '');

  assert.equal(table.totals.totalInboundQty, 320);
  assert.equal(table.totals.balanceQty, 140);
  assert.equal(table.totals.balanceBoxes, 7);
  assert.deepEqual(table.totals.inboundSlotQtys, [200, 120]);
  assert.deepEqual(table.totals.outboundSlotQtys, [120, 50, 10]);
});

test('buildInventoryLedgerExportMatrix omits sample shipment header group while keeping balances exact', () => {
  const item = makeComputedItem('i1', 'AC6302B', 'MAC', 'MAC-PO2026062401', [
    makeMovement({ id: 'm1', type: '入仓', date: '2026-10-07', qty: 120, note: '库存表导入入仓 · 外箱 6 箱 · 箱容 20' }),
    makeMovement({ id: 'm2', type: '装柜', date: '2026-10-12', qty: 60, note: '库存表导入装柜' }),
    makeMovement({ id: 'm3', type: '装柜', date: '2026-12-17', qty: 10, note: '库存表导入 · 抽样装柜' }),
  ]);
  const table = buildInventoryLedgerTable([item], { minInboundSlots: 2, minOutboundSlots: 2 });
  const { aoa } = buildInventoryLedgerExportMatrix(table);

  assert.equal(aoa.length, 4); // 2 headers + 1 data row + 1 total row
  assert.ok(!aoa[0].includes('抽样装柜'));
  assert.ok(!aoa[1].includes('外箱'));
  assert.equal(aoa[0][1], '供应商');
  assert.equal(aoa[2][1], '创想');
  assert.equal(aoa[0][6], '入库数量');
  assert.equal(aoa[0][10], '装柜数量');
  assert.equal(aoa[0][14], '结余数量');
  assert.equal(aoa[2][15], 50); // 120 - 60 - 10
  assert.equal(aoa[3][aoa[3].length - 1], 50);
});

test('buildInventoryLedgerTable merges same-day movements into one consolidated slot', () => {
  const item = makeComputedItem('i1', 'BU6611.TR', 'MAC', 'MAC-202611062', [
    makeMovement({ id: 'm1', type: '入仓', date: '2026-12-01', qty: 60, createdAt: '1' }),
    makeMovement({ id: 'm2', type: '入仓', date: '2026-12-15', qty: 180, createdAt: '2' }),
    makeMovement({ id: 'm3', type: '装柜', date: '2026-12-17', qty: 60, createdAt: '3' }),
    makeMovement({ id: 'm4', type: '装柜', date: '2026-12-17', qty: 60, createdAt: '4' }),
  ]);

  const table = buildInventoryLedgerTable([item]);
  assert.equal(table.rows[0].outbounds.length, 1);
  assert.equal(table.rows[0].outbounds[0].dateDisplay, '2026/12/17');
  assert.equal(table.rows[0].outbounds[0].qty, 120);
  assert.equal(table.rows[0].balanceQty, 120);
});

