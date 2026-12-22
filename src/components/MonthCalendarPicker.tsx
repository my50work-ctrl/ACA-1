import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';

interface MonthCalendarPickerProps {
  value: string; // 'ALL' | 'YYYY-MM' | 'YYYY-MM-DD'
  availableMonths: string[]; // sorted 'YYYY-MM' strings
  onChange: (next: string) => void;
  compact?: boolean;
  tone?: 'violet' | 'emerald' | 'blue';
  allLabel?: string;
  titleLabel?: string;
  ariaLabel?: string;
  /** Optional map of YYYY-MM-DD -> total qty; enables day-level calendar grid & exact active-date list. */
  dateQtyMap?: Record<string, number>;
  /** Optional map of YYYY-MM-DD -> distinct order item count for hover tooltips. */
  dateCountMap?: Record<string, number>;
  /** Optional subtle context hint shown inside popover when cross-filtered by the opposite pane. */
  scopeHint?: string;
}

const MONTH_LABELS = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月',
];

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

function formatCompactQty(qty: number): string {
  if (qty >= 10000) return `${(qty / 10000).toFixed(qty % 10000 === 0 ? 0 : 1)}w`;
  if (qty >= 1000) return `${(qty / 1000).toFixed(qty % 1000 === 0 ? 0 : 1)}k`;
  return String(qty);
}

function formatSelectedLabel(
  value: string,
  count: number,
  compact: boolean,
  allLabel?: string
): string {
  if (value === 'ALL') {
    if (allLabel) return allLabel;
    return compact ? `全部 (${count})` : `全部月份 (${count})`;
  }
  const dayMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dayMatch) {
    return compact
      ? `${dayMatch[2]}-${dayMatch[3]}`
      : `${dayMatch[1]}/${Number(dayMatch[2])}/${Number(dayMatch[3])}`;
  }
  const [y, m] = value.split('-');
  if (!y || !m) return value;
  return compact ? `${y.slice(2)}/${Number(m)}月` : `${y}年${Number(m)}月`;
}

function formatYearMonthShort(ym: string): string {
  const [y, m] = ym.split('-');
  if (!y || !m) return ym;
  return `${y.slice(2)}/${Number(m)}月`;
}

function shiftYearMonth(ym: string, delta: number): string {
  const [ys, ms] = ym.split('-');
  const y = Number(ys);
  const m = Number(ms);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return ym;
  const total = y * 12 + (m - 1) + delta;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

const TONE_STYLES = {
  violet: {
    btnActive: 'bg-violet-600 border-violet-700 text-white shadow-xs hover:bg-violet-700',
    btnIdle: 'bg-violet-50 border-violet-300 text-violet-900 hover:bg-violet-100',
    ring: 'focus:ring-violet-300',
    icon: 'text-violet-600',
    navHover: 'hover:bg-violet-50 hover:border-violet-300',
    cellActive: 'bg-violet-600 text-white border border-violet-700 shadow-xs cursor-pointer',
    cellIdle:
      'bg-violet-50/75 text-violet-950 border border-violet-200 hover:bg-violet-100 hover:border-violet-400 cursor-pointer',
    qtyText: 'text-violet-700',
    dot: 'bg-violet-500',
    allActive: 'bg-violet-600 text-white',
    allHover: 'hover:bg-violet-50 hover:text-violet-900',
    tabActive: 'bg-violet-600 text-white',
    chipActive: 'bg-violet-600 text-white border-violet-700',
    chipIdle: 'bg-violet-50 text-violet-900 border-violet-200 hover:bg-violet-100 hover:border-violet-400',
    hintBg: 'bg-violet-50/80 border-violet-200 text-violet-900',
    monthBtn: 'bg-violet-50 border-violet-300 text-violet-900 hover:bg-violet-100',
  },
  emerald: {
    btnActive: 'bg-emerald-700 border-emerald-800 text-white shadow-xs hover:bg-emerald-800',
    btnIdle: 'bg-white/85 border-emerald-300 text-emerald-900 hover:bg-white',
    ring: 'focus:ring-emerald-300',
    icon: 'text-emerald-600',
    navHover: 'hover:bg-emerald-50 hover:border-emerald-300',
    cellActive: 'bg-emerald-600 text-white border border-emerald-700 shadow-xs cursor-pointer',
    cellIdle:
      'bg-emerald-50/80 text-emerald-950 border border-emerald-200 hover:bg-emerald-100 hover:border-emerald-400 cursor-pointer',
    qtyText: 'text-emerald-700',
    dot: 'bg-emerald-500',
    allActive: 'bg-emerald-600 text-white',
    allHover: 'hover:bg-emerald-50 hover:text-emerald-900',
    tabActive: 'bg-emerald-700 text-white',
    chipActive: 'bg-emerald-700 text-white border-emerald-800',
    chipIdle: 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100 hover:border-emerald-400',
    hintBg: 'bg-emerald-50/85 border-emerald-200 text-emerald-900',
    monthBtn: 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100',
  },
  blue: {
    btnActive: 'bg-blue-700 border-blue-800 text-white shadow-xs hover:bg-blue-800',
    btnIdle: 'bg-white/85 border-blue-300 text-blue-900 hover:bg-white',
    ring: 'focus:ring-blue-300',
    icon: 'text-blue-600',
    navHover: 'hover:bg-blue-50 hover:border-blue-300',
    cellActive: 'bg-blue-600 text-white border border-blue-700 shadow-xs cursor-pointer',
    cellIdle:
      'bg-blue-50/80 text-blue-950 border border-blue-200 hover:bg-blue-100 hover:border-blue-400 cursor-pointer',
    qtyText: 'text-blue-700',
    dot: 'bg-blue-500',
    allActive: 'bg-blue-600 text-white',
    allHover: 'hover:bg-blue-50 hover:text-blue-900',
    tabActive: 'bg-blue-700 text-white',
    chipActive: 'bg-blue-700 text-white border-blue-800',
    chipIdle: 'bg-blue-50 text-blue-900 border-blue-200 hover:bg-blue-100 hover:border-blue-400',
    hintBg: 'bg-blue-50/85 border-blue-200 text-blue-900',
    monthBtn: 'bg-blue-50 border-blue-300 text-blue-900 hover:bg-blue-100',
  },
} as const;

export const MonthCalendarPicker: React.FC<MonthCalendarPickerProps> = ({
  value,
  availableMonths,
  onChange,
  compact = false,
  tone = 'violet',
  allLabel,
  titleLabel = '按日历选择月份',
  ariaLabel = '选择月份',
  dateQtyMap,
  dateCountMap,
  scopeHint,
}) => {
  const styles = TONE_STYLES[tone];
  const hasDayMode = Boolean(dateQtyMap);
  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'day' | 'month'>(hasDayMode ? 'day' : 'month');
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const activeDates = useMemo(() => {
    if (!dateQtyMap) return [];
    return Object.entries(dateQtyMap)
      .filter(([d, qty]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && qty > 0)
      .map(([d]) => d)
      .sort((a, b) => a.localeCompare(b));
  }, [dateQtyMap]);

  const activeDaysByMonth = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const d of activeDates) {
      const ym = d.slice(0, 7);
      if (!map[ym]) map[ym] = [];
      map[ym].push(d);
    }
    return map;
  }, [activeDates]);

  const effectiveMonths = useMemo(() => {
    if (!hasDayMode) return availableMonths;
    const set = new Set<string>(availableMonths);
    for (const ym of Object.keys(activeDaysByMonth)) {
      set.add(ym);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [hasDayMode, availableMonths, activeDaysByMonth]);

  const availableSet = useMemo(() => new Set(effectiveMonths), [effectiveMonths]);

  const availableYears = useMemo(() => {
    const yrs = new Set<number>();
    for (const ym of effectiveMonths) {
      const y = Number(ym.slice(0, 4));
      if (Number.isFinite(y) && y > 1900) yrs.add(y);
    }
    return Array.from(yrs).sort((a, b) => a - b);
  }, [effectiveMonths]);

  const defaultMonth = useMemo(() => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(value)) return value;
    if (effectiveMonths.length > 0) return effectiveMonths[0];
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, [value, effectiveMonths]);

  const [displayYear, setDisplayYear] = useState<number>(Number(defaultMonth.slice(0, 4)));
  const [displayMonth, setDisplayMonth] = useState<string>(defaultMonth);

  useEffect(() => {
    if (open) {
      setDisplayMonth(defaultMonth);
      setDisplayYear(Number(defaultMonth.slice(0, 4)));
      setViewMode(hasDayMode ? 'day' : 'month');
    }
  }, [open, defaultMonth, hasDayMode]);

  useEffect(() => {
    if (!open) return;
    const popW = hasDayMode ? 320 : 248;
    const updatePosition = () => {
      if (!btnRef.current) return;
      const rect = btnRef.current.getBoundingClientRect();
      const popH = popRef.current?.offsetHeight || (hasDayMode ? 430 : 262);
      let left = rect.left;
      if (left + popW > window.innerWidth - 12) {
        left = Math.max(12, window.innerWidth - popW - 12);
      }
      const top =
        rect.bottom + 6 + popH > window.innerHeight - 12
          ? Math.max(12, Math.min(window.innerHeight - popH - 12, rect.top - popH - 6))
          : rect.bottom + 6;
      setPos({ top: Math.max(12, top), left: Math.max(12, left) });
    };
    const raf = requestAnimationFrame(updatePosition);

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
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, hasDayMode, viewMode, displayMonth]);

  const calendarCells = useMemo(() => {
    const [ys, ms] = displayMonth.split('-');
    const y = Number(ys);
    const m = Number(ms);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return [];
    const first = new Date(y, m - 1, 1);
    const leadingBlanks = (first.getDay() + 6) % 7; // Monday first
    const daysInMonth = new Date(y, m, 0).getDate();
    const cells: Array<{ ymd: string | null; day: number }> = [];
    for (let i = 0; i < leadingBlanks; i++) {
      cells.push({ ymd: null, day: 0 });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ ymd, day: d });
    }
    return cells;
  }, [displayMonth]);

  const groupedMonthsAsc = useMemo(
    () => Object.keys(activeDaysByMonth).sort((a, b) => a.localeCompare(b)),
    [activeDaysByMonth]
  );

  const handleSelectMonth = (monthIndex: number) => {
    const mm = String(monthIndex + 1).padStart(2, '0');
    const ym = `${displayYear}-${mm}`;
    if (!availableSet.has(ym)) return;
    onChange(ym);
    setOpen(false);
  };

  const handleSelectDay = (ymd: string) => {
    onChange(ymd);
    setOpen(false);
  };

  const handleSelectWholeDisplayMonth = () => {
    onChange(displayMonth);
    setOpen(false);
  };

  const handleSelectAll = () => {
    onChange('ALL');
    setOpen(false);
  };

  const minYear = availableYears.length > 0 ? availableYears[0] : displayYear - 5;
  const maxYear =
    availableYears.length > 0 ? availableYears[availableYears.length - 1] : displayYear + 5;
  const canPrevYear = displayYear > minYear;
  const canNextYear = displayYear < maxYear;

  const isFiltered = value !== 'ALL';
  const displayMonthLabel = (() => {
    const [ys, ms] = displayMonth.split('-');
    return `${ys}年${Number(ms)}月`;
  })();
  const displayMonthHasData = (activeDaysByMonth[displayMonth]?.length || 0) > 0;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={
          isFiltered
            ? `当前筛选：${value}（点击查看精确到日的日历）`
            : hasDayMode
              ? `共 ${activeDates.length} 个有记录日期（点击查看精确到日的日历）`
              : `共 ${effectiveMonths.length} 个有记录月份`
        }
        onClick={() => setOpen((v) => !v)}
        className={`${
          compact ? 'h-[20px] px-1.5 text-[11px] rounded' : 'h-7 px-2 text-xs rounded-lg'
        } font-semibold border cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors focus:outline-none focus:ring-2 ${styles.ring} ${
          isFiltered ? styles.btnActive : styles.btnIdle
        }`}
      >
        <CalendarDays className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} />
        <span className="tabular-nums">
          {formatSelectedLabel(value, effectiveMonths.length, compact, allLabel)}
        </span>
        <ChevronDown
          className={`${compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label={titleLabel}
            style={{ top: pos.top, left: pos.left }}
            className={`fixed z-[110] ${hasDayMode ? 'w-[320px]' : 'w-[248px]'} max-w-[calc(100vw-24px)] bg-white border border-slate-300 rounded-xl shadow-2xl p-2.5 text-slate-800`}
          >
            {/* 顶部标题 + 按日/按月切换 + 关闭 */}
            <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200">
              <span className="text-xs font-bold text-slate-900 inline-flex items-center gap-1.5 whitespace-nowrap">
                <CalendarDays className={`w-3.5 h-3.5 ${styles.icon}`} />
                {titleLabel}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {hasDayMode && (
                  <div className="inline-flex rounded-md bg-slate-100 p-0.5 border border-slate-200 text-[10.5px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setViewMode('day')}
                      className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                        viewMode === 'day'
                          ? styles.tabActive
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      按日
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDisplayYear(Number(displayMonth.slice(0, 4)));
                        setViewMode('month');
                      }}
                      className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                        viewMode === 'month'
                          ? styles.tabActive
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      按月
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="关闭日历"
                  className="p-0.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {scopeHint && (
              <div
                className={`mb-2 px-2 py-1 rounded-md border text-[11px] font-medium leading-tight ${styles.hintBg}`}
              >
                {scopeHint}
              </div>
            )}

            {hasDayMode && viewMode === 'day' ? (
              <>
                {/* 月份切换 + 选整月 */}
                <div className="flex items-center justify-between gap-1.5 mb-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setDisplayMonth((m) => shiftYearMonth(m, -1))}
                      aria-label="上一个月"
                      className={`w-6 h-6 rounded-md border border-slate-200 bg-slate-50 ${styles.navHover} inline-flex items-center justify-center cursor-pointer transition-colors`}
                    >
                      <ChevronLeft className="w-3.5 h-3.5 text-slate-700" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDisplayYear(Number(displayMonth.slice(0, 4)));
                        setViewMode('month');
                      }}
                      title="点击切换到月份选择"
                      className="text-xs font-bold text-slate-900 tabular-nums px-1.5 py-0.5 rounded hover:bg-slate-100 cursor-pointer"
                    >
                      {displayMonthLabel}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDisplayMonth((m) => shiftYearMonth(m, 1))}
                      aria-label="下一个月"
                      className={`w-6 h-6 rounded-md border border-slate-200 bg-slate-50 ${styles.navHover} inline-flex items-center justify-center cursor-pointer transition-colors`}
                    >
                      <ChevronRight className="w-3.5 h-3.5 text-slate-700" />
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={!displayMonthHasData}
                    onClick={handleSelectWholeDisplayMonth}
                    className={`h-6 px-2 rounded-md border text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      value === displayMonth
                        ? styles.tabActive + ' border-transparent cursor-pointer'
                        : displayMonthHasData
                          ? styles.monthBtn + ' cursor-pointer'
                          : 'bg-slate-50 border-slate-200 text-slate-300 cursor-not-allowed'
                    }`}
                  >
                    选整月
                  </button>
                </div>

                {/* 星期标题 */}
                <div className="grid grid-cols-7 gap-1 mb-1">
                  {WEEKDAY_LABELS.map((w) => (
                    <div
                      key={w}
                      className="text-center text-[10.5px] font-semibold text-slate-400"
                    >
                      {w}
                    </div>
                  ))}
                </div>

                {/* 日历网格 */}
                <div className="grid grid-cols-7 gap-1 mb-2.5">
                  {calendarCells.map((cell, i) => {
                    if (!cell.ymd) {
                      return <div key={`blank-${i}`} className="h-9" />;
                    }
                    const qty = dateQtyMap?.[cell.ymd] || 0;
                    const count = dateCountMap?.[cell.ymd] || 0;
                    const hasData = qty > 0;
                    const isSelectedDay = value === cell.ymd;
                    const isInSelectedMonth = value === displayMonth && hasData;

                    return (
                      <button
                        key={cell.ymd}
                        type="button"
                        disabled={!hasData}
                        onClick={() => handleSelectDay(cell.ymd!)}
                        title={
                          hasData
                            ? `${cell.ymd}：${count > 0 ? `${count} 行，` : ''}合计 ${qty}（点击筛选该日）`
                            : `${cell.ymd} 无记录`
                        }
                        className={`h-9 rounded-md text-[11px] tabular-nums transition-all flex flex-col items-center justify-center leading-none ${
                          isSelectedDay
                            ? styles.cellActive
                            : isInSelectedMonth
                              ? `${styles.cellIdle} ring-1 ring-inset ring-current/30 font-bold`
                              : hasData
                                ? styles.cellIdle
                                : 'text-slate-300 bg-slate-50/40 cursor-not-allowed'
                        }`}
                      >
                        <span className={hasData ? 'font-bold' : 'font-normal'}>{cell.day}</span>
                        {hasData && (
                          <span
                            className={`text-[9px] mt-0.5 font-semibold ${
                              isSelectedDay ? 'text-white/90' : styles.qtyText
                            }`}
                          >
                            {formatCompactQty(qty)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* 全部有记录日期一览（跨月份一眼看清所有精确到日的日期） */}
                <div className="border-t border-slate-200 pt-2 mb-2">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-bold text-slate-700">
                      有记录日期一览（共 {activeDates.length} 天）
                    </span>
                    <span className="text-[10px] text-slate-400">点击直达该日</span>
                  </div>
                  {groupedMonthsAsc.length === 0 ? (
                    <div className="py-2 text-center text-[11px] text-slate-400 bg-slate-50 rounded-md border border-slate-100">
                      当前筛选条件下无记录日期
                    </div>
                  ) : (
                    <div className="max-h-[126px] overflow-y-auto space-y-1.5 pr-0.5">
                      {groupedMonthsAsc.map((ym) => {
                        const dates = activeDaysByMonth[ym];
                        const isViewing = ym === displayMonth;
                        return (
                          <div key={ym} className="flex items-start gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDisplayMonth(ym)}
                              title={`切换到 ${ym} 月历`}
                              className={`shrink-0 w-[44px] text-left text-[10.5px] font-bold tabular-nums pt-0.5 cursor-pointer hover:underline ${
                                isViewing ? styles.qtyText : 'text-slate-500'
                              }`}
                            >
                              {formatYearMonthShort(ym)}
                            </button>
                            <div className="flex flex-wrap gap-1 min-w-0 flex-1">
                              {dates.map((d) => {
                                const qty = dateQtyMap?.[d] || 0;
                                const count = dateCountMap?.[d] || 0;
                                const isSel = value === d;
                                return (
                                  <button
                                    key={d}
                                    type="button"
                                    onClick={() => handleSelectDay(d)}
                                    title={`${d}：${count > 0 ? `${count} 行，` : ''}合计 ${qty}`}
                                    className={`h-5 px-1.5 rounded border text-[10.5px] font-semibold tabular-nums cursor-pointer inline-flex items-center gap-0.5 whitespace-nowrap transition-colors ${
                                      isSel ? styles.chipActive : styles.chipIdle
                                    }`}
                                  >
                                    <span>{d.slice(5)}</span>
                                    <span className={isSel ? 'opacity-85' : 'opacity-70'}>
                                      ({formatCompactQty(qty)})
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                {/* 年份切换栏 */}
                <div className="flex items-center justify-between mb-2 px-1">
                  <button
                    type="button"
                    disabled={!canPrevYear}
                    onClick={() => setDisplayYear((y) => y - 1)}
                    aria-label="上一年"
                    className={`w-7 h-7 rounded-lg border border-slate-200 bg-slate-50 ${styles.navHover} disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center justify-center cursor-pointer transition-colors`}
                  >
                    <ChevronLeft className="w-4 h-4 text-slate-700" />
                  </button>
                  <span className="text-sm font-bold text-slate-900 tabular-nums">
                    {displayYear}年
                  </span>
                  <button
                    type="button"
                    disabled={!canNextYear}
                    onClick={() => setDisplayYear((y) => y + 1)}
                    aria-label="下一年"
                    className={`w-7 h-7 rounded-lg border border-slate-200 bg-slate-50 ${styles.navHover} disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center justify-center cursor-pointer transition-colors`}
                  >
                    <ChevronRight className="w-4 h-4 text-slate-700" />
                  </button>
                </div>

                {/* 12 个月份日历格 */}
                <div className="grid grid-cols-3 gap-1.5 mb-2.5">
                  {MONTH_LABELS.map((label, idx) => {
                    const mm = String(idx + 1).padStart(2, '0');
                    const ym = `${displayYear}-${mm}`;
                    const dayCount = activeDaysByMonth[ym]?.length || 0;
                    const hasData = availableSet.has(ym);
                    const isSelected = value === ym;

                    return (
                      <button
                        key={ym}
                        type="button"
                        disabled={!hasData}
                        onClick={() => handleSelectMonth(idx)}
                        title={
                          hasData
                            ? hasDayMode
                              ? `${ym}：共 ${dayCount} 天有记录（点击筛选整月）`
                              : `筛选 ${ym}`
                            : `${ym} 无记录`
                        }
                        className={`relative h-10 rounded-lg text-xs font-semibold tabular-nums transition-all flex flex-col items-center justify-center leading-tight ${
                          isSelected
                            ? styles.cellActive
                            : hasData
                              ? styles.cellIdle
                              : 'bg-slate-50 text-slate-300 border border-slate-100 cursor-not-allowed'
                        }`}
                      >
                        <span>{label}</span>
                        {hasData &&
                          (hasDayMode ? (
                            <span
                              className={`text-[9.5px] font-medium ${
                                isSelected ? 'text-white/90' : styles.qtyText
                              }`}
                            >
                              {dayCount}天
                            </span>
                          ) : (
                            !isSelected && (
                              <span className={`w-1 h-1 rounded-full ${styles.dot} mt-0.5`} />
                            )
                          ))}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* 底部：全部重置 */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-200 gap-2">
              <span className="text-[10.5px] text-slate-400 tabular-nums">
                {hasDayMode
                  ? `共 ${effectiveMonths.length} 个月 / ${activeDates.length} 天有记录`
                  : `共 ${effectiveMonths.length} 个有记录月份`}
              </span>
              <button
                type="button"
                onClick={handleSelectAll}
                className={`h-6 px-2.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  !isFiltered
                    ? styles.allActive
                    : `bg-slate-100 text-slate-700 ${styles.allHover} border border-slate-200`
                }`}
              >
                {hasDayMode ? '全部日期' : '全部月份'}
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
