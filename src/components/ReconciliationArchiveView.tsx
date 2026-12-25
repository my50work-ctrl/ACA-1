import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FolderArchive,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { Modal } from './Modal';
import { ConfirmModal } from './ConfirmModal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { ReconciliationSheetPreview } from './ReconciliationSheetPreview';
import { useData } from '../context/DataContext';
import type { ReconciliationArchive } from '../types';
import {
  filterAndSortReconciliationArchives,
  type ReconciliationArchiveSortField,
  type SortDirection,
} from '../utils/archiveFilters';
import { formatIsoDateTime } from '../utils/adminSecurity';
import { formatFileSize, getBinaryFile, triggerBinaryDownload } from '../utils/fileVault';
import { computeReconciliationInvoiceStats } from '../utils/invoiceParser';
import {
  buildReconciliationExcelBuffer,
  formatRmbDisplay,
  roundCurrency,
} from '../utils/reconciliationBilling';

interface ReconciliationArchiveViewProps {
  onGoToReconcile?: () => void;
  onGoToInvoices?: () => void;
}

export const ReconciliationArchiveView: React.FC<ReconciliationArchiveViewProps> = ({
  onGoToReconcile,
  onGoToInvoices,
}) => {
  const {
    data,
    can,
    replaceReconciliationArchiveFile,
    deleteReconciliationArchive,
    showFeedback,
  } = useData();

  const canDownload = can('reconcileArchive', 'download');
  const canReplace = can('reconcileArchive', 'replace');
  const canDelete = can('reconcileArchive', 'delete');

  const [supplierId, setSupplierId] = useState<string>('ALL');
  const [projectCode, setProjectCode] = useState<string>('ALL');
  const [month, setMonth] = useState<string>('ALL');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<'ALL' | 'invoiced' | 'partial' | 'none'>('ALL');
  const [search, setSearch] = useState<string>('');
  const [sortField, setSortField] = useState<ReconciliationArchiveSortField>('yearMonth');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  const [viewingArchive, setViewingArchive] = useState<ReconciliationArchive | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ReconciliationArchive | null>(null);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  const handleReplaceSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !replaceTargetId) return;
    const res = await replaceReconciliationArchiveFile(replaceTargetId, file);
    showFeedback(res.ok ? 'success' : 'error', res.message);
    setReplaceTargetId(null);
    e.target.value = '';
  };

  const availableProjects = useMemo(() => {
    const set = new Set<string>();
    for (const p of data.projects) if (p.code) set.add(p.code.toUpperCase());
    for (const a of data.reconciliationArchives) {
      for (const code of a.projectCodes) if (code) set.add(code.toUpperCase());
    }
    return Array.from(set).sort();
  }, [data.projects, data.reconciliationArchives]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const a of data.reconciliationArchives) if (a.yearMonth) set.add(a.yearMonth);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [data.reconciliationArchives]);

  const availableSuppliers = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of data.suppliers) map.set(s.id, s.name);
    for (const a of data.reconciliationArchives) {
      if (!map.has(a.supplierId)) map.set(a.supplierId, a.supplierName);
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  }, [data.suppliers, data.reconciliationArchives]);

  const filteredArchives = useMemo(() => {
    const base = filterAndSortReconciliationArchives(
      data.reconciliationArchives,
      { supplierId, projectCode, month, search },
      sortField,
      sortDir
    );
    if (invoiceStatusFilter === 'ALL') return base;
    return base.filter((arc) => {
      const st = computeReconciliationInvoiceStats(arc);
      if (invoiceStatusFilter === 'invoiced') return st.status === 'full';
      if (invoiceStatusFilter === 'partial') return st.status === 'partial';
      return st.status === 'none';
    });
  }, [
    data.reconciliationArchives,
    supplierId,
    projectCode,
    month,
    invoiceStatusFilter,
    search,
    sortField,
    sortDir,
  ]);

  const summary = useMemo(() => {
    const totalQty = filteredArchives.reduce((s, a) => s + a.totalQty, 0);
    const totalAmount = roundCurrency(filteredArchives.reduce((s, a) => s + a.totalAmount, 0));
    const supplierCount = new Set(filteredArchives.map((a) => a.supplierId)).size;
    return { totalQty, totalAmount, supplierCount };
  }, [filteredArchives]);

  const hasActiveFilter =
    supplierId !== 'ALL' ||
    projectCode !== 'ALL' ||
    month !== 'ALL' ||
    invoiceStatusFilter !== 'ALL' ||
    search.trim() !== '';

  const resetFilters = () => {
    setSupplierId('ALL');
    setProjectCode('ALL');
    setMonth('ALL');
    setInvoiceStatusFilter('ALL');
    setSearch('');
  };

  const toggleSort = (field: ReconciliationArchiveSortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const renderSortIcon = (field: ReconciliationArchiveSortField) => {
    if (sortField !== field) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 inline ml-1 text-teal-700" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 inline ml-1 text-teal-700" />
    );
  };

  const handleRequestDownload = (archive: ReconciliationArchive) => {
    setExportReview({
      title: '下载前审核 · 归档月度对账单 Excel',
      exportType: '归档退税开票对账单（原始样式 Excel）',
      fileName: archive.fileName,
      supplierScope: `${archive.supplierName}（${archive.supplierFullName}）`,
      isMultiSupplier: false,
      stats: [
        { label: '对账月份', value: archive.yearMonth, tone: 'blue' },
        { label: '明细 / 数量', value: `${archive.items.length} 型号 / ${archive.totalQty.toLocaleString()}`, tone: 'emerald' },
        { label: '开票金额 RMB', value: formatRmbDisplay(archive.totalAmount), tone: 'amber' },
      ],
      highlights: [
        '下载文件严格保留原始生成时的标题（14号 Calibri）、表头/供应商全称/开票资料（11号 宋体）与数据字段（11号 等线）。',
      ],
      confirmLabel: '确认下载原 Excel',
      onConfirm: async () => {
        const stored = await getBinaryFile(archive.fileId);
        if (stored) {
          triggerBinaryDownload(stored.data, stored.fileName, stored.mimeType);
          showFeedback('success', `已下载归档对账单「${stored.fileName}」。`);
          return;
        }
        // Fallback: deterministically rebuild exact-format Excel from archived snapshot if moved to a new browser
        const rebuilt = await buildReconciliationExcelBuffer({
          yearMonth: archive.yearMonth,
          supplierFullName: archive.supplierFullName,
          lines: archive.items,
        });
        triggerBinaryDownload(
          rebuilt.buffer,
          archive.fileName || rebuilt.fileName,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        showFeedback('success', `已还原并下载归档对账单「${archive.fileName}」。`);
      },
    });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const res = await deleteReconciliationArchive(deleteTarget.id);
    setDeleteTarget(null);
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  return (
    <div className="space-y-3">
      {/* Header + Summary */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-800 inline-flex items-center justify-center shrink-0">
              <FolderArchive className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">对账资料库</h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                与「采购订单库」并行归档每期生成的供应商入库退税对账单原始 Excel，默认显示全部归档记录，支持按项目、月份、供应商筛选排列、在线预览与随时下载。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-3 text-xs sm:text-sm text-slate-600 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 tabular-nums">
              <span>
                归档 <strong className="text-slate-900">{filteredArchives.length}</strong> 份
              </span>
              <span className="text-slate-300">·</span>
              <span>
                数量 <strong className="text-blue-800">{summary.totalQty.toLocaleString()}</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                开票总额{' '}
                <strong className="text-emerald-800">
                  {formatRmbDisplay(summary.totalAmount)}
                </strong>
              </span>
            </div>
            {onGoToInvoices && (
              <button
                type="button"
                onClick={onGoToInvoices}
                className="h-9 px-3 rounded-lg border border-indigo-300 bg-indigo-50 text-indigo-800 text-xs sm:text-sm font-semibold hover:bg-indigo-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FileCheck2 className="w-4 h-4" />
                发票库核销（{data.invoiceArchives.length}）
              </button>
            )}
            {onGoToReconcile && (
              <button
                type="button"
                onClick={onGoToReconcile}
                className="h-9 px-3.5 rounded-lg bg-teal-600 text-white text-xs sm:text-sm font-semibold hover:bg-teal-700 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4" />
                去月度对账
              </button>
            )}
          </div>
        </div>

        {/* Filter & Sort Controls */}
        <div className="mt-3.5 pt-3 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <div className="lg:col-span-2">
            <select
              aria-label="按项目筛选对账单"
              value={projectCode}
              onChange={(e) => setProjectCode(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 font-medium"
            >
              <option value="ALL">全部项目</option>
              {availableProjects.map((code) => (
                <option key={code} value={code}>
                  项目：{code}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="按月份筛选对账单"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 font-medium font-mono"
            >
              <option value="ALL">全部月份</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  月份：{m}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="按供应商筛选对账单"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 font-medium"
            >
              <option value="ALL">全部供应商</option>
              {availableSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  供应商：{s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="按开票状态筛选对账单"
              value={invoiceStatusFilter}
              onChange={(e) =>
                setInvoiceStatusFilter(e.target.value as 'ALL' | 'invoiced' | 'partial' | 'none')
              }
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 font-medium"
            >
              <option value="ALL">全部开票状态</option>
              <option value="invoiced">已全部开票</option>
              <option value="partial">部分开票</option>
              <option value="none">未开票</option>
            </select>
          </div>

          <div className="lg:col-span-1 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="搜索开票工厂、型号或文件名"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜工厂/型号..."
              className="w-full h-9 pl-8 pr-2 rounded-lg border border-slate-300 bg-slate-50 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/30"
            />
          </div>

          <div className="lg:col-span-3 flex items-center gap-1.5">
            <select
              aria-label="对账资料排序字段"
              value={sortField}
              onChange={(e) => setSortField(e.target.value as ReconciliationArchiveSortField)}
              className="flex-1 h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-800 font-medium"
            >
              <option value="yearMonth">按对账月份排列</option>
              <option value="generatedAt">按生成时间排列</option>
              <option value="supplierFullName">按开票工厂排列</option>
              <option value="totalAmount">按开票金额排列</option>
              <option value="totalQty">按入仓数量排列</option>
            </select>
            <button
              type="button"
              onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              {sortDir === 'desc' ? (
                <>
                  <ArrowDown className="w-3.5 h-3.5" />
                  降序
                </>
              ) : (
                <>
                  <ArrowUp className="w-3.5 h-3.5" />
                  升序
                </>
              )}
            </button>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="h-9 px-2.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                重置
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Archive Table */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden">
        {filteredArchives.length === 0 ? (
          <div className="py-16 px-4 text-center space-y-2.5">
            <FolderOpen className="w-10 h-10 text-slate-300 mx-auto" />
            <div className="text-base font-bold text-slate-600">
              {data.reconciliationArchives.length === 0
                ? '对账资料库暂未归档对账单'
                : '当前筛选条件下没有匹配的对账资料'}
            </div>
            <p className="text-sm text-slate-500 max-w-xl mx-auto">
              {data.reconciliationArchives.length === 0
                ? '前往「月度对账」选择月份与供应商，补齐品名、单位与开票单价 RMB 并生成 Excel 后，原始对账单会自动归档到这里。'
                : '可调整筛选条件或点击「重置」查看全部对账归档。'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[calc(100vh-290px)]">
            <table className="w-full text-center border-collapse text-xs sm:text-sm">
              <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 font-semibold shadow-[0_1px_0_0_rgb(203,213,225)]">
                <tr>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('yearMonth')}
                      className="font-semibold hover:text-teal-700 cursor-pointer"
                    >
                      对账月份{renderSortIcon('yearMonth')}
                    </button>
                  </th>
                  <th className="py-2 px-2 whitespace-nowrap">报表标题</th>
                  <th className="py-2 px-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('supplierFullName')}
                      className="font-semibold hover:text-teal-700 cursor-pointer"
                    >
                      开票供应商全称{renderSortIcon('supplierFullName')}
                    </button>
                  </th>
                  <th className="py-2 px-2 whitespace-nowrap">项目</th>
                  <th className="py-2 px-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('totalQty')}
                      className="font-semibold hover:text-teal-700 cursor-pointer"
                    >
                      数量/型号{renderSortIcon('totalQty')}
                    </button>
                  </th>
                  <th className="py-2 px-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('totalAmount')}
                      className="font-semibold hover:text-teal-700 cursor-pointer"
                    >
                      开票金额{renderSortIcon('totalAmount')}
                    </button>
                  </th>
                  <th className="py-2 px-2 whitespace-nowrap">开票状态</th>
                  <th className="py-2 px-2 whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredArchives.map((archive) => {
                  const invStats = computeReconciliationInvoiceStats(archive);
                  return (
                  <tr key={archive.id} className="hover:bg-emerald-50/35 transition-colors">
                    <td className="py-2 px-2 whitespace-nowrap">
                      <div className="font-mono font-bold text-teal-900">{archive.yearMonth}</div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {formatIsoDateTime(archive.generatedAt).slice(5, 16)} · {formatFileSize(archive.fileSize)}
                      </div>
                    </td>
                    <td className="py-2 px-2 font-semibold text-slate-900 text-xs whitespace-nowrap">
                      {archive.title}
                    </td>
                    <td className="py-2 px-2 text-xs">
                      <div className="font-semibold text-slate-900 leading-tight">
                        {archive.supplierFullName}
                      </div>
                      {archive.supplierName !== archive.supplierFullName && (
                        <div className="text-[10.5px] text-slate-500">
                          简称：{archive.supplierName}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2 font-mono text-xs text-indigo-800 whitespace-nowrap">
                      {archive.projectCodes.length > 0 ? archive.projectCodes.join('、') : '—'}
                    </td>
                    <td className="py-2 px-2 font-mono tabular-nums text-xs whitespace-nowrap">
                      <span className="font-bold text-slate-900">
                        {archive.totalQty.toLocaleString()}
                      </span>
                      <span className="text-slate-400 mx-0.5">·</span>
                      <span className="text-slate-600">{archive.items.length}款</span>
                    </td>
                    <td className="py-2 px-2 font-mono tabular-nums font-bold text-emerald-800 text-xs whitespace-nowrap">
                      {formatRmbDisplay(archive.totalAmount)}
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap">
                      {invStats.status === 'full' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                          <CheckCircle2 className="w-3 h-3" />
                          已开票 ({invStats.invoicedLines}/{invStats.totalLines})
                        </span>
                      ) : invStats.status === 'partial' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800 text-[11px] font-bold">
                          部分开票 ({invStats.invoicedLines}/{invStats.totalLines})
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-500 text-[11px] font-medium">
                          未开票
                        </span>
                      )}
                      {invStats.invoiceNos.length > 0 && (
                        <div
                          className="text-[10px] font-mono text-indigo-700 mt-0.5 truncate max-w-[140px] mx-auto"
                          title={invStats.invoiceNos.join(', ')}
                        >
                          票号：{invStats.invoiceNos.join('、')}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {canDownload && (
                          <button
                            type="button"
                            onClick={() => handleRequestDownload(archive)}
                            className="h-7 px-2 rounded-md bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Download className="w-3 h-3" />
                            下载
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setViewingArchive(archive)}
                          className="h-7 px-2 rounded-md border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="w-3 h-3" />
                          查看
                        </button>
                        {canReplace && (
                          <button
                            type="button"
                            onClick={() => {
                              setReplaceTargetId(archive.id);
                              replaceInputRef.current?.click();
                            }}
                            title="替换归档对账单 Excel 原文件"
                            className="h-7 px-2 rounded-md border border-teal-200 bg-teal-50 text-teal-800 text-xs font-semibold hover:bg-teal-100 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <RefreshCw className="w-3 h-3" />
                            替换
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            aria-label={`删除对账归档 ${archive.title}`}
                            onClick={() => setDeleteTarget(archive)}
                            className="h-7 px-1.5 rounded-md border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 inline-flex items-center cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Archived Sheet Preview Modal */}
      <Modal
        open={Boolean(viewingArchive)}
        onClose={() => setViewingArchive(null)}
        size="xl"
        title={viewingArchive ? `${viewingArchive.title} · ${viewingArchive.supplierFullName}` : ''}
        subtitle={
          viewingArchive
            ? `文件名：${viewingArchive.fileName} · 归档时间：${formatIsoDateTime(viewingArchive.generatedAt)}`
            : ''
        }
        footer={
          <>
            <button
              type="button"
              onClick={() => setViewingArchive(null)}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-100 cursor-pointer"
            >
              关闭
            </button>
            {viewingArchive && canDownload && (
              <button
                type="button"
                onClick={() => handleRequestDownload(viewingArchive)}
                className="min-h-[40px] px-5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                下载原始 Excel
              </button>
            )}
          </>
        }
      >
        {viewingArchive && (
          <div className="space-y-4">
            {/* 订单型号开票核销明细 */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800">订单型号开票核销明细</span>
                {(() => {
                  const st = computeReconciliationInvoiceStats(viewingArchive);
                  return (
                    <span className="font-semibold text-slate-600">
                      已开票 <strong className="text-emerald-700">{st.invoicedLines}</strong> /{' '}
                      {st.totalLines} 项
                    </span>
                  );
                })()}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
                      <th className="py-1.5 px-3">规格型号</th>
                      <th className="py-1.5 px-3">开票品名</th>
                      <th className="py-1.5 px-3">关联订单号</th>
                      <th className="py-1.5 px-3 text-right">数量</th>
                      <th className="py-1.5 px-3 text-right">未税 / 税率 / 含税价</th>
                      <th className="py-1.5 px-3">开票状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {viewingArchive.items.map((line) => (
                      <tr key={line.modelCode} className="hover:bg-slate-50">
                        <td className="py-1.5 px-3 font-mono font-bold text-slate-900">
                          {line.modelCode}
                        </td>
                        <td className="py-1.5 px-3 text-slate-700">{line.productName}</td>
                        <td className="py-1.5 px-3 font-mono text-[11px] text-slate-600">
                          {line.orderNos && line.orderNos.length > 0
                            ? line.orderNos.join('、')
                            : '—'}
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono font-semibold">
                          {line.qty} {line.unit}
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono text-[11px] text-slate-700">
                          {line.unitPriceExclTax
                            ? `¥${line.unitPriceExclTax.toFixed(2)} + ${line.taxRate ?? 13}% → `
                            : ''}
                          <strong className="text-slate-900">¥{line.unitPrice.toFixed(2)}</strong>
                        </td>
                        <td className="py-1.5 px-3">
                          {line.invoiced ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              已开票{line.invoiceNo ? ` · ${line.invoiceNo}` : ''}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-500">
                              未开票
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <ReconciliationSheetPreview
              title={viewingArchive.title}
              supplierFullName={viewingArchive.supplierFullName}
              lines={viewingArchive.items}
              totalQty={viewingArchive.totalQty}
              totalAmount={viewingArchive.totalAmount}
            />
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="确认删除对账归档"
        message={
          deleteTarget
            ? `确定要从对账资料库删除「${deleteTarget.fileName}」吗？删除后不会影响库存入仓流水，可随时在「月度对账」重新生成。`
            : ''
        }
        danger
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <input
        ref={replaceInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        onChange={handleReplaceSelected}
        className="sr-only"
      />

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
