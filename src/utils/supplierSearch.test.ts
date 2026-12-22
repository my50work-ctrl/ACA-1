import assert from 'node:assert/strict';
import test from 'node:test';
import type { Supplier } from '../types';
import { filterSuppliersFuzzy } from './supplierSearch';

const SAMPLE_SUPPLIERS: Supplier[] = [
  {
    workspaceId: 'main',
    id: 's1',
    name: '创想五金厂',
    contact: '张生',
    phone: '',
    note: 'AQ/TSI',
    active: true,
    createdBy: 'u1',
  },
  {
    workspaceId: 'main',
    id: 's2',
    name: '宏达塑胶制品',
    contact: '王经理',
    phone: '',
    note: 'MHW',
    active: true,
    createdBy: 'u1',
  },
  {
    workspaceId: 'main',
    id: 's3',
    name: '顺达包装',
    contact: '李姐',
    phone: '',
    note: 'NOR',
    active: true,
    createdBy: 'u1',
  },
];

test('filterSuppliersFuzzy returns all suppliers when query is empty', () => {
  assert.equal(filterSuppliersFuzzy(SAMPLE_SUPPLIERS, '').length, 3);
  assert.equal(filterSuppliersFuzzy(SAMPLE_SUPPLIERS, '   ').length, 3);
});

test('filterSuppliersFuzzy supports substring, contact, note, and ordered subsequence fuzzy matches', () => {
  assert.deepEqual(
    filterSuppliersFuzzy(SAMPLE_SUPPLIERS, '创').map((s) => s.id),
    ['s1']
  );
  // Ordered subsequence across skipped characters
  assert.deepEqual(
    filterSuppliersFuzzy(SAMPLE_SUPPLIERS, '创厂').map((s) => s.id),
    ['s1']
  );
  assert.deepEqual(
    filterSuppliersFuzzy(SAMPLE_SUPPLIERS, '王').map((s) => s.id),
    ['s2']
  );
  assert.deepEqual(
    filterSuppliersFuzzy(SAMPLE_SUPPLIERS, 'nor').map((s) => s.id),
    ['s3']
  );
});

test('filterSuppliersFuzzy ranks exact/prefix matches above partial matches', () => {
  const list: Supplier[] = [
    { workspaceId: 'main', id: 'a', name: '新顺达包装', contact: '', phone: '', note: '', active: true, createdBy: 'u1' },
    { workspaceId: 'main', id: 'b', name: '顺达', contact: '', phone: '', note: '', active: true, createdBy: 'u1' },
    { workspaceId: 'main', id: 'c', name: '顺达模具', contact: '', phone: '', note: '', active: true, createdBy: 'u1' },
  ];
  assert.deepEqual(
    filterSuppliersFuzzy(list, '顺达').map((s) => s.id),
    ['b', 'c', 'a']
  );
});
