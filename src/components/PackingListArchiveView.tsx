import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Eye,
  FileSpreadsheet,
  Package,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import type { PackingListArchive } from '../types';
import {
  filterAndSortPackingListArchives,
  type PackingArchiveSortField,
  type SortDirection,
} from '../utils/archiveFilters';
import { formatIsoDateTime } from '../utils/adminSecurity';
import { formatFileSize, getBinaryFile, triggerBinaryDownload } from '../utils/fileVault';
import { buildPackingListExcelBuffer } from '../utils/packingListBuilder';
import { Modal } from './Modal';
import { ConfirmModal } from './ConfirmModal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { PackingListSheetPreview } from './PackingListSheetPreview';

export const PackingListArchiveView: React.FC = () => {
  const {
    data,
    can,
    replacePackingListArchiveFile,
    deletePackingListArchive,
    showFeedback,
  } = useData();

  const canDownload = can('packingArchive', 'download');
  const canReplace = can('packingArchive', 'replace');
  const canDelete = can('packingArchive', 'delete');

  const [supplierId, setSupplierId] = useState<string>('ALL');
  const [projectCode, setProjectCode] = useState<string>('ALL');
  const [month, setMonth] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'system_generated' | 'imported_old'>('ALL');
  const [search, setSearch] = useState<string>('');
  const [sortField, setSortField] = useState<PackingArchiveSortField>('generatedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  const [viewingArchive, setViewingArchive] = useState<PackingListArchive | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PackingListArchive | null>(null);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  const availableProjects = useMemo(() => {
    const set = new Set<string>();
    for (const p of data.projects) if (p.code) set.add(p.code.toUpperCase());
    for (const a of data.packingListArchives) if (a.projectCode) set.add(a.projectCode.toUpperCase());
    return Array.from(set).sort();
  }, [data.projects, data.packingListArchives]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const a of data.packingListArchives) if (a.yearMonth) set.add(a.yearMonth);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [data.packingListArchives]);

  const availableSuppliers = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of data.suppliers) map.set(s.id, s.name);
    for (const a of data.packingListArchives) {
      if (!map.has(a.supplierId)) map.set(a.supplierId, a.supplierName);
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  }, [data.suppliers, data.packingListArchives]);

  const filtered = useMemo(
    () =>
      filterAndSortPackingListArchives(
        data.packingListArchives,
        { supplierId, projectCode, month, search, source: sourceFilter },
        sortField,
        sortDir
      ),
    [data.packingListArchives, supplierId, projectCode, month, search, sourceFilter, sortField, sortDir]
  );

  const sourceCounts = useMemo(() => {
    let generated = 0;
    let importedOld = 0;
    for (const a of data.packingListArchives) {
      if (a.source === 'imported_old') importedOld += 1;
      else generated += 1;
    }
    return { generated, importedOld };
  }, [data.packingListArchives]);

  const summary = useMemo(
    () =>
      filtered.reduce(
        (acc, a) => ({
          boxes: acc.boxes + a.totalBoxes,
          qty: acc.qty + a.totalQty,
          cbm: Math.round((acc.cbm + a.totalVolumeCbm) * 100) / 100,
        }),
        { boxes: 0, qty: 0, cbm: 0 }
      ),
    [filtered]
  );

  const hasActiveFilter =
    supplierId !== 'ALL' ||
    projectCode !== 'ALL' ||
    month !== 'ALL' ||
    sourceFilter !== 'ALL' ||
    search.trim() !== '';

  const resetFilters = () => {
    setSupplierId('ALL');
    setProjectCode('ALL');
    setMonth('ALL');
    setSourceFilter('ALL');
    setSearch('');
  };

  const toggleSort = (field: PackingArchiveSortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const renderSortIcon = (field: PackingArchiveSortField) => {
    if (sortField !== field) return null;
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3.5 h-3.5 inline ml-0.5" />
    ) : (
      <ArrowUp className="w-3.5 h-3.5 inline ml-0.5" />
    );
  };

  const handleRequestDownload = (archive: PackingListArchive) => {
    setExportReview({
      title: '下载归档装箱单前核对',
      exportType: '装箱单原始归档 Excel',
      fileName: archive.fileName,
      supplierScope: archive.supplierFullName || archive.supplierName,
      projectScope: archive.projectCode,
      stats: [
        { label: '项目箱单', value: archive.title, tone: 'indigo' },
        { label: '装柜日期', value: archive.loadingDate, tone: 'default' },
        { label: '总箱数', value: `${archive.totalBoxes} 箱`, tone: 'blue' },
        { label: '总发货数', value: archive.totalQty, tone: 'emerald' },
        { label: '总体积(CBM)', value: archive.totalVolumeCbm.toFixed(2), tone: 'amber' },
      ],
      highlights: [
        `包含 ${archive.items.length} 行 SKU 装箱明细，保留全部单元格公式、蓝色表头与黄色高亮合计样式。`,
      ],
      confirmLabel: '确认下载装箱单 Excel',
      onConfirm: async () => {
        const stored = await getBinaryFile(archive.fileId);
        if (stored) {
          triggerBinaryDownload(stored.data, archive.fileName, stored.mimeType);
          showFeedback('success', `已下载归档装箱单「${archive.fileName}」`);
          return;
        }
        // Deterministic rebuild fallback if IndexedDB was cleared
        const buffer = await buildPackingListExcelBuffer({
          title: archive.title,
          projectCode: archive.projectCode,
          supplierName: archive.supplierName,
          supplierFullName: archive.supplierFullName,
          loadingDate: archive.loadingDate,
          items: archive.items,
          totalBoxes: archive.totalBoxes,
          totalQty: archive.totalQty,
          totalVolumeCbm: archive.totalVolumeCbm,
          totalNetWeight: archive.totalNetWeight,
          totalGrossWeight: archive.totalGrossWeight,
        });
        triggerBinaryDownload(buffer, archive.fileName);
        showFeedback('success', `已重新生成并下载装箱单「${archive.fileName}」`);
      },
    });
  };

  const handleReplaceFileChange = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !replaceTargetId) return;
    const res = await replacePackingListArchiveFile(replaceTargetId, file);
    showFeedback(res.ok ? 'success' : 'error', res.message);
    setReplaceTargetId(null);
    if (replaceInputRef.current) replaceInputRef.current.value = '';
  };

  return (
    <div className="space-y-4">
      <input
        ref={replaceInputRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={(e) => handleReplaceFileChange(e.target.files)}
      />

      {/* 顶部标题与汇总 */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Package className="w-5 h-5 text-emerald-700" />
              <h2 className="text-lg font-extrabold text-slate-900">装箱单库（按项目归档）</h2>
              <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                共 {data.packingListArchives.length} 份归档
              </span>
            </div>
              <p className="text-xs text-slate-500 mt-1">
                集中归档「未交数表」系统勾选生成的新装箱单与「产品库」导入的旧装箱单原文件（默认展示全部），支持按性质、项目、装柜月份与供应商筛选排序、预览和下载。
              </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
            <span className="px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
              系统生成：<strong>{sourceCounts.generated}</strong> 份
            </span>
            <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
              旧箱单导入：<strong>{sourceCounts.importedOld}</strong> 份
            </span>
            <span className="px-2.5 py-1 rounded-md bg-blue-50 border border-blue-200 text-blue-800 font-semibold">
              合计箱数：<strong>{summary.boxes}</strong> 箱
            </span>
            <span className="px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 text-slate-700 font-semibold">
              合计发货：<strong>{summary.qty}</strong> 件 · <strong>{summary.cbm.toFixed(2)}</strong> CBM
            </span>
          </div>
        </div>
      </div>

      {/* 筛选栏 + 表格 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索箱单名 / PO单号 / 型号..."
              className="h-9 pl-8 pr-3 w-56 rounded-lg border border-slate-300 bg-white text-sm"
            />
          </div>

          <select
            aria-label="按装箱单性质筛选"
            value={sourceFilter}
            onChange={(e) =>
              setSourceFilter(e.target.value as 'ALL' | 'system_generated' | 'imported_old')
            }
            className={`h-9 px-2.5 rounded-lg border text-sm font-semibold cursor-pointer ${
              sourceFilter !== 'ALL'
                ? 'bg-indigo-600 border-indigo-700 text-white'
                : 'bg-white border-slate-300 text-slate-800'
            }`}
          >
            <option value="ALL" className="bg-white text-slate-900">
              全部性质（系统生成 + 旧箱单）
            </option>
            <option value="system_generated" className="bg-white text-slate-900">
              仅系统勾选生成
            </option>
            <option value="imported_old" className="bg-white text-slate-900">
              仅旧箱单导入归档
            </option>
          </select>

          <select
            value={projectCode}
            onChange={(e) => setProjectCode(e.target.value)}
            className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm font-medium"
          >
            <option value="ALL">全部项目</option>
            {availableProjects.map((code) => (
              <option key={code} value={code}>
                项目：{code}
              </option>
            ))}
          </select>

          <select
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm font-medium"
          >
            <option value="ALL">全部月份</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm font-medium"
          >
            <option value="ALL">全部供应商</option>
            {availableSuppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置
            </button>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <FileSpreadsheet className="w-10 h-10 text-slate-300 mx-auto" />
            <div className="text-base font-bold text-slate-700">暂无装箱单归档记录</div>
            <p className="text-xs text-slate-500">
              前往「未交数表」勾选需要发货的型号并填写数量，点击「一键生成装箱单」后将自动归档到这里。
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse text-center">
              <thead>
                <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                  <th
                    onClick={() => toggleSort('projectCode')}
                    className="py-2.5 px-3 cursor-pointer hover:bg-slate-200/70 whitespace-nowrap"
                  >
                    项目 / 箱单标题{renderSortIcon('projectCode')}
                  </th>
                  <th
                    onClick={() => toggleSort('supplierName')}
                    className="py-2.5 px-3 cursor-pointer hover:bg-slate-200/70 whitespace-nowrap"
                  >
                    供应商{renderSortIcon('supplierName')}
                  </th>
                  <th
                    onClick={() => toggleSort('loadingDate')}
                    className="py-2.5 px-3 cursor-pointer hover:bg-slate-200/70 whitespace-nowrap"
                  >
                    装柜日期{renderSortIcon('loadingDate')}
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">型号行数 / 装箱号范围</th>
                  <th
                    onClick={() => toggleSort('totalBoxes')}
                    className="py-2.5 px-2.5 cursor-pointer hover:bg-slate-200/70 whitespace-nowrap"
                  >
                    总箱数{renderSortIcon('totalBoxes')}
                  </th>
                  <th
                    onClick={() => toggleSort('totalQty')}
                    className="py-2.5 px-2.5 cursor-pointer hover:bg-slate-200/70 whitespace-nowrap"
                  >
                    总发货数{renderSortIcon('totalQty')}
                  </th>
                  <th className="py-2.5 px-2.5 whitespace-nowrap">总体积 / 总毛重</th>
                  <th
                    onClick={() => toggleSort('generatedAt')}
                    className="py-2.5 px-3 cursor-pointer hover:bg-slate-200/70 whitespace-nowrap"
                  >
                    归档文件与时间{renderSortIcon('generatedAt')}
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums">
                {filtered.map((archive) => {
                  const firstCarton = archive.items[0]?.cartonNoLabel || '—';
                  const lastCarton = archive.items[archive.items.length - 1]?.cartonNoLabel || '';
                  const isImportedOld = archive.source === 'imported_old';
                  return (
                    <tr key={archive.id} className="hover:bg-blue-50/40">
                      <td className="py-2.5 px-3">
                        <div className="inline-flex flex-wrap items-center justify-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 font-mono text-xs font-bold">
                            {archive.projectCode}
                          </span>
                          <span className="font-bold text-slate-900">{archive.title}</span>
                        </div>
                        <div className="mt-1">
                          {isImportedOld ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-900 text-[10.5px] font-bold">
                              旧箱单导入
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10.5px] font-bold">
                              系统勾选生成
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{archive.supplierName}</div>
                        {archive.supplierFullName && archive.supplierFullName !== archive.supplierName && (
                          <div className="text-[11px] text-slate-500">{archive.supplierFullName}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                        {archive.loadingDate}
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <div className="font-semibold text-slate-800">{archive.items.length} 行 SKU</div>
                        <div className="font-mono text-slate-500">
                          {firstCarton}
                          {lastCarton && lastCarton !== firstCarton ? ` ~ ${lastCarton}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 font-mono font-bold text-blue-800">
                        {archive.totalBoxes} 箱
                      </td>
                      <td className="py-2.5 px-2.5 font-mono font-bold text-emerald-800">
                        {archive.totalQty}
                      </td>
                      <td className="py-2.5 px-2.5 text-xs font-mono">
                        <div className="font-bold text-amber-900">
                          {archive.totalVolumeCbm.toFixed(2)} CBM
                        </div>
                        <div className="text-slate-500">
                          {archive.totalGrossWeight.toFixed(2)} KG
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <div className="font-mono text-slate-800 max-w-[200px] truncate mx-auto" title={archive.fileName}>
                          {archive.fileName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatFileSize(archive.fileSize)} · {formatIsoDateTime(archive.generatedAt)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setViewingArchive(archive)}
                            className="h-8 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            预览
                          </button>
                          {canDownload && (
                            <button
                              type="button"
                              onClick={() => handleRequestDownload(archive)}
                              className="h-8 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              下载
                            </button>
                          )}
                          {canReplace && (
                            <button
                              type="button"
                              onClick={() => {
                                setReplaceTargetId(archive.id);
                                replaceInputRef.current?.click();
                              }}
                              title="替换归档原始 Excel 文件"
                              className="h-8 px-2 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              替换
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(archive)}
                              className="h-8 px-2 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center cursor-pointer"
                              title="删除归档"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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

      {/* 装箱单在线预览弹窗 */}
      <Modal
        open={Boolean(viewingArchive)}
        onClose={() => setViewingArchive(null)}
        size="full"
        title={viewingArchive ? `装箱单预览 · ${viewingArchive.title}` : '装箱单预览'}
        subtitle={
          viewingArchive
            ? `文件：${viewingArchive.fileName} · 生成人：${viewingArchive.generatedBy}`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              onClick={() => setViewingArchive(null)}
              className="min-h-[38px] px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold cursor-pointer"
            >
              关闭
            </button>
            {viewingArchive && canDownload && (
              <button
                type="button"
                onClick={() => handleRequestDownload(viewingArchive)}
                className="min-h-[38px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                下载此装箱单 Excel
              </button>
            )}
          </>
        }
      >
        {viewingArchive && (
          <PackingListSheetPreview
            doc={{
              title: viewingArchive.title,
              projectCode: viewingArchive.projectCode,
              supplierName: viewingArchive.supplierName,
              supplierFullName: viewingArchive.supplierFullName,
              loadingDate: viewingArchive.loadingDate,
              items: viewingArchive.items,
              totalBoxes: viewingArchive.totalBoxes,
              totalQty: viewingArchive.totalQty,
              totalVolumeCbm: viewingArchive.totalVolumeCbm,
              totalNetWeight: viewingArchive.totalNetWeight,
              totalGrossWeight: viewingArchive.totalGrossWeight,
            }}
          />
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="确认删除装箱单归档"
        message={
          deleteTarget
            ? `确定删除归档装箱单「${deleteTarget.fileName}」吗？删除后仅移除归档记录，不影响库存与订单数据。`
            : ''
        }
        danger
        onConfirm={async () => {
          if (!deleteTarget) return;
          const res = await deletePackingListArchive(deleteTarget.id);
          setDeleteTarget(null);
          showFeedback(res.ok ? 'success' : 'error', res.message);
        }}
        onCancel={() => setDeleteTarget(null)}
      />

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
