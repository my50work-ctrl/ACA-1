import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDateFilterTree,
  computeGroupCheckState,
  filterDateTreeByQuery,
  parseDateParts,
  toggleGroupSelection,
} from './dateFilterTree.ts';

test('parseDateParts parses ISO and slash dates with year', () => {
  assert.deepEqual(parseDateParts('2026-10-25'), { year: '2026', month: '10', day: '25' });
  assert.deepEqual(parseDateParts('2026/11/2'), { year: '2026', month: '11', day: '02' });
  assert.equal(parseDateParts('10/25'), null);
  assert.equal(parseDateParts('（空）'), null);
});

test('buildDateFilterTree groups dates into sorted Year -> Month -> Day hierarchy', () => {
  const tree = buildDateFilterTree([
    '2026/12/5',
    '2025/12/20',
    '2026/10/25',
    '2026/11/12',
    '2026/11/2',
    '（空）',
  ]);

  assert.equal(tree.hasEmpty, true);
  assert.equal(tree.years.length, 2);
  assert.equal(tree.years[0].label, '2025年');
  assert.equal(tree.years[1].label, '2026年');
  assert.deepEqual(
    tree.years[1].months.map((m) => m.label),
    ['10月', '11月', '12月']
  );
  assert.deepEqual(
    tree.years[1].months[1].days.map((d) => ({ value: d.value, label: d.label })),
    [
      { value: '2026/11/2', label: '2日' },
      { value: '2026/11/12', label: '12日' },
    ]
  );
});

test('computeGroupCheckState and toggleGroupSelection handle partial and full selection', () => {
  const monthValues = ['2026/11/2', '2026/11/12'];
  assert.equal(computeGroupCheckState(monthValues, new Set(['2026/11/2'])), 'indeterminate');
  assert.equal(computeGroupCheckState(monthValues, new Set(monthValues)), 'checked');
  assert.equal(computeGroupCheckState(monthValues, new Set()), 'unchecked');

  // Toggle indeterminate -> checks all
  const checkedAll = toggleGroupSelection(monthValues, new Set(['2026/11/2']));
  assert.deepEqual(Array.from(checkedAll).sort(), ['2026/11/12', '2026/11/2']);

  // Toggle checked -> unchecks all
  const unchecked = toggleGroupSelection(monthValues, checkedAll);
  assert.equal(unchecked.size, 0);
});

test('filterDateTreeByQuery filters by month, year, or empty label', () => {
  const tree = buildDateFilterTree(['2025/12/20', '2026/11/2', '2026/11/12', '（空）']);
  const m11 = filterDateTreeByQuery(tree, '11月');
  assert.equal(m11.years.length, 1);
  assert.equal(m11.years[0].year, '2026');
  assert.deepEqual(m11.years[0].values, ['2026/11/2', '2026/11/12']);

  const emptyOnly = filterDateTreeByQuery(tree, '空');
  assert.equal(emptyOnly.years.length, 0);
  assert.equal(emptyOnly.hasEmpty, true);
});
