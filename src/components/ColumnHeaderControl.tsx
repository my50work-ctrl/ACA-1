import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Copy,
  Filter,
  FlipHorizontal2,
  Sparkles,
  X,
} from 'lucide-react';
import {
  buildDateFilterTree,
  computeGroupCheckState,
  filterDateTreeByQuery,
  toggleGroupSelection,
  type CheckState,
} from '../utils/dateFilterTree';
import {
  EMPTY_FILTER_TOKEN,
  getDuplicateValues,
  getUniqueValues,
  initDraftSelection,
  invertSelection,
  NONE_FILTER_SENTINEL,
  normalizeFilterSelection,
  selectionMatchesValues,
} from '../utils/columnFilterHelpers';

export type SortDirection = 'asc' | 'desc';

export interface TableSortState {
  key: string;
  dir: SortDirection;
}

interface TriCheckboxProps {
  state: CheckState;
  onChange: () => void;
  ariaLabel?: string;
}

const TriCheckbox: React.FC<TriCheckboxProps> = ({ state, onChange, ariaLabel }) => {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = state === 'indeterminate';
    }
  }, [state]);

  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={ariaLabel}
      checked={state === 'checked'}
      onChange={onChange}
      className="w-3.5 h-3.5 accent-blue-700 shrink-0 cursor-pointer"
    />
  );
};

interface ColumnHeaderControlProps {
  label: string;
  subLabel?: string;
  sortKey: string;
  currentSort: TableSortState | null;
  onSortChange: (next: TableSortState | null) => void;
  filterOptions?: string[];
  filterCounts?: Record<string, number>;
  selectedValues?: string[]; // empty/undefined = all selected (all shown)
  onFilterChange?: (nextValues: string[]) => void;
  align?: 'left' | 'center' | 'right';
  isDateColumn?: boolean;
  iconLayout?: 'stacked' | 'inline';
}

export const ColumnHeaderControl: React.FC<ColumnHeaderControlProps> = ({
  label,
  subLabel,
  sortKey,
  currentSort,
  onSortChange,
  filterOptions,
  filterCounts,
  selectedValues = [],
  onFilterChange,
  align = 'center',
  isDateColumn = false,
  iconLayout = 'stacked',
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [draftSet, setDraftSet] = useState<Set<string>>(new Set());
  const [expandedYears, setExpandedYears] = useState<Set<string>>(new Set());
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(new Set());
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const isSorted = currentSort?.key === sortKey;
  const sortDir = isSorted ? currentSort.dir : null;
  const hasFilter = selectedValues.length > 0;
  const canFilter = Boolean(filterOptions && onFilterChange && filterOptions.length > 0);
  const hasCounts = Boolean(filterCounts);

  const allOptions = useMemo(() => filterOptions || [], [filterOptions]);

  const fullDateTree = useMemo(() => {
    if (!isDateColumn || !filterOptions) return null;
    return buildDateFilterTree(filterOptions, EMPTY_FILTER_TOKEN);
  }, [isDateColumn, filterOptions]);

  const visibleDateTree = useMemo(() => {
    if (!fullDateTree) return null;
    return filterDateTreeByQuery(fullDateTree, search);
  }, [fullDateTree, search]);

  const visibleOptions = useMemo(() => {
    if (!filterOptions || isDateColumn) return [];
    const q = search.trim().toLowerCase();
    if (!q) return filterOptions;
    return filterOptions.filter((opt) => opt.toLowerCase().includes(q));
  }, [filterOptions, search, isDateColumn]);

  const currentVisibleValues = useMemo(
    () => (isDateColumn && visibleDateTree ? visibleDateTree.allValues : visibleOptions),
    [isDateColumn, visibleDateTree, visibleOptions]
  );

  const duplicateValues = useMemo(() => {
    if (!filterCounts) return [];
    return getDuplicateValues(allOptions, filterCounts);
  }, [allOptions, filterCounts]);

  const uniqueValues = useMemo(() => {
    if (!filterCounts) return [];
    return getUniqueValues(allOptions, filterCounts);
  }, [allOptions, filterCounts]);

  const initializeDraft = () => {
    setDraftSet(initDraftSelection(allOptions, selectedValues, NONE_FILTER_SENTINEL));

    if (fullDateTree) {
      setExpandedYears(
        fullDateTree.years.length <= 2
          ? new Set(fullDateTree.years.map((y) => y.year))
          : new Set()
      );
      setExpandedMonths(new Set());
    }
  };

  useEffect(() => {
    if (!open) return;
    const popWidth = isDateColumn ? 296 : 272;
    const updatePosition = () => {
      if (!btnRef.current) return;
      const rect = btnRef.current.getBoundingClientRect();
      let left = rect.left;
      if (left + popWidth > window.innerWidth - 12) {
        left = Math.max(12, window.innerWidth - popWidth - 12);
      }
      const maxH = isDateColumn ? 430 : 390;
      setPopoverPos({
        top: Math.min(rect.bottom + 6, Math.max(12, window.innerHeight - maxH)),
        left: Math.max(12, left),
      });
    };
    updatePosition();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popRef.current &&
        !popRef.current.contains(target) &&
        btnRef.current &&
        !btnRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, isDateColumn]);

  const cycleSort = () => {
    if (!isSorted) onSortChange({ key: sortKey, dir: 'asc' });
    else if (sortDir === 'asc') onSortChange({ key: sortKey, dir: 'desc' });
    else onSortChange(null);
  };

  const commitFilter = () => {
    if (!onFilterChange) return;
    onFilterChange(normalizeFilterSelection(allOptions, draftSet, NONE_FILTER_SENTINEL));
    setOpen(false);
  };

  const handleInvert = () => {
    setDraftSet((prev) => invertSelection(currentVisibleValues, prev));
  };

  const handleSelectDuplicates = () => {
    if (duplicateValues.length === 0) return;
    setDraftSet(new Set(duplicateValues));
  };

  const handleSelectUniques = () => {
    if (uniqueValues.length === 0) return;
    setDraftSet(new Set(uniqueValues));
  };

  const handleSelectOnly = (values: string[], e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!onFilterChange || values.length === 0) return;
    onFilterChange(normalizeFilterSelection(allOptions, new Set(values), NONE_FILTER_SENTINEL));
    setOpen(false);
  };

  const toggleDraftItem = (value: string) => {
    setDraftSet((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };

  const toggleExpandYear = (year: string) => {
    setExpandedYears((prev) => {
      const next = new Set(prev);
      if (next.has(year)) next.delete(year);
      else next.add(year);
      return next;
    });
  };

  const toggleExpandMonth = (monthKey: string) => {
    setExpandedMonths((prev) => {
      const next = new Set(prev);
      if (next.has(monthKey)) next.delete(monthKey);
      else next.add(monthKey);
      return next;
    });
  };

  const isSearchingDate = Boolean(isDateColumn && search.trim());
  const isOnlyDuplicates =
    duplicateValues.length < allOptions.length &&
    selectionMatchesValues(draftSet, duplicateValues);
  const isOnlyUniques =
    uniqueValues.length < allOptions.length &&
    selectionMatchesValues(draftSet, uniqueValues);
  const activeFilterCount =
    selectedValues.length === 1 && selectedValues[0] === NONE_FILTER_SENTINEL
      ? 0
      : selectedValues.length;

  const selectedInAllCount = allOptions.filter((opt) => draftSet.has(opt)).length;

  const justifyClass =
    align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start';

  const renderCountBadge = (value: string) => {
    if (!filterCounts) return null;
    const count = filterCounts[value] || 0;
    if (count <= 0) return null;
    if (count >= 2 && value !== EMPTY_FILTER_TOKEN && value !== '—' && value !== '') {
      return (
        <span className="ml-auto px-1.5 py-0 rounded bg-amber-100 text-amber-800 border border-amber-200/80 text-[10px] font-bold tabular-nums shrink-0">
          ×{count}
        </span>
      );
    }
    return (
      <span className="ml-auto text-[10px] text-slate-400 tabular-nums shrink-0">
        {count}
      </span>
    );
  };

  const stackedAlignClass =
    align === 'right' ? 'items-end' : align === 'center' ? 'items-center' : 'items-start';

  const sortIcon =
    sortDir === 'asc' ? (
      <ArrowUp className="w-2.5 h-2.5 text-blue-700 shrink-0" />
    ) : sortDir === 'desc' ? (
      <ArrowDown className="w-2.5 h-2.5 text-blue-700 shrink-0" />
    ) : (
      <ArrowUpDown className="w-2.5 h-2.5 text-slate-400 shrink-0" />
    );

  const filterBtn = canFilter ? (
    <button
      ref={btnRef}
      type="button"
      onClick={() => {
        if (!open) {
          setSearch('');
          initializeDraft();
        }
        setOpen((v) => !v);
      }}
      aria-label={`筛选 ${label}`}
      title={hasFilter ? `已筛选 ${activeFilterCount} 项` : `点击筛选 ${label}`}
      className={`p-0.5 rounded hover:bg-black/5 cursor-pointer shrink-0 transition-colors inline-flex items-center justify-center ${
        hasFilter ? 'bg-blue-100 text-blue-800 ring-1 ring-blue-300' : 'text-slate-400 hover:text-slate-700'
      }`}
    >
      <Filter className="w-2.5 h-2.5" />
    </button>
  ) : null;

  return (
    <div
      className={
        iconLayout === 'stacked'
          ? `inline-flex flex-col ${stackedAlignClass} gap-0.5 max-w-full`
          : `inline-flex items-center gap-0.5 max-w-full ${justifyClass}`
      }
    >
      {iconLayout === 'stacked' ? (
        <>
          <button
            type="button"
            onClick={cycleSort}
            title={`点击排序（当前：${sortDir === 'asc' ? '升序' : sortDir === 'desc' ? '降序' : '默认'}）`}
            className={`text-xs font-semibold leading-tight whitespace-nowrap cursor-pointer rounded px-0.5 py-0 hover:bg-black/5 transition-colors ${
              isSorted ? 'text-blue-800' : ''
            }`}
          >
            {label}
            {subLabel && (
              <span className="block text-[10px] font-normal text-slate-500 mt-0.5">{subLabel}</span>
            )}
          </button>
          <div className="inline-flex items-center gap-0.5">
            <button
              type="button"
              onClick={cycleSort}
              aria-label={`排序 ${label}`}
              title={`点击排序（当前：${sortDir === 'asc' ? '升序' : sortDir === 'desc' ? '降序' : '默认'}）`}
              className={`p-0.5 rounded hover:bg-black/5 cursor-pointer shrink-0 transition-colors inline-flex items-center justify-center ${
                isSorted ? 'bg-blue-50 text-blue-700' : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              {sortIcon}
            </button>
            {filterBtn}
          </div>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={cycleSort}
            title={`点击排序（当前：${sortDir === 'asc' ? '升序' : sortDir === 'desc' ? '降序' : '默认'}）`}
            className={`inline-flex items-center gap-0.5 rounded px-0.5 py-0.5 hover:bg-black/5 cursor-pointer whitespace-nowrap transition-colors ${
              isSorted ? 'text-blue-800' : ''
            }`}
          >
            <span className="leading-tight">
              {label}
              {subLabel && (
                <span className="block text-[11px] font-normal text-slate-500">{subLabel}</span>
              )}
            </span>
            {sortIcon}
          </button>
          {filterBtn}
        </>
      )}

      {open &&
        canFilter &&
        createPortal(
          <div
            ref={popRef}
            style={{ top: popoverPos.top, left: popoverPos.left }}
            className={`fixed z-[100] ${
              isDateColumn ? 'w-[296px]' : 'w-[272px]'
            } bg-white border border-slate-300 rounded-xl shadow-2xl p-2.5 text-left font-normal text-slate-800`}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-900 truncate">
                {label} · 排序与筛选
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-0.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
                aria-label="关闭筛选菜单"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 mb-2 pb-2 border-b border-slate-200">
              <button
                type="button"
                onClick={() => {
                  onSortChange({ key: sortKey, dir: 'asc' });
                  setOpen(false);
                }}
                className={`py-1 px-2 rounded-md border text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer ${
                  isSorted && sortDir === 'asc'
                    ? 'bg-blue-50 border-blue-500 text-blue-900'
                    : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <ArrowUp className="w-3 h-3" />
                {isDateColumn ? '从早到晚' : '升序'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onSortChange({ key: sortKey, dir: 'desc' });
                  setOpen(false);
                }}
                className={`py-1 px-2 rounded-md border text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer ${
                  isSorted && sortDir === 'desc'
                    ? 'bg-blue-50 border-blue-500 text-blue-900'
                    : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <ArrowDown className="w-3 h-3" />
                {isDateColumn ? '从晚到早' : '降序'}
              </button>
            </div>

            {(isDateColumn || allOptions.length > 5) && (
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isDateColumn ? '搜索年 / 月 / 日...' : '输入关键字搜索...'}
                className="w-full mb-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            )}

            {/* 快捷筛选按钮：反选 / 重复项 / 唯一项 */}
            <div className="flex flex-wrap items-center gap-1 mb-2">
              <button
                type="button"
                onClick={handleInvert}
                disabled={currentVisibleValues.length === 0}
                title="翻转当前列表中每一项的勾选状态"
                className="h-6 px-2 rounded-md border border-slate-300 bg-slate-50 text-slate-700 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-900 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <FlipHorizontal2 className="w-3 h-3" />
                反选
              </button>

              {hasCounts && (
                <>
                  <button
                    type="button"
                    onClick={handleSelectDuplicates}
                    disabled={duplicateValues.length === 0}
                    title={
                      duplicateValues.length > 0
                        ? `仅勾选出现 2 次及以上的重复项（${duplicateValues.length} 项）`
                        : '当前列无重复项'
                    }
                    className={`h-6 px-2 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      isOnlyDuplicates
                        ? 'bg-amber-500 border-amber-600 text-white shadow-xs'
                        : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                    }`}
                  >
                    <Copy className="w-3 h-3" />
                    重复项
                    <span className="tabular-nums opacity-85">({duplicateValues.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSelectUniques}
                    disabled={uniqueValues.length === 0}
                    title={
                      uniqueValues.length > 0
                        ? `仅勾选只出现 1 次的唯一项（${uniqueValues.length} 项）`
                        : '当前列无唯一项'
                    }
                    className={`h-6 px-2 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      isOnlyUniques
                        ? 'bg-teal-600 border-teal-700 text-white shadow-xs'
                        : 'bg-teal-50 border-teal-300 text-teal-900 hover:bg-teal-100'
                    }`}
                  >
                    <Sparkles className="w-3 h-3" />
                    唯一项
                    <span className="tabular-nums opacity-85">({uniqueValues.length})</span>
                  </button>
                </>
              )}
            </div>

            {isDateColumn && visibleDateTree ? (
              <div className="max-h-52 overflow-y-auto space-y-0.5 mb-2 pr-0.5 border border-slate-200 rounded-lg p-1.5 bg-slate-50/40">
                {visibleDateTree.allValues.length === 0 ? (
                  <div className="py-4 text-center text-xs text-slate-400">没有匹配日期</div>
                ) : (
                  <>
                    {/* （全选） */}
                    <label className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-blue-50/60 cursor-pointer text-xs font-semibold text-slate-900 border-b border-slate-200/70 mb-1">
                      <TriCheckbox
                        ariaLabel="全选日期"
                        state={computeGroupCheckState(visibleDateTree.allValues, draftSet)}
                        onChange={() =>
                          setDraftSet((prev) =>
                            toggleGroupSelection(visibleDateTree.allValues, prev)
                          )
                        }
                      />
                      <span>(全选)</span>
                    </label>

                    {/* 年 -> 月 -> 日 折叠树 */}
                    {visibleDateTree.years.map((yr) => {
                      const yrExpanded = isSearchingDate || expandedYears.has(yr.year);
                      const yrState = computeGroupCheckState(yr.values, draftSet);
                      return (
                        <div key={yr.year} className="select-none">
                          <div className="group/opt flex items-center gap-1 px-1 py-0.5 rounded hover:bg-blue-50/70">
                            <button
                              type="button"
                              onClick={() => toggleExpandYear(yr.year)}
                              aria-label={`${yrExpanded ? '折叠' : '展开'} ${yr.label}`}
                              className="w-4 h-4 inline-flex items-center justify-center rounded hover:bg-slate-200 text-slate-600 cursor-pointer shrink-0"
                            >
                              {yrExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <label className="flex items-center gap-1.5 flex-1 min-w-0 cursor-pointer text-xs font-semibold text-slate-900 py-0.5">
                              <TriCheckbox
                                ariaLabel={yr.label}
                                state={yrState}
                                onChange={() =>
                                  setDraftSet((prev) => toggleGroupSelection(yr.values, prev))
                                }
                              />
                              <span className="tabular-nums truncate">{yr.label}</span>
                            </label>
                            <button
                              type="button"
                              onClick={(e) => handleSelectOnly(yr.values, e)}
                              className="hidden group-hover/opt:inline-flex focus:inline-flex items-center h-5 px-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10.5px] font-semibold shrink-0 cursor-pointer whitespace-nowrap"
                              title={`仅筛选 ${yr.label}`}
                            >
                              仅此项
                            </button>
                          </div>

                          {yrExpanded && (
                            <div className="pl-5 space-y-0.5">
                              {yr.months.map((mo) => {
                                const moExpanded = isSearchingDate || expandedMonths.has(mo.key);
                                const moState = computeGroupCheckState(mo.values, draftSet);
                                return (
                                  <div key={mo.key}>
                                    <div className="group/opt flex items-center gap-1 px-1 py-0.5 rounded hover:bg-blue-50/70">
                                      <button
                                        type="button"
                                        onClick={() => toggleExpandMonth(mo.key)}
                                        aria-label={`${moExpanded ? '折叠' : '展开'} ${yr.label}${mo.label}`}
                                        className="w-4 h-4 inline-flex items-center justify-center rounded hover:bg-slate-200 text-slate-500 cursor-pointer shrink-0"
                                      >
                                        {moExpanded ? (
                                          <ChevronDown className="w-3.5 h-3.5" />
                                        ) : (
                                          <ChevronRight className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                      <label className="flex items-center gap-1.5 flex-1 min-w-0 cursor-pointer text-xs font-medium text-slate-800 py-0.5">
                                        <TriCheckbox
                                          ariaLabel={`${yr.label}${mo.label}`}
                                          state={moState}
                                          onChange={() =>
                                            setDraftSet((prev) =>
                                              toggleGroupSelection(mo.values, prev)
                                            )
                                          }
                                        />
                                        <span className="tabular-nums">{mo.label}</span>
                                        <span className="text-[11px] text-slate-400">
                                          ({mo.days.length})
                                        </span>
                                      </label>
                                      <button
                                        type="button"
                                        onClick={(e) => handleSelectOnly(mo.values, e)}
                                        className="hidden group-hover/opt:inline-flex focus:inline-flex items-center h-5 px-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10.5px] font-semibold shrink-0 cursor-pointer whitespace-nowrap"
                                        title={`仅筛选 ${yr.label}${mo.label}`}
                                      >
                                        仅此项
                                      </button>
                                    </div>

                                    {moExpanded && (
                                      <div className="pl-6 space-y-0.5">
                                        {mo.days.map((d) => {
                                          const checked = draftSet.has(d.value);
                                          return (
                                            <label
                                              key={d.value}
                                              className="group/opt flex items-center gap-1.5 px-1.5 py-0.5 rounded hover:bg-blue-50/70 cursor-pointer text-xs text-slate-700"
                                            >
                                              <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() => toggleDraftItem(d.value)}
                                                className="w-3.5 h-3.5 accent-blue-700 shrink-0 cursor-pointer"
                                              />
                                              <span className="tabular-nums">{d.label}</span>
                                              <span className="text-[10.5px] text-slate-400 tabular-nums truncate">
                                                {d.value}
                                              </span>
                                              <span className="ml-auto inline-flex items-center gap-1 shrink-0">
                                                <span className="group-hover/opt:hidden inline-flex">
                                                  {renderCountBadge(d.value)}
                                                </span>
                                                <button
                                                  type="button"
                                                  onClick={(e) => handleSelectOnly([d.value], e)}
                                                  className="hidden group-hover/opt:inline-flex focus:inline-flex items-center h-5 px-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10.5px] font-semibold cursor-pointer whitespace-nowrap"
                                                  title={`仅筛选 ${d.value}`}
                                                >
                                                  仅此项
                                                </button>
                                              </span>
                                            </label>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {visibleDateTree.otherValues.map((opt) => (
                      <label
                        key={opt}
                        className="group/opt flex items-center gap-2 px-6 py-0.5 rounded hover:bg-blue-50/70 cursor-pointer text-xs text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={draftSet.has(opt)}
                          onChange={() => toggleDraftItem(opt)}
                          className="w-3.5 h-3.5 accent-blue-700 shrink-0 cursor-pointer"
                        />
                        <span className="truncate min-w-0">{opt}</span>
                        <span className="ml-auto inline-flex items-center gap-1 shrink-0">
                          <span className="group-hover/opt:hidden inline-flex">
                            {renderCountBadge(opt)}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => handleSelectOnly([opt], e)}
                            className="hidden group-hover/opt:inline-flex focus:inline-flex items-center h-5 px-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10.5px] font-semibold cursor-pointer whitespace-nowrap"
                            title={`仅筛选 ${opt}`}
                          >
                            仅此项
                          </button>
                        </span>
                      </label>
                    ))}

                    {visibleDateTree.hasEmpty && (
                      <label className="group/opt flex items-center gap-2 px-6 py-0.5 rounded hover:bg-blue-50/70 cursor-pointer text-xs text-slate-500">
                        <input
                          type="checkbox"
                          checked={draftSet.has(EMPTY_FILTER_TOKEN)}
                          onChange={() => toggleDraftItem(EMPTY_FILTER_TOKEN)}
                          className="w-3.5 h-3.5 accent-blue-700 shrink-0 cursor-pointer"
                        />
                        <span>(空白)</span>
                        <span className="ml-auto inline-flex items-center gap-1 shrink-0">
                          <span className="group-hover/opt:hidden inline-flex">
                            {renderCountBadge(EMPTY_FILTER_TOKEN)}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => handleSelectOnly([EMPTY_FILTER_TOKEN], e)}
                            className="hidden group-hover/opt:inline-flex focus:inline-flex items-center h-5 px-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10.5px] font-semibold cursor-pointer whitespace-nowrap"
                            title="仅筛选空白项"
                          >
                            仅此项
                          </button>
                        </span>
                      </label>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto space-y-0.5 mb-2 border border-slate-200 rounded-lg p-1.5 bg-slate-50/40">
                {visibleOptions.length === 0 ? (
                  <div className="py-3 text-center text-xs text-slate-400">没有匹配项</div>
                ) : (
                  <>
                    {/* （全选） */}
                    <label className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-blue-50/60 cursor-pointer text-xs font-semibold text-slate-900 border-b border-slate-200/70 mb-1">
                      <TriCheckbox
                        ariaLabel="全选"
                        state={computeGroupCheckState(visibleOptions, draftSet)}
                        onChange={() =>
                          setDraftSet((prev) => toggleGroupSelection(visibleOptions, prev))
                        }
                      />
                      <span>(全选)</span>
                    </label>

                    {visibleOptions.map((opt) => {
                      const checked = draftSet.has(opt);
                      return (
                        <label
                          key={opt}
                          className="group/opt flex items-center gap-2 px-1.5 py-1 rounded hover:bg-blue-50/70 cursor-pointer text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDraftItem(opt)}
                            className="w-3.5 h-3.5 accent-blue-700 shrink-0 cursor-pointer"
                          />
                          <span className="truncate min-w-0">{opt || EMPTY_FILTER_TOKEN}</span>
                          <span className="ml-auto inline-flex items-center gap-1 shrink-0">
                            <span className="group-hover/opt:hidden inline-flex">
                              {renderCountBadge(opt)}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => handleSelectOnly([opt], e)}
                              className="hidden group-hover/opt:inline-flex focus:inline-flex items-center h-5 px-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10.5px] font-semibold cursor-pointer whitespace-nowrap"
                              title={`仅筛选 ${opt || EMPTY_FILTER_TOKEN}`}
                            >
                              仅此项
                            </button>
                          </span>
                        </label>
                      );
                    })}
                  </>
                )}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-slate-200 text-xs gap-2">
              <button
                type="button"
                onClick={() => {
                  onFilterChange?.([]);
                  setDraftSet(new Set(allOptions));
                }}
                className="px-2 py-1 rounded text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                清空筛选
              </button>
              <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                已选 {selectedInAllCount}/{allOptions.length}
              </span>
              <button
                type="button"
                onClick={commitFilter}
                className="px-3 py-1 rounded bg-blue-700 text-white font-semibold hover:bg-blue-800 cursor-pointer whitespace-nowrap"
              >
                确定
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
