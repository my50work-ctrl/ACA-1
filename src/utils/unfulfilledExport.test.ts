import assert from 'node:assert/strict';
import test from 'node:test';
import type { ComputedOrderItem } from '../types';
import { computeOrderItem } from './orderMath';
import { buildUnfulfilledExportSheets, groupUnfulfilledByModel } from './unfulfilledExport';

function makeUnfulfilledItem(params: {
  id: string;
  orderNo: string;
  modelCode: string;
  supplierName: string;
  orderQty: number;
  inQty: number;
  plannedDeliveryDate: string;
  cancelledQty?: number;
}): ComputedOrderItem {
  const moves =
    params.inQty > 0
      ? [
          {
            workspaceId: 'main' as const,
            id: `mv_${params.id}`,
            orderItemId: params.id,
            orderId: `ord_${params.orderNo}`,
            supplierId: 'sup_1',
            supplierName: params.supplierName,
            orderNo: params.orderNo,
            modelCode: params.modelCode,
            type: '入仓' as const,
            date: '2026-11-01',
            qty: params.inQty,
            note: '',
            isAnomaly: false,
            anomalyType: '',
            importBatchId: '',
            createdBy: 'u1',
            createdByName: '李仓库',
          },
        ]
      : [];

  return computeOrderItem(
    {
      workspaceId: 'main',
      id: params.id,
      orderId: `ord_${params.orderNo}`,
      supplierId: 'sup_1',
      supplierName: params.supplierName,
      orderNo: params.orderNo,
      projectCode: 'AQ',
      modelCode: params.modelCode,
      orderQty: params.orderQty,
      cancelledQty: params.cancelledQty || 0,
      status: params.inQty > 0 ? '有尾数' : '全未交',
      note: '',
      importBatchId: '',
      createdBy: 'u1',
    },
    {
      workspaceId: 'main',
      id: `ord_${params.orderNo}`,
      supplierId: 'sup_1',
      supplierName: params.supplierName,
      orderNo: params.orderNo,
      orderDate: '2026-08-01',
      plannedDeliveryDate: params.plannedDeliveryDate,
      projectCode: 'AQ',
      note: '',
      importBatchId: '',
      createdBy: 'u1',
    },
    moves,
    '2026-12-20'
  );
}

test('groupUnfulfilledByModel merges same model across multiple orders and sorts orders FIFO', () => {
  const items = [
    makeUnfulfilledItem({
      id: '1',
      orderNo: 'AQ-PO20261020',
      modelCode: 'HD-LOCK-09C',
      supplierName: '宏达',
      orderQty: 100,
      inQty: 20,
      plannedDeliveryDate: '2026-12-30',
    }),
    makeUnfulfilledItem({
      id: '2',
      orderNo: 'CTN-PO20260815',
      modelCode: 'HD-LOCK-09C',
      supplierName: '宏达',
      orderQty: 300,
      inQty: 180,
      plannedDeliveryDate: '2026-11-13',
    }),
    makeUnfulfilledItem({
      id: '3',
      orderNo: 'TSI-PO20260901',
      modelCode: 'BUYG8015.4.BL',
      supplierName: '创想',
      orderQty: 100,
      inQty: 80,
      plannedDeliveryDate: '2026-12-25',
    }),
  ];

  const groups = groupUnfulfilledByModel(items);
  assert.equal(groups.length, 2);

  // HD-LOCK-09C has overdue days > 0 so it should be sorted first
  const g0 = groups[0];
  assert.equal(g0.modelCode, 'HD-LOCK-09C');
  assert.equal(g0.orderCount, 2);
  assert.equal(g0.orderQtyTotal, 400);
  assert.equal(g0.totalInTotal, 200);
  assert.equal(g0.unfulfilledTotal, 200);
  // FIFO order inside group: CTN-PO20260815 (11-13) before AQ-PO20261020 (12-30)
  assert.equal(g0.orders[0].item.orderNo, 'CTN-PO20260815');
  assert.equal(g0.orders[1].item.orderNo, 'AQ-PO20261020');
  assert.match(g0.allocationText, /1\. CTN-PO20260815：欠120/);
  assert.match(g0.allocationText, /2\. AQ-PO20261020：欠80/);
});

test('buildUnfulfilledExportSheets builds clean summary and grouped detail rows with subtotals', () => {
  const items = [
    makeUnfulfilledItem({
      id: '1',
      orderNo: 'CTN-PO20260815',
      modelCode: 'HD-LOCK-09C',
      supplierName: '宏达',
      orderQty: 300,
      inQty: 180,
      plannedDeliveryDate: '2026-11-13',
    }),
    makeUnfulfilledItem({
      id: '2',
      orderNo: 'AQ-PO20261020',
      modelCode: 'HD-LOCK-09C',
      supplierName: '宏达',
      orderQty: 100,
      inQty: 0,
      plannedDeliveryDate: '2026-12-30',
    }),
  ];

  const sheets = buildUnfulfilledExportSheets({
    items,
    supplierLabel: '全部供应商',
    exportDate: '2026-12-20',
  });

  assert.equal(sheets.modelCount, 1);
  assert.equal(sheets.orderLineCount, 2);
  assert.equal(sheets.grandUnfulfilled, 220);

  // Summary sheet: title(0), meta(1), hint(2), header(3), 1 model row(4), grand total(5)
  assert.equal(sheets.summaryRows.length, 6);
  assert.equal(sheets.summaryRows[4][1], 'HD-LOCK-09C');
  assert.equal(sheets.summaryRows[4][7], 220);
  assert.equal(sheets.summaryRows[5][7], 220);

  // Detail sheet: title(0), meta(1), header(2), order1(3), order2(4), subtotal(5), grand total(6)
  assert.equal(sheets.detailRows.length, 7);
  assert.equal(sheets.detailRows[3][0], 'HD-LOCK-09C');
  assert.equal(sheets.detailRows[3][1], 220);
  assert.equal(sheets.detailRows[4][0], ''); // visually grouped under same model
  assert.equal(sheets.detailRows[5][0], '【小计】HD-LOCK-09C');
  assert.equal(sheets.detailRows[5][10], 220);
  assert.equal(sheets.detailRows[6][10], 220);
});
