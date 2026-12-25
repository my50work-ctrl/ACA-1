import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  Package,
  Table2,
  Trash2,
  XCircle,
} from 'lucide-react';
import { ConfirmModal } from './ConfirmModal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { useData } from '../context/DataContext';
import type { PendingImportRecord } from '../types';
import { formatIsoDateTime } from '../utils/adminSecurity';
import { formatFileSize, getBinaryFile, triggerBinaryDownload } from '../utils/fileVault';

export const PendingImportsView: React.FC = () => {
  const {
    data,
    can,
    approvePendingImport,
    rejectPendingImport,
    removePendingImportRow,
    showFeedback,
  } = useData();
  const canEditPending = can('pending', 'edit');
  const canDeletePending = can('pending', 'delete');
  const canDownloadPending = can('pending', 'download');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [rejectTarget, setRejectTarget] = useState<PendingImportRecord | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);

  const handleRequestDownloadSource = (record: PendingImportRecord) => {
    if (!record.sourceFileId) return;
    setExportReview({
      title: '下载前审核 · 原始采购单 Excel',
      exportType: '待审批采购单原文件',
      fileName: record.fileName,
      supplierScope: record.supplierName || '未指定供应商',
      isMultiSupplier: false,
      stats: [
        { label: '采购单号', value: record.orderNo || '—', tone: 'blue' },
        { label: '包含明细', value: `${record.payload.rows.length} 行`, tone: 'emerald' },
        { label: '原文件大小', value: formatFileSize(record.sourceFileSize || 0), tone: 'default' },
      ],
      highlights: [
        '此文件为导入时同步保留的完整原始采购单 Excel，审批通过后将自动归档至「采购订单库」及总订单表按订单分组中。',
      ],
      confirmLabel: '确认下载原文件',
      onConfirm: async () => {
        const stored = await getBinaryFile(record.sourceFileId!);
        if (!stored) {
          showFeedback('error', '未找到原始 Excel 文件缓存，请重新导入。');
          return;
        }
        triggerBinaryDownload(stored.data, stored.fileName, stored.mimeType);
        showFeedback('success', `已下载原始采购单「${stored.fileName}」。`);
      },
    });
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleApprove = async (record: PendingImportRecord) => {
    setProcessingId(record.id);
    try {
      const res = await approvePendingImport(record.id);
      showFeedback(res.ok ? 'success' : 'error', res.message);
    } finally {
      setProcessingId(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    setProcessingId(rejectTarget.id);
    try {
      const res = await rejectPendingImport(rejectTarget.id, '管理员审核驳回');
      setRejectTarget(null);
      showFeedback(res.ok ? 'warning' : 'error', res.message);
    } finally {
      setProcessingId(null);
    }
  };

  const getTypeStyle = (importType: PendingImportRecord['importType']) => {
    if (importType === '总订单表导入') {
      return {
        badge: 'bg-indigo-600 text-white border-indigo-700',
        cardBorder: 'border-indigo-200',
        headerBg: 'bg-indigo-50/75',
        icon: <Table2 className="w-4 h-4 text-indigo-700" />,
      };
    }
    if (importType === '库存导入') {
      return {
        badge: 'bg-emerald-600 text-white border-emerald-700',
        cardBorder: 'border-emerald-200',
        headerBg: 'bg-emerald-50/75',
        icon: <Package className="w-4 h-4 text-emerald-700" />,
      };
    }
    return {
      badge: 'bg-blue-600 text-white border-blue-700',
      cardBorder: 'border-blue-200',
      headerBg: 'bg-blue-50/75',
      icon: <FileSpreadsheet className="w-4 h-4 text-blue-700" />,
    };
  };

  return (
    <div className="space-y-3">
      <div className="bg-white border border-violet-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-violet-100 border border-violet-300 text-violet-800 inline-flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                待审批排产表（预备表）
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                所有「新增订单」或「导入订单 / 总订单表 / 库存表」的数据都会先进入这里作为预备表，线下确定好排产并点击「审批通过」后，才会正式流入「未交数表」和「总订单表」。
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="px-3 py-1.5 rounded-lg bg-violet-50 border border-violet-300 text-violet-900 text-sm font-bold tabular-nums">
              当前待审批：{data.pendingImports.length} 批
            </div>
          </div>
        </div>

        {/* 流程提示 */}
        <div className="rounded-lg bg-gradient-to-r from-violet-50 via-indigo-50/70 to-emerald-50/70 border border-violet-200/80 px-3 py-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs font-semibold text-slate-700">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-violet-200 text-violet-900">
            1. 导入或新增订单
          </span>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-amber-200 text-amber-900">
            2. 线下确认排产与明细（可剔除异常行）
          </span>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-emerald-200 text-emerald-900">
            3. 点击「审批通过」→ 正式流入未交数表 &amp; 总订单表
          </span>
        </div>
      </div>

      {data.pendingImports.length === 0 ? (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] py-14 px-4 text-center space-y-3">
          <div className="text-slate-500 text-lg font-bold">目前没有待审批的排产订单</div>
          <div className="text-sm text-slate-500 max-w-2xl mx-auto leading-relaxed">
            操作提示：若要录入「总订单表」数据池，请先在页面顶部使用「新增订单」或「导入订单」（支持一次多选导入多张采购单），在此预备表中完成线下排产确认后，点击「审批通过」即可正式流入「未交数表」和「总订单表」。
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {data.pendingImports.map((record, index) => {
            const style = getTypeStyle(record.importType);
            const isExpanded = expandedIds[record.id] ?? index === 0;
            const rowCount = record.payload.rows.length;
            const extraSummary =
              record.payload.kind === 'master'
                ? `含 ${record.payload.rows.reduce((s, r) => s + r.movements.length, 0)} 笔历史流水`
                : record.payload.kind === 'po'
                  ? `合计 ${record.payload.rows.reduce((s, r) => s + Number(r.orderQty || 0), 0)} 套`
                  : `入仓 ${record.payload.rows.filter((r) => r.type === '入仓').reduce((s, r) => s + r.qty, 0)} / 装柜 ${record.payload.rows.filter((r) => r.type === '装柜').reduce((s, r) => s + r.qty, 0)}`;

            return (
              <div
                key={record.id}
                className={`bg-white border ${style.cardBorder} rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden`}
              >
                <div
                  className={`${style.headerBg} px-4 py-3 border-b ${style.cardBorder} flex flex-wrap items-center justify-between gap-3`}
                >
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-xs font-bold whitespace-nowrap ${style.badge}`}
                    >
                      {record.importType}
                    </span>
                    <span className="font-bold text-slate-900 text-sm sm:text-base truncate max-w-[320px]">
                      {record.fileName}
                    </span>
                    <span className="text-xs sm:text-sm font-semibold text-slate-700 whitespace-nowrap">
                      {rowCount} 行 · {extraSummary}
                    </span>
                    {record.supplierName && (
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-xs font-medium text-slate-700 whitespace-nowrap">
                        供应商：{record.supplierName}
                      </span>
                    )}
                    {record.errorCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-xs font-semibold text-amber-900 whitespace-nowrap">
                        原表跳过 {record.errorCount} 行错误
                      </span>
                    )}
                    <span className="text-xs text-slate-500 font-mono whitespace-nowrap">
                      提交时间：{formatIsoDateTime(record.submittedAt)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canDownloadPending && record.sourceFileId && (
                      <button
                        type="button"
                        onClick={() => handleRequestDownloadSource(record)}
                        title={`下载原始采购单（${formatFileSize(record.sourceFileSize || 0)}）`}
                        className="h-9 px-3 rounded-lg border border-blue-300 bg-blue-50 text-blue-900 text-xs sm:text-sm font-semibold hover:bg-blue-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Download className="w-4 h-4" />
                        原文件
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleExpand(record.id)}
                      className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs sm:text-sm font-semibold hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="w-4 h-4" />
                          收起明细
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-4 h-4" />
                          展开明细
                        </>
                      )}
                    </button>
                    {canDeletePending && (
                      <button
                        type="button"
                        disabled={processingId === record.id}
                        onClick={() => setRejectTarget(record)}
                        className="h-9 px-3.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-xs sm:text-sm font-bold hover:bg-rose-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <XCircle className="w-4 h-4" />
                        驳回删除
                      </button>
                    )}
                    {canEditPending && (
                      <button
                        type="button"
                        disabled={processingId === record.id || rowCount === 0}
                        onClick={() => void handleApprove(record)}
                        className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-xs sm:text-sm font-bold hover:bg-emerald-700 shadow-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {processingId === record.id ? '审批写入中...' : '审批通过并流入正式表'}
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="max-h-[380px] overflow-auto">
                    {record.payload.kind === 'po' && (
                      <table className="w-full text-left border-collapse text-xs sm:text-sm">
                        <thead className="sticky top-0 bg-slate-100 text-slate-700 font-semibold z-10 shadow-[0_1px_0_0_rgb(203,213,225)]">
                          <tr>
                            <th className="py-2 px-3 whitespace-nowrap">采购单号</th>
                            <th className="py-2 px-3 whitespace-nowrap">供应商</th>
                            <th className="py-2 px-3 whitespace-nowrap">项目</th>
                            <th className="py-2 px-3 whitespace-nowrap">型号</th>
                            <th className="py-2 px-3 text-right whitespace-nowrap">数量</th>
                            <th className="py-2 px-3 whitespace-nowrap">下单/交货日期</th>
                            <th className="py-2 px-3">备注</th>
                            <th className="py-2 px-3 text-right whitespace-nowrap">移除</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {record.payload.rows.map((r) => (
                            <tr key={r.rowId} className="hover:bg-blue-50/30">
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {r.orderNo}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">{r.supplierName}</td>
                              <td className="py-2 px-3 font-mono whitespace-nowrap">{r.projectCode}</td>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {r.modelCode}
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums text-right font-bold">
                                {r.orderQty}
                              </td>
                              <td className="py-2 px-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                                {r.orderDate} → {r.plannedDeliveryDate}
                              </td>
                              <td className="py-2 px-3 text-xs text-slate-600">{r.note || '—'}</td>
                              <td className="py-2 px-3 text-right">
                                <button
                                  type="button"
                                  title="从待审批排产表中剔除此行"
                                  onClick={() => removePendingImportRow(record.id, r.rowId)}
                                  className="p-1.5 rounded text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}

                    {record.payload.kind === 'master' && (
                      <table className="w-full text-left border-collapse text-xs sm:text-sm">
                        <thead className="sticky top-0 bg-slate-100 text-slate-700 font-semibold z-10 shadow-[0_1px_0_0_rgb(203,213,225)]">
                          <tr>
                            <th className="py-2 px-3 whitespace-nowrap">日期</th>
                            <th className="py-2 px-3 whitespace-nowrap">采购单号</th>
                            <th className="py-2 px-3 whitespace-nowrap">项目</th>
                            <th className="py-2 px-3 whitespace-nowrap">产品编号</th>
                            <th className="py-2 px-3 whitespace-nowrap">供应商</th>
                            <th className="py-2 px-3 text-right whitespace-nowrap">采购数</th>
                            <th className="py-2 px-3 text-right whitespace-nowrap bg-blue-50 text-blue-900">入仓数</th>
                            <th className="py-2 px-3 text-right whitespace-nowrap bg-emerald-50 text-emerald-900">装柜数</th>
                            <th className="py-2 px-3 text-right whitespace-nowrap">取消尾数</th>
                            <th className="py-2 px-3 text-right whitespace-nowrap">移除</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {record.payload.rows.map((r) => {
                            const inSum = r.movements
                              .filter((m) => m.type === '入仓')
                              .reduce((s, m) => s + m.qty, 0);
                            const outSum = r.movements
                              .filter((m) => m.type === '装柜')
                              .reduce((s, m) => s + m.qty, 0);
                            return (
                              <tr key={r.rowId} className="hover:bg-indigo-50/30">
                                <td className="py-2 px-3 font-mono whitespace-nowrap">{r.orderDate}</td>
                                <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                  {r.orderNo}
                                </td>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">{r.projectCode || '—'}</td>
                                <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                  {r.modelCode}
                                </td>
                                <td className="py-2 px-3 whitespace-nowrap">{r.supplierName}</td>
                                <td className="py-2 px-3 font-mono tabular-nums text-right font-bold">
                                  {r.orderQty}
                                </td>
                                <td className="py-2 px-3 font-mono tabular-nums text-right text-blue-800 bg-blue-50/30">
                                  {inSum}
                                </td>
                                <td className="py-2 px-3 font-mono tabular-nums text-right text-emerald-800 bg-emerald-50/30">
                                  {outSum}
                                </td>
                                <td className="py-2 px-3 font-mono tabular-nums text-right text-violet-700">
                                  {r.cancelledQty > 0 ? r.cancelledQty : '—'}
                                </td>
                                <td className="py-2 px-3 text-right">
                                  <button
                                    type="button"
                                    title="从待审批排产表中剔除此行"
                                    onClick={() => removePendingImportRow(record.id, r.rowId)}
                                    className="p-1.5 rounded text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}

                    {record.payload.kind === 'movements' && (
                      <table className="w-full text-left border-collapse text-xs sm:text-sm">
                        <thead className="sticky top-0 bg-slate-100 text-slate-700 font-semibold z-10 shadow-[0_1px_0_0_rgb(203,213,225)]">
                          <tr>
                            <th className="py-2 px-3 whitespace-nowrap">供应商</th>
                            <th className="py-2 px-3 whitespace-nowrap">采购单号</th>
                            <th className="py-2 px-3 whitespace-nowrap">产品型号</th>
                            <th className="py-2 px-3 whitespace-nowrap">类型</th>
                            <th className="py-2 px-3 whitespace-nowrap">日期</th>
                            <th className="py-2 px-3 text-right whitespace-nowrap">数量</th>
                            <th className="py-2 px-3">备注 / 异常提示</th>
                            <th className="py-2 px-3 text-right whitespace-nowrap">移除</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {record.payload.rows.map((r) => (
                            <tr key={r.rowId} className="hover:bg-emerald-50/30">
                              <td className="py-2 px-3 whitespace-nowrap">{r.supplierName}</td>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {r.orderNo}
                              </td>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {r.modelCode}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <span
                                  className={`px-2 py-0.5 rounded text-xs font-bold border ${
                                    r.type === '入仓'
                                      ? 'bg-blue-50 text-blue-800 border-blue-200'
                                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  }`}
                                >
                                  {r.type}
                                </span>
                              </td>
                              <td className="py-2 px-3 font-mono whitespace-nowrap">{r.date}</td>
                              <td className="py-2 px-3 font-mono tabular-nums text-right font-bold">
                                {r.type === '入仓' ? '+' : '-'}
                                {r.qty}
                              </td>
                              <td className="py-2 px-3 text-xs text-slate-600">
                                {r.isAnomaly ? (
                                  <span className="text-amber-800 font-semibold">
                                    [{r.anomalyType}] {r.note}
                                  </span>
                                ) : (
                                  r.note || '—'
                                )}
                              </td>
                              <td className="py-2 px-3 text-right">
                                <button
                                  type="button"
                                  title="从待审批排产表中剔除此行"
                                  onClick={() => removePendingImportRow(record.id, r.rowId)}
                                  className="p-1.5 rounded text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmModal
        open={Boolean(rejectTarget)}
        title="确认驳回并删除此待审批批次"
        message={
          rejectTarget
            ? `确定要驳回并删除「${rejectTarget.fileName}」（共 ${rejectTarget.payload.rows.length} 行）吗？未交数表和总订单表不会受到任何影响。`
            : ''
        }
        danger
        onConfirm={() => void handleConfirmReject()}
        onCancel={() => setRejectTarget(null)}
      />

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
