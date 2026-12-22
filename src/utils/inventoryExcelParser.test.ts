import assert from 'node:assert/strict';
import test from 'node:test';
import { parseInventoryMatrix } from './inventoryExcelParser';

test('parseInventoryMatrix parses real two-row warehouse inventory sheet with multiple loads and sample shipments', () => {
  const matrix: unknown[][] = [
    [
      '产品型号',
      '项目',
      '箱容',
      '入库数量',
      '对应PO单号',
      '入库数量',
      '',
      '',
      '',
      '',
      '',
      '装柜数量',
      '',
      '',
      '',
      '抽样装柜',
      '',
      '结余数量',
      '',
    ],
    [
      '',
      '',
      '',
      '',
      '',
      '日期',
      '外箱',
      '数量',
      '日期',
      '外箱',
      '数量',
      '日期',
      '数量',
      '日期',
      '数量',
      '日期',
      '数量',
      '箱数',
      '货物数量',
    ],
    // Normal single in + single out
    ['BUYG6602.TR', 'AQ', '20', '20', 'AQ-PO20251225A', '2026/10/7', '1', '20', '', '', '', '2026/10/12', '20', '', '', '', '', '', '0'],
    // Two separate container loads on different dates
    ['AC6507B', 'MAC', '50', '100', 'MAC-PO2026062401', '2026/10/7', '2', '100', '', '', '', '2026/11/4', '50', '2026/11/19', '50', '', '', '', '0'],
    // Inbound only with remaining stock in warehouse
    ['LBG6115.TR', 'AQ', '20', '20', 'AQ-PO20260416B', '2026/10/7', '1', '20', '', '', '', '', '', '', '', '', '', '1', '20'],
    // Multiple inbound dates + sample shipment
    ['GM9602.TR', 'AQ', '20', '40', 'AQ-PO20260324B', '2026/10/7', '1', '20', '2026/10/15', '1', '20', '', '', '', '', '2026/10/20', '10', '1.5', '30'],
    // Blank trailing row
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ];

  const res = parseInventoryMatrix(matrix);
  assert.equal(res.detected, true);
  assert.equal(res.isMultiRowTemplate, true);
  assert.equal(res.headerRowIndex, 1);
  assert.equal(res.inboundGroupCount, 2);
  assert.equal(res.outboundGroupCount, 2);
  assert.equal(res.sampleGroupCount, 1);
  assert.equal(res.rowSummaries.length, 4);

  // Total extracted movements:
  // row1: 1 in + 1 out = 2
  // row2: 1 in + 2 out = 3
  // row3: 1 in = 1
  // row4: 2 in + 1 sample out = 3
  assert.equal(res.entries.length, 9);

  // Verify AC6507B two container loads
  const acOut = res.entries.filter((e) => e.modelCode === 'AC6507B' && e.type === '装柜');
  assert.equal(acOut.length, 2);
  assert.equal(acOut[0].date, '2026-11-04');
  assert.equal(acOut[0].qty, 50);
  assert.equal(acOut[1].date, '2026-11-19');
  assert.equal(acOut[1].qty, 50);

  // Verify sample shipment marked correctly
  const sampleOut = res.entries.filter((e) => e.modelCode === 'GM9602.TR' && e.isSample);
  assert.equal(sampleOut.length, 1);
  assert.equal(sampleOut[0].date, '2026-10-20');
  assert.equal(sampleOut[0].qty, 10);
  assert.match(sampleOut[0].note, /抽样装柜/);

  // Verify balance check passes with zero warnings
  for (const s of res.rowSummaries) {
    assert.equal(s.warnings.length, 0);
  }
});

test('parseInventoryMatrix handles duplicate PO+SKU rows across separate delivery dates', () => {
  const matrix: unknown[][] = [
    ['产品型号', '项目', '箱容', '入库数量', '对应PO单号', '入库数量', '', '', '装柜数量', '', '结余数量', ''],
    ['', '', '', '', '', '日期', '外箱', '数量', '日期', '数量', '箱数', '货物数量'],
    ['CH6513.TR', 'AQ', '40', '80', 'AQ-PO20260416A', '2026/10/7', '2', '80', '2026/10/12', '80', '', '0'],
    ['CH6513.TR', 'AQ', '40', '40', 'AQ-PO20260416A', '2026/10/15', '1', '40', '2026/10/20', '40', '', '0'],
  ];

  const res = parseInventoryMatrix(matrix);
  assert.equal(res.detected, true);
  assert.equal(res.entries.length, 4);
  const inSum = res.entries.filter((e) => e.type === '入仓').reduce((s, e) => s + e.qty, 0);
  const outSum = res.entries.filter((e) => e.type === '装柜').reduce((s, e) => s + e.qty, 0);
  assert.equal(inSum, 120);
  assert.equal(outSum, 120);
});

test('parseInventoryMatrix returns detected=false for unrecognized files', () => {
  const res = parseInventoryMatrix([['随便一列', '另一列'], ['a', 'b']]);
  assert.equal(res.detected, false);
  assert.equal(res.entries.length, 0);
});

test('parseInventoryMatrix flags mismatch when row inbound total disagrees with split entries', () => {
  const matrix: unknown[][] = [
    ['产品型号', '项目', '箱容', '入库数量', '对应PO单号', '入库数量', '', '', '装柜数量', '', '结余数量', ''],
    ['', '', '', '', '', '日期', '外箱', '数量', '日期', '数量', '箱数', '货物数量'],
    ['HD-ERR', 'AQ', '20', '100', 'AQ-PO20260416A', '2026/10/7', '2', '40', '2026/10/12', '20', '1', '20'],
  ];
  const res = parseInventoryMatrix(matrix);
  assert.equal(res.rowSummaries[0].warnings.length, 1);
  assert.match(res.rowSummaries[0].warnings[0], /不一致/);
});

test('parseInventoryMatrix extracts supplierName from two-row and flat inventory sheets', () => {
  const twoRow: unknown[][] = [
    ['供应商', '产品型号', '项目', '箱容', '入库数量', '对应PO单号', '入库数量', '', '', '装柜数量', '', '结余数量', ''],
    ['', '', '', '', '', '', '日期', '外箱', '数量', '日期', '数量', '箱数', '货物数量'],
    ['创想', 'BUYG8015.4.BL', 'TSI', '20', '100', 'TSI-PO20260709', '2026/11/2', '4', '80', '2026/11/10', '20', '3', '60'],
    ['宏达', 'HD-LOCK-09C', 'MHW', '20', '120', 'CTN-PO20260815', '2026/12/1', '6', '120', '', '', '6', '120'],
  ];
  const resTwo = parseInventoryMatrix(twoRow);
  assert.equal(resTwo.detected, true);
  assert.equal(resTwo.isMultiRowTemplate, true);
  assert.equal(resTwo.rowSummaries[0].supplierName, '创想');
  assert.equal(resTwo.rowSummaries[1].supplierName, '宏达');
  assert.equal(resTwo.entries[0].supplierName, '创想');
  assert.equal(resTwo.entries[2].supplierName, '宏达');

  const flat: unknown[][] = [
    ['供应商', '采购单号', '型号', '类型', '日期', '数量', '备注'],
    ['宏达', 'CTN-PO20260815', 'HD-BOX-55A', '入仓', '2026-12-20', '40', '补货'],
  ];
  const resFlat = parseInventoryMatrix(flat);
  assert.equal(resFlat.detected, true);
  assert.equal(resFlat.isMultiRowTemplate, false);
  assert.equal(resFlat.entries.length, 1);
  assert.equal(resFlat.entries[0].supplierName, '宏达');
});

test('parseInventoryMatrix handles exact 22-col screenshot format with unlabeled outbound group and SheetJS Date cells', async () => {
  const XLSX = await import('xlsx');
  const { sheetToMatrixWithIsoDates } = await import('./excelUtils');
  const { normalizeFlexibleDate } = await import('./poExcelParser');

  // Verify defense-in-depth short date parsing
  assert.equal(normalizeFlexibleDate('8/7/25'), '2025-08-07');
  assert.equal(normalizeFlexibleDate('8/13/25'), '2025-08-13');
  assert.equal(normalizeFlexibleDate('9/26/25'), '2025-09-26');
  assert.equal(normalizeFlexibleDate('8/7/2025'), '2025-08-07');
  assert.equal(normalizeFlexibleDate('2025/8/7'), '2025-08-07');

  // Exact 22-column layout from user screenshot (including blank unlabeled 2-col header cols S-T)
  const aoa: unknown[][] = [
    [
      '供应商', '产品型号', '项目', '箱容', '入库数量', '对应PO单号',
      '入库数量', '', '', '', '', '',
      '装柜数量', '', '', '', '', '',
      '', '', // Blank unlabeled 2-col header between 装柜数量 and 结余数量
      '结余数量', '',
    ],
    [
      '', '', '', '', '', '',
      '日期', '外箱', '数量', '日期', '外箱', '数量',
      '日期', '数量', '日期', '数量', '日期', '数量',
      '日期', '数量',
      '箱数', '货物数量',
    ],
    [
      '创想', 'SH150-B', 'MAC', 50, 50, 'MAC-PO20250527',
      new Date(2025, 7, 7), 1, 50, '', '', '',
      new Date(2025, 7, 25), 50, '', '', '', '',
      '', '',
      '', 0,
    ],
    [
      '创想', 'CH7001.8.TR', 'TSI', 20, 20, 'TSI-PO20240913',
      new Date(2025, 7, 13), 1, 20, '', '', '',
      new Date(2025, 8, 26), 20, '', '', '', '',
      '', '',
      '', 0,
    ],
    // Outbound date placed inside the blank unlabeled cols S-T (indices 18-19)
    [
      '创想', 'BUYG6610.TR', 'TSI', 10, 10, 'TSI-PO20250414',
      new Date(2025, 7, 13), 1, 10, '', '', '',
      '', '', '', '', '', '',
      new Date(2025, 7, 26), 10,
      '', 0,
    ],
  ];

  // Round-trip through real SheetJS xlsx binary buffer (reproduces the real browser upload!)
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = [
    { s: { r: 0, c: 6 }, e: { r: 0, c: 11 } },
    { s: { r: 0, c: 12 }, e: { r: 0, c: 17 } },
    { s: { r: 0, c: 20 }, e: { r: 0, c: 21 } },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const wbRead = XLSX.read(buf, { type: 'array', cellDates: true, cellNF: true });
  const matrix = sheetToMatrixWithIsoDates(wbRead.Sheets.Sheet1);

  const res = parseInventoryMatrix(matrix);
  assert.equal(res.detected, true);
  assert.equal(res.isMultiRowTemplate, true);
  assert.equal(res.inboundGroupCount, 2);
  assert.equal(res.outboundGroupCount, 4);
  assert.equal(res.rowSummaries.length, 3);
  assert.equal(res.entries.length, 6);

  for (const s of res.rowSummaries) {
    assert.equal(s.warnings.length, 0, `unexpected warnings: ${s.warnings.join('; ')}`);
  }

  const shIn = res.entries.find((e) => e.modelCode === 'SH150-B' && e.type === '入仓');
  const shOut = res.entries.find((e) => e.modelCode === 'SH150-B' && e.type === '装柜');
  assert.equal(shIn?.date, '2025-08-07');
  assert.equal(shIn?.qty, 50);
  assert.equal(shIn?.supplierName, '创想');
  assert.equal(shOut?.date, '2025-08-25');
  assert.equal(shOut?.qty, 50);

  const chOut = res.entries.find((e) => e.modelCode === 'CH7001.8.TR' && e.type === '装柜');
  assert.equal(chOut?.date, '2025-09-26');
  assert.equal(chOut?.qty, 20);

  const buOut = res.entries.find((e) => e.modelCode === 'BUYG6610.TR' && e.type === '装柜');
  assert.equal(buOut?.date, '2025-08-26');
  assert.equal(buOut?.qty, 10);
});

test('parseInventoryMatrix merges same-PO same-model same-date outbound rows (MAC-202611062 BU6611.TR)', () => {
  const matrix: unknown[][] = [
    [
      '产品型号', '供应商', '项目', '箱容', '入库数', 'PO单号',
      '入库数量', '', '', '',
      '装柜数量', '', '', '', '', '',
      '结余数量', '',
    ],
    [
      '', '', '', '', '', '',
      '日期', '数量', '日期', '数量',
      '日期', '数量', '日期', '数量', '日期', '数量',
      '箱数', '货物数量',
    ],
    ['BU6611.TR', '创想', 'MAC', '', 260, 'MAC-202611062', '2026/11/12', 260, '', '', '2026/11/17', 150, '2026/12/5', 110, '', '', '', 0],
    ['BU6611.TR', '创想', 'MAC', '', 60, 'MAC-202611062', '2026/12/1', 60, '', '', '2026/12/17', 60, '', '', '', '', '', 0],
    ['BU6611.TR', '创想', 'MAC', '', 180, 'MAC-202611062', '2026/12/15', 180, '', '', '2026/12/17', 60, '', '', '', '', '', ''],
  ];

  const res = parseInventoryMatrix(matrix);
  assert.equal(res.detected, true);
  assert.equal(res.isMultiRowTemplate, true);

  const inEntries = res.entries.filter((e) => e.type === '入仓');
  const outEntries = res.entries.filter((e) => e.type === '装柜');

  assert.equal(inEntries.length, 3);
  assert.equal(outEntries.length, 3);

  const mergedOut = outEntries.find((e) => e.date === '2026-12-17');
  assert.ok(mergedOut, 'expected merged 2026-12-17 outbound entry');
  assert.equal(mergedOut.qty, 120);
  assert.equal(mergedOut.mergedCount, 2);
  assert.deepEqual(mergedOut.mergedParts, [60, 60]);
  assert.equal(mergedOut.sourceRowLabel, '4、5');
  assert.match(mergedOut.note, /60 \+ 60/);

  const totalIn = inEntries.reduce((s, e) => s + e.qty, 0);
  const totalOut = outEntries.reduce((s, e) => s + e.qty, 0);
  assert.equal(totalIn, 500);
  assert.equal(totalOut, 380);
});

