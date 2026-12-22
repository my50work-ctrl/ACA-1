export interface DateFilterDayNode {
  value: string;
  day: string;
  label: string;
}

export interface DateFilterMonthNode {
  key: string; // YYYY-MM
  month: string; // padded 01..12
  label: string; // e.g. 10月
  values: string[];
  days: DateFilterDayNode[];
}

export interface DateFilterYearNode {
  year: string;
  label: string; // e.g. 2026年
  values: string[];
  months: DateFilterMonthNode[];
}

export interface DateFilterTree {
  years: DateFilterYearNode[];
  hasEmpty: boolean;
  emptyToken: string;
  allValues: string[];
  otherValues: string[];
}

export type CheckState = 'checked' | 'unchecked' | 'indeterminate';

/** Parses YYYY-MM-DD, YYYY/M/D, or YYYY/MM/DD into normalized parts. */
export function parseDateParts(raw: string): {
  year: string;
  month: string;
  day: string;
} | null {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!m) return null;
  const year = m[1];
  const monthNum = Number(m[2]);
  const dayNum = Number(m[3]);
  if (monthNum < 1 || monthNum > 12 || dayNum < 1 || dayNum > 31) return null;
  return {
    year,
    month: String(monthNum).padStart(2, '0'),
    day: String(dayNum).padStart(2, '0'),
  };
}

/**
 * Builds an Excel-style collapsible Year -> Month -> Day tree from date option strings.
 * Preserves the original string values so filtering matches table data directly.
 */
export function buildDateFilterTree(
  options: string[],
  emptyToken = '（空）'
): DateFilterTree {
  const seen = new Set<string>();
  const yearMap = new Map<
    string,
    Map<string, DateFilterDayNode[]>
  >();
  let hasEmpty = false;
  const otherValues: string[] = [];
  const allValues: string[] = [];

  for (const opt of options) {
    if (seen.has(opt)) continue;
    seen.add(opt);
    allValues.push(opt);

    if (!opt || opt === emptyToken) {
      hasEmpty = true;
      continue;
    }

    const parts = parseDateParts(opt);
    if (!parts) {
      otherValues.push(opt);
      continue;
    }

    let monthMap = yearMap.get(parts.year);
    if (!monthMap) {
      monthMap = new Map();
      yearMap.set(parts.year, monthMap);
    }

    let days = monthMap.get(parts.month);
    if (!days) {
      days = [];
      monthMap.set(parts.month, days);
    }

    days.push({
      value: opt,
      day: parts.day,
      label: `${Number(parts.day)}日`,
    });
  }

  const years: DateFilterYearNode[] = Array.from(yearMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([year, monthMap]) => {
      const months: DateFilterMonthNode[] = Array.from(monthMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, days]) => {
          const sortedDays = [...days].sort((a, b) => a.day.localeCompare(b.day));
          return {
            key: `${year}-${month}`,
            month,
            label: `${Number(month)}月`,
            values: sortedDays.map((d) => d.value),
            days: sortedDays,
          };
        });
      return {
        year,
        label: `${year}年`,
        values: months.flatMap((m) => m.values),
        months,
      };
    });

  return {
    years,
    hasEmpty,
    emptyToken,
    allValues,
    otherValues: otherValues.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true })),
  };
}

/** Filters a date tree by search query (matches full string, year, month, or day). */
export function filterDateTreeByQuery(
  tree: DateFilterTree,
  rawQuery: string
): DateFilterTree {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return tree;

  const years: DateFilterYearNode[] = [];
  for (const yr of tree.years) {
    const yearMatches = yr.label.toLowerCase().includes(q) || yr.year.includes(q);
    const months: DateFilterMonthNode[] = [];
    for (const mo of yr.months) {
      const monthMatches =
        yearMatches ||
        mo.label.toLowerCase().includes(q) ||
        `${yr.year}/${Number(mo.month)}`.includes(q) ||
        `${yr.year}-${mo.month}`.includes(q);
      const days = monthMatches
        ? mo.days
        : mo.days.filter(
            (d) =>
              d.label.toLowerCase().includes(q) ||
              d.value.toLowerCase().includes(q)
          );
      if (days.length > 0) {
        months.push({
          ...mo,
          values: days.map((d) => d.value),
          days,
        });
      }
    }
    if (months.length > 0) {
      years.push({
        ...yr,
        values: months.flatMap((m) => m.values),
        months,
      });
    }
  }

  const hasEmpty =
    tree.hasEmpty &&
    (tree.emptyToken.toLowerCase().includes(q) || '空'.includes(q) || '空白'.includes(q));
  const otherValues = tree.otherValues.filter((v) => v.toLowerCase().includes(q));

  return {
    years,
    hasEmpty,
    emptyToken: tree.emptyToken,
    allValues: [
      ...years.flatMap((y) => y.values),
      ...otherValues,
      ...(hasEmpty ? [tree.emptyToken] : []),
    ],
    otherValues,
  };
}

export function computeGroupCheckState(
  groupValues: string[],
  selectedSet: Set<string>
): CheckState {
  if (groupValues.length === 0) return 'unchecked';
  let hit = 0;
  for (const v of groupValues) {
    if (selectedSet.has(v)) hit += 1;
  }
  if (hit === 0) return 'unchecked';
  if (hit === groupValues.length) return 'checked';
  return 'indeterminate';
}

export function toggleGroupSelection(
  groupValues: string[],
  selectedSet: Set<string>
): Set<string> {
  const next = new Set(selectedSet);
  const state = computeGroupCheckState(groupValues, selectedSet);
  if (state === 'checked') {
    for (const v of groupValues) next.delete(v);
  } else {
    for (const v of groupValues) next.add(v);
  }
  return next;
}
