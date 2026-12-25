import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Archive,
  Download,
  Eye,
  FileSpreadsheet,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { Modal } from './Modal';
import { ConfirmModal } from './ConfirmModal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { POOriginalUploadModal } from './POOriginalUploadModal';
import { CopyableCode } from './CopyableCode';
import { useData } from '../context/DataContext';
import type { PurchaseOrderArchive } from '../types';
import {
  filterAndSortPOArchives,
  type POArchiveSortField,
  type SortDirection,
} from '../utils/archiveFilters';
import { formatIsoDateTime } from '../utils/adminSecurity';
import { formatFileSize, getBinaryFile, triggerBinaryDownload } from '../utils/fileVault';

export const PurchaseOrderArchiveView: React.FC = () => {
  const {
    data,
    can,
    replacePOArchiveFile,
    deletePOArchive,
    showFeedback,
  } = useData();

  const canUpload = can('poArchive', 'upload');
  const canDownload = can('poArchive', 'download');
  const canReplace = can('poArchive', 'replace');
  const canDelete = can('poArchive', 'delete');

  const [supplierId, setSupplierId] = useState<string>('ALL');
  const [projectCode, setProjectCode] = useState<string>('ALL');
  const [month, setMonth] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [sortField, setSortField] = useState<POArchiveSortField>('orderDate');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  const [viewingArchive, setViewingArchive] = useState<PurchaseOrderArchive | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PurchaseOrderArchive | null>(null);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);

  // Batch auto-matching PO original upload modal
  const [attachModalOpen, setAttachModalOpen] = useState(false);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  const handleReplaceSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !replaceTargetId) return;
    const res = await replacePOArchiveFile(replaceTargetId, file);
    showFeedback(res.ok ? 'success' : 'error', res.message);
    setReplaceTargetId(null);
    e.target.value = '';
  };

  const availableProjects = useMemo(() => {
    const set = new Set<string>();
    for (const p of data.projects) if (p.code) set.add(p.code.toUpperCase());
    for (const a of data.poArchives) if (a.projectCode) set.add(a.projectCode.toUpperCase());
    return Array.from(set).sort();
  }, [data.projects, data.poArchives]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const a of data.poArchives) if (a.orderMonth) set.add(a.orderMonth);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [data.poArchives]);

  const availableSuppliers = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of data.suppliers) map.set(s.id, s.name);
    for (const a of data.poArchives) {
      if (!map.has(a.supplierId)) map.set(a.supplierId, a.supplierName);
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  }, [data.suppliers, data.poArchives]);

  const filteredArchives = useMemo(
    () =>
      filterAndSortPOArchives(
        data.poArchives,
        { supplierId, projectCode, month, search },
        sortField,
        sortDir
      ),
    [data.poArchives, supplierId, projectCode, month, search, sortField, sortDir]
  );

  const summary = useMemo(() => {
    const totalQty = filteredArchives.reduce((s, a) => s + a.totalQty, 0);
    const totalItems = filteredArchives.reduce((s, a) => s + a.itemCount, 0);
    const supplierCount = new Set(filteredArchives.map((a) => a.supplierId)).size;
    return { totalQty, totalItems, supplierCount };
  }, [filteredArchives]);

  const hasActiveFilter =
    supplierId !== 'ALL' || projectCode !== 'ALL' || month !== 'ALL' || search.trim() !== '';

  const resetFilters = () => {
    setSupplierId('ALL');
    setProjectCode('ALL');
    setMonth('ALL');
    setSearch('');
  };

  const toggleSort = (field: POArchiveSortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const renderSortIcon = (field: POArchiveSortField) => {
    if (sortField !== field) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 inline ml-1 text-blue-700" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 inline ml-1 text-blue-700" />
    );
  };

  const handleRequestDownload = (archive: PurchaseOrderArchive) => {
    setExportReview({
      title: '下载前审核 · 采购订单原文件',
      exportType: '归档原始采购单 Excel',
      fileName: archive.fileName,
      supplierScope: archive.supplierName,
      isMultiSupplier: false,
      stats: [
        { label: '采购单号', value: archive.orderNo, tone: 'blue' },
        { label: '项目 / 月份', value: `${archive.projectCode || '—'} / ${archive.orderMonth}`, tone: 'default' },
        { label: '明细与总数', value: `${archive.itemCount} 型号 / ${archive.totalQty.toLocaleString()} 套`, tone: 'emerald' },
      ],
      highlights: [
        `该文件为订单 ${archive.orderNo} 审批归档时保存的原始完整采购单 Excel（大小 ${formatFileSize(archive.fileSize)}），可直接发给供应商归档核对。`,
      ],
      confirmLabel: '确认下载原文件',
      onConfirm: async () => {
        const stored = await getBinaryFile(archive.fileId);
        if (!stored) {
          showFeedback('error', '本地文件库未找到此原始 Excel（可能来自其他浏览器导入），请使用「补传归档文件」重新关联。');
          return;
        }
        triggerBinaryDownload(stored.data, stored.fileName, stored.mimeType);
        showFeedback('success', `已下载原始采购订单「${stored.fileName}」。`);
      },
    });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const res = await deletePOArchive(deleteTarget.id);
    setDeleteTarget(null);
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  const viewingOrderItems = useMemo(() => {
    if (!viewingArchive) return [];
    return data.orderItems.filter((i) => i.orderId === viewingArchive.orderId);
  }, [viewingArchive, data.orderItems]);

  return (
    <div className="space-y-3">
      {/* Header + Stats */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-sky-100 border border-sky-200 text-sky-800 inline-flex items-center justify-center shrink-0">
              <Archive className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">采购订单库</h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                自动归档通过「导入订单 → 待审批排产表 → 审批通过」流入的原始完整采购单 Excel，默认显示全部数据，支持按项目、月份、供应商筛选排列与原文件下载。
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
                供应商 <strong className="text-sky-800">{summary.supplierCount}</strong> 家
              </span>
              <span className="text-slate-300">·</span>
              <span>
                采购总数 <strong className="text-blue-800">{summary.totalQty.toLocaleString()}</strong>
              </span>
            </div>
            {canUpload && data.orders.length > 0 && (
              <button
                type="button"
                onClick={() => setAttachModalOpen(true)}
                className="h-9 px-3.5 rounded-lg border border-sky-300 bg-sky-50 text-sky-900 text-xs sm:text-sm font-semibold hover:bg-sky-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                批量上传原单（自动匹配）
              </button>
            )}
            <input
              ref={replaceInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleReplaceSelected}
              className="sr-only"
            />
          </div>
        </div>

        {/* Filter & Sort Controls */}
        <div className="mt-3.5 pt-3 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <div className="lg:col-span-2">
            <select
              aria-label="按项目筛选"
              value={projectCode}
              onChange={(e) => setProjectCode(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-sky-500/30"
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
              aria-label="按月份筛选"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 font-medium font-mono focus:outline-none focus:ring-2 focus:ring-sky-500/30"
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
              aria-label="按供应商筛选"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-sky-500/30"
            >
              <option value="ALL">全部供应商</option>
              {availableSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  供应商：{s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-3 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="搜索采购单号或文件名"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜采购单号、供应商、原文件名..."
              className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-300 bg-slate-50 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/30"
            />
          </div>

          <div className="lg:col-span-3 flex items-center gap-1.5">
            <select
              aria-label="排序字段"
              value={sortField}
              onChange={(e) => setSortField(e.target.value as POArchiveSortField)}
              className="flex-1 h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-800 font-medium"
            >
              <option value="orderDate">按订单日期排列</option>
              <option value="archivedAt">按归档时间排列</option>
              <option value="supplierName">按供应商排列</option>
              <option value="projectCode">按项目排列</option>
              <option value="orderNo">按采购单号排列</option>
              <option value="totalQty">按采购总数排列</option>
            </select>
            <button
              type="button"
              onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              title={sortDir === 'desc' ? '当前降序，点击切升序' : '当前升序，点击切降序'}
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
                title="重置全部筛选"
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
              {data.poArchives.length === 0
                ? '采购订单库暂未归档原始采购单'
                : '当前筛选条件下没有匹配的采购单归档'}
            </div>
            <p className="text-sm text-slate-500 max-w-xl mx-auto">
              {data.poArchives.length === 0
                ? '使用顶部「导入订单」上传采购单 Excel，并在「待审批排产表」点击审批通过后，原始 Excel 文件会自动归档到这里；也可点击右上角「补传订单原文件」手动归档。'
                : '可调整项目、月份或供应商筛选条件，或点击「重置」查看全部采购单归档。'}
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
                      onClick={() => toggleSort('orderNo')}
                      className="font-semibold hover:text-blue-700 cursor-pointer"
                    >
                      采购单号{renderSortIcon('orderNo')}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('supplierName')}
                      className="font-semibold hover:text-blue-700 cursor-pointer"
                    >
                      供应商{renderSortIcon('supplierName')}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('projectCode')}
                      className="font-semibold hover:text-blue-700 cursor-pointer"
                    >
                      项目{renderSortIcon('projectCode')}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('orderDate')}
                      className="font-semibold hover:text-blue-700 cursor-pointer"
                    >
                      下单日期 / 月份{renderSortIcon('orderDate')}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('totalQty')}
                      className="font-semibold hover:text-blue-700 cursor-pointer"
                    >
                      型号数 / 采购总数{renderSortIcon('totalQty')}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">原始采购单 Excel</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('archivedAt')}
                      className="font-semibold hover:text-blue-700 cursor-pointer"
                    >
                      归档时间{renderSortIcon('archivedAt')}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredArchives.map((archive) => (
                  <tr key={archive.id} className="hover:bg-sky-50/35 transition-colors">
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                      <CopyableCode value={archive.orderNo} label="采购单号" />
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                      {archive.supplierName}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-indigo-800 whitespace-nowrap">
                      {archive.projectCode || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-slate-700">
                      <div>{archive.orderDate || '—'}</div>
                      <div className="text-[11px] text-slate-500">{archive.orderMonth}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                      <span className="font-bold text-slate-900">
                        {archive.totalQty.toLocaleString()}
                      </span>
                      <span className="text-slate-400 mx-1">·</span>
                      <span className="text-slate-600">{archive.itemCount} 型号</span>
                    </td>
                    <td className="py-2.5 px-3 max-w-[260px]">
                      <div className="inline-flex items-center gap-1.5 max-w-full text-left">
                        <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span
                          className="truncate font-medium text-slate-800"
                          title={archive.fileName}
                        >
                          {archive.fileName}
                        </span>
                        <span className="text-[11px] text-slate-400 font-mono shrink-0">
                          ({formatFileSize(archive.fileSize)})
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {formatIsoDateTime(archive.archivedAt)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {canDownload && (
                          <button
                            type="button"
                            onClick={() => handleRequestDownload(archive)}
                            className="h-8 px-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" />
                            下载原文件
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setViewingArchive(archive)}
                          className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          明细
                        </button>
                        {canReplace && (
                          <button
                            type="button"
                            onClick={() => {
                              setReplaceTargetId(archive.id);
                              replaceInputRef.current?.click();
                            }}
                            title="替换归档原始采购单 Excel"
                            className="h-8 px-2.5 rounded-lg border border-sky-200 bg-sky-50 text-sky-800 text-xs font-semibold hover:bg-sky-100 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            替换
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            aria-label={`删除归档 ${archive.orderNo}`}
                            onClick={() => setDeleteTarget(archive)}
                            className="h-8 px-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 inline-flex items-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Order Detail Modal */}
      <Modal
        open={Boolean(viewingArchive)}
        onClose={() => setViewingArchive(null)}
        size="lg"
        title={viewingArchive ? `采购订单归档明细 · ${viewingArchive.orderNo}` : ''}
        subtitle={
          viewingArchive
            ? `供应商：${viewingArchive.supplierName} · 项目：${viewingArchive.projectCode || '—'} · 原文件：${viewingArchive.fileName}`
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
                className="min-h-[40px] px-5 py-2 rounded-lg bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                下载原始 Excel
              </button>
            )}
          </>
        }
      >
        {viewingArchive && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs sm:text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 tabular-nums">
              <span>下单日期：{viewingArchive.orderDate}</span>
              <span>计划交期：{viewingArchive.plannedDeliveryDate || '—'}</span>
              <span>归档时间：{formatIsoDateTime(viewingArchive.archivedAt)}</span>
              <span>文件大小：{formatFileSize(viewingArchive.fileSize)}</span>
            </div>

            {viewingOrderItems.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">
                关联订单明细已被修改或删除，但原始采购单 Excel 仍可正常下载。
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[360px]">
                <table className="w-full text-center border-collapse text-xs sm:text-sm">
                  <thead className="bg-slate-100 text-slate-700 font-semibold sticky top-0">
                    <tr>
                      <th className="py-2 px-3 border-b border-slate-200">产品型号</th>
                      <th className="py-2 px-3 border-b border-slate-200">采购数量</th>
                      <th className="py-2 px-3 border-b border-slate-200">当前状态</th>
                      <th className="py-2 px-3 border-b border-slate-200">备注</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {viewingOrderItems.map((it) => (
                      <tr key={it.id}>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                          {it.modelCode}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums font-bold">
                          {it.orderQty}
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-700">{it.status}</td>
                        <td className="py-2 px-3 text-slate-600 text-xs">{it.note || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Strict Auto-Matching Batch PO Original Upload Modal */}
      <POOriginalUploadModal
        open={attachModalOpen}
        onClose={() => setAttachModalOpen(false)}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="确认删除采购单归档"
        message={
          deleteTarget
            ? `确定要从采购订单库移除「${deleteTarget.fileName}」（订单号 ${deleteTarget.orderNo}）吗？此操作仅删除归档文件，不会删除正式订单与库存流水。`
            : ''
        }
        danger
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
