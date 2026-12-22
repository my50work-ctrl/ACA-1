import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSpreadsheet,
  ShieldAlert,
} from 'lucide-react';
import { Modal } from './Modal';

export interface ExportReviewStat {
  label: string;
  value: string | number;
  tone?: 'default' | 'blue' | 'emerald' | 'amber' | 'rose' | 'indigo';
}

export interface ExportReviewDetails {
  title?: string;
  exportType: string;
  fileName: string;
  supplierScope: string;
  isMultiSupplier?: boolean;
  projectScope?: string;
  versionLabel?: string;
  stats: ExportReviewStat[];
  highlights?: string[];
  warnings?: string[];
  confirmLabel?: string;
  onConfirm: () => void;
}

interface ExportReviewModalProps {
  review: ExportReviewDetails | null;
  onClose: () => void;
}

const STAT_TONE_CLASS: Record<NonNullable<ExportReviewStat['tone']>, string> = {
  default: 'bg-slate-50 border-slate-200 text-slate-900',
  blue: 'bg-blue-50/80 border-blue-200 text-blue-900',
  emerald: 'bg-emerald-50/80 border-emerald-200 text-emerald-900',
  amber: 'bg-amber-50/90 border-amber-300 text-amber-950',
  rose: 'bg-rose-50/80 border-rose-200 text-rose-900',
  indigo: 'bg-indigo-50/80 border-indigo-200 text-indigo-900',
};

const STAT_LABEL_CLASS: Record<NonNullable<ExportReviewStat['tone']>, string> = {
  default: 'text-slate-500',
  blue: 'text-blue-700',
  emerald: 'text-emerald-700',
  amber: 'text-amber-800',
  rose: 'text-rose-700',
  indigo: 'text-indigo-700',
};

export const ExportReviewModal: React.FC<ExportReviewModalProps> = ({ review, onClose }) => {
  if (!review) return null;

  const hasWarnings =
    Boolean(review.isMultiSupplier) || Boolean(review.warnings && review.warnings.length > 0);

  const handleConfirm = () => {
    const fn = review.onConfirm;
    onClose();
    fn();
  };

  return (
    <Modal
      open={Boolean(review)}
      onClose={onClose}
      size="lg"
      title={review.title || '导出前审核提醒'}
      subtitle="请仔细核对以下即将导出的内容范围与数量，确认无误后再下载发给供应商或外部人员。"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-100 cursor-pointer"
          >
            返回修改
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className={`min-h-[40px] px-5 py-1.5 rounded-lg text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs ${
              hasWarnings
                ? 'bg-amber-600 hover:bg-amber-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            <Download className="w-4 h-4" />
            {review.confirmLabel || '确认无误并导出'}
          </button>
        </>
      }
    >
      <div className="space-y-3.5">
        {/* 文件与范围摘要 */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-lg bg-blue-100 border border-blue-200 text-blue-700 inline-flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-bold text-blue-700">{review.exportType}</div>
                <div className="text-sm font-mono font-bold text-slate-900 break-all">
                  {review.fileName}
                </div>
              </div>
            </div>
            {review.versionLabel && (
              <span className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs font-mono font-bold shrink-0">
                {review.versionLabel}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
            <span
              className={`px-2.5 py-1 rounded-md border font-semibold ${
                review.isMultiSupplier
                  ? 'bg-amber-100 border-amber-400 text-amber-950'
                  : 'bg-white border-slate-300 text-slate-800'
              }`}
            >
              供应商范围：{review.supplierScope}
            </span>
            {review.projectScope && (
              <span className="px-2.5 py-1 rounded-md border bg-sky-50 border-sky-200 text-sky-900 font-semibold">
                项目范围：{review.projectScope}
              </span>
            )}
          </div>
        </div>

        {/* 风险警告区 */}
        {hasWarnings && (
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50/90 p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-sm font-bold text-amber-950">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              <span>重要防错提醒</span>
            </div>
            <ul className="space-y-1 text-xs sm:text-sm text-amber-900 list-disc pl-5">
              {review.isMultiSupplier && (
                <li className="font-bold">
                  当前导出包含多家供应商的数据！如果准备发给单个供应商，请先返回筛选指定供应商，避免泄露其他供应商订单信息。
                </li>
              )}
              {(review.warnings || []).map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* 关键数据汇总 */}
        {review.stats.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 tabular-nums">
            {review.stats.map((st, idx) => {
              const tone = st.tone || 'default';
              return (
                <div
                  key={`${st.label}-${idx}`}
                  className={`rounded-lg border px-3 py-2 ${STAT_TONE_CLASS[tone]}`}
                >
                  <div className={`text-[11px] font-medium ${STAT_LABEL_CLASS[tone]}`}>
                    {st.label}
                  </div>
                  <div className="text-lg font-extrabold leading-tight mt-0.5">{st.value}</div>
                </div>
              );
            })}
          </div>
        )}

        {/* 本次导出内容清单 */}
        {review.highlights && review.highlights.length > 0 && (
          <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
              <FileCheck2 className="w-4 h-4 text-emerald-700" />
              <span>本次导出内容核对</span>
            </div>
            <ul className="space-y-1 text-xs sm:text-sm text-slate-700">
              {review.highlights.map((h, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{h}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!hasWarnings && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <AlertTriangle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>导出后文件仅在本地生成，系统不会自动对外发送，请核对无误后再转发。</span>
          </div>
        )}
      </div>
    </Modal>
  );
};
