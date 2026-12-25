import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, X } from 'lucide-react';
import type { Supplier } from '../types';

export interface InlineSupplierComboboxProps {
  suppliers: Supplier[];
  selectedSupplierId?: string;
  selectedSupplierName?: string;
  disabledSupplierIds?: Set<string>;
  disabledSupplierNames?: Set<string>;
  placeholder?: string;
  ariaLabel?: string;
  testId?: string;
  onSelect: (supplier: Supplier | null) => void;
}

export function formatSupplierOptionLabel(s: Supplier): string {
  return s.code ? `${s.code} · ${s.name}` : s.name;
}

export function formatSupplierShortLabel(s: Supplier): string {
  return (s.code || '').trim() || s.name;
}

/**
 * Fuzzy match a supplier by numeric/alpha code, short name, or full name:
 * 1) Direct substring match (highest priority)
 * 2) Multi-token AND match (space-separated tokens all appear)
 * 3) Ordered character subsequence match (e.g. "创卫" -> "创想卫浴", "09" -> "0099")
 */
export function matchSupplierFuzzyScore(supplier: Supplier, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;

  const code = (supplier.code || '').trim().toLowerCase();
  const name = (supplier.name || '').trim().toLowerCase();
  const full = (supplier.fullName || '').trim().toLowerCase();
  const combined = `${code} ${name} ${full}`.trim();

  if (code === q || name === q) return 100;
  if (code.startsWith(q)) return 90;
  if (name.startsWith(q)) return 85;
  if (code.includes(q)) return 75;
  if (name.includes(q) || full.includes(q)) return 70;

  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => combined.includes(t))) {
    return 60;
  }

  const isSubseq = (needle: string, haystack: string): boolean => {
    let i = 0;
    for (let j = 0; j < haystack.length && i < needle.length; j++) {
      if (haystack[j] === needle[i]) i++;
    }
    return i === needle.length;
  };
  if (code && isSubseq(q, code)) return 45;
  if (name && isSubseq(q, name)) return 40;
  if (full && isSubseq(q, full)) return 35;
  if (isSubseq(q, combined.replace(/\s+/g, ''))) return 30;
  return 0;
}

export const InlineSupplierCombobox: React.FC<InlineSupplierComboboxProps> = ({
  suppliers,
  selectedSupplierId,
  selectedSupplierName,
  disabledSupplierIds,
  disabledSupplierNames,
  placeholder = '搜编码/名称',
  ariaLabel = '选择供应商',
  testId,
  onSelect,
}) => {
  const selectedSupplier = useMemo(() => {
    if (selectedSupplierId) {
      const byId = suppliers.find((s) => s.id === selectedSupplierId);
      if (byId) return byId;
    }
    const raw = (selectedSupplierName || '').trim().toLowerCase();
    if (!raw) return undefined;
    return suppliers.find(
      (s) =>
        (s.code || '').trim().toLowerCase() === raw ||
        s.name.trim().toLowerCase() === raw ||
        (s.fullName || '').trim().toLowerCase() === raw
    );
  }, [suppliers, selectedSupplierId, selectedSupplierName]);

  const committedLabel = selectedSupplier
    ? formatSupplierShortLabel(selectedSupplier)
    : (selectedSupplierName || '').trim();

  const [open, setOpen] = useState(false);
  const [inputValue, setInputValue] = useState(committedLabel);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [popoverRect, setPopoverRect] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  } | null>(null);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setInputValue(committedLabel);
    }
  }, [committedLabel, open]);

  const isSupplierDisabled = (s: Supplier): boolean => {
    if (disabledSupplierIds?.has(s.id)) return true;
    const lowerName = s.name.trim().toLowerCase();
    const lowerCode = (s.code || '').trim().toLowerCase();
    if (disabledSupplierNames?.has(lowerName)) return true;
    if (lowerCode && disabledSupplierNames?.has(lowerCode)) return true;
    return false;
  };

  const filteredOptions = useMemo(() => {
    const query = open ? inputValue : '';
    const scored = suppliers
      .map((s) => ({
        supplier: s,
        score: matchSupplierFuzzyScore(s, query),
        disabled: isSupplierDisabled(s),
      }))
      .filter((x) => x.score > 0);
    scored.sort((a, b) => {
      if (a.disabled !== b.disabled && Math.abs(a.score - b.score) < 25) {
        return a.disabled ? 1 : -1;
      }
      if (b.score !== a.score) return b.score - a.score;
      return formatSupplierOptionLabel(a.supplier).localeCompare(
        formatSupplierOptionLabel(b.supplier),
        'zh-CN'
      );
    });
    return scored;
  }, [suppliers, inputValue, open, disabledSupplierIds, disabledSupplierNames]);

  const selectableIndices = useMemo(
    () =>
      filteredOptions
        .map((opt, idx) => (!opt.disabled ? idx : -1))
        .filter((idx) => idx >= 0),
    [filteredOptions]
  );

  useEffect(() => {
    if (!open) return;
    if (selectableIndices.length > 0) {
      setHighlightIndex(selectableIndices[0]);
    } else {
      setHighlightIndex(-1);
    }
  }, [open, inputValue, selectableIndices.length]);

  const updatePopoverPosition = () => {
    const el = wrapperRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < 210 && rect.top > 210;
    setPopoverRect({
      top: openUpward ? rect.top - 4 : rect.bottom + 2,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 228)),
      width: Math.max(rect.width, 210),
      openUpward,
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePopoverPosition();
    const onScrollOrResize = () => updatePopoverPosition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  const commitSupplier = (s: Supplier | null) => {
    onSelect(s);
    setInputValue(s ? formatSupplierShortLabel(s) : '');
    setOpen(false);
  };

  const handleOpen = () => {
    setOpen(true);
    setInputValue('');
    updatePopoverPosition();
  };

  const handleBlur = () => {
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setInputValue(committedLabel);
      setOpen(false);
      return;
    }
    const exact = filteredOptions.find(
      (opt) =>
        !opt.disabled &&
        ((opt.supplier.code || '').trim().toLowerCase() === trimmed.toLowerCase() ||
          opt.supplier.name.trim().toLowerCase() === trimmed.toLowerCase())
    );
    if (exact) {
      commitSupplier(exact.supplier);
    } else {
      setInputValue(committedLabel);
      setOpen(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        handleOpen();
        return;
      }
      if (selectableIndices.length === 0) return;
      const curPos = selectableIndices.indexOf(highlightIndex);
      const nextPos = curPos >= 0 ? (curPos + 1) % selectableIndices.length : 0;
      setHighlightIndex(selectableIndices[nextPos]);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open || selectableIndices.length === 0) return;
      const curPos = selectableIndices.indexOf(highlightIndex);
      const prevPos = curPos > 0 ? curPos - 1 : selectableIndices.length - 1;
      setHighlightIndex(selectableIndices[prevPos]);
    } else if (e.key === 'Enter') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        if (
          highlightIndex >= 0 &&
          filteredOptions[highlightIndex] &&
          !filteredOptions[highlightIndex].disabled
        ) {
          commitSupplier(filteredOptions[highlightIndex].supplier);
        } else if (selectableIndices.length === 1) {
          commitSupplier(filteredOptions[selectableIndices[0]].supplier);
        } else {
          setInputValue(committedLabel);
          setOpen(false);
        }
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setInputValue(committedLabel);
        setOpen(false);
        inputRef.current?.blur();
      }
    }
  };

  const tooltip = selectedSupplier
    ? formatSupplierOptionLabel(selectedSupplier)
    : committedLabel || placeholder;

  return (
    <div ref={wrapperRef} className="relative flex-1 min-w-0">
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          data-testid={testId}
          data-combobox-open={open ? 'true' : 'false'}
          title={tooltip}
          value={open ? inputValue : committedLabel}
          placeholder={committedLabel || placeholder}
          onFocus={handleOpen}
          onClick={() => {
            if (!open) handleOpen();
          }}
          onChange={(e) => {
            if (!open) setOpen(true);
            setInputValue(e.target.value);
          }}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className="w-full h-5 pl-1.5 pr-4 rounded border border-slate-300 bg-white text-[10px] font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-400 focus:border-indigo-400"
        />
        {open && inputValue ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label="清空搜索"
            onMouseDown={(e) => {
              e.preventDefault();
              setInputValue('');
              inputRef.current?.focus();
            }}
            className="absolute right-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-2.5 h-2.5" />
          </button>
        ) : (
          <ChevronDown className="w-2.5 h-2.5 text-slate-400 absolute right-1 pointer-events-none" />
        )}
      </div>

      {open &&
        popoverRect &&
        createPortal(
          <div
            role="listbox"
            data-testid={testId ? `${testId}-listbox` : undefined}
            style={{
              position: 'fixed',
              left: `${popoverRect.left}px`,
              width: `${popoverRect.width}px`,
              ...(popoverRect.openUpward
                ? { bottom: `${window.innerHeight - popoverRect.top}px` }
                : { top: `${popoverRect.top}px` }),
              zIndex: 9999,
            }}
            className="rounded-lg border border-slate-200 bg-white shadow-xl max-h-52 overflow-y-auto py-1 text-xs"
          >
            {filteredOptions.length === 0 ? (
              <div className="px-2.5 py-2 text-[11px] text-slate-400 text-center">
                无匹配供应商
              </div>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = selectedSupplier?.id === opt.supplier.id;
                const isHighlighted = idx === highlightIndex && !opt.disabled;
                return (
                  <div
                    key={opt.supplier.id}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={opt.disabled}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (opt.disabled) return;
                      commitSupplier(opt.supplier);
                    }}
                    onMouseEnter={() => {
                      if (!opt.disabled) setHighlightIndex(idx);
                    }}
                    className={`px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] ${
                      opt.disabled
                        ? 'text-slate-400 bg-slate-50/80 cursor-not-allowed'
                        : isHighlighted
                          ? 'bg-indigo-50 text-indigo-950 cursor-pointer'
                          : 'text-slate-800 hover:bg-slate-50 cursor-pointer'
                    }`}
                  >
                    <span className="truncate font-mono">
                      {opt.supplier.code ? (
                        <>
                          <strong className={opt.disabled ? 'text-slate-400' : 'text-sky-900'}>
                            {opt.supplier.code}
                          </strong>
                          <span className="text-slate-400 mx-1">·</span>
                          <span>{opt.supplier.name}</span>
                        </>
                      ) : (
                        opt.supplier.name
                      )}
                    </span>
                    {opt.disabled ? (
                      <span className="shrink-0 text-[10px] px-1 py-0.2 rounded bg-slate-200 text-slate-500 font-sans">
                        已存在
                      </span>
                    ) : isSelected ? (
                      <Check className="w-3 h-3 text-indigo-600 shrink-0" />
                    ) : null}
                  </div>
                );
              })
            )}
            {filteredOptions.length > 0 && selectableIndices.length === 0 && (
              <div className="px-2.5 py-1.5 border-t border-slate-100 text-[10.5px] text-amber-700 bg-amber-50/70">
                匹配到的供应商该颜色下已存在，请直接修改上方报价
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
};
