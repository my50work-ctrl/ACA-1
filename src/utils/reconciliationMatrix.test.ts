import assert from 'node:assert/strict';
import test from 'node:test';
import type { ComputedOrderItem, StockMovement } from '../types';
import { computeOrderItem } from './orderMath';
import {
  aggregateMovementsByDate,
  buildAuditTimeline,
  buildDateActivitySummary,
  buildReconciliationDateColumns,
  buildReconciliationExportRows,
  computeGanttSegments,
  filterAndScopeMatrixItems,
  formatPeriodFilterLabel,
  formatShortMonthDay,
  matchesPeriodFilter,
  sortMatrixItemsByDateGroup,
} from './reconciliationMatrix';

function makeMove(overrides: Partial<StockMovement>): StockMovement {
  return {
    workspaceId: 'main',
    id: overrides.id || 'mv_1',
    orderItemId: 'itm_1',
    orderId: 'ord_1',
    supplierId: 'sup_1',
    supplierName: '创想',
    orderNo: 'TSI-PO20260709',
    modelCode: 'BUYG8002.8.TR',
    type: overrides.type || '入仓',
    date: overrides.date || '2026-07-15',
    qty: overrides.qty ?? 100,
    note: overrides.note || '',
    isAnomaly: false,
    anomalyType: '',
    importBatchId: '',
    createdBy: 'u1',
    createdByName: '张三',
  };
}

function makeSampleComputed(): ComputedOrderItem {
  const moves: StockMovement[] = [
    makeMove({ id: 'm1', type: '入仓', date: '2026-07-15', qty: 100 }),
    makeMove({ id: 'm2', type: '入仓', date: '2026-07-15', qty: 20 }), // same-day second delivery
    makeMove({ id: 'm3', type: '装柜', date: '2026-08-01', qty: 80 }),
    makeMove({ id: 'm4', type: '入仓', date: '2026-08-20', qty: 160 }),
    makeMove({ id: 'm5', type: '装柜', date: '2026-09-05', qty: 100 }),
  ];
  return computeOrderItem(
    {
      workspaceId: 'main',
      id: 'itm_1',
      orderId: 'ord_1',
      supplierId: 'sup_1',
      supplierName: '创想',
      orderNo: 'TSI-PO20260709',
      projectCode: 'TSI',
      modelCode: 'BUYG8002.8.TR',
      orderQty: 300,
      cancelledQty: 0,
      status: '有尾数',
      note: '箱容：20',
      importBatchId: '',
      createdBy: 'u1',
    },
    {
      workspaceId: 'main',
      id: 'ord_1',
      supplierId: 'sup_1',
      supplierName: '创想',
      orderNo: 'TSI-PO20260709',
      orderDate: '2026-07-09',
      plannedDeliveryDate: '2026-10-07',
      projectCode: 'TSI',
      note: '',
      importBatchId: '',
      createdBy: 'u1',
    },
    moves,
    '2026-10-20'
  );
}

test('formatShortMonthDay formats compact numeric and Chinese labels', () => {
  assert.equal(formatShortMonthDay('2026-07-15'), '07-15');
  assert.equal(formatShortMonthDay('2026-07-05', true), '7月5日');
});

test('buildReconciliationDateColumns extracts unique active dates and filters by month', () => {
  const sample = makeSampleComputed();
  const all = buildReconciliationDateColumns([sample], 'ALL');
  assert.deepEqual(all.availableMonths, ['2026-09', '2026-08', '2026-07']);
  assert.deepEqual(all.inDates, ['2026-07-15', '2026-08-20']);
  assert.deepEqual(all.outDates, ['2026-08-01', '2026-09-05']);

  const augOnly = buildReconciliationDateColumns([sample], '2026-08');
  assert.deepEqual(augOnly.inDates, ['2026-08-20']);
  assert.deepEqual(augOnly.outDates, ['2026-08-01']);
});

test('aggregateMovementsByDate sums same-day deliveries properly', () => {
  const sample = makeSampleComputed();
  const agg = aggregateMovementsByDate(sample.movements);
  assert.equal(agg.inByDate['2026-07-15'], 120);
  assert.equal(agg.inByDate['2026-08-20'], 160);
  assert.equal(agg.outByDate['2026-08-01'], 80);
  assert.equal(agg.outByDate['2026-09-05'], 100);
  assert.equal(agg.inList.length, 3);
  assert.equal(agg.outList.length, 2);
});

test('computeGanttSegments calculates shipped, in-stock, and unfulfilled shares accurately', () => {
  const sample = makeSampleComputed();
  // orderQty=300, totalIn=280, totalOut=180 -> stock=100, unfulfilled=20
  const seg = computeGanttSegments(sample);
  assert.equal(seg.shippedPct, 60);
  assert.equal(seg.inStockPct, 33.3);
  assert.equal(seg.unfulfilledPct, 6.7);
  assert.equal(seg.overPct, 0);
});

test('buildAuditTimeline tracks cumulative in, out, stock, and remaining unfulfilled balance', () => {
  const sample = makeSampleComputed();
  const rows = buildAuditTimeline(sample);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].runningIn, 100);
  assert.equal(rows[0].runningStock, 100);
  assert.equal(rows[0].runningUnfulfilled, 200);
  assert.equal(rows[1].runningIn, 120);
  assert.equal(rows[2].runningOut, 80);
  assert.equal(rows[2].runningStock, 40);
  assert.equal(rows[2].runningUnfulfilled, 180); // 装柜不减欠数
  assert.equal(rows[4].runningOut, 180);
  assert.equal(rows[4].runningStock, 100);
  assert.equal(rows[4].runningUnfulfilled, 20);
});

test('buildReconciliationExportRows outputs dynamic date columns and totals', () => {
  const sample = makeSampleComputed();
  const rows = buildReconciliationExportRows([sample], 'ALL');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['采购总数'], 300);
  assert.equal(rows[0]['入仓_2026-07-15'], 120);
  assert.equal(rows[0]['装柜_2026-08-01'], 80);
  assert.equal(rows[0]['入仓总数'], 280);
  assert.equal(rows[0]['装柜总数'], 180);
  assert.equal(rows[0]['在仓数'], 100);
  assert.equal(rows[0]['最新欠数'], 20);
});

test('sortMatrixItemsByDateGroup clusters items chronologically by outbound/inbound dates and pinDate', () => {
  const build = (id: string, model: string, moves: StockMovement[]) =>
    computeOrderItem(
      {
        workspaceId: 'main',
        id,
        orderId: 'ord_1',
        supplierId: 'sup_1',
        supplierName: '创想',
        orderNo: 'PO-1',
        projectCode: 'TSI',
        modelCode: model,
        orderQty: 100,
        cancelledQty: 0,
        status: '有尾数',
        note: '',
        importBatchId: '',
        createdBy: 'u1',
      },
      {
        workspaceId: 'main',
        id: 'ord_1',
        supplierId: 'sup_1',
        supplierName: '创想',
        orderNo: 'PO-1',
        orderDate: '2026-11-01',
        plannedDeliveryDate: '2027-01-30',
        projectCode: 'TSI',
        note: '',
        importBatchId: '',
        createdBy: 'u1',
      },
      moves.map((mv) => ({ ...mv, orderItemId: id })),
      '2026-12-20'
    );

  const a = build('a', 'M-DEC5', [
    makeMove({ id: 'a1', type: '入仓', date: '2026-12-01', qty: 100 }),
    makeMove({ id: 'a2', type: '装柜', date: '2026-12-05', qty: 60 }),
  ]);
  const b = build('b', 'M-DEC4-1', [
    makeMove({ id: 'b1', type: '入仓', date: '2026-12-03', qty: 100 }),
    makeMove({ id: 'b2', type: '装柜', date: '2026-12-04', qty: 50 }),
  ]);
  const c = build('c', 'M-DEC4-2', [
    makeMove({ id: 'c1', type: '入仓', date: '2026-12-02', qty: 100 }),
    makeMove({ id: 'c2', type: '装柜', date: '2026-12-04', qty: 80 }),
  ]);
  const d = build('d', 'M-NO-MOVE', []);

  // By outbound: 12/4 items clustered at top (tie-broken by inbound 12/2 before 12/3), then 12/5, then no-move
  const byOut = sortMatrixItemsByDateGroup([d, a, b, c], { mode: 'out' });
  assert.deepEqual(byOut.map((x) => x.item.modelCode), ['M-DEC4-2', 'M-DEC4-1', 'M-DEC5', 'M-NO-MOVE']);

  // By inbound: 12/1 -> 12/2 -> 12/3 -> no-move
  const byIn = sortMatrixItemsByDateGroup([d, b, c, a], { mode: 'in' });
  assert.deepEqual(byIn.map((x) => x.item.modelCode), ['M-DEC5', 'M-DEC4-2', 'M-DEC4-1', 'M-NO-MOVE']);

  // Pin 2026-12-05 outbound to top
  const pinned = sortMatrixItemsByDateGroup([b, c, d, a], {
    mode: 'out',
    pinDate: { type: 'out', date: '2026-12-05' },
  });
  assert.equal(pinned[0].item.modelCode, 'M-DEC5');
});

test('independent outbound/inbound month filters keep matching rows, preserve unfiltered pane dates, and scope totals', () => {
  const build = (id: string, model: string, moves: StockMovement[]) =>
    computeOrderItem(
      {
        workspaceId: 'main',
        id,
        orderId: 'ord_1',
        supplierId: 'sup_1',
        supplierName: '创想',
        orderNo: 'PO-MULTI',
        projectCode: 'AQ',
        modelCode: model,
        orderQty: 200,
        cancelledQty: 0,
        status: '有尾数',
        note: '',
        importBatchId: '',
        createdBy: 'u1',
      },
      {
        workspaceId: 'main',
        id: 'ord_1',
        supplierId: 'sup_1',
        supplierName: '创想',
        orderNo: 'PO-MULTI',
        orderDate: '2026-03-01',
        plannedDeliveryDate: '2026-06-01',
        projectCode: 'AQ',
        note: '',
        importBatchId: '',
        createdBy: 'u1',
      },
      moves.map((mv) => ({ ...mv, orderItemId: id })),
      '2026-06-15'
    );

  // Item 1: inbound in March & May, outbound in April & May
  const item1 = build('i1', 'M-APR-OUT', [
    makeMove({ id: 'm1', type: '入仓', date: '2026-03-10', qty: 60 }),
    makeMove({ id: 'm2', type: '入仓', date: '2026-05-02', qty: 100 }),
    makeMove({ id: 'm3', type: '装柜', date: '2026-04-12', qty: 50 }),
    makeMove({ id: 'm4', type: '装柜', date: '2026-05-18', qty: 70 }),
  ]);
  // Item 2: inbound in April, outbound ONLY in May
  const item2 = build('i2', 'M-MAY-OUT', [
    makeMove({ id: 'm5', type: '入仓', date: '2026-04-05', qty: 80 }),
    makeMove({ id: 'm6', type: '装柜', date: '2026-05-20', qty: 80 }),
  ]);

  // Available months separated by type
  const allCols = buildReconciliationDateColumns([item1, item2]);
  assert.deepEqual(allCols.outAvailableMonths, ['2026-05', '2026-04']);
  assert.deepEqual(allCols.inAvailableMonths, ['2026-05', '2026-04', '2026-03']);

  // Select ONLY outbound = April, inbound = ALL
  const scopedAprOut = filterAndScopeMatrixItems([item1, item2], {
    outMonthFilter: '2026-04',
    inMonthFilter: 'ALL',
  });
  assert.equal(scopedAprOut.length, 1);
  assert.equal(scopedAprOut[0].item.item.modelCode, 'M-APR-OUT');
  assert.equal(scopedAprOut[0].scopedTotalOut, 50); // ONLY April outbound
  assert.equal(scopedAprOut[0].scopedTotalIn, 160); // ALL inbound months (60 + 100)

  const colsAprOut = buildReconciliationDateColumns(
    scopedAprOut.map((s) => s.item),
    { outMonthFilter: '2026-04', inMonthFilter: 'ALL' }
  );
  assert.deepEqual(colsAprOut.outDates, ['2026-04-12']);
  assert.deepEqual(colsAprOut.inDates, ['2026-03-10', '2026-05-02']); // all inbound months shown

  // Export uses scoped totals and date columns
  const exported = buildReconciliationExportRows([item1, item2], {
    outMonthFilter: '2026-04',
    inMonthFilter: 'ALL',
  });
  assert.equal(exported.length, 1);
  assert.equal(exported[0]['装柜总数'], 50);
  assert.equal(exported[0]['入仓总数'], 160);
  assert.equal(exported[0]['装柜_2026-04-12'], 50);
  assert.equal(exported[0]['入仓_2026-03-10'], 60);
  assert.equal(exported[0]['入仓_2026-05-02'], 100);
  assert.equal(exported[0]['装柜_2026-05-18'], undefined);

  // AND condition: outbound = April AND inbound = May -> matches item1 with scoped totals 50 / 100
  const both = filterAndScopeMatrixItems([item1, item2], {
    outMonthFilter: '2026-04',
    inMonthFilter: '2026-05',
  });
  assert.equal(both.length, 1);
  assert.equal(both[0].scopedTotalOut, 50);
  assert.equal(both[0].scopedTotalIn, 100);

  // AND condition with no overlap: outbound = April AND inbound = April -> empty
  const none = filterAndScopeMatrixItems([item1, item2], {
    outMonthFilter: '2026-04',
    inMonthFilter: '2026-04',
  });
  assert.equal(none.length, 0);
});

test('exact-day YYYY-MM-DD filter and buildDateActivitySummary support day-level cross-pane inspection', () => {
  const build = (id: string, model: string, moves: StockMovement[]) =>
    computeOrderItem(
      {
        workspaceId: 'main',
        id,
        orderId: 'ord_day',
        supplierId: 'sup_1',
        supplierName: '创想',
        orderNo: 'PO-DAY',
        projectCode: 'MAC',
        modelCode: model,
        orderQty: 100,
        cancelledQty: 0,
        status: '有尾数',
        note: '',
        importBatchId: '',
        createdBy: 'u1',
      },
      {
        workspaceId: 'main',
        id: 'ord_day',
        supplierId: 'sup_1',
        supplierName: '创想',
        orderNo: 'PO-DAY',
        orderDate: '2026-07-01',
        plannedDeliveryDate: '2026-09-01',
        projectCode: 'MAC',
        note: '',
        importBatchId: '',
        createdBy: 'u1',
      },
      moves.map((mv) => ({ ...mv, orderItemId: id })),
      '2026-09-10'
    );

  const a = build('a', 'M-1', [
    makeMove({ id: 'a1', type: '入仓', date: '2026-07-12', qty: 40 }),
    makeMove({ id: 'a2', type: '入仓', date: '2026-08-03', qty: 60 }),
    makeMove({ id: 'a3', type: '装柜', date: '2026-08-18', qty: 50 }),
  ]);
  const b = build('b', 'M-2', [
    makeMove({ id: 'b1', type: '入仓', date: '2026-07-12', qty: 30 }),
    makeMove({ id: 'b2', type: '装柜', date: '2026-09-02', qty: 30 }),
  ]);

  assert.equal(matchesPeriodFilter('2026-08-18', 'ALL'), true);
  assert.equal(matchesPeriodFilter('2026-08-18', '2026-08'), true);
  assert.equal(matchesPeriodFilter('2026-08-18', '2026-08-18'), true);
  assert.equal(matchesPeriodFilter('2026-08-18', '2026-08-19'), false);
  assert.equal(formatPeriodFilterLabel('2026-08'), '2026年8月');
  assert.equal(formatPeriodFilterLabel('2026-08-18'), '2026-08-18');

  // When outbound = August, only item a qualifies -> its exact inbound dates are 07-12 & 08-03
  const augOutScope = filterAndScopeMatrixItems([a, b], { outMonthFilter: '2026-08' }).map((s) => s.item);
  const inSummary = buildDateActivitySummary(augOutScope, '入仓');
  assert.deepEqual(inSummary.dates, ['2026-07-12', '2026-08-03']);
  assert.equal(inSummary.qtyByDate['2026-07-12'], 40);
  assert.equal(inSummary.countByDate['2026-07-12'], 1);

  // Exact day filter on inbound = 2026-07-12 keeps both a & b and scopes totalIn to that day
  const exactDay = filterAndScopeMatrixItems([a, b], { inMonthFilter: '2026-07-12' });
  assert.equal(exactDay.length, 2);
  assert.equal(exactDay[0].scopedTotalIn, 40);
  assert.equal(exactDay[1].scopedTotalIn, 30);

  const exactCols = buildReconciliationDateColumns(
    exactDay.map((s) => s.item),
    { inMonthFilter: '2026-07-12' }
  );
  assert.deepEqual(exactCols.inDates, ['2026-07-12']);
  assert.deepEqual(exactCols.outDates, ['2026-08-18', '2026-09-02']);

  // Combined summary across all items aggregates qty & distinct item count per day
  const fullInSummary = buildDateActivitySummary([a, b], '入仓');
  assert.equal(fullInSummary.qtyByDate['2026-07-12'], 70);
  assert.equal(fullInSummary.countByDate['2026-07-12'], 2);
});


