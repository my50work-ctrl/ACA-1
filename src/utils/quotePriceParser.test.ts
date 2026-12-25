import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isQuotePriceSheet, parseQuotePriceMatrix } from './quotePriceParser.ts';
import type { Supplier } from '../types.ts';

const SUPPLIERS: Supplier[] = [
  {
    id: 'sup_runde',
    workspaceId: 'main',
    name: '润德',
    fullName: '润德卫浴有限公司',
    code: '0038A',
    contact: '',
    phone: '',
    note: '',
    active: true,
    createdBy: 'test',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'sup_chuangxiang',
    workspaceId: 'main',
    name: '创想',
    fullName: '创想卫浴有限公司',
    code: '0023A',
    contact: '',
    phone: '',
    note: '',
    active: true,
    createdBy: 'test',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

describe('quotePriceParser', () => {
  it('detects 润德 采购成本价表 and ignores packing lists', () => {
    const quoteMatrix = [
      ['润德 采购成本价表', '', '', '', '', '', '', '', ''],
      ['申请日期: 2026/10/5', '', '', '', '货币：人民币（不含税价）', '', '', '', ''],
      ['生产企业', '产品名称', '产品图片', 'SKU', '', '', '现价', '新价', '调整原因'],
      ['', '', '', 'ACA', 'AQ', 'NORICO', '', '', ''],
      ['润德', '浴室挂件', '', 'SS0103', 'CH0103.SA', '', '', 22, '新供应商调价'],
    ];
    assert.equal(isQuotePriceSheet(quoteMatrix, '润德总价表.xlsx'), true);

    const packingMatrix = [
      ['AQ装箱单', '', '', '', '', ''],
      ['供应商：创想', '', '', '', '', ''],
      ['材质', '产品名称', 'SKU型号', '套/箱', '外箱尺寸(Cm)', '毛重/箱'],
      ['304', '衣钩', 'BUYG6507.TR', 50, '42*32*19', 5.4],
    ];
    assert.equal(isQuotePriceSheet(packingMatrix, '创想-AQ装箱单.xlsx'), false);
  });

  it('parses merged ACA/AQ/NORICO SKU headers and extracts only supplier + model + pre-tax price', () => {
    const matrix = [
      ['润德 采购成本价表', '', '', '', '', '', '', '', ''],
      ['申请日期: 2026/10/5', '', '', '', '货币：人民币（不含税价）', '', '', '', ''],
      ['生产企业', '产品名称', '产品图片', 'SKU', '', '', '现价', '新价', '调整原因'],
      ['', '', '', 'ACA', 'AQ', 'NORICO', '', '', ''],
      ['润德', '皂碟架（忽略）', 'img', 'SS0103', 'CH0103.SA', '', '', 22, '新供应商调价'],
      ['润德', '纸巾架（忽略）', '', 'SS2147-1-N', 'CH2147-1.SH.N', 'SR47-1-N.01', 18.5, '', '保持不变'],
      ['润德', '无价格行', '', 'SS9999', '', '', '', '', '待定'],
      ['创想', '多供应商测试', '', 'AC6313', 'CH6313.TR', '', 30, 28, '调价'],
    ];

    const res = parseQuotePriceMatrix(matrix, '润德总价表_采购成本价.xlsx', SUPPLIERS, 13);
    assert.equal(res.detected, true);
    assert.equal(res.isExclTax, true);
    assert.equal(res.supplierId, 'sup_runde');
    assert.equal(res.rows.length, 3);
    assert.equal(res.skippedRowCount, 1);

    // Row 1: new price wins (22), both ACA & AQ extracted
    assert.equal(res.rows[0].supplierId, 'sup_runde');
    assert.equal(res.rows[0].unitPriceExclTax, 22);
    assert.equal(res.rows[0].taxRate, 13);
    assert.equal(res.rows[0].invoiceUnitPrice, 24.86);
    assert.equal(res.rows[0].priceSource, 'new');
    assert.deepEqual(
      res.rows[0].modelCodes.map((m) => m.modelCode),
      ['SS0103', 'CH0103.SA']
    );

    // Row 2: blank new price falls back to current price (18.5), includes NORICO
    assert.equal(res.rows[1].unitPriceExclTax, 18.5);
    assert.equal(res.rows[1].priceSource, 'current');
    assert.deepEqual(
      res.rows[1].modelCodes.map((m) => m.modelCode),
      ['SS2147-1-N', 'CH2147-1.SH.N', 'SR47-1-N.01']
    );

    // Row 3: distinct supplier matched cleanly
    assert.equal(res.rows[2].supplierId, 'sup_chuangxiang');
    assert.equal(res.rows[2].unitPriceExclTax, 28);
  });

  it('does not treat header column 产品名称 after 生产企业 as supplier name', () => {
    const matrix = [
      ['采购成本价表', '', '', '', '', '', '', ''],
      ['申请日期: 2026/12/24', '', '', '', '货币：人民币（不含税价）', '', '', ''],
      ['生产企业', '产品名称', 'SKU', '', '', '现价', '新价', '调整原因'],
      ['', '', 'ACA', 'AQ', 'NORICO', '', '', ''],
      ['', '60CM双杆', 'AC6202', 'CH6202.TR', '', '', 42.5, '新报价'],
    ];
    assert.equal(isQuotePriceSheet(matrix, '产品报价单.xlsx'), true);
    const res = parseQuotePriceMatrix(matrix, '产品报价单.xlsx', SUPPLIERS, 13);
    assert.equal(res.detected, true);
    assert.equal(res.supplierName, '未指定');
    assert.equal(res.rows[0].supplierName, '未指定');
  });

  it('recognizes simple 4-column MAC型号 | AQ型号 | NOR型号 | 价格 sheet and deduplicates identical rows', () => {
    const matrix = [
      ['MAC型号', 'AQ型号', 'NOR型号', '价格'],
      ['AC6301', 'CH6301.TR', '', 48.5],
      ['AC6302-8', 'CH6302.8.TR', '', 76],
      ['AC6302-8', 'CH6302.8.TR', '', 76],
      ['AC6401', 'CH6401.TR', 'AR41.01', 72],
      ['AC6401-8BUYG', 'BUYG6401.8.TR', 'AR41-8.04', ''],
    ];

    assert.equal(isQuotePriceSheet(matrix, '6.30明细.xlsx'), true);
    const res = parseQuotePriceMatrix(matrix, '6.30明细.xlsx', SUPPLIERS, 13);
    assert.equal(res.detected, true);
    assert.equal(res.rows.length, 3);
    assert.equal(res.skippedRowCount, 1);

    assert.equal(res.rows[0].unitPriceExclTax, 48.5);
    assert.deepEqual(
      res.rows[0].modelCodes.map((m) => `${m.projectHint}:${m.modelCode}:${m.colorKey}`),
      ['MAC:AC6301:chrome', 'AQ:CH6301.TR:chrome']
    );

    assert.equal(res.rows[2].unitPriceExclTax, 72);
    assert.deepEqual(
      res.rows[2].modelCodes.map((m) => `${m.projectHint}:${m.modelCode}:${m.colorKey}`),
      ['MAC:AC6401:chrome', 'AQ:CH6401.TR:chrome', 'NOR:AR41.01:chrome']
    );
  });
});


