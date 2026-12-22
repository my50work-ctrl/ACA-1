import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import type { Supplier } from '../types';
import { filterSuppliersFuzzy } from '../utils/supplierSearch';

interface SupplierComboboxProps {
  suppliers: Supplier[];
  value: string; // 'ALL' or supplier.id
  onChange: (supplierId: string) => void;
  label?: string;
  compact?: boolean;
}

export const SupplierCombobox: React.FC<SupplierComboboxProps> = ({
  suppliers,
  value,
  onChange,
  label = '选择供应商（切换后三张表一起筛选）',
  compact = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedSupplier = useMemo(
    () => (value === 'ALL' ? null : suppliers.find((s) => s.id === value) || null),
    [suppliers, value]
  );

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const displayLabel = selectedSupplier
    ? `${selectedSupplier.name}${!selectedSupplier.active ? '（已停用）' : ''}`
    : '全部供应商';

  // When opened via click without typing, show ALL suppliers immediately.
  // Once user types, filter fuzzily.
  const filteredSuppliers = useMemo(() => filterSuppliersFuzzy(suppliers, query), [suppliers, query]);

  const showAllOption = !query.trim() || '全部供应商'.includes(query.trim()) || '全部'.includes(query.trim());

  const options = useMemo(() => {
    const list: { id: string; label: string; sub?: string; inactive?: boolean }[] = [];
    if (showAllOption) {
      list.push({ id: 'ALL', label: '全部供应商', sub: `共 ${suppliers.length} 家` });
    }
    for (const s of filteredSuppliers) {
      list.push({
        id: s.id,
        label: s.name,
        sub: [s.contact, s.note].filter(Boolean).join(' · ') || undefined,
        inactive: !s.active,
      });
    }
    return list;
  }, [filteredSuppliers, showAllOption, suppliers.length]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const handleOpen = () => {
    setOpen(true);
    setQuery('');
  };

  const handleSelect = (id: string) => {
    onChange(id);
    setOpen(false);
    setQuery('');
    inputRef.current?.blur();
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange('ALL');
    setQuery('');
    setOpen(true);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
      inputRef.current?.blur();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (options.length ? (prev + 1) % options.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (options.length ? (prev - 1 + options.length) % options.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = options[activeIndex];
      if (target) handleSelect(target.id);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full">
      {!compact && (
        <span className="block text-sm font-semibold text-slate-700 mb-1.5">{label}</span>
      )}
      <div className="relative flex items-center">
        {compact && (
          <span
            className={`pointer-events-none absolute left-2.5 text-xs font-semibold select-none ${
              value !== 'ALL' && !open ? 'text-indigo-200' : 'text-indigo-700'
            }`}
          >
            供应商
          </span>
        )}
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          title={label}
          aria-label={label}
          aria-expanded={open}
          aria-autocomplete="list"
          value={open ? query : displayLabel}
          placeholder={
            open
              ? compact
                ? '搜索供应商...'
                : `当前：${displayLabel}（输入关键字筛选）`
              : '选择供应商...'
          }
          onFocus={handleOpen}
          onClick={handleOpen}
          onChange={(e) => {
            if (!open) setOpen(true);
            setQuery(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          className={`w-full font-semibold border focus:outline-none focus:ring-2 focus:ring-indigo-500/35 transition-colors ${
            compact
              ? 'h-8 pl-[50px] pr-12 py-1 text-sm rounded-lg'
              : 'min-h-[48px] sm:min-h-[50px] pl-4 pr-16 py-2 text-base sm:text-lg rounded-xl'
          } ${
            open
              ? 'bg-white border-indigo-500 text-slate-900 placeholder:font-normal placeholder:text-slate-400 shadow-sm'
              : value !== 'ALL' && compact
                ? 'bg-indigo-600 border-indigo-700 text-white cursor-pointer shadow-xs'
                : 'bg-indigo-50/75 border-indigo-200 text-slate-900 hover:bg-indigo-50 hover:border-indigo-300 cursor-pointer'
          }`}
        />

        <div className={`absolute ${compact ? 'right-1' : 'right-2'} top-1/2 -translate-y-1/2 flex items-center gap-0.5`}>
          {(value !== 'ALL' || query) && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="清空供应商筛选"
              className={`${compact ? 'w-6 h-6' : 'w-7 h-7'} flex items-center justify-center rounded-md text-slate-400 hover:text-slate-800 hover:bg-slate-200 cursor-pointer`}
            >
              <X className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label="展开供应商列表"
            onClick={() => {
              if (open) {
                setOpen(false);
                setQuery('');
              } else {
                setOpen(true);
                setQuery('');
                inputRef.current?.focus();
              }
            }}
            className={`${compact ? 'w-6 h-6' : 'w-7 h-7'} flex items-center justify-center rounded-md text-slate-500 hover:text-slate-800 cursor-pointer`}
          >
            <ChevronDown className={`${compact ? 'w-4 h-4' : 'w-5 h-5'} transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && (
        <ul
          role="listbox"
          aria-label="供应商列表"
          className="absolute z-40 left-0 right-0 mt-1.5 max-h-72 overflow-y-auto bg-white border border-slate-300 rounded-xl shadow-lg py-1"
        >
          {options.length === 0 ? (
            <li className="px-4 py-3 text-sm sm:text-base text-slate-500 text-center">
              没有找到匹配“{query}”的供应商
            </li>
          ) : (
            options.map((opt, idx) => {
              const selected = opt.id === value;
              const active = idx === activeIndex;
              return (
                <li
                  key={opt.id}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(opt.id);
                  }}
                  className={`px-4 py-2.5 flex items-center justify-between gap-2 cursor-pointer text-base ${
                    active ? 'bg-blue-50 text-blue-900' : 'text-slate-800'
                  } ${selected ? 'font-bold' : 'font-medium'}`}
                >
                  <div className="min-w-0">
                    <div className="truncate">
                      {opt.label}
                      {opt.inactive && (
                        <span className="ml-1.5 text-xs font-normal text-slate-500">（已停用）</span>
                      )}
                    </div>
                    {opt.sub && <div className="text-xs font-normal text-slate-500 truncate">{opt.sub}</div>}
                  </div>
                  {selected && <Check className="w-4 h-4 text-blue-700 shrink-0" />}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
};
