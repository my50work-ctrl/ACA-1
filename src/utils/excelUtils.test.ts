import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {
  formatSheetFilterNotice,
  getSheetFilterMeta,
  getTrueSheetRange,
  sheetToMatrixWithIsoDates,
} from './excelUtils';
import { parseOrderMatrix } from './poExcelParser';
import { parseInventoryMatrix } from './inventoryExcelParser';

test('getTrueSheetRange and sheetToMatrixWithIsoDates recover rows beyond truncated !ref and hidden/autofilter metadata', () => {
  const sheet: XLSX.WorkSheet = {
    '!ref': 'A1:D2',
    '!autofilter': { ref: 'A1:D6' },
    '!rows': [
      {},
      {},
      { hidden: true, level: 1 },
      { hidden: true, level: 1 },
      {},
      { hidden: true },
    ],
    '!cols': [{}, { hidden: true }, {}, {}],
    A1: { t: 's', v: 'SKU' },
    B1: { t: 's', v: '数量' },
    C1: { t: 's', v: '厂商' },
    D1: { t: 's', v: '订单号' },
    A2: { t: 's', v: 'SKU-VISIBLE' },
    B2: { t: 'n', v: 10 },
    C2: { t: 's', v: '创想' },
    D2: { t: 's', v: 'PO-001' },
    A3: { t: 's', v: 'SKU-FILTERED-1' },
    B3: { t: 'n', v: 20 },
    C3: { t: 's', v: '创想' },
    D3: { t: 's', v: 'PO-001' },
    A4: { t: 's', v: 'SKU-FILTERED-2' },
    B4: { t: 'n', v: 30 },
    C4: { t: 's', v: '创想' },
    D4: { t: 's', v: 'PO-001' },
    A5: { t: 's', v: 'SKU-VISIBLE-2' },
    B5: { t: 'n', v: 40 },
    C5: { t: 's', v: '宏达' },
    D5: { t: 's', v: 'PO-001' },
    A6: { t: 's', v: 'SKU-COLLAPSED-3' },
    B6: { t: 'n', v: 50 },
    C6: { t: 's', v: '宏达' },
    D6: { t: 's', v: 'PO-001' },
  };

  const range = getTrueSheetRange(sheet);
  assert.deepEqual(range, { s: { r: 0, c: 0 }, e: { r: 5, c: 3 } });

  const matrix = sheetToMatrixWithIsoDates(sheet);
  assert.equal(matrix.length, 6);
  assert.deepEqual(
    matrix.slice(1).map((r) => r[0]),
    ['SKU-VISIBLE', 'SKU-FILTERED-1', 'SKU-FILTERED-2', 'SKU-VISIBLE-2', 'SKU-COLLAPSED-3']
  );

  const meta = getSheetFilterMeta(sheet);
  assert.deepEqual(meta, {
    hasAutoFilter: true,
    hiddenRowCount: 3,
    hiddenColCount: 1,
  });
  assert.equal(
    formatSheetFilterNotice(meta),
    '检测到原表存在开启筛选、3 行隐藏/折叠、1 列隐藏，系统已自动忽略筛选与折叠状态，完整读取全部数据。'
  );
  assert.equal(
    formatSheetFilterNotice({ hasAutoFilter: false, hiddenRowCount: 0, hiddenColCount: 0 }),
    null
  );
});

test('sheetToMatrixWithIsoDates handles shifted !ref starting below A1 without dropping top rows', () => {
  const sheet: XLSX.WorkSheet = {
    '!ref': 'B3:C4',
    A1: { t: 's', v: 'TOP-PO-NO' },
    A2: { t: 's', v: 'SKU' },
    B2: { t: 's', v: '数量' },
    A3: { t: 's', v: 'SKU-TOP' },
    B3: { t: 'n', v: 12 },
    C3: { t: 's', v: '创想' },
    A4: { t: 's', v: 'SKU-BOTTOM' },
    B4: { t: 'n', v: 18 },
    C4: { t: 's', v: '创想' },
  };

  const matrix = sheetToMatrixWithIsoDates(sheet);
  assert.equal(matrix.length, 4);
  assert.equal(matrix[0][0], 'TOP-PO-NO');
  assert.equal(matrix[2][0], 'SKU-TOP');
  assert.equal(matrix[3][0], 'SKU-BOTTOM');
});

test('parseOrderMatrix continues reading SKUs after intermediate subtotals and preserves grand total', () => {
  const matrix: unknown[][] = [
    ['AQ-PO20261222A', '', '', ''],
    ['SKU', '数量', '厂商', '订单号'],
    ['MODEL-A1', '100', '创想', 'AQ-PO20261222A'],
    ['MODEL-A2', '50', '创想', 'AQ-PO20261222A'],
    ['小计', '150', '', ''],
    ['MODEL-B1', '80', '创想', 'AQ-PO20261222A'],
    ['MODEL-B2', '70', '创想', 'AQ-PO20261222A'],
    ['合计:', '300', '', ''],
    ['MODEL-AFTER-GROUP-TOTAL', '20', '创想', 'AQ-PO20261222A'],
    ['注：箱容是贵公司提供，装货时必须按箱容装箱。', '', '', ''],
    ['MODEL-IGNORED-FOOTER', '999', '创想', 'AQ-PO20261222A'],
  ];

  const result = parseOrderMatrix(matrix, '分组筛选测试.xlsx');
  assert.deepEqual(
    result.rows.map((r) => r.modelCode),
    ['MODEL-A1', 'MODEL-A2', 'MODEL-B1', 'MODEL-B2', 'MODEL-AFTER-GROUP-TOTAL']
  );
  assert.equal(result.meta.sheetDeclaredTotal, 300);
});

test('parseInventoryMatrix continues reading rows after intermediate subtotal rows', () => {
  const matrix: unknown[][] = [
    ['供应商', '产品型号', '对应PO单号', '入库数量', '', '装柜数量', ''],
    ['', '', '', '日期', '数量', '日期', '数量'],
    ['创想', 'SKU-1', 'PO-001', '2026/12/01', '100', '', ''],
    ['', '小计', '', '', '100', '', ''],
    ['创想', 'SKU-2', 'PO-002', '2026/12/02', '200', '', ''],
    ['', '合计', '', '', '300', '', ''],
    ['宏达', 'SKU-3', 'PO-003', '2026/12/03', '50', '', ''],
  ];

  const result = parseInventoryMatrix(matrix);
  assert.equal(result.detected, true);
  assert.deepEqual(
    result.entries.map((e) => e.modelCode),
    ['SKU-1', 'SKU-2', 'SKU-3']
  );
});
