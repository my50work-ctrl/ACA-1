import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Download,
  FileSpreadsheet,
  Flame,
  ListChecks,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { Modal } from './Modal';
import { CopyableCode } from './CopyableCode';
import { ReportVersionStamp } from './ReportVersionStamp';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { useData } from '../context/DataContext';
import type { ComputedOrderItem, UrgentOrderEntry, UrgentPriority } from '../types';
import { sheetToMatrixWithIsoDates } from '../utils/excelUtils';
import {
  buildUrgentExcelBuffer,
  buildUrgentTemplateBuffer,
  parseUrgentExcelMatrix,
  type ParsedUrgentImportSummary,
} from '../utils/urgentOrders';
import { triggerBinaryDownload } from '../utils/fileVault';
import { getTodayDateStr } from '../utils/orderMath';
import { formatVersionLabel } from '../utils/adminSecurity';

interface UrgentOrdersReportProps {
  supplierFilter: string;
  searchQuery: string;
}

interface JoinedUrgentRow {
  entry: UrgentOrderEntry;
  computed?: ComputedOrderItem;
  isCompleted: boolean;
  isMissingOrder: boolean;
  projectCode: string;
  supplierName: string;
  orderQty: number;
  totalIn: number;
  currentStock: number;
  unfulfilledQty: number;
  plannedDeliveryDate: string;
  overdueDays: number;
}

export const UrgentOrdersReport: React.FC<UrgentOrdersReportProps> = ({
  supplierFilter,
  searchQuery,
}) => {
  const {
    data,
    computedItems,
    can,
    addUrgentOrders,
    updateUrgentOrder,
    removeUrgentOrder,
    clearCompletedUrgentOrders,
    showFeedback,
  } = useData();

  const canUpload = can('urgent', 'upload');
  const canEdit = can('urgent', 'edit');
  const canDelete = can('urgent', 'delete');
  const canDownload = can('urgent', 'download');

  const [projectFilter, setProjectFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | UrgentPriority>('ALL');
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);

  // Picker modal (从当前未交数表勾选加入)
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerProject, setPickerProject] = useState('ALL');
  const [pickerSelectedIds, setPickerSelectedIds] = useState<string[]>([]);
  const [pickerPriority, setPickerPriority] = useState<UrgentPriority>('特急');
  const [pickerNote, setPickerNote] = useState('');

  // Excel import modal (导入急货表 Excel)
  const [importOpen, setImportOpen] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importSummary, setImportSummary] = useState<ParsedUrgentImportSummary | null>(null);
  const [includeCompletedOnImport, setIncludeCompletedOnImport] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const computedById = useMemo(
    () => new Map(computedItems.map((c) => [c.item.id, c])),
    [computedItems]
  );

  const urgentItemIdSet = useMemo(
    () => new Set(data.urgentOrders.map((u) => u.orderItemId)),
    [data.urgentOrders]
  );

  const joinedRows: JoinedUrgentRow[] = useMemo(() => {
    return data.urgentOrders.map((entry) => {
      const c = computedById.get(entry.orderItemId);
      const isMissingOrder = !c;
      const isCompleted = !c || c.unfulfilledQty <= 0 || c.status === '取消尾数';
      return {
        entry,
        computed: c,
        isCompleted,
        isMissingOrder,
        projectCode: c?.item.projectCode || entry.projectCode || '',
        supplierName: c?.item.supplierName || entry.supplierName || '',
        orderQty: c?.item.orderQty ?? 0,
        totalIn: c?.totalIn ?? 0,
        currentStock: c?.currentStock ?? 0,
        unfulfilledQty: c?.unfulfilledQty ?? 0,
        plannedDeliveryDate: c?.order?.plannedDeliveryDate || '',
        overdueDays: c?.overdueDays ?? 0,
      };
    });
  }, [data.urgentOrders, computedById]);

  const completedUrgentCount = useMemo(
    () => joinedRows.filter((r) => r.isCompleted).length,
    [joinedRows]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return joinedRows
      .filter((r) => {
        const supId = r.computed?.item.supplierId || r.entry.supplierId;
        if (supplierFilter !== 'ALL' && supId !== supplierFilter) return false;
        if (projectFilter !== 'ALL' && r.projectCode !== projectFilter) return false;
        if (priorityFilter !== 'ALL' && r.entry.priority !== priorityFilter) return false;
        if (q) {
          const hit =
            r.entry.orderNo.toLowerCase().includes(q) ||
            r.entry.modelCode.toLowerCase().includes(q) ||
            r.supplierName.toLowerCase().includes(q) ||
            r.projectCode.toLowerCase().includes(q) ||
            (r.entry.note || '').toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.entry.priority !== b.entry.priority) {
          return a.entry.priority === '特急' ? -1 : 1;
        }
        if (b.overdueDays !== a.overdueDays) return b.overdueDays - a.overdueDays;
        return b.unfulfilledQty - a.unfulfilledQty;
      });
  }, [joinedRows, supplierFilter, projectFilter, priorityFilter, searchQuery]);

  const totals = useMemo(
    () =>
      filteredRows.reduce(
        (acc, r) => ({
          orderQty: acc.orderQty + r.orderQty,
          totalIn: acc.totalIn + r.totalIn,
          stock: acc.stock + r.currentStock,
          unfulfilled: acc.unfulfilled + r.unfulfilledQty,
          superUrgent: acc.superUrgent + (r.entry.priority === '特急' ? 1 : 0),
        }),
        { orderQty: 0, totalIn: 0, stock: 0, unfulfilled: 0, superUrgent: 0 }
      ),
    [filteredRows]
  );

  const availableProjects = useMemo(() => {
    const set = new Set<string>();
    for (const p of data.projects) if (p.code) set.add(p.code);
    for (const r of joinedRows) if (r.projectCode) set.add(r.projectCode);
    return Array.from(set).sort();
  }, [data.projects, joinedRows]);

  // Picker candidates: all currently unfulfilled items (scoped by top supplierFilter)
  const pickerCandidates = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return computedItems
      .filter((c) => {
        if (c.unfulfilledQty <= 0 || c.status === '取消尾数') return false;
        if (supplierFilter !== 'ALL' && c.item.supplierId !== supplierFilter) return false;
        if (pickerProject !== 'ALL' && c.item.projectCode !== pickerProject) return false;
        if (q) {
          const hit =
            c.item.orderNo.toLowerCase().includes(q) ||
            c.item.modelCode.toLowerCase().includes(q) ||
            c.item.supplierName.toLowerCase().includes(q) ||
            (c.item.projectCode || '').toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => b.overdueDays - a.overdueDays || b.unfulfilledQty - a.unfulfilledQty);
  }, [computedItems, supplierFilter, pickerProject, pickerSearch]);

  const handleTogglePickerItem = (id: string) => {
    setPickerSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleConfirmPicker = () => {
    if (!pickerSelectedIds.length) return;
    const res = addUrgentOrders(
      pickerSelectedIds.map((orderItemId) => ({
        orderItemId,
        priority: pickerPriority,
        note: pickerNote.trim(),
        source: 'manual_unfulfilled',
      }))
    );
    showFeedback(res.added > 0 || res.updated > 0 ? 'success' : 'warning', res.message);
    setPickerOpen(false);
    setPickerSelectedIds([]);
    setPickerNote('');
  };

  const handleImportExcelSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const matrix = ws ? sheetToMatrixWithIsoDates(ws) : [];
      const summary = parseUrgentExcelMatrix(matrix, computedItems, urgentItemIdSet);
      setImportFileName(file.name);
      setImportSummary(summary);
      if (summary.rows.length === 0) {
        showFeedback('warning', '未从该 Excel 中识别到急货数据行，请确认包含「订单号」和「型号」两列。');
      }
    } catch {
      showFeedback('error', `无法读取文件「${file.name}」，请确认是有效的 Excel 文件。`);
    }
  };

  const importableRows = useMemo(() => {
    if (!importSummary) return [];
    return importSummary.rows.filter(
      (r) =>
        r.matchedItem &&
        (r.status === 'matched_unfulfilled' ||
          (includeCompletedOnImport && r.status === 'matched_completed'))
    );
  }, [importSummary, includeCompletedOnImport]);

  const handleConfirmImport = () => {
    if (!importableRows.length) return;
    const res = addUrgentOrders(
      importableRows.map((r) => ({
        orderItemId: r.matchedItem!.item.id,
        priority: r.priority,
        note: r.note,
        source: 'excel_import',
      }))
    );
    showFeedback('success', res.message);
    setImportOpen(false);
    setImportSummary(null);
    setImportFileName('');
  };

  const handleDownloadTemplate = async () => {
    const buf = await buildUrgentTemplateBuffer();
    triggerBinaryDownload(
      buf,
      '急货表导入模板（订单号+型号）.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    showFeedback('success', '已下载急货导入模板（填写「订单号」和「型号」即可自动识别项目与欠货数量）。');
  };

  const handleRequestExport = () => {
    if (!filteredRows.length) return;
    const today = getTodayDateStr();
    const suppliers = Array.from(new Set(filteredRows.map((r) => r.supplierName).filter(Boolean)));
    const projects = Array.from(new Set(filteredRows.map((r) => r.projectCode).filter(Boolean)));
    const supplierLabel = suppliers.length === 1 ? suppliers[0] : '多供应商';
    const fileName = `急货优先生产单_${supplierLabel}_${today}.xlsx`;

    setExportReview({
      title: '导出前审核 · 急货优先生产单',
      exportType: '工厂急货优先排产表 Excel',
      fileName,
      supplierScope:
        suppliers.length === 1
          ? suppliers[0]
          : `共 ${suppliers.length} 家（${suppliers.slice(0, 4).join('、')}${suppliers.length > 4 ? '…' : ''}）`,
      isMultiSupplier: suppliers.length > 1,
      projectScope: projects.length ? projects.join('、') : '全部项目',
      versionLabel: formatVersionLabel(data.version),
      stats: [
        { label: '急货明细', value: `${filteredRows.length} 条`, tone: 'rose' },
        { label: '特急项', value: `${totals.superUrgent} 条`, tone: 'rose' },
        { label: '优先生产欠数', value: totals.unfulfilled, tone: 'amber' },
        { label: '在仓现货', value: totals.stock, tone: 'emerald' },
      ],
      highlights: [
        '数据与未交数表、总订单表实时联动，导出的欠货数为最新优先生产数量。',
        '已按优先级（特急优先）与逾期天数排序，可直接发给工厂安排优先生产。',
      ],
      confirmLabel: '确认无误并导出',
      onConfirm: async () => {
        const buf = await buildUrgentExcelBuffer(
          filteredRows.map((r) => ({
            priority: r.entry.priority,
            projectCode: r.projectCode,
            supplierName: r.supplierName,
            orderNo: r.entry.orderNo,
            modelCode: r.entry.modelCode,
            orderQty: r.orderQty,
            totalIn: r.totalIn,
            currentStock: r.currentStock,
            unfulfilledQty: r.unfulfilledQty,
            plannedDeliveryDate: r.plannedDeliveryDate,
            overdueDays: r.overdueDays,
            note: r.entry.note,
            sourceLabel: r.entry.source === 'excel_import' ? '急货表导入' : '未交表勾选',
          })),
          `工厂急货优先生产单（${today}）`
        );
        triggerBinaryDownload(
          buf,
          fileName,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        showFeedback('success', `已导出「${fileName}」（共 ${filteredRows.length} 条急货，优先生产欠数 ${totals.unfulfilled} 件）。`);
      },
    });
  };

  return (
    <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] flex flex-col">
      {/* Sticky Toolbar */}
      <div className="md:sticky md:top-[45px] z-30 rounded-t-xl flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-gradient-to-r from-rose-50/90 via-slate-50/95 to-slate-50/95 border-b border-rose-200/80">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 pr-1">
            <span className="w-6 h-6 rounded-lg bg-rose-600 text-white inline-flex items-center justify-center shrink-0">
              <Flame className="w-3.5 h-3.5" />
            </span>
            <span className="text-sm font-extrabold text-rose-950 whitespace-nowrap">
              急货表
            </span>
          </div>

          <select
            aria-label="急货按项目筛选"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className={`h-8 px-2.5 text-xs sm:text-sm font-semibold border rounded-lg cursor-pointer ${
              projectFilter !== 'ALL'
                ? 'bg-sky-600 border-sky-700 text-white'
                : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
            }`}
          >
            <option value="ALL" className="bg-white text-slate-900">
              全部项目
            </option>
            {availableProjects.map((code) => (
              <option key={code} value={code} className="bg-white text-slate-900">
                {code}
              </option>
            ))}
          </select>

          <select
            aria-label="急货按优先级筛选"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'ALL' | UrgentPriority)}
            className="h-8 px-2.5 text-xs sm:text-sm font-semibold border border-slate-300 rounded-lg bg-white text-slate-800 cursor-pointer"
          >
            <option value="ALL">全部优先级</option>
            <option value="特急">仅特急</option>
            <option value="高">仅高优先</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
          <ReportVersionStamp />
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setPickerSelectedIds([]);
                setPickerSearch('');
                setPickerProject('ALL');
                setPickerOpen(true);
              }}
              className="h-8 px-3 rounded-lg border border-rose-300 bg-white text-rose-800 text-xs sm:text-sm font-bold hover:bg-rose-50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              从未交数表勾选加入
            </button>
          )}
          {canUpload && (
            <button
              type="button"
              onClick={() => {
                setImportSummary(null);
                setImportFileName('');
                setImportOpen(true);
              }}
              className="h-8 px-3 rounded-lg bg-rose-600 text-white text-xs sm:text-sm font-bold hover:bg-rose-700 shadow-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              导入急货表 Excel
            </button>
          )}
          {canDelete && completedUrgentCount > 0 && (
            <button
              type="button"
              onClick={() => {
                const n = clearCompletedUrgentOrders();
                if (n > 0) showFeedback('success', `已清理 ${n} 条已交齐或取消的急货记录。`);
              }}
              className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
              清理已交齐({completedUrgentCount})
            </button>
          )}
          {canDownload && (
            <button
              type="button"
              disabled={!filteredRows.length}
              onClick={handleRequestExport}
              className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 disabled:opacity-45 shadow-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              导出急货生产单
            </button>
          )}
        </div>
      </div>

      {/* Live linkage info bar */}
      <div className="px-3.5 py-2 bg-rose-50/45 border-b border-rose-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
        <span>
          实时联动「未交数表」与「总订单表」：支持在未交数表直接勾选加入，或导入仅含「订单号 + 型号」的急货 Excel 自动识别项目与优先生产欠数，让工厂清晰掌握排产顺序。
        </span>
        <span className="tabular-nums font-semibold text-rose-900 whitespace-nowrap">
          当前 {filteredRows.length} 项急货 · 优先生产欠数合计{' '}
          <strong className="text-base font-extrabold font-mono text-rose-700">
            {totals.unfulfilled.toLocaleString()}
          </strong>
        </span>
      </div>

      {/* Main Centered Table */}
      <div className="rounded-b-xl max-h-[calc(100vh-145px)] overflow-auto">
        <table className="w-full text-center border-collapse text-xs sm:text-sm">
          <thead className="sticky top-0 z-20 bg-slate-100 text-slate-800 font-bold shadow-[0_1px_0_0_rgb(203,213,225)]">
            <tr>
              <th className="py-2.5 px-2.5 border-b border-slate-200 whitespace-nowrap">优先级</th>
              <th className="py-2.5 px-2.5 border-b border-slate-200 whitespace-nowrap">项目</th>
              <th className="py-2.5 px-2.5 border-b border-slate-200 whitespace-nowrap">供应商</th>
              <th className="py-2.5 px-3 border-b border-slate-200 whitespace-nowrap">采购单号</th>
              <th className="py-2.5 px-3 border-b border-slate-200 whitespace-nowrap">产品型号</th>
              <th className="py-2.5 px-2 border-b border-slate-200 whitespace-nowrap">采购数</th>
              <th className="py-2.5 px-2 border-b border-slate-200 whitespace-nowrap">已入仓</th>
              <th className="py-2.5 px-2 border-b border-slate-200 whitespace-nowrap">在仓</th>
              <th className="py-2.5 px-3 border-b border-rose-200 bg-rose-50 text-rose-900 whitespace-nowrap">
                优先生产欠数
              </th>
              <th className="py-2.5 px-2.5 border-b border-slate-200 whitespace-nowrap">交期 / 逾期</th>
              <th className="py-2.5 px-2.5 border-b border-slate-200 whitespace-nowrap">来源</th>
              <th className="py-2.5 px-3 border-b border-slate-200 min-w-[160px] whitespace-nowrap">
                急货备注（工厂排产说明）
              </th>
              {canDelete && (
                <th className="py-2.5 px-2 border-b border-slate-200 whitespace-nowrap">操作</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={canDelete ? 13 : 12}
                  className="py-16 px-4 text-center space-y-2.5"
                >
                  <Flame className="w-10 h-10 text-rose-300 mx-auto" />
                  <div className="text-base font-bold text-slate-700">
                    {data.urgentOrders.length === 0
                      ? '急货表当前为空'
                      : '当前筛选条件下没有待生产的急货'}
                  </div>
                  <p className="text-sm text-slate-500 max-w-xl mx-auto">
                    {data.urgentOrders.length === 0
                      ? '可点击右上角「从未交数表勾选加入」或「导入急货表 Excel」（只需订单号与型号列），也可以在「未交数表」勾选订单后点击「加入急货表」。'
                      : '可取消勾选「仅看未交欠数」查看已交齐急货，或调整项目/优先级筛选。'}
                  </p>
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => {
                const { entry } = row;
                const isSuper = entry.priority === '特急';
                return (
                  <tr
                    key={entry.id}
                    className={`transition-colors ${
                      row.isCompleted
                        ? 'bg-emerald-50/40 text-slate-500'
                        : isSuper
                          ? 'hover:bg-rose-50/45'
                          : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      {canEdit ? (
                        <button
                          type="button"
                          onClick={() =>
                            updateUrgentOrder(entry.id, {
                              priority: isSuper ? '高' : '特急',
                            })
                          }
                          title="点击切换优先级（特急 / 高）"
                          className={`px-2.5 py-0.5 rounded-md text-xs font-extrabold cursor-pointer transition-colors ${
                            isSuper
                              ? 'bg-rose-600 text-white hover:bg-rose-700'
                              : 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-200'
                          }`}
                        >
                          {entry.priority}
                        </button>
                      ) : (
                        <span
                          className={`px-2.5 py-0.5 rounded-md text-xs font-extrabold ${
                            isSuper
                              ? 'bg-rose-600 text-white'
                              : 'bg-amber-100 text-amber-900 border border-amber-300'
                          }`}
                        >
                          {entry.priority}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 font-mono text-xs font-bold">
                        {row.projectCode || '—'}
                      </span>
                    </td>
                    <td className="py-2.5 px-2.5 font-medium text-slate-800 whitespace-nowrap">
                      {row.supplierName || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                      <CopyableCode value={entry.orderNo} label="采购单号" />
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                      <CopyableCode value={entry.modelCode} label="产品型号" />
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                      {row.orderQty}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-blue-800 font-semibold whitespace-nowrap">
                      {row.totalIn}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-emerald-800 font-semibold whitespace-nowrap">
                      {row.currentStock}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-mono tabular-nums whitespace-nowrap ${
                        row.isCompleted ? 'bg-emerald-50/60' : 'bg-rose-50/55'
                      }`}
                    >
                      {row.isMissingOrder ? (
                        <span className="text-xs text-slate-400">订单已删</span>
                      ) : row.isCompleted ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          已交齐
                        </span>
                      ) : (
                        <span className="text-base font-extrabold text-rose-700">
                          {row.unfulfilledQty}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 font-mono tabular-nums whitespace-nowrap">
                      <div className="text-xs text-slate-700">
                        {row.plannedDeliveryDate || '—'}
                      </div>
                      {row.overdueDays > 0 && !row.isCompleted ? (
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">
                          逾期 {row.overdueDays} 天
                        </span>
                      ) : (
                        <span className="text-[11px] text-emerald-700">正常</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                          entry.source === 'excel_import'
                            ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                            : 'bg-slate-100 text-slate-700 border border-slate-200'
                        }`}
                      >
                        {entry.source === 'excel_import' ? '急货表导入' : '未交表勾选'}
                      </span>
                    </td>
                    <td className="py-2 px-3">
                      {canEdit ? (
                        <input
                          type="text"
                          aria-label={`急货备注 ${entry.orderNo} ${entry.modelCode}`}
                          value={entry.note}
                          onChange={(e) => updateUrgentOrder(entry.id, { note: e.target.value })}
                          placeholder="填写交货要求/优先排产备注..."
                          className="w-full min-w-[150px] h-7 px-2 rounded border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-rose-400 focus:outline-none text-xs text-slate-800 text-center"
                        />
                      ) : (
                        <span className="text-xs text-slate-600">{entry.note || '—'}</span>
                      )}
                    </td>
                    {canDelete && (
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <button
                          type="button"
                          aria-label={`移出急货 ${entry.orderNo} ${entry.modelCode}`}
                          onClick={() => {
                            removeUrgentOrder(entry.id);
                            showFeedback('success', `已将 ${entry.orderNo} / ${entry.modelCode} 移出急货表。`);
                          }}
                          className="h-7 px-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 inline-flex items-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
          {filteredRows.length > 0 && (
            <tfoot className="sticky bottom-0 z-20 bg-slate-800 text-white text-xs sm:text-sm font-bold shadow-[0_-2px_6px_-1px_rgba(15,23,42,0.18)]">
              <tr>
                <td className="py-2.5 px-3 text-center whitespace-nowrap" colSpan={5}>
                  合 计（{filteredRows.length} 项急货 · 特急 {totals.superUrgent} 项）
                </td>
                <td className="py-2.5 px-2 font-mono tabular-nums">{totals.orderQty}</td>
                <td className="py-2.5 px-2 font-mono tabular-nums text-sky-300">
                  {totals.totalIn}
                </td>
                <td className="py-2.5 px-2 font-mono tabular-nums text-emerald-300">
                  {totals.stock}
                </td>
                <td className="py-2.5 px-3 font-mono tabular-nums text-amber-300 text-base">
                  {totals.unfulfilled}
                </td>
                <td colSpan={canDelete ? 4 : 3} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Modal 1: 从未交数表勾选加入急货表 */}
      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        size="xl"
        title="从未交数表勾选加入急货表"
        subtitle="实时同步未交数表数据，勾选需要工厂优先排产的订单型号，系统自动带出项目与最新欠货数量。"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-100 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={pickerSelectedIds.length === 0}
              onClick={handleConfirmPicker}
              className="min-h-[40px] px-5 py-2 rounded-lg bg-rose-600 text-white text-sm font-bold hover:bg-rose-700 disabled:opacity-45 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Flame className="w-4 h-4" />
              确认加入急货表（{pickerSelectedIds.length} 条）
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
            <div className="sm:col-span-4 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
                placeholder="搜订单号、型号、供应商..."
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-300 bg-slate-50 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-400/40"
              />
            </div>
            <div className="sm:col-span-2">
              <select
                value={pickerProject}
                onChange={(e) => setPickerProject(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-sm font-medium"
              >
                <option value="ALL">全部项目</option>
                {data.projects.map((p) => (
                  <option key={p.id} value={p.code}>
                    {p.code}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <select
                aria-label="新加入优先级"
                value={pickerPriority}
                onChange={(e) => setPickerPriority(e.target.value as UrgentPriority)}
                className="w-full h-9 px-2.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-900 text-sm font-bold"
              >
                <option value="特急">优先级：特急</option>
                <option value="高">优先级：高</option>
              </select>
            </div>
            <div className="sm:col-span-4">
              <input
                type="text"
                value={pickerNote}
                onChange={(e) => setPickerNote(e.target.value)}
                placeholder="统一备注（选填，如：本月装柜急需）"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm"
              />
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl overflow-hidden max-h-[380px] overflow-y-auto">
            <table className="w-full text-center border-collapse text-xs sm:text-sm">
              <thead className="sticky top-0 bg-slate-100 text-slate-700 font-bold">
                <tr>
                  <th className="py-2 px-2 w-10">选</th>
                  <th className="py-2 px-2">项目</th>
                  <th className="py-2 px-2.5">采购单号</th>
                  <th className="py-2 px-2.5">产品型号</th>
                  <th className="py-2 px-2">供应商</th>
                  <th className="py-2 px-2">采购数</th>
                  <th className="py-2 px-2">未交欠数</th>
                  <th className="py-2 px-2">交期</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {pickerCandidates.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-slate-500">
                      没有可选的未交订单明细。
                    </td>
                  </tr>
                ) : (
                  pickerCandidates.map((c) => {
                    const checked = pickerSelectedIds.includes(c.item.id);
                    const already = urgentItemIdSet.has(c.item.id);
                    return (
                      <tr
                        key={c.item.id}
                        onClick={() => handleTogglePickerItem(c.item.id)}
                        className={`cursor-pointer transition-colors ${
                          checked ? 'bg-rose-50/75' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2 px-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleTogglePickerItem(c.item.id)}
                            onClick={(e) => e.stopPropagation()}
                            className="w-4 h-4 accent-rose-600 cursor-pointer"
                          />
                        </td>
                        <td className="py-2 px-2 font-mono font-bold text-indigo-800">
                          {c.item.projectCode || '—'}
                        </td>
                        <td className="py-2 px-2.5 font-mono font-bold text-slate-900">
                          {c.item.orderNo}
                          {already && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px]">
                              已在急货
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 font-mono font-semibold text-slate-900">
                          {c.item.modelCode}
                        </td>
                        <td className="py-2 px-2 text-slate-700">{c.item.supplierName}</td>
                        <td className="py-2 px-2 font-mono tabular-nums">{c.item.orderQty}</td>
                        <td className="py-2 px-2 font-mono tabular-nums font-extrabold text-amber-800">
                          {c.unfulfilledQty}
                        </td>
                        <td className="py-2 px-2 font-mono text-xs text-slate-600">
                          {c.order?.plannedDeliveryDate || '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>

      {/* Modal 2: 导入急货表 Excel（只需订单号 + 型号，自动识别项目与数量） */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        size="xl"
        title="导入急货表 Excel（自动识别项目与未交欠数）"
        subtitle="上传包含「订单号」与「型号」列的 Excel 表格，系统自动关联总订单表与未交数表，识别出对应项目、供应商、采购数及优先生产欠货数。"
        footer={
          <>
            <button
              type="button"
              onClick={() => void handleDownloadTemplate()}
              className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer mr-auto"
            >
              <Download className="w-4 h-4" />
              下载导入模板
            </button>
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-100 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={importableRows.length === 0}
              onClick={handleConfirmImport}
              className="min-h-[40px] px-5 py-2 rounded-lg bg-rose-600 text-white text-sm font-bold hover:bg-rose-700 disabled:opacity-45 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ListChecks className="w-4 h-4" />
              确认导入 {importableRows.length} 条急货
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl border-2 border-dashed border-rose-200 bg-rose-50/40 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-sm font-bold text-slate-900">
                {importFileName ? `已解析文件：${importFileName}` : '上传急货表 Excel（.xlsx / .xls）'}
              </div>
              <p className="text-xs text-slate-600">
                必填列：<strong>订单号</strong>（或采购单号 / PO号）、<strong>型号</strong>（或产品型号 / SKU）；选填列：优先级（特急/高）、备注。
              </p>
            </div>
            <div>
              <input
                ref={importInputRef}
                type="file"
                accept=".xlsx,.xls"
                onChange={(e) => void handleImportExcelSelected(e)}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="h-9 px-4 rounded-lg bg-rose-600 text-white text-xs sm:text-sm font-bold hover:bg-rose-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                {importFileName ? '重新选择文件' : '选择急货表 Excel'}
              </button>
            </div>
          </div>

          {importSummary && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 flex items-center justify-between">
                  <span className="font-semibold text-emerald-900">自动识别未交可导入</span>
                  <strong className="text-base font-mono text-emerald-700">
                    {importSummary.matchedUnfulfilledCount}
                  </strong>
                </div>
                <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 flex items-center justify-between">
                  <span className="font-semibold text-sky-900">已匹配但已交齐</span>
                  <strong className="text-base font-mono text-sky-700">
                    {importSummary.matchedCompletedCount}
                  </strong>
                </div>
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 flex items-center justify-between">
                  <span className="font-semibold text-rose-900">未找到 / 重复行</span>
                  <strong className="text-base font-mono text-rose-700">
                    {importSummary.notFoundCount + importSummary.duplicateCount}
                  </strong>
                </div>
              </div>

              {importSummary.matchedCompletedCount > 0 && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeCompletedOnImport}
                    onChange={(e) => setIncludeCompletedOnImport(e.target.checked)}
                    className="w-3.5 h-3.5 accent-rose-600"
                  />
                  同时导入已交齐的 {importSummary.matchedCompletedCount} 条订单记录
                </label>
              )}

              <div className="border border-slate-200 rounded-xl overflow-hidden max-h-[340px] overflow-y-auto">
                <table className="w-full text-center border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-100 text-slate-700 font-bold">
                    <tr>
                      <th className="py-2 px-2">行号</th>
                      <th className="py-2 px-2">识别结果</th>
                      <th className="py-2 px-2">采购单号</th>
                      <th className="py-2 px-2">产品型号</th>
                      <th className="py-2 px-2">自动识别项目</th>
                      <th className="py-2 px-2">供应商</th>
                      <th className="py-2 px-2">采购数</th>
                      <th className="py-2 px-2">优先生产欠数</th>
                      <th className="py-2 px-2">优先级 / 备注</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {importSummary.rows.map((r, idx) => {
                      const ok = r.status === 'matched_unfulfilled';
                      const done = r.status === 'matched_completed';
                      return (
                        <tr
                          key={`${r.rowIndex}-${idx}`}
                          className={
                            ok
                              ? 'bg-emerald-50/35'
                              : done
                                ? 'bg-sky-50/40'
                                : 'bg-rose-50/45 text-rose-900'
                          }
                        >
                          <td className="py-2 px-2 font-mono text-slate-500">#{r.rowIndex}</td>
                          <td className="py-2 px-2 whitespace-nowrap">
                            {ok ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold">
                                <CheckCircle2 className="w-3 h-3" />
                                已识别
                              </span>
                            ) : done ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-600 text-white font-bold">
                                已交齐
                              </span>
                            ) : (
                              <span
                                title={r.reason}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold"
                              >
                                <AlertTriangle className="w-3 h-3" />
                                {r.status === 'duplicate_in_file' ? '重复行' : '未匹配'}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 font-mono font-bold">{r.orderNo || '—'}</td>
                          <td className="py-2 px-2 font-mono font-semibold">
                            {r.modelCode || '—'}
                          </td>
                          <td className="py-2 px-2 font-mono font-bold text-indigo-800">
                            {r.matchedItem?.item.projectCode || '—'}
                          </td>
                          <td className="py-2 px-2">{r.matchedItem?.item.supplierName || '—'}</td>
                          <td className="py-2 px-2 font-mono tabular-nums">
                            {r.matchedItem ? r.matchedItem.item.orderQty : '—'}
                          </td>
                          <td className="py-2 px-2 font-mono tabular-nums font-extrabold text-rose-700">
                            {r.matchedItem ? r.matchedItem.unfulfilledQty : '—'}
                          </td>
                          <td className="py-2 px-2 text-slate-700">
                            {r.reason ? (
                              <span className="text-rose-700">{r.reason}</span>
                            ) : (
                              <span>
                                {r.priority}
                                {r.note ? ` · ${r.note}` : ''}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </Modal>

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
