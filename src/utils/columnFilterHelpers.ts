export const EMPTY_FILTER_TOKEN = '（空）';
export const NONE_FILTER_SENTINEL = '__NO_MATCH_SELECTED__';

const DEFAULT_IGNORE_TOKENS = ['', '—', '-', EMPTY_FILTER_TOKEN];

/**
 * Counts how many times each cell value appears across table rows.
 */
export function buildFilterCounts(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const val of values) {
    counts[val] = (counts[val] || 0) + 1;
  }
  return counts;
}

/**
 * Returns option values that appear 2 or more times in the dataset,
 * ignoring empty/placeholder tokens by default.
 */
export function getDuplicateValues(
  options: string[],
  counts: Record<string, number>,
  ignoreTokens: string[] = DEFAULT_IGNORE_TOKENS
): string[] {
  const ignored = new Set(ignoreTokens);
  return options.filter((opt) => !ignored.has(opt) && (counts[opt] || 0) >= 2);
}

/**
 * Returns option values that appear strictly once in the dataset,
 * ignoring empty/placeholder tokens by default.
 */
export function getUniqueValues(
  options: string[],
  counts: Record<string, number>,
  ignoreTokens: string[] = DEFAULT_IGNORE_TOKENS
): string[] {
  const ignored = new Set(ignoreTokens);
  return options.filter((opt) => !ignored.has(opt) && (counts[opt] || 0) === 1);
}

/**
 * Inverts the checked state for all currently visible options,
 * leaving hidden options untouched.
 */
export function invertSelection(
  visibleOptions: string[],
  currentSet: Set<string>
): Set<string> {
  const next = new Set(currentSet);
  for (const opt of visibleOptions) {
    if (next.has(opt)) next.delete(opt);
    else next.add(opt);
  }
  return next;
}

/**
 * Initializes draft checkbox selection when opening a filter popover.
 * Defaults to ALL checked when no filter is active (selectedValues empty).
 */
export function initDraftSelection(
  allOptions: string[],
  selectedValues: string[] = [],
  noneSentinel: string = NONE_FILTER_SENTINEL
): Set<string> {
  if (selectedValues.length === 0) {
    return new Set(allOptions);
  }
  if (selectedValues.length === 1 && selectedValues[0] === noneSentinel) {
    return new Set();
  }
  const validSet = new Set(allOptions);
  return new Set(selectedValues.filter((v) => validSet.has(v)));
}

/**
 * Normalizes a draft checkbox set back into stored selectedValues.
 * Empty array means "all selected" (no active filter).
 */
export function normalizeFilterSelection(
  allOptions: string[],
  draftSet: Set<string>,
  noneSentinel: string = NONE_FILTER_SENTINEL
): string[] {
  if (allOptions.length === 0) return [];
  const validSelected = allOptions.filter((opt) => draftSet.has(opt));
  if (validSelected.length === allOptions.length) return [];
  if (validSelected.length === 0) return [noneSentinel];
  return validSelected;
}

/**
 * Returns whether a column currently has an active filter applied.
 */
export function hasActiveColumnFilter(selectedValues?: string[]): boolean {
  return Boolean(selectedValues && selectedValues.length > 0);
}

/**
 * Checks whether a single cell value passes the column filter.
 */
export function matchesColumnFilter(
  selectedValues: string[] | undefined,
  value: string
): boolean {
  if (!selectedValues || selectedValues.length === 0) return true;
  return selectedValues.includes(value);
}

/**
 * Returns true if the given draft set matches the target value list exactly.
 */
export function selectionMatchesValues(
  draftSet: Set<string>,
  targetValues: string[]
): boolean {
  if (targetValues.length === 0) return false;
  if (draftSet.size !== targetValues.length) return false;
  return targetValues.every((v) => draftSet.has(v));
}
