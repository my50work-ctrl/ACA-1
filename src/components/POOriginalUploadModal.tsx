import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { Modal } from './Modal';
import { useData } from '../context/DataContext';
import { sheetToMatrixWithIsoDates } from '../utils/excelUtils';
import {
  verifyPOOriginalFileAgainstOrders,
  type POFileMatchResult,
} from '../utils/poFileMatcher';
import { formatFileSize } from '../utils/fileVault';

interface POOriginalUploadModalProps {
  open: boolean;
  onClose: () => void;
}

interface AnalyzedPOFile {
  id: string;
  file: File;
  result: POFileMatchResult;
}

export const POOriginalUploadModal: React.FC<POOriginalUploadModalProps> = ({ open, onClose }) => {
  const { data, batchAssignVerifiedPOFiles, showFeedback } = useData();
  const [entries, setEntries] = useState<AnalyzedPOFile[]>([]);
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const archivedOrderIds = useMemo(
    () => new Set(data.poArchives.map((a) => a.orderId)),
    [data.poArchives]
  );

  const handleClose = () => {
    if (submitting) return;
    setEntries([]);
    onClose();
  };

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => /\.(xlsx|xls)$/i.test(f.name));
    if (!files.length) {
      showFeedback('warning', '请选择 .xlsx 或 .xls 格式的采购订单原件 Excel 文件。');
      return;
    }

    setParsing(true);
    try {
      const nextEntries: AnalyzedPOFile[] = [];
      for (const file of files) {
        try {
          const buffer = await file.arrayBuffer();
          const wb = XLSX.read(buffer, { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const matrix = ws ? sheetToMatrixWithIsoDates(ws) : [];
          const result = verifyPOOriginalFileAgainstOrders(
            file.name,
            matrix,
            data.orders,
            data.orderItems,
            archivedOrderIds
          );
          nextEntries.push({
            id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            file,
            result,
          });
        } catch {
          nextEntries.push({
            id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            file,
            result: {
              fileName: file.name,
              status: 'parse_error',
              recognizedOrderNo: '',
              recognizedSupplierName: '',
              recognizedProjectCode: '',
              alreadyHasOriginal: false,
              parsedItems: [],
              systemItems: [],
              diffs: [],
              summaryMessage: '无法读取该 Excel 文件，请确认文件未损坏且为标准 Excel 格式。',
            },
          });
        }
      }

      setEntries((prev) => {
        const existingNames = new Set(prev.map((p) => p.file.name));
        const filteredNew = nextEntries.filter((n) => !existingNames.has(n.file.name));
        return [...filteredNew, ...prev];
      });
    } finally {
      setParsing(false);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await processFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processFiles(e.dataTransfer.files);
    }
  };

  const stats = useMemo(() => {
    const matched = entries.filter((e) => e.result.status === 'matched' && e.result.matchedOrderId);
    const mismatch = entries.filter((e) => e.result.status === 'mismatch');
    const unmatched = entries.filter(
      (e) => e.result.status === 'unmatched_order' || e.result.status === 'parse_error'
    );
    return { matched, mismatch, unmatched };
  }, [entries]);

  const handleConfirmAssign = async () => {
    if (!stats.matched.length) return;
    setSubmitting(true);
    try {
      // Deduplicate by orderId keeping the top-most file
      const seenOrders = new Set<string>();
      const assignments: { orderId: string; file: File }[] = [];
      for (const entry of stats.matched) {
        const oid = entry.result.matchedOrderId!;
        if (seenOrders.has(oid)) continue;
        seenOrders.add(oid);
        assignments.push({ orderId: oid, file: entry.file });
      }
      const res = await batchAssignVerifiedPOFiles(assignments);
      const skipped = entries.length - stats.matched.length;
      if (res.ok) {
        showFeedback(
          skipped > 0 ? 'warning' : 'success',
          skipped > 0
            ? `${res.message}（已拦截跳过 ${skipped} 份未匹配或数量不一致的异常文件）`
            : res.message
        );
        setEntries([]);
        onClose();
      } else {
        showFeedback('error', res.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      size="xl"
      title="批量上传采购订单原件（自动识别 & 严格匹配校验）"
      subtitle="系统将自动识别每份 Excel 的采购单号并定位到对应订单，严格审查「订单号 + 产品型号 + 采购数量」100% 完全对齐后才会分配归档，防止错传其他订单或修改过数量的文件。"
      footer={
        <>
          {entries.length > 0 && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => setEntries([])}
              className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-100 cursor-pointer mr-auto"
            >
              清空列表
            </button>
          )}
          <button
            type="button"
            disabled={submitting}
            onClick={handleClose}
            className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-100 cursor-pointer"
          >
            关闭
          </button>
          <button
            type="button"
            disabled={stats.matched.length === 0 || submitting || parsing}
            onClick={() => void handleConfirmAssign()}
            className="min-h-[40px] px-5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            {submitting
              ? '正在归档绑定...'
              : `确认自动分配并归档 ${stats.matched.length} 份匹配原单`}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => void handleDrop(e)}
          className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
            dragOver
              ? 'border-sky-500 bg-sky-50/80'
              : 'border-slate-300 bg-slate-50/70 hover:border-sky-400'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls"
            multiple
            onChange={(e) => void handleFileInputChange(e)}
            className="sr-only"
          />
          <div className="flex flex-col items-center gap-2">
            <span className="w-10 h-10 rounded-full bg-sky-100 text-sky-700 inline-flex items-center justify-center">
              <Upload className="w-5 h-5" />
            </span>
            <div className="text-sm font-bold text-slate-800">
              {parsing
                ? '正在逐份解析并核对订单号、型号与数量...'
                : '拖入或点击批量选择采购订单 Excel 原件（支持一次多选）'}
            </div>
            <p className="text-xs text-slate-500 max-w-xl">
              自动提取 Excel 中的采购单号、所有型号及采购数量，与系统总订单表逐行比对；仅 100% 完全对齐的原单允许绑定，错单或数量不符将被自动拦截并提示差异。
            </p>
            <button
              type="button"
              disabled={parsing}
              onClick={() => fileInputRef.current?.click()}
              className="mt-1 h-9 px-4 rounded-lg bg-sky-700 text-white text-xs sm:text-sm font-bold hover:bg-sky-800 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              选择采购订单 Excel（可多选）
            </button>
          </div>
        </div>

        {/* Summary Counters */}
        {entries.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-emerald-900 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                完全匹配可自动分配
              </span>
              <span className="text-lg font-extrabold font-mono text-emerald-800 tabular-nums">
                {stats.matched.length}
              </span>
            </div>
            <div className="rounded-lg border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-rose-900 inline-flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-rose-600" />
                型号/数量不对齐已拦截
              </span>
              <span className="text-lg font-extrabold font-mono text-rose-700 tabular-nums">
                {stats.mismatch.length}
              </span>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-amber-900 inline-flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                单号未匹配 / 无法解析
              </span>
              <span className="text-lg font-extrabold font-mono text-amber-800 tabular-nums">
                {stats.unmatched.length}
              </span>
            </div>
          </div>
        )}

        {/* Per-file Verification Cards */}
        {entries.length > 0 && (
          <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
            {entries.map((entry) => {
              const { result, file } = entry;
              const isMatched = result.status === 'matched';
              const isMismatch = result.status === 'mismatch';
              const cardClass = isMatched
                ? 'border-emerald-300 bg-emerald-50/30'
                : isMismatch
                  ? 'border-rose-300 bg-rose-50/40'
                  : 'border-amber-300 bg-amber-50/40';

              return (
                <div key={entry.id} className={`rounded-xl border p-3.5 space-y-2 ${cardClass}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {isMatched ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            校验通过 · 自动分配
                          </span>
                        ) : isMismatch ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold">
                            <XCircle className="w-3.5 h-3.5" />
                            内容不对齐 · 已拦截
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-600 text-white text-[11px] font-bold">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            未匹配订单 · 已拦截
                          </span>
                        )}
                        <span className="font-semibold text-sm text-slate-900 truncate">
                          {file.name}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">
                          ({formatFileSize(file.size)})
                        </span>
                        {isMatched && result.alreadyHasOriginal && (
                          <span className="px-1.5 py-0.5 rounded bg-sky-100 border border-sky-200 text-sky-800 text-[11px] font-semibold">
                            覆盖更新已有原单
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-700 font-medium">
                        {result.summaryMessage}
                      </div>

                      {result.matchedOrderNo && (
                        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                          <span>
                            目标订单：
                            <strong className="font-mono text-slate-900">
                              {result.matchedOrderNo}
                            </strong>
                          </span>
                          <span>
                            供应商：
                            <strong className="text-slate-800">
                              {result.matchedSupplierName || '—'}
                            </strong>
                          </span>
                          <span>
                            项目：
                            <strong className="font-mono text-indigo-800">
                              {result.matchedProjectCode || '—'}
                            </strong>
                          </span>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      aria-label={`移除文件 ${file.name}`}
                      onClick={() => setEntries((prev) => prev.filter((x) => x.id !== entry.id))}
                      className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-rose-600 hover:border-rose-200 inline-flex items-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Matched models summary */}
                  {isMatched && result.parsedItems.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {result.parsedItems.slice(0, 8).map((item) => (
                        <span
                          key={item.modelCode}
                          className="px-2 py-0.5 rounded bg-white border border-emerald-200 text-[11px] font-mono text-emerald-900"
                        >
                          {item.modelCode} × <strong>{item.qty}</strong>
                        </span>
                      ))}
                      {result.parsedItems.length > 8 && (
                        <span className="px-2 py-0.5 text-[11px] text-emerald-700 font-medium">
                          等共 {result.parsedItems.length} 个型号全部一致
                        </span>
                      )}
                    </div>
                  )}

                  {/* Explicit mismatch diff list */}
                  {result.diffs.length > 0 && (
                    <div className="rounded-lg bg-white border border-rose-200 p-2.5 space-y-1">
                      <div className="text-[11px] font-bold text-rose-800">
                        拦截原因（请核对是否传错了采购单，或修改订单后重传）：
                      </div>
                      <ul className="space-y-1 text-xs text-rose-700 list-disc pl-4">
                        {result.diffs.map((d, idx) => (
                          <li key={`${d.modelCode}-${idx}`} className="font-medium">
                            {d.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
};
