import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToDate,
  calculateOverdueDays,
  computeOrderItem,
  parseOrderFileName,
  validateCancelTailInput,
  validateMovementDeletion,
  validateMovementInput,
} from './orderMath';
import type { OrderItem, PurchaseOrder, StockMovement } from '../types';

function makeOrder(overrides: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    workspaceId: 'main',
    id: 'ord_1',
    supplierId: 'sup_1',
    supplierName: '创想',
    orderNo: 'TSI-PO20260709',
    orderDate: '2026-07-09',
    plannedDeliveryDate: addDaysToDate('2026-07-09', 90), // 2026-10-07
    projectCode: 'TSI',
    note: '',
    importBatchId: '',
    createdBy: 'u1',
    ...overrides,
  };
}

function makeItem(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    workspaceId: 'main',
    id: 'item_1',
    orderId: 'ord_1',
    supplierId: 'sup_1',
    supplierName: '创想',
    orderNo: 'TSI-PO20260709',
    projectCode: 'TSI',
    modelCode: 'BUYG8002.8.TR',
    orderQty: 200,
    cancelledQty: 0,
    status: '全未交',
    note: '',
    importBatchId: '',
    createdBy: 'u1',
    ...overrides,
  };
}

function makeMove(overrides: Partial<StockMovement> = {}): StockMovement {
  return {
    workspaceId: 'main',
    id: 'mv_1',
    orderItemId: 'item_1',
    orderId: 'ord_1',
    supplierId: 'sup_1',
    supplierName: '创想',
    orderNo: 'TSI-PO20260709',
    modelCode: 'BUYG8002.8.TR',
    type: '入仓',
    date: '2026-10-25',
    qty: 100,
    note: '',
    isAnomaly: false,
    anomalyType: '',
    importBatchId: '',
    createdBy: 'u1',
    createdByName: '张三',
    ...overrides,
  };
}

test('用例1: 多次入仓与多次装柜自动累计重算', () => {
  const order = makeOrder();
  const item = makeItem({ orderQty: 200 });
  const moves: StockMovement[] = [];

  // 1. 10月25日入仓 100
  moves.push(makeMove({ id: 'm1', type: '入仓', date: '2026-10-25', qty: 100 }));
  let c = computeOrderItem(item, order, moves, '2026-11-10');
  assert.equal(c.totalIn, 100);
  assert.equal(c.unfulfilledQty, 100);
  assert.equal(c.currentStock, 100);
  assert.equal(c.status, '有尾数');

  // 2. 10月26日装柜 50
  moves.push(makeMove({ id: 'm2', type: '装柜', date: '2026-10-26', qty: 50 }));
  c = computeOrderItem(item, order, moves, '2026-11-10');
  assert.equal(c.totalOut, 50);
  assert.equal(c.currentStock, 50);
  assert.equal(c.unfulfilledQty, 100); // 装柜不减少未交

  // 3. 10月30日入仓 100
  moves.push(makeMove({ id: 'm3', type: '入仓', date: '2026-10-30', qty: 100 }));
  c = computeOrderItem(item, order, moves, '2026-11-10');
  assert.equal(c.totalIn, 200);
  assert.equal(c.unfulfilledQty, 0);
  assert.equal(c.currentStock, 150);
  assert.equal(c.status, '已完结在仓');

  // 4. 11月5日装柜 100
  moves.push(makeMove({ id: 'm4', type: '装柜', date: '2026-11-05', qty: 100 }));
  c = computeOrderItem(item, order, moves, '2026-11-10');
  assert.equal(c.totalOut, 150);
  assert.equal(c.currentStock, 50);
  assert.equal(c.unfulfilledQty, 0);

  // 5. 11月6日装柜 50
  moves.push(makeMove({ id: 'm5', type: '装柜', date: '2026-11-06', qty: 50 }));
  c = computeOrderItem(item, order, moves, '2026-11-10');
  assert.equal(c.totalOut, 200);
  assert.equal(c.currentStock, 0);
  assert.equal(c.unfulfilledQty, 0);
  assert.equal(c.status, '已完结出货');
});

test('用例2: 超送预警与超送数量计算', () => {
  const order = makeOrder();
  const item = makeItem({ orderQty: 50 });
  const computed = computeOrderItem(item, order, [], '2026-11-10');

  const issues = validateMovementInput({
    computed,
    type: '入仓',
    date: '2026-11-10',
    qty: 100,
    existingMovements: [],
    todayStr: '2026-11-10',
  });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].alertType, '超送');
  assert.equal(issues[0].level, 'confirm');
  assert.equal(issues[0].overQty, 50);
  assert.match(issues[0].message, /超送 50 个/);

  const after = computeOrderItem(
    item,
    order,
    [makeMove({ type: '入仓', qty: 100, isAnomaly: true, anomalyType: '超送' })],
    '2026-11-10'
  );
  assert.equal(after.overDeliveryQty, 50);
  assert.equal(after.unfulfilledQty, 0);
  assert.equal(after.currentStock, 100);
  assert.equal(after.hasAnomaly, true);
});

test('用例3: 已完结订单继续收货触发阻止预警', () => {
  const order = makeOrder();
  const item = makeItem({ orderQty: 100 });
  const existing = [
    makeMove({ id: 'm1', type: '入仓', qty: 100 }),
    makeMove({ id: 'm2', type: '装柜', qty: 100 }),
  ];
  const computed = computeOrderItem(item, order, existing, '2026-11-10');
  assert.equal(computed.status, '已完结出货');

  const issues = validateMovementInput({
    computed,
    type: '入仓',
    date: '2026-11-11',
    qty: 20,
    existingMovements: existing,
    todayStr: '2026-11-10',
  });
  assert.equal(issues[0].alertType, '完结后收货');
  assert.equal(issues[0].level, 'admin_override');
  assert.match(issues[0].message, /已经完结/);
});

test('用例4: 取消不满箱尾数与库存保留', () => {
  const order = makeOrder();
  const existing = [
    makeMove({ id: 'm1', type: '入仓', qty: 80 }),
    makeMove({ id: 'm2', type: '装柜', qty: 30 }),
  ];

  // 不能取消大于未交数
  const bad = validateCancelTailInput({ unfulfilledQty: 20, cancelQty: 25 });
  assert.equal(bad.allowed, false);
  assert.match(bad.message || '', /最多只能取消 20 个/);

  const ok = validateCancelTailInput({ unfulfilledQty: 20, cancelQty: 20 });
  assert.equal(ok.allowed, true);

  const cancelledItem = makeItem({ orderQty: 100, cancelledQty: 20 });
  const computed = computeOrderItem(cancelledItem, order, existing, '2026-11-10');
  assert.equal(computed.effectiveQty, 80);
  assert.equal(computed.unfulfilledQty, 0);
  assert.equal(computed.status, '取消尾数');
  assert.equal(computed.currentStock, 50); // 80 - 30 保留可继续装柜
  assert.equal(computed.overdueDays, 0);
});

test('用例5: 文件名识别订单号、供应商与项目', () => {
  const parsed = parseOrderFileName('AQ-PO20261020A -创想.xlsx');
  assert.equal(parsed.recognized, true);
  assert.equal(parsed.orderNo, 'AQ-PO20261020A');
  assert.equal(parsed.supplierName, '创想');
  assert.equal(parsed.projectCode, 'AQ');
});

test('装柜超库存与删除入仓导致负库存必须阻止', () => {
  const order = makeOrder();
  const item = makeItem({ orderQty: 100 });
  const existing = [
    makeMove({ id: 'm1', type: '入仓', qty: 60 }),
    makeMove({ id: 'm2', type: '装柜', qty: 50 }),
  ];
  const computed = computeOrderItem(item, order, existing, '2026-11-10');
  assert.equal(computed.currentStock, 10);

  const overOut = validateMovementInput({
    computed,
    type: '装柜',
    date: '2026-11-11',
    qty: 20,
    existingMovements: existing,
    todayStr: '2026-11-10',
  });
  assert.equal(overOut[0].level, 'block');
  assert.equal(overOut[0].alertType, '装柜超库存');

  const delCheck = validateMovementDeletion({ movement: existing[0], allMovements: existing });
  assert.equal(delCheck.allowed, false);
});

test('逾期天数计算与计划交货日期+90天', () => {
  assert.equal(addDaysToDate('2026-07-09', 90), '2026-10-07');
  assert.equal(calculateOverdueDays('2026-10-07', 50, '2026-10-27'), 20);
  assert.equal(calculateOverdueDays('2026-10-07', 0, '2026-10-27'), 0);
});
