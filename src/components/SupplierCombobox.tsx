import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import type { Supplier } from '../types';
import { matchSupplierFuzzyScore } from './InlineSupplierCombobox';

export interface SupplierComboboxProps {
  suppliers: Supplier[];
  value: string; // 'ALL' or supplierId
  onChange: (value: string) => void;
  compact?: boolean;
}

export const SupplierCombobox: React.FC<SupplierComboboxProps> = ({
  suppliers,
  value,
  onChange,
  compact = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedSupplier = useMemo(
    () => (value === 'ALL' ? null : suppliers.find((s) => s.id === value) || null),
    [suppliers, value]
  );

  const displayLabel = selectedSupplier
    ? selectedSupplier.code
      ? `${selectedSupplier.code} · ${selectedSupplier.name}`
      : selectedSupplier.name
    : '全部供应商';

  const filteredSuppliers = useMemo(() => {
    const q = query.trim();
    if (!q) return suppliers;
    return suppliers
      .map((s) => ({ s, score: matchSupplierFuzzyScore(s, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.s);
  }, [suppliers, query]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  return (
    <div ref={containerRef} className="relative w-full">
      <div
        className={`flex items-center rounded-lg border bg-slate-50 transition-colors ${
          open ? 'border-blue-500 ring-2 ring-blue-100 bg-white' : 'border-slate-300 hover:border-slate-400'
        } ${compact ? 'h-8 px-2' : 'h-10 px-3'}`}
      >
        <span className="text-[11px] font-bold text-slate-500 mr-1.5 shrink-0 select-none">
          供应商
        </span>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-label="选择供应商（切换后三张表一起筛选）"
          value={open ? query : displayLabel}
          placeholder="全部供应商 / 搜编码或名称"
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          onChange={(e) => {
            if (!open) setOpen(true);
            setQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              setQuery('');
              inputRef.current?.blur();
            } else if (e.key === 'Enter' && open) {
              e.preventDefault();
              if (!query.trim()) {
                onChange('ALL');
              } else if (filteredSuppliers.length > 0) {
                onChange(filteredSuppliers[0].id);
              }
              setOpen(false);
              setQuery('');
            }
          }}
          className="w-full min-w-0 bg-transparent text-xs font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none cursor-pointer"
        />
        {value !== 'ALL' && !open && (
          <button
            type="button"
            aria-label="清除供应商筛选"
            onClick={() => onChange('ALL')}
            className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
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
          className="text-slate-500 hover:text-slate-800 p-0.5 cursor-pointer shrink-0"
        >
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 rounded-lg border border-slate-200 bg-white shadow-xl max-h-64 overflow-y-auto py-1 text-xs">
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              onChange('ALL');
              setOpen(false);
              setQuery('');
            }}
            className={`w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-slate-50 cursor-pointer ${
              value === 'ALL' ? 'bg-blue-50 text-blue-900 font-bold' : 'text-slate-800 font-medium'
            }`}
          >
            <span>全部供应商</span>
            {value === 'ALL' && <Check className="w-3.5 h-3.5 text-blue-600" />}
          </button>
          {filteredSuppliers.length === 0 ? (
            <div className="px-3 py-2 text-slate-400 text-center">无匹配供应商</div>
          ) : (
            filteredSuppliers.map((sup) => (
              <button
                key={sup.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(sup.id);
                  setOpen(false);
                  setQuery('');
                }}
                className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer ${
                  value === sup.id ? 'bg-blue-50 text-blue-900 font-bold' : 'text-slate-800'
                }`}
              >
                <span className="truncate font-mono">
                  {sup.code ? `${sup.code} · ${sup.name}` : sup.name}
                </span>
                {value === sup.id && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
};
