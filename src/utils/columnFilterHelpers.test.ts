import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFilterCounts,
  EMPTY_FILTER_TOKEN,
  getDuplicateValues,
  getUniqueValues,
  initDraftSelection,
  invertSelection,
  matchesColumnFilter,
  NONE_FILTER_SENTINEL,
  normalizeFilterSelection,
  selectionMatchesValues,
} from './columnFilterHelpers.ts';

test('buildFilterCounts counts occurrences per value accurately', () => {
  const counts = buildFilterCounts([
    'NOR-PO20240514',
    'NOR-PO20250514',
    'NOR-PO20240514',
    EMPTY_FILTER_TOKEN,
    EMPTY_FILTER_TOKEN,
  ]);
  assert.equal(counts['NOR-PO20240514'], 2);
  assert.equal(counts['NOR-PO20250514'], 1);
  assert.equal(counts[EMPTY_FILTER_TOKEN], 2);
});

test('getDuplicateValues and getUniqueValues ignore empty/placeholder tokens', () => {
  const options = ['PO-A', 'PO-B', 'PO-C', '—', EMPTY_FILTER_TOKEN];
  const counts = buildFilterCounts([
    'PO-A',
    'PO-A',
    'PO-B',
    'PO-C',
    'PO-C',
    'PO-C',
    '—',
    '—',
    EMPTY_FILTER_TOKEN,
    EMPTY_FILTER_TOKEN,
  ]);

  assert.deepEqual(getDuplicateValues(options, counts), ['PO-A', 'PO-C']);
  assert.deepEqual(getUniqueValues(options, counts), ['PO-B']);
});

test('initDraftSelection defaults to all selected when no filter is active', () => {
  const opts = ['A', 'B', 'C'];
  assert.deepEqual(Array.from(initDraftSelection(opts, [])), ['A', 'B', 'C']);
  assert.deepEqual(Array.from(initDraftSelection(opts, [NONE_FILTER_SENTINEL])), []);
  assert.deepEqual(Array.from(initDraftSelection(opts, ['B', 'UNKNOWN'])), ['B']);
});

test('invertSelection flips only visible options and preserves hidden ones', () => {
  const current = new Set(['A', 'C']);
  const invertedVisible = invertSelection(['A', 'B'], current);
  assert.deepEqual(Array.from(invertedVisible).sort(), ['B', 'C']);

  const all = ['A', 'B', 'C'];
  const fullInv = invertSelection(all, new Set(['A']));
  assert.deepEqual(Array.from(fullInv).sort(), ['B', 'C']);
});

test('normalizeFilterSelection collapses full selection to [] and empty to sentinel', () => {
  const opts = ['A', 'B', 'C'];
  assert.deepEqual(normalizeFilterSelection(opts, new Set(['A', 'B', 'C'])), []);
  assert.deepEqual(normalizeFilterSelection(opts, new Set()), [NONE_FILTER_SENTINEL]);
  assert.deepEqual(normalizeFilterSelection(opts, new Set(['B'])), ['B']);
});

test('matchesColumnFilter and selectionMatchesValues work reliably', () => {
  assert.equal(matchesColumnFilter(undefined, 'A'), true);
  assert.equal(matchesColumnFilter([], 'A'), true);
  assert.equal(matchesColumnFilter([NONE_FILTER_SENTINEL], 'A'), false);
  assert.equal(matchesColumnFilter(['A', 'B'], 'A'), true);
  assert.equal(matchesColumnFilter(['A', 'B'], 'C'), false);

  assert.equal(selectionMatchesValues(new Set(['A', 'C']), ['A', 'C']), true);
  assert.equal(selectionMatchesValues(new Set(['A']), ['A', 'C']), false);
  assert.equal(selectionMatchesValues(new Set(), []), false);
});
