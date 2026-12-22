import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMasterOrderMatrix } from './masterOrderExcelParser';

test('parseMasterOrderMatrix parses two-row manual master Excel with outbound/inbound date matrices and cancelled tail', () => {
  const matrix: unknown[][] = [
    [
      '日期',
      '采购单号',
      '产品状态',
      '项目',
      '产品编号',
      '采购总数',
      '入库日期',
      '',
      '装柜日期',
      '',
      '装柜数（实出数）',
      '',
      '装柜总数',
      '',
      '',
      '入仓总数',
      '在仓数',
      '最新欠数',
      '备注',
    ],
    [
      '',
      '',
      '',
      '',
      '',
      '总数量',
      '一次',
      '二次',
      '一次',
      '二次',
      '3月14日',
      '7月22日',
      '',
      '1月14日',
      '6月25日',
      '',
      '2026/12/19在仓数',
      '最新总欠数',
      '',
    ],
    [
      '2025年12月2日',
      'NOR-PO20240514',
      '已完结出货',
      'NOR',
      'SR47-1-N.06',
      96,
      '2026年1月14日',
      '2026年6月25日',
      '2026年3月14日',
      '7月22日',
      48,
      48,
      96,
      48,
      48,
      96,
      0,
      0,
      '',
    ],
    [
      '2025年10月14日',
      'AQ-PO20250814B',
      '取消尾数',
      'AQ',
      'BUCP003.FD',
      50,
      '2026年6月27日',
      '',
      '2026年7月12日',
      '',
      '',
      40,
      40,
      '',
      40,
      40,
      0,
      '取消尾数',
      '尾数10个取消',
    ],
    [
      '2026年2月1日',
      'MAC-PO20260225',
      '已完结在仓',
      'MAC',
      'AC63307B',
      100,
      '2026年6月25日',
      '',
      '',
      '',
      '',
      '',
      0,
      '',
      100,
      100,
      100,
      0,
      '',
    ],
    ['合计', '', '', '', '', 246, '', '', '', '', 48, 88, 136, 48, 188, 236, 100, 0, ''],
  ];

  const res = parseMasterOrderMatrix(matrix, 2026);
  assert.equal(res.detected, true);
  assert.equal(res.headerRowIndex, 1);
  assert.equal(res.orderCount, 3);
  assert.equal(res.rowCount, 3);
  assert.equal(res.outDateColCount, 2);
  assert.equal(res.inDateColCount, 2);
  assert.equal(res.cancelledTailCount, 1);

  const row1 = res.rows[0];
  assert.equal(row1.orderDate, '2025-12-02');
  assert.equal(row1.orderNo, 'NOR-PO20240514');
  assert.equal(row1.modelCode, 'SR47-1-N.06');
  assert.equal(row1.orderQty, 96);
  assert.equal(row1.movements.length, 4);
  assert.deepEqual(
    row1.movements.map((m) => `${m.type}:${m.date}:${m.qty}`),
    [
      '入仓:2026-01-14:48',
      '装柜:2026-03-14:48',
      '入仓:2026-06-25:48',
      '装柜:2026-07-22:48',
    ]
  );

  const row2 = res.rows[1];
  assert.equal(row2.cancelledQty, 10);
  assert.equal(row2.note, '尾数10个取消');
  assert.equal(row2.movements.length, 2);
  assert.equal(row2.movements[0].type, '入仓');
  assert.equal(row2.movements[0].qty, 40);
  assert.equal(row2.movements[1].type, '装柜');
  assert.equal(row2.movements[1].qty, 40);

  const row3 = res.rows[2];
  assert.equal(row3.declaredStock, 100);
  assert.equal(row3.movements.length, 1);
  assert.equal(row3.movements[0].type, '入仓');
  assert.equal(row3.movements[0].qty, 100);
});

test('parseMasterOrderMatrix falls back to summary totals and balances missing inbound when outbound exists', () => {
  const matrix: unknown[][] = [
    ['日期', '采购单号', '供应商', '产品状态', '项目', '产品编号', '采购总数', '装柜总数', '入仓总数', '在仓数', '最新欠数', '备注'],
    ['2025/8/15', 'CTN-20250815', '宏达', '有尾数', 'MHW', 'AC63303', 100, 40, 0, 20, 40, ''],
  ];

  const res = parseMasterOrderMatrix(matrix, 2026);
  assert.equal(res.detected, true);
  assert.equal(res.rowCount, 1);
  const r = res.rows[0];
  assert.equal(r.supplierName, '宏达');
  const inSum = r.movements.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
  const outSum = r.movements.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
  assert.equal(outSum, 40);
  assert.equal(inSum, 60); // 40 outbound + 20 stock
});

test('parseMasterOrderMatrix returns detected=false for non-matching sheets', () => {
  const res = parseMasterOrderMatrix([['姓名', '电话'], ['张三', '12345']]);
  assert.equal(res.detected, false);
  assert.equal(res.rows.length, 0);
});
