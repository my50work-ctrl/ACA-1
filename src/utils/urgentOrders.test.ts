import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import type { ComputedOrderItem } from '../types';
import {
  buildUrgentExcelBuffer,
  buildUrgentTemplateBuffer,
  parseUrgentExcelMatrix,
} from './urgentOrders';

const mockComputed: ComputedOrderItem[] = [
  {
    item: {
      workspaceId: 'main',
      id: 'oi-mhw-1',
      orderId: 'ord-1',
      orderNo: 'CTN-20251224',
      supplierId: 'sup-1',
      supplierName: '创想卫浴',
      projectCode: 'MHW',
      modelCode: 'AC6302',
      orderQty: 100,
      cancelledQty: 0,
      status: '有尾数',
      note: '',
      importBatchId: '',
      createdBy: 'admin',
    },
    order: {
      workspaceId: 'main',
      id: 'ord-1',
      orderNo: 'CTN-20251224',
      supplierId: 'sup-1',
      supplierName: '创想卫浴',
      projectCode: 'MHW',
      orderDate: '2025-12-24',
      plannedDeliveryDate: '2026-03-24',
      note: '',
      importBatchId: '',
      createdBy: 'admin',
    },
    effectiveQty: 100,
    totalIn: 20,
    totalOut: 0,
    currentStock: 20,
    unfulfilledQty: 80,
    overDeliveryQty: 0,
    overdueDays: 12,
    status: '有尾数',
    lastInDate: '2026-01-10',
    lastOutDate: '',
    movements: [],
    hasAnomaly: false,
  },
  {
    item: {
      workspaceId: 'main',
      id: 'oi-mac-2',
      orderId: 'ord-2',
      orderNo: 'MAC-PO20260924',
      supplierId: 'sup-1',
      supplierName: '创想卫浴',
      projectCode: 'MAC',
      modelCode: 'AC6302',
      orderQty: 80,
      cancelledQty: 0,
      status: '已完结出货',
      note: '',
      importBatchId: '',
      createdBy: 'admin',
    },
    order: {
      workspaceId: 'main',
      id: 'ord-2',
      orderNo: 'MAC-PO20260924',
      supplierId: 'sup-1',
      supplierName: '创想卫浴',
      projectCode: 'MAC',
      orderDate: '2026-09-24',
      plannedDeliveryDate: '2026-12-23',
      note: '',
      importBatchId: '',
      createdBy: 'admin',
    },
    effectiveQty: 80,
    totalIn: 80,
    totalOut: 80,
    currentStock: 0,
    unfulfilledQty: 0,
    overDeliveryQty: 0,
    overdueDays: 0,
    status: '已完结出货',
    lastInDate: '2026-11-01',
    lastOutDate: '2026-11-15',
    movements: [],
    hasAnomaly: false,
  },
];

test('parseUrgentExcelMatrix matches orderNo + modelCode and auto-identifies project, unfulfilled qty, completed & missing rows', () => {
  const matrix = [
    ['急货优先排产清单'],
    ['采购单号', 'SKU型号', '优先级', '备注'],
    ['ctn-20251224', 'ac6302', '特急', '下周装柜'],
    ['MAC-PO20260924', 'AC6302', '高', '已交齐测试'],
    ['CTN-20251224', 'AC6302', '高', '重复行'],
    ['NO-SUCH-PO', 'XYZ999', '', '不存在'],
  ];

  const summary = parseUrgentExcelMatrix(matrix, mockComputed);
  assert.equal(summary.matchedUnfulfilledCount, 1);
  assert.equal(summary.matchedCompletedCount, 1);
  assert.equal(summary.duplicateCount, 1);
  assert.equal(summary.notFoundCount, 1);

  const matched = summary.rows[0];
  assert.equal(matched.status, 'matched_unfulfilled');
  assert.equal(matched.matchedItem?.item.projectCode, 'MHW');
  assert.equal(matched.matchedItem?.unfulfilledQty, 80);
  assert.equal(matched.priority, '特急');
  assert.equal(matched.note, '下周装柜');
});

test('buildUrgentExcelBuffer and buildUrgentTemplateBuffer produce valid styled workbooks', async () => {
  const buf = await buildUrgentExcelBuffer([
    {
      priority: '特急',
      projectCode: 'MHW',
      supplierName: '创想卫浴',
      orderNo: 'CTN-20251224',
      modelCode: 'AC6302',
      orderQty: 100,
      totalIn: 20,
      currentStock: 20,
      unfulfilledQty: 80,
      plannedDeliveryDate: '2026-03-24',
      overdueDays: 12,
      note: '优先排产',
      sourceLabel: '急货表导入',
    },
  ]);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.getWorksheet('急货优先生产单');
  assert.ok(ws);
  assert.equal(ws.getCell('B3').value, 'MHW');
  assert.equal(ws.getCell('I3').value, 80);
  assert.equal(ws.getCell('I4').value, 80); // Total row

  const tpl = await buildUrgentTemplateBuffer();
  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.load(tpl);
  assert.ok(wb2.getWorksheet('急货导入模板'));
});
