export interface ColumnViewportLayout {
  visibleCount: number;
  maxOffset: number;
  offset: number;
  endIndex: number;
  colWidthPx: number;
}

/**
 * Compute how many complete columns fit in a viewport width so no cell is partially clipped.
 * When `viewportWidth` is positive and `totalCols` > 0, every visible column divides the
 * available width evenly (`colWidthPx = viewportWidth / visibleCount`).
 */
export function computeColumnViewportLayout(params: {
  viewportWidth: number;
  totalCols: number;
  minColWidth: number;
  desiredOffset: number;
}): ColumnViewportLayout {
  const { viewportWidth, totalCols, minColWidth, desiredOffset } = params;
  const safeTotal = Math.max(0, Math.floor(totalCols));
  const safeMin = Math.max(1, minColWidth);

  if (safeTotal === 0) {
    return {
      visibleCount: 0,
      maxOffset: 0,
      offset: 0,
      endIndex: 0,
      colWidthPx: safeMin,
    };
  }

  const rawVisible =
    viewportWidth > 0 ? Math.floor(viewportWidth / safeMin) : Math.min(safeTotal, 4);
  const visibleCount = Math.max(1, Math.min(safeTotal, rawVisible));
  const maxOffset = Math.max(0, safeTotal - visibleCount);
  const offset = Math.max(0, Math.min(maxOffset, Math.round(desiredOffset)));
  const endIndex = Math.min(safeTotal, offset + visibleCount);
  const colWidthPx = viewportWidth > 0 ? viewportWidth / visibleCount : safeMin;

  return {
    visibleCount,
    maxOffset,
    offset,
    endIndex,
    colWidthPx,
  };
}

/**
 * Convert a pointer drag fraction [0, 1] along a scrollbar track into a snapped integer column offset.
 */
export function offsetFromRatio(ratio: number, maxOffset: number): number {
  if (maxOffset <= 0) return 0;
  const clamped = Math.max(0, Math.min(1, ratio));
  return Math.round(clamped * maxOffset);
}

/**
 * Ensure a target column index is visible inside [currentOffset, currentOffset + visibleCount).
 */
export function ensureColumnVisibleOffset(params: {
  targetIndex: number;
  currentOffset: number;
  visibleCount: number;
  maxOffset: number;
}): number {
  const { targetIndex, currentOffset, visibleCount, maxOffset } = params;
  if (targetIndex < 0 || maxOffset <= 0 || visibleCount <= 0) return 0;
  if (targetIndex < currentOffset) {
    return Math.max(0, Math.min(maxOffset, targetIndex));
  }
  if (targetIndex >= currentOffset + visibleCount) {
    return Math.max(0, Math.min(maxOffset, targetIndex - visibleCount + 1));
  }
  return Math.max(0, Math.min(maxOffset, currentOffset));
}
