import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeColumnViewportLayout,
  ensureColumnVisibleOffset,
  offsetFromRatio,
} from './columnSnap.ts';

test('computeColumnViewportLayout fits exact whole columns without clipping', () => {
  const layout = computeColumnViewportLayout({
    viewportWidth: 237,
    totalCols: 10,
    minColWidth: 58,
    desiredOffset: 0,
  });
  assert.equal(layout.visibleCount, 4);
  assert.equal(layout.maxOffset, 6);
  assert.equal(layout.offset, 0);
  assert.equal(layout.endIndex, 4);
  assert.ok(Math.abs(layout.colWidthPx * layout.visibleCount - 237) < 0.001);
});

test('computeColumnViewportLayout clamps offset when viewport widens or totalCols shrinks', () => {
  const layout = computeColumnViewportLayout({
    viewportWidth: 400,
    totalCols: 6,
    minColWidth: 58,
    desiredOffset: 5,
  });
  assert.equal(layout.visibleCount, 6);
  assert.equal(layout.maxOffset, 0);
  assert.equal(layout.offset, 0);
  assert.equal(layout.endIndex, 6);
});

test('computeColumnViewportLayout handles empty columns and tiny viewports', () => {
  const empty = computeColumnViewportLayout({
    viewportWidth: 240,
    totalCols: 0,
    minColWidth: 58,
    desiredOffset: 3,
  });
  assert.equal(empty.visibleCount, 0);
  assert.equal(empty.maxOffset, 0);
  assert.equal(empty.offset, 0);

  const tiny = computeColumnViewportLayout({
    viewportWidth: 40,
    totalCols: 5,
    minColWidth: 58,
    desiredOffset: 99,
  });
  assert.equal(tiny.visibleCount, 1);
  assert.equal(tiny.maxOffset, 4);
  assert.equal(tiny.offset, 4);
  assert.equal(tiny.endIndex, 5);
});

test('offsetFromRatio snaps strictly to integer column indices', () => {
  assert.equal(offsetFromRatio(-0.2, 5), 0);
  assert.equal(offsetFromRatio(0.49, 5), 2);
  assert.equal(offsetFromRatio(0.51, 5), 3);
  assert.equal(offsetFromRatio(1.4, 5), 5);
  assert.equal(offsetFromRatio(0.5, 0), 0);
});

test('ensureColumnVisibleOffset brings out-of-view pinned column cleanly into range', () => {
  assert.equal(
    ensureColumnVisibleOffset({ targetIndex: 1, currentOffset: 3, visibleCount: 4, maxOffset: 6 }),
    1
  );
  assert.equal(
    ensureColumnVisibleOffset({ targetIndex: 8, currentOffset: 2, visibleCount: 4, maxOffset: 6 }),
    5
  );
  assert.equal(
    ensureColumnVisibleOffset({ targetIndex: 4, currentOffset: 2, visibleCount: 4, maxOffset: 6 }),
    2
  );
});
