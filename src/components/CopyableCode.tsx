import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface CopyableCodeProps {
  value: string;
  className?: string;
  label?: string;
  inline?: boolean;
  darkBg?: boolean;
}

function fallbackCopyText(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const CopyableCode: React.FC<CopyableCodeProps> = ({
  value,
  className = '',
  label,
  inline = true,
  darkBg = false,
}) => {
  const [copied, setCopied] = useState(false);

  if (!value || value === '—') {
    return <span className={className}>{value || '—'}</span>;
  }

  const handleCopy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        ok = true;
      } else {
        ok = fallbackCopyText(value);
      }
    } catch {
      ok = fallbackCopyText(value);
    }
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={copied ? `已复制：${value}` : `点击复制${label ? label : ''}：${value}`}
      aria-label={`复制${label || ''}${value}`}
      className={`group/copy ${
        inline ? 'inline-flex' : 'flex'
      } items-center ${copied ? 'gap-1' : 'gap-0 group-hover/copy:gap-1 group-focus-visible/copy:gap-1'} text-inherit rounded px-1 -mx-1 py-0.5 -my-0.5 transition-colors cursor-pointer select-text ${
        copied
          ? darkBg
            ? 'bg-emerald-500/25 text-emerald-200'
            : 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-300'
          : darkBg
            ? 'hover:bg-white/10'
            : 'hover:bg-blue-50/90 hover:text-blue-800'
      } ${className}`}
    >
      <span className="truncate">{value}</span>
      {copied ? (
        <span
          className={`inline-flex items-center gap-0.5 text-[10px] font-sans font-bold shrink-0 ${
            darkBg ? 'text-emerald-200' : 'text-emerald-700'
          }`}
        >
          <Check className="w-3 h-3" />
          已复制
        </span>
      ) : (
        <Copy
          className={`h-3 shrink-0 transition-all w-0 opacity-0 group-hover/copy:w-3 group-hover/copy:opacity-80 group-focus-visible/copy:w-3 group-focus-visible/copy:opacity-100 ${
            darkBg ? 'text-slate-300' : 'text-blue-500'
          }`}
        />
      )}
    </button>
  );
};
