import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildItemDetailNote,
  detectPOHeaderRow,
  normalizeFlexibleDate,
  parseOrderMatrix,
} from './poExcelParser';

test('normalizeFlexibleDate handles spaced dots, slashes, Chinese dates, and Excel serials', () => {
  assert.equal(normalizeFlexibleDate('2026. 12. 15'), '2026-12-15');
  assert.equal(normalizeFlexibleDate('2026.12.5'), '2026-12-05');
  assert.equal(normalizeFlexibleDate('2026/10/20'), '2026-10-20');
  assert.equal(normalizeFlexibleDate('2026-10-20'), '2026-10-20');
  assert.equal(normalizeFlexibleDate('2026年12月15日'), '2026-12-15');
  // 2026-12-15 as Excel serial (days since 1899-12-30) = 46371
  assert.equal(normalizeFlexibleDate('46371'), '2026-12-15');
});

test('parseOrderMatrix parses real merchandiser PO layout matching screenshot', () => {
  const matrix: unknown[][] = [
    ['AQ-PO20261020A', '', '', '', '', '', '', ''],
    ['', '订 购 单', '', '', '', '', '', ''],
    ['', 'PURCHASE ORDER', '', '', '', '', '', ''],
    ['Buyer 买方:', 'AQ', '', '', '', '', '', ''],
    ['Delivery交货日期:', '2026. 12. 15', '', '', '', '', '', ''],
    ['Explain说明:', '请按交货日期按时完成生产。', '', '', '', '', '', ''],
    ['1、目的仓：AQ', '', '', '', '', '', '', ''],
    ['2、按SKU型号贴对应的标签、包装(如右图)', '', '', '', '', '', '', ''],
    ['3、交货日期三天前需完成验货、及填写附表的装箱单', '', '', '', '', '', '', ''],
    ['SKU', '数量(套)', '规格及要求', '箱容', '备注', '厂商', '订单号', '箱数'],
    ['CH003.FD', '240', '', '40', '', '创想', 'AQ-PO20261020A', '6'],
    ['GM2147-1.SH', '48', '配GM-R2.HHS手持', '12', '', '创想', 'AQ-PO20261020A', '4'],
    ['BU6201.TR', '60', '60CM', '20', '加急', '创想', 'AQ-PO20261020A', '3'],
    ['', '', '', '', '', '', '', ''],
    ['合计:', '348', '', '', '', '', '', ''],
    ['注：箱容是贵公司提供，装货时必须按箱容装箱，不能随便改变。', '', '', '', '', '', '', ''],
    ['条款：', '', '', '', '', '', '', ''],
    ['1、供方接此PO订单后，请在2天内签章确认并回传。', '', '', '', '', '', '', ''],
  ];

  const result = parseOrderMatrix(matrix, '任意跟单文件名.xlsx');
  assert.equal(result.meta.isPurchaseOrderLayout, true);
  assert.equal(result.meta.headerRowIndex, 10);
  assert.equal(result.meta.orderNo, 'AQ-PO20261020A');
  assert.equal(result.meta.supplierName, '创想');
  assert.equal(result.meta.projectCode, 'AQ');
  assert.equal(result.meta.plannedDeliveryDate, '2026-12-15');
  assert.equal(result.meta.orderDate, '2026-10-20');
  assert.equal(result.meta.warehouseNote, '目的仓：AQ');
  assert.equal(result.meta.explainNote, '请按交货日期按时完成生产。');
  assert.equal(result.meta.sheetDeclaredTotal, 348);
  assert.equal(result.rows.length, 3);

  assert.equal(result.rows[0].modelCode, 'CH003.FD');
  assert.equal(result.rows[0].orderQtyRaw, '240');
  assert.equal(result.rows[0].note, '箱容：40；箱数：6');

  assert.equal(result.rows[1].modelCode, 'GM2147-1.SH');
  assert.equal(result.rows[1].spec, '配GM-R2.HHS手持');
  assert.equal(result.rows[1].note, '规格：配GM-R2.HHS手持；箱容：12；箱数：4');

  assert.equal(result.rows[2].rawNote, '加急');
  assert.equal(result.rows[2].note, '规格：60CM；箱容：20；箱数：3；备注：加急');
});

test('parseOrderMatrix stays backward compatible with flat row-1 spreadsheets and filename fallback', () => {
  const flat: unknown[][] = [
    ['型号', '数量', '备注'],
    ['AQ-NEW-01', '120', '首批'],
    ['AQ-NEW-02', '80', ''],
  ];
  const result = parseOrderMatrix(flat, 'AQ-PO20261020A -创想.xlsx');
  assert.equal(result.meta.isPurchaseOrderLayout, false);
  assert.equal(result.meta.headerRowIndex, 1);
  assert.equal(result.meta.orderNo, 'AQ-PO20261020A');
  assert.equal(result.meta.supplierName, '创想');
  assert.equal(result.meta.projectCode, 'AQ');
  assert.equal(result.meta.sheetDeclaredTotal, null);
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].modelCode, 'AQ-NEW-01');
  assert.equal(result.rows[0].orderQtyRaw, '120');
  assert.equal(result.rows[0].note, '备注：首批');
});

test('detectPOHeaderRow stops scanning and ignores PO footer text without SKU/qty columns', () => {
  const noHeader: unknown[][] = [
    ['订购单说明'],
    ['注：箱容是贵公司提供'],
  ];
  assert.equal(detectPOHeaderRow(noHeader), null);
});

test('buildItemDetailNote clamps long note strings to 500 characters for Firestore safety', () => {
  const longSpec = '规'.repeat(600);
  const note = buildItemDetailNote({ spec: longSpec, packCapacity: '20', boxCount: '5' });
  assert.equal(note.length, 500);
});
