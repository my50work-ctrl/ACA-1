import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  INVOICE_FOOTER_LINES,
  RECONCILIATION_HEADERS,
  aggregateMonthlyInboundForSupplier,
  buildReconciliationExcelBuffer,
  formatReconciliationTitle,
  getMonthlySupplierInboundSummary,
  getPreviousYearMonth,
  isFirstDayOfMonth,
  makeInvoiceCatalogKey,
  validateReconciliationDraft,
} from './reconciliationBilling';
import type { OrderItem, StockMovement, Supplier } from '../types';

test('formatReconciliationTitle and previous month / 1st-of-month detection work accurately', () => {
  assert.equal(formatReconciliationTitle('2026-10'), '2026年10月份入库-澳享退税');
  assert.equal(formatReconciliationTitle('2026-04'), '2026年04月份入库-澳享退税');
  assert.equal(getPreviousYearMonth(new Date(2026, 10, 1)), '2026-10'); // Nov 1 -> Oct
  assert.equal(getPreviousYearMonth(new Date(2026, 0, 1)), '2025-12'); // Jan 1 -> prev Dec
  assert.equal(isFirstDayOfMonth(new Date(2026, 10, 1)), true);
  assert.equal(isFirstDayOfMonth(new Date(2026, 10, 2)), false);
});

test('aggregateMonthlyInboundForSupplier sums only inbound movements in target month and pre-fills catalog', () => {
  const movements: StockMovement[] = [
    {
      workspaceId: 'main',
      id: 'm1',
      orderItemId: 'i1',
      orderId: 'o1',
      supplierId: 'sup1',
      supplierName: '润德',
      orderNo: 'AQ-PO1',
      modelCode: 'BUCP6611.TR',
      type: '入仓',
      date: '2026-10-05',
      qty: 200,
      note: '',
      isAnomaly: false,
      anomalyType: '',
      importBatchId: '',
      createdBy: 'u1',
      createdByName: '管理员',
    },
    {
      workspaceId: 'main',
      id: 'm2',
      orderItemId: 'i1',
      orderId: 'o1',
      supplierId: 'sup1',
      supplierName: '润德',
      orderNo: 'AQ-PO1',
      modelCode: 'BUCP6611.TR',
      type: '入仓',
      date: '2026-10-19',
      qty: 240,
      note: '',
      isAnomaly: false,
      anomalyType: '',
      importBatchId: '',
      createdBy: 'u1',
      createdByName: '管理员',
    },
    {
      workspaceId: 'main',
      id: 'm3',
      orderItemId: 'i1',
      orderId: 'o1',
      supplierId: 'sup1',
      supplierName: '润德',
      orderNo: 'AQ-PO1',
      modelCode: 'BUCP6611.TR',
      type: '装柜',
      date: '2026-10-25',
      qty: 100,
      note: '',
      isAnomaly: false,
      anomalyType: '',
      importBatchId: '',
      createdBy: 'u1',
      createdByName: '管理员',
    },
    {
      workspaceId: 'main',
      id: 'm4',
      orderItemId: 'i2',
      orderId: 'o2',
      supplierId: 'sup1',
      supplierName: '润德',
      orderNo: 'MAC-PO2',
      modelCode: 'LBG6611.TR',
      type: '入仓',
      date: '2026-09-30',
      qty: 99,
      note: '',
      isAnomaly: false,
      anomalyType: '',
      importBatchId: '',
      createdBy: 'u1',
      createdByName: '管理员',
    },
  ];
  const items: OrderItem[] = [
    {
      workspaceId: 'main',
      id: 'i1',
      orderId: 'o1',
      supplierId: 'sup1',
      supplierName: '润德',
      orderNo: 'AQ-PO1',
      projectCode: 'AQ',
      modelCode: 'BUCP6611.TR',
      orderQty: 500,
      cancelledQty: 0,
      status: '有尾数',
      note: '',
      importBatchId: '',
      createdBy: 'u1',
    },
  ];
  const catalog = {
    [makeInvoiceCatalogKey('sup1', 'BUCP6611.TR')]: {
      key: makeInvoiceCatalogKey('sup1', 'BUCP6611.TR'),
      supplierId: 'sup1',
      modelCode: 'BUCP6611.TR',
      productName: '毛巾架',
      unit: '套',
      unitPrice: 30.51,
      updatedAt: '2026-10-01T00:00:00Z',
    },
  };

  const draft = aggregateMonthlyInboundForSupplier(movements, items, 'sup1', '2026-10', catalog);
  assert.equal(draft.length, 1);
  assert.equal(draft[0].modelCode, 'BUCP6611.TR');
  assert.equal(draft[0].qty, 440);
  assert.equal(draft[0].productName, '毛巾架');
  assert.equal(draft[0].unit, '套');
  assert.equal(draft[0].unitPriceRaw, '30.51');
  assert.deepEqual(draft[0].projectCodes, ['AQ']);
  assert.equal(draft[0].movementCount, 2);

  const suppliers: Supplier[] = [
    {
      workspaceId: 'main',
      id: 'sup1',
      name: '润德',
      fullName: '开平市润德五金有限公司',
      contact: '',
      phone: '',
      note: '',
      active: true,
      createdBy: 'u1',
    },
  ];
  const summary = getMonthlySupplierInboundSummary(movements, suppliers, [], '2026-10');
  assert.equal(summary.length, 1);
  assert.equal(summary[0].totalQty, 440);
  assert.equal(summary[0].alreadyArchived, false);
  assert.equal(summary[0].supplierFullName, '开平市润德五金有限公司');
});

test('validateReconciliationDraft blocks generation until productName, unit, unitPrice and factory are complete', () => {
  const incomplete = validateReconciliationDraft('开平市润德五金有限公司', [
    {
      modelCode: 'BUCP6611.TR',
      productName: '毛巾架',
      unit: '',
      qty: 440,
      unitPriceRaw: '30.51',
      projectCodes: ['AQ'],
      orderNos: ['AQ-PO1'],
      movementCount: 1,
    },
  ]);
  assert.equal(incomplete.valid, false);
  assert.deepEqual(incomplete.incompleteRowModels, ['BUCP6611.TR']);

  const complete = validateReconciliationDraft('开平市润德五金有限公司', [
    {
      modelCode: 'BUCP6611.TR',
      productName: '毛巾架',
      unit: '套',
      qty: 440,
      unitPriceRaw: '30.51',
      projectCodes: ['AQ'],
      orderNos: ['AQ-PO1'],
      movementCount: 1,
    },
    {
      modelCode: 'LBG6611.TR',
      productName: '毛巾架',
      unit: '套',
      qty: 240,
      unitPriceRaw: '30.51',
      projectCodes: ['AQ'],
      orderNos: ['AQ-PO1'],
      movementCount: 1,
    },
  ]);
  assert.equal(complete.valid, true);
  assert.equal(complete.totalQty, 680);
  assert.equal(complete.totalAmount, 20746.8);
});

test('buildReconciliationExcelBuffer enforces exact fonts, headers, merges, totals, and footer', async () => {
  const { buffer, title, totalQty, totalAmount } = await buildReconciliationExcelBuffer({
    yearMonth: '2026-10',
    supplierFullName: '开平市润德五金有限公司',
    lines: [
      {
        modelCode: 'BUCP6611.TR',
        productName: '毛巾架',
        unit: '套',
        qty: 440,
        unitPrice: 30.51,
        amount: 13424.4,
        projectCodes: ['AQ'],
        orderNos: ['PO1'],
        movementCount: 1,
      },
      {
        modelCode: 'BUYG6502.TR',
        productName: '毛巾架',
        unit: '套',
        qty: 40,
        unitPrice: 80.23,
        amount: 3209.2,
        projectCodes: ['AQ'],
        orderNos: ['PO1'],
        movementCount: 1,
      },
    ],
  });

  assert.equal(title, '2026年10月份入库-澳享退税');
  assert.equal(totalQty, 480);
  assert.equal(totalAmount, 16633.6);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  assert.ok(ws, 'Worksheet exists');

  // Row 1 title: 14pt Calibri
  assert.equal(ws.getCell('A1').value, '2026年10月份入库-澳享退税');
  assert.equal(ws.getCell('A1').font?.name, 'Calibri');
  assert.equal(ws.getCell('A1').font?.size, 14);
  assert.equal(ws.getCell('A1').font?.bold, true);

  // Row 3 headers: 11pt 宋体
  RECONCILIATION_HEADERS.forEach((h, idx) => {
    const cell = ws.getRow(3).getCell(idx + 1);
    assert.equal(cell.value, h);
    assert.equal(cell.font?.name, '宋体');
    assert.equal(cell.font?.size, 11);
  });

  // Col A merged supplier full name: 11pt 宋体
  assert.equal(ws.getCell('A4').value, '开平市润德五金有限公司');
  assert.equal(ws.getCell('A4').font?.name, '宋体');
  assert.equal(ws.getCell('A4').font?.size, 11);
  assert.equal(ws.getCell('A6').master.address, 'A4');

  // Data cells: 11pt 等线
  assert.equal(ws.getCell('B4').value, '毛巾架');
  assert.equal(ws.getCell('B4').font?.name, '等线');
  assert.equal(ws.getCell('B4').font?.size, 11);
  assert.equal(ws.getCell('C4').value, 'BUCP6611.TR');
  assert.equal(ws.getCell('C4').font?.name, '等线');
  assert.equal(ws.getCell('E4').value, 440);
  assert.equal(ws.getCell('F4').value, 30.51);
  assert.equal((ws.getCell('G4').value as { result: number }).result, 13424.4);

  // Total row (Row 6): 11pt 等线 + currency format
  assert.equal(ws.getCell('C6').value, '总计');
  assert.equal(ws.getCell('C6').font?.name, '等线');
  assert.equal((ws.getCell('E6').value as { result: number }).result, 480);
  assert.equal((ws.getCell('G6').value as { result: number }).result, 16633.6);
  assert.equal(ws.getCell('G6').numFmt, '￥#,##0.00');

  // Exact 5-line footer (Rows 7..11): 11pt 宋体
  INVOICE_FOOTER_LINES.forEach((line, idx) => {
    const cell = ws.getRow(7 + idx).getCell(1);
    assert.equal(cell.value, line);
    assert.equal(cell.font?.name, '宋体');
    assert.equal(cell.font?.size, 11);
  });
});
