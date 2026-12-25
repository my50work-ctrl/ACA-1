import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  FolderArchive,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
} from 'lucide-react';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { ReconciliationSheetPreview } from './ReconciliationSheetPreview';
import { useData } from '../context/DataContext';
import { makeSafeId } from '../utils/orderMath';
import { saveBinaryFile, triggerBinaryDownload } from '../utils/fileVault';
import { clearDraft, loadDraft, saveDraft } from '../utils/draftStorage';
import { lookupProductMasterForSku } from '../utils/productCatalog';
import {
  DEFAULT_TAX_RATE,
  computeTaxIncludedPrice,
  deriveExclTaxFromInclTax,
  normalizeTaxRate,
  resolveSkuPricing,
} from '../utils/productPricing';
import {
  aggregateMonthlyInboundForSupplier,
  buildReconciliationExcelBuffer,
  formatReconciliationTitle,
  formatRmbDisplay,
  getAvailableInboundMonths,
  getMonthlySupplierInboundSummary,
  getPreviousYearMonth,
  isFirstDayOfMonth,
  roundCurrency,
  validateReconciliationDraft,
  type DraftReconciliationLine,
} from '../utils/reconciliationBilling';

interface ReconciliationLineCacheEntry {
  productName?: string;
  unit?: string;
  unitPriceExclTaxRaw?: string;
  taxRateRaw?: string;
  unitPriceRaw?: string;
}

interface ReconciliationDraftCache {
  selectedMonth?: string;
  selectedSupplierId?: string;
  batchProductName?: string;
  batchUnit?: string;
  batchTaxRate?: string;
  supplierFullNameByKey: Record<string, string>; // key: `${ym}::${supId}`
  lineEditsByKey: Record<string, Record<string, ReconciliationLineCacheEntry>>;
}

const RECONCILE_DRAFT_KEY = 'monthly_reconcile_draft_v1';

const EMPTY_RECONCILE_DRAFT: ReconciliationDraftCache = {
  supplierFullNameByKey: {},
  lineEditsByKey: {},
};

interface MonthlyReconciliationViewProps {
  onGoToArchive?: () => void;
}

export const MonthlyReconciliationView: React.FC<MonthlyReconciliationViewProps> = ({
  onGoToArchive,
}) => {
  const {
    data,
    can,
    saveReconciliationArchive,
    saveInvoiceCatalogDraft,
    showFeedback,
  } = useData();

  const canEditReconcile = can('reconcile', 'edit');
  const canDownloadReconcile = can('reconcile', 'download');

  const previousMonth = useMemo(() => getPreviousYearMonth(), []);
  const isFirstDay = useMemo(() => isFirstDayOfMonth(), []);
  const availableInboundMonths = useMemo(
    () => getAvailableInboundMonths(data.stockMovements),
    [data.stockMovements]
  );

  // Build clean month choices: always include previousMonth + current month + all months with inbound data
  const monthOptions = useMemo(() => {
    const now = new Date();
    const curMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const set = new Set<string>([previousMonth, curMonth, ...availableInboundMonths]);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableInboundMonths, previousMonth]);

  // Default to previousMonth if it has inbound data (or if today is 1st of month), else latest month with inbound data, else previousMonth
  const initialYearMonth = useMemo(() => {
    if (isFirstDay) return previousMonth;
    if (availableInboundMonths.includes(previousMonth)) return previousMonth;
    if (availableInboundMonths.length > 0) return availableInboundMonths[0];
    return previousMonth;
  }, [availableInboundMonths, isFirstDay, previousMonth]);

  const initialCache = useMemo(
    () => loadDraft<ReconciliationDraftCache>(RECONCILE_DRAFT_KEY, EMPTY_RECONCILE_DRAFT),
    []
  );

  const [draftCache, setDraftCache] = useState<ReconciliationDraftCache>(initialCache);
  const [selectedMonth, setSelectedMonth] = useState<string>(
    initialCache.selectedMonth && monthOptions.includes(initialCache.selectedMonth)
      ? initialCache.selectedMonth
      : initialYearMonth
  );
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    initialCache.selectedSupplierId || ''
  );
  const [supplierFullName, setSupplierFullName] = useState<string>('');
  const [draftLines, setDraftLines] = useState<DraftReconciliationLine[]>([]);
  const [batchProductName, setBatchProductName] = useState<string>(
    initialCache.batchProductName || ''
  );
  const [batchUnit, setBatchUnit] = useState<string>(initialCache.batchUnit || '套');
  const [batchTaxRate, setBatchTaxRate] = useState<string>(
    initialCache.batchTaxRate || String(DEFAULT_TAX_RATE)
  );
  const [showPreview, setShowPreview] = useState<boolean>(true);
  const [generating, setGenerating] = useState<boolean>(false);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);

  const persistCache = (updater: (prev: ReconciliationDraftCache) => ReconciliationDraftCache) => {
    setDraftCache((prev) => {
      const next = updater(prev);
      saveDraft(RECONCILE_DRAFT_KEY, next);
      return next;
    });
  };

  // Auto-summary for the selected month (and specifically previous month on the 1st)
  const monthSupplierSummaries = useMemo(
    () =>
      getMonthlySupplierInboundSummary(
        data.stockMovements,
        data.suppliers,
        data.reconciliationArchives,
        selectedMonth
      ),
    [data.stockMovements, data.suppliers, data.reconciliationArchives, selectedMonth]
  );

  const prevMonthPendingCount = useMemo(() => {
    const list = getMonthlySupplierInboundSummary(
      data.stockMovements,
      data.suppliers,
      data.reconciliationArchives,
      previousMonth
    );
    return list.filter((x) => !x.alreadyArchived).length;
  }, [data.stockMovements, data.suppliers, data.reconciliationArchives, previousMonth]);

  // Auto-select first unreconciled supplier (or first supplier with inbound data) when month changes
  useEffect(() => {
    const hasSavedSup =
      selectedSupplierId && data.suppliers.some((s) => s.id === selectedSupplierId);
    if (monthSupplierSummaries.length > 0) {
      const stillValid = monthSupplierSummaries.some((s) => s.supplierId === selectedSupplierId);
      if (!stillValid && !hasSavedSup) {
        const firstPending =
          monthSupplierSummaries.find((s) => !s.alreadyArchived) || monthSupplierSummaries[0];
        setSelectedSupplierId(firstPending.supplierId);
      }
    } else if (!hasSavedSup && data.suppliers.length > 0) {
      setSelectedSupplierId(data.suppliers[0].id);
    }
  }, [monthSupplierSummaries, selectedSupplierId, data.suppliers]);

  // Automatically pull inbound rows and merge any unfinished cached draft + product catalog defaults
  const pullInboundData = (
    supId: string,
    ym: string,
    ignoreDraftCache = false
  ) => {
    const sup = data.suppliers.find((s) => s.id === supId);
    const cacheKey = `${ym}::${supId}`;
    const cachedFullName = !ignoreDraftCache ? draftCache.supplierFullNameByKey[cacheKey] : undefined;
    const cachedLineMap = !ignoreDraftCache ? draftCache.lineEditsByKey[cacheKey] || {} : {};

    setSupplierFullName(cachedFullName ?? sup?.fullName ?? sup?.name ?? '');
    const pulled = aggregateMonthlyInboundForSupplier(
      data.stockMovements,
      data.orderItems,
      supId,
      ym,
      data.invoiceCatalog
    ).map((row) => {
      // Fallback to Product Catalog per-color / fixed specs if invoiceCatalog has blank fields
      const { master } = lookupProductMasterForSku(
        row.modelCode,
        row.projectCodes[0],
        data.productSkus,
        data.productMasters
      );
      const skuPricing = master
        ? resolveSkuPricing(master, row.modelCode, row.projectCodes[0], {
            supplierId: supId,
            supplierName: sup?.name,
            supplierCode: sup?.code,
          })
        : null;
      const cached = cachedLineMap[row.modelCode];
      const productName =
        cached?.productName !== undefined
          ? cached.productName
          : row.productName || master?.invoiceProductName || '';
      const unit =
        cached?.unit !== undefined
          ? cached.unit
          : row.unit || master?.invoiceUnit || '套';

      const supplierFixedRate =
        sup?.taxRate !== undefined && Number.isFinite(Number(sup.taxRate))
          ? normalizeTaxRate(sup.taxRate)
          : undefined;
      const taxRateRaw =
        cached?.taxRateRaw !== undefined
          ? cached.taxRateRaw
          : supplierFixedRate !== undefined
            ? String(supplierFixedRate)
            : row.taxRateRaw ||
              (skuPricing ? String(skuPricing.taxRate) : String(DEFAULT_TAX_RATE));
      const rateNum = normalizeTaxRate(Number(taxRateRaw));

      let unitPriceExclTaxRaw = '';
      if (cached?.unitPriceExclTaxRaw !== undefined) {
        unitPriceExclTaxRaw = cached.unitPriceExclTaxRaw;
      } else if (row.unitPriceExclTaxRaw && Number(row.unitPriceExclTaxRaw) > 0) {
        unitPriceExclTaxRaw = row.unitPriceExclTaxRaw;
      } else if (skuPricing?.unitPriceExclTax && skuPricing.unitPriceExclTax > 0) {
        unitPriceExclTaxRaw = String(skuPricing.unitPriceExclTax);
      } else {
        const fallbackIncl = Number(
          cached?.unitPriceRaw || row.unitPriceRaw || skuPricing?.invoiceUnitPrice || 0
        );
        if (Number.isFinite(fallbackIncl) && fallbackIncl > 0) {
          unitPriceExclTaxRaw = String(deriveExclTaxFromInclTax(fallbackIncl, rateNum));
        }
      }

      const exclNum = Number(unitPriceExclTaxRaw);
      const unitPriceRaw =
        Number.isFinite(exclNum) && exclNum > 0
          ? String(computeTaxIncludedPrice(exclNum, rateNum))
          : cached?.unitPriceRaw || row.unitPriceRaw || '';

      return {
        ...row,
        productName,
        unit,
        unitPriceExclTaxRaw,
        taxRateRaw,
        unitPriceRaw,
      };
    });
    setDraftLines(pulled);
  };

  useEffect(() => {
    if (!selectedSupplierId) {
      setDraftLines([]);
      setSupplierFullName('');
      return;
    }
    pullInboundData(selectedSupplierId, selectedMonth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSupplierId, selectedMonth, data.stockMovements, data.productMasters, data.productSkus]);

  const currentCacheKey = `${selectedMonth}::${selectedSupplierId}`;
  const hasCurrentDraft =
    Boolean(draftCache.supplierFullNameByKey[currentCacheKey]) ||
    Boolean(
      draftCache.lineEditsByKey[currentCacheKey] &&
        Object.keys(draftCache.lineEditsByKey[currentCacheKey]).length > 0
    );

  const selectedSupplier = useMemo(
    () => data.suppliers.find((s) => s.id === selectedSupplierId) || null,
    [data.suppliers, selectedSupplierId]
  );

  const title = useMemo(() => formatReconciliationTitle(selectedMonth), [selectedMonth]);

  const validation = useMemo(
    () => validateReconciliationDraft(supplierFullName, draftLines),
    [supplierFullName, draftLines]
  );

  const completedRowCount = draftLines.length - validation.incompleteRowModels.length;

  const handleSelectMonth = (ym: string) => {
    setSelectedMonth(ym);
    persistCache((prev) => ({ ...prev, selectedMonth: ym }));
  };

  const handleSelectSupplier = (supId: string) => {
    setSelectedSupplierId(supId);
    persistCache((prev) => ({ ...prev, selectedSupplierId: supId }));
  };

  const handleSupplierFullNameChange = (val: string) => {
    setSupplierFullName(val);
    if (selectedSupplierId) {
      const k = `${selectedMonth}::${selectedSupplierId}`;
      persistCache((prev) => ({
        ...prev,
        selectedMonth,
        selectedSupplierId,
        supplierFullNameByKey: { ...prev.supplierFullNameByKey, [k]: val },
      }));
    }
  };

  const updateLine = (idx: number, patch: Partial<DraftReconciliationLine>) => {
    setDraftLines((prev) => {
      const target = prev[idx];
      const next = prev.map((row, i) => {
        if (i !== idx) return row;
        const merged = { ...row, ...patch };
        if (patch.unitPriceExclTaxRaw !== undefined || patch.taxRateRaw !== undefined) {
          const excl = Number(merged.unitPriceExclTaxRaw);
          const rate = normalizeTaxRate(
            merged.taxRateRaw !== undefined && merged.taxRateRaw !== ''
              ? Number(merged.taxRateRaw)
              : DEFAULT_TAX_RATE
          );
          merged.unitPriceRaw =
            Number.isFinite(excl) && excl > 0
              ? String(computeTaxIncludedPrice(excl, rate))
              : '';
        }
        return merged;
      });
      if (target && selectedSupplierId) {
        const k = `${selectedMonth}::${selectedSupplierId}`;
        const updatedRow = next[idx];
        persistCache((cachePrev) => ({
          ...cachePrev,
          selectedMonth,
          selectedSupplierId,
          lineEditsByKey: {
            ...cachePrev.lineEditsByKey,
            [k]: {
              ...(cachePrev.lineEditsByKey[k] || {}),
              [target.modelCode]: {
                productName: updatedRow.productName,
                unit: updatedRow.unit,
                unitPriceExclTaxRaw: updatedRow.unitPriceExclTaxRaw,
                taxRateRaw: updatedRow.taxRateRaw,
                unitPriceRaw: updatedRow.unitPriceRaw,
              },
            },
          },
        }));
      }
      return next;
    });
  };

  const persistRowMap = (next: DraftReconciliationLine[]) => {
    if (!selectedSupplierId) return;
    const k = `${selectedMonth}::${selectedSupplierId}`;
    const rowMap: Record<string, ReconciliationLineCacheEntry> = {};
    next.forEach((r) => {
      rowMap[r.modelCode] = {
        productName: r.productName,
        unit: r.unit,
        unitPriceExclTaxRaw: r.unitPriceExclTaxRaw,
        taxRateRaw: r.taxRateRaw,
        unitPriceRaw: r.unitPriceRaw,
      };
    });
    persistCache((cachePrev) => ({
      ...cachePrev,
      lineEditsByKey: { ...cachePrev.lineEditsByKey, [k]: rowMap },
    }));
  };

  const applyBatchProductName = () => {
    const clean = batchProductName.trim();
    if (!clean) return;
    setDraftLines((prev) => {
      const next = prev.map((r) => ({ ...r, productName: clean }));
      persistRowMap(next);
      return next;
    });
    showFeedback('success', `已将本页全部 ${draftLines.length} 个型号的品名批量填充为「${clean}」。`);
  };

  const applyBatchUnit = () => {
    const clean = batchUnit.trim();
    if (!clean) return;
    setDraftLines((prev) => {
      const next = prev.map((r) => ({ ...r, unit: clean }));
      persistRowMap(next);
      return next;
    });
    showFeedback('success', `已将本页全部 ${draftLines.length} 个型号的单位批量填充为「${clean}」。`);
  };

  const applyBatchTaxRate = () => {
    const parsed = normalizeTaxRate(Number(batchTaxRate));
    const rateStr = String(parsed);
    setBatchTaxRate(rateStr);
    persistCache((prev) => ({ ...prev, batchTaxRate: rateStr }));
    setDraftLines((prev) => {
      const next = prev.map((r) => {
        const excl = Number(r.unitPriceExclTaxRaw);
        const unitPriceRaw =
          Number.isFinite(excl) && excl > 0
            ? String(computeTaxIncludedPrice(excl, parsed))
            : r.unitPriceRaw;
        return { ...r, taxRateRaw: rateStr, unitPriceRaw };
      });
      persistRowMap(next);
      return next;
    });
    showFeedback('success', `已将本页全部 ${draftLines.length} 个型号的税率统一设为 ${parsed}% 并重算含税开票单价。`);
  };

  const clearCurrentDraftEntry = () => {
    if (!selectedSupplierId) return;
    const k = `${selectedMonth}::${selectedSupplierId}`;
    persistCache((prev) => {
      const nextSupMap = { ...prev.supplierFullNameByKey };
      const nextLineMap = { ...prev.lineEditsByKey };
      delete nextSupMap[k];
      delete nextLineMap[k];
      return {
        ...prev,
        supplierFullNameByKey: nextSupMap,
        lineEditsByKey: nextLineMap,
      };
    });
    pullInboundData(selectedSupplierId, selectedMonth, true);
    showFeedback('success', '已清除本供应商的对账草稿并还原最新入仓数据。');
  };

  const handleSaveCatalogDraft = () => {
    if (!selectedSupplierId || !draftLines.length) return;
    saveInvoiceCatalogDraft(
      selectedSupplierId,
      draftLines.map((r) => {
        const excl = Number(r.unitPriceExclTaxRaw) || 0;
        const rate = normalizeTaxRate(
          r.taxRateRaw !== undefined && r.taxRateRaw !== ''
            ? Number(r.taxRateRaw)
            : DEFAULT_TAX_RATE
        );
        const incl =
          excl > 0
            ? (computeTaxIncludedPrice(excl, rate) ?? 0)
            : Number(r.unitPriceRaw) || 0;
        return {
          modelCode: r.modelCode,
          productName: r.productName,
          unit: r.unit,
          unitPriceExclTax: excl > 0 ? excl : undefined,
          taxRate: rate,
          unitPrice: incl,
        };
      }),
      supplierFullName
    );
    showFeedback('success', '已保存当前供应商的开票全称及未税单价/税率字典，下次对账将自动带出。');
  };

  const handleRequestGenerateExcel = () => {
    if (!selectedSupplierId || !selectedSupplier) {
      showFeedback('error', '请先选择要对账的供应商。');
      return;
    }
    if (!validation.valid) {
      showFeedback('error', validation.message);
      return;
    }

    const cleanFactory = supplierFullName.trim();
    const safeFileFactory = cleanFactory.replace(/[\\/:*?"<>|]/g, '_');
    const previewFileName = `${title}-${safeFileFactory}.xlsx`;

    setExportReview({
      title: '生成并归档前审核 · 月度入库对账单',
      exportType: '月度入库退税对账单（锁定样式 Excel）',
      fileName: previewFileName,
      supplierScope: `${selectedSupplier.name}（开票全称：${cleanFactory}）`,
      isMultiSupplier: false,
      stats: [
        { label: '对账月份', value: selectedMonth, tone: 'blue' },
        { label: '入仓型号 / 总数', value: `${validation.finalLines.length} 型号 / ${validation.totalQty.toLocaleString()}`, tone: 'emerald' },
        { label: '开票总金额 RMB', value: formatRmbDisplay(validation.totalAmount), tone: 'amber' },
      ],
      highlights: [
        `标题「${title}」（14号 Calibri），表头、开票工厂全称及澳享商贸开票资料尾注严格采用 11号 宋体，明细字段采用 11号 等线。`,
        '确认后将立即下载原始 Excel 文件，并自动同步归档至「对账资料库」供随时查看与再次下载。',
      ],
      confirmLabel: '确认生成 Excel 并归档',
      onConfirm: async () => {
        setGenerating(true);
        try {
          const built = await buildReconciliationExcelBuffer({
            yearMonth: selectedMonth,
            supplierFullName: cleanFactory,
            lines: validation.finalLines,
          });
          const fileId = makeSafeId('recfile');
          const mimeType =
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          const saved = await saveBinaryFile(fileId, built.fileName, built.buffer, mimeType);
          const allProjects = Array.from(
            new Set(validation.finalLines.flatMap((l) => l.projectCodes))
          ).sort();

          const res = await saveReconciliationArchive({
            yearMonth: selectedMonth,
            title: built.title,
            supplierId: selectedSupplier.id,
            supplierName: selectedSupplier.name,
            supplierFullName: cleanFactory,
            projectCodes: allProjects,
            items: validation.finalLines,
            totalQty: built.totalQty,
            totalAmount: built.totalAmount,
            fileId: saved.id,
            fileName: built.fileName,
            fileSize: saved.size,
            triggerMode: isFirstDay && selectedMonth === previousMonth ? 'auto_monthly' : 'manual',
          });

          triggerBinaryDownload(built.buffer, built.fileName, mimeType);
          // Clear cached draft for this finalized supplier+month
          const k = `${selectedMonth}::${selectedSupplier.id}`;
          persistCache((prev) => {
            const nextSupMap = { ...prev.supplierFullNameByKey };
            const nextLineMap = { ...prev.lineEditsByKey };
            delete nextSupMap[k];
            delete nextLineMap[k];
            if (Object.keys(nextSupMap).length === 0 && Object.keys(nextLineMap).length === 0) {
              clearDraft(RECONCILE_DRAFT_KEY);
            }
            return {
              ...prev,
              supplierFullNameByKey: nextSupMap,
              lineEditsByKey: nextLineMap,
            };
          });
          showFeedback('success', res.message);
        } catch {
          showFeedback('error', '生成对账单 Excel 失败，请重试。');
        } finally {
          setGenerating(false);
        }
      },
    });
  };

  return (
    <div className="space-y-3">
      {/* Monthly Auto-Pull Status Banner & Month/Supplier Selector */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] p-4 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3 flex-1 min-w-[260px]">
            <span className="w-10 h-10 rounded-xl bg-teal-100 border border-teal-200 text-teal-800 inline-flex items-center justify-center shrink-0">
              <CalendarClock className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                月度供应商对账（按入仓数生成开票单）
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                每月初 1 号自动拉取上月入仓数据，也可手动选择月份与供应商对账；以「未税单价」为基准叠加税率（默认 13%）自动换算含税开票单价，补齐品名与单位后一键生成标准格式 Excel 并归档至「对账资料库」。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {prevMonthPendingCount > 0 && selectedMonth !== previousMonth && (
              <button
                type="button"
                onClick={() => setSelectedMonth(previousMonth)}
                className="h-9 px-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs sm:text-sm font-bold hover:bg-amber-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4 text-amber-600" />
                切换上月待对账（{previousMonth} · {prevMonthPendingCount} 家）
              </button>
            )}
            {onGoToArchive && (
              <button
                type="button"
                onClick={onGoToArchive}
                className="h-9 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FolderArchive className="w-4 h-4 text-teal-700" />
                对账资料库（{data.reconciliationArchives.length}）
              </button>
            )}
          </div>
        </div>

        {/* 1st-of-month automatic notification */}
        {isFirstDay && (
          <div className="px-3.5 py-2.5 rounded-lg bg-teal-50 border border-teal-200 text-xs sm:text-sm text-teal-950 flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              今天是本月 1 号，系统已自动拉取上月（{previousMonth}）全部入仓流水供逐家供应商核对开票。
            </span>
            <span className="font-mono text-xs text-teal-800">
              上月待归档供应商：{prevMonthPendingCount} 家
            </span>
          </div>
        )}

        {/* Controls Row: Month + Supplier + Refresh */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-slate-200/80">
          <label className="md:col-span-3 block">
            <span className="block text-xs font-semibold text-slate-700 mb-1">
              对账月份（按入仓日期拉取）
            </span>
            <select
              aria-label="选择对账月份"
              value={selectedMonth}
              onChange={(e) => handleSelectMonth(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono font-semibold text-slate-900"
            >
              {monthOptions.map((m) => (
                <option key={m} value={m}>
                  {m} {m === previousMonth ? '（上月自动对账期）' : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="md:col-span-4 block">
            <span className="block text-xs font-semibold text-slate-700 mb-1">
              选择对账供应商
            </span>
            <select
              aria-label="选择对账供应商"
              value={selectedSupplierId}
              onChange={(e) => handleSelectSupplier(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-900"
            >
              {data.suppliers.length === 0 ? (
                <option value="">暂无供应商</option>
              ) : (
                data.suppliers.map((s) => {
                  const sum = monthSupplierSummaries.find((x) => x.supplierId === s.id);
                  return (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {sum
                        ? ` — 本月入仓 ${sum.totalQty.toLocaleString()} (${sum.modelCount} 型号)${sum.alreadyArchived ? ' [已归档]' : ''}`
                        : ' — 本月无入仓'}
                    </option>
                  );
                })
              )}
            </select>
          </label>

          <label className="md:col-span-4 block">
            <span className="block text-xs font-semibold text-slate-700 mb-1">
              开票供应商全称 <span className="text-rose-600">*</span>（填入 Excel 第一列「开票工厂」）
            </span>
            <input
              type="text"
              disabled={!canEditReconcile}
              value={supplierFullName}
              onChange={(e) => handleSupplierFullNameChange(e.target.value)}
              placeholder="例如：开平市润德五金有限公司"
              className={`w-full h-9 px-3 rounded-lg border text-sm font-medium disabled:bg-slate-100 ${
                supplierFullName.trim()
                  ? 'border-slate-300 bg-white text-slate-900'
                  : 'border-amber-400 bg-amber-50/60 text-slate-900'
              }`}
            />
          </label>

          <div className="md:col-span-1 flex justify-end">
            <button
              type="button"
              onClick={() => {
                if (selectedSupplierId) {
                  pullInboundData(selectedSupplierId, selectedMonth);
                  showFeedback('success', `已重新拉取 ${selectedMonth} 最新库存入仓数据。`);
                }
              }}
              title="重新从库存表拉取最新入仓数据"
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              拉取
            </button>
          </div>
        </div>

        {/* Quick Supplier Chips for current month inbound activity */}
        {monthSupplierSummaries.length > 0 && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-500">
              {selectedMonth} 有入仓的供应商（点击切换）：
            </span>
            {monthSupplierSummaries.map((item) => {
              const active = item.supplierId === selectedSupplierId;
              return (
                <button
                  key={item.supplierId}
                  type="button"
                  onClick={() => handleSelectSupplier(item.supplierId)}
                  className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-teal-700 border-teal-800 text-white'
                      : item.alreadyArchived
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                        : 'bg-white border-slate-300 text-slate-800 hover:bg-teal-50'
                  }`}
                >
                  <span>{item.supplierName}</span>
                  <span className="font-mono tabular-nums opacity-90">
                    {item.totalQty.toLocaleString()}
                  </span>
                  {item.alreadyArchived && (
                    <span
                      className={`text-[10.5px] ${
                        active ? 'text-teal-100' : 'text-emerald-700'
                      }`}
                    >
                      · 已归档
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Editable Billing Sheet */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-sm font-bold text-slate-900">{title}</span>
            <span className="text-xs text-slate-500 tabular-nums">
              已补齐开票信息：
              <strong
                className={
                  validation.valid ? 'text-emerald-700' : 'text-amber-800'
                }
              >
                {completedRowCount} / {draftLines.length}
              </strong>{' '}
              行
            </span>
            {hasCurrentDraft && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                已自动缓存未完成编辑草稿
                {canEditReconcile && (
                  <button
                    type="button"
                    onClick={clearCurrentDraftEntry}
                    className="underline hover:text-amber-950 inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    还原
                  </button>
                )}
              </span>
            )}
          </div>

          {/* Batch Fill Tools */}
          {draftLines.length > 0 && canEditReconcile && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  value={batchProductName}
                  onChange={(e) => {
                    setBatchProductName(e.target.value);
                    persistCache((prev) => ({ ...prev, batchProductName: e.target.value }));
                  }}
                  placeholder="批量品名（如：毛巾架）"
                  className="h-8 w-36 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                />
                <button
                  type="button"
                  onClick={applyBatchProductName}
                  className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  填充品名
                </button>
              </div>
              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  value={batchUnit}
                  onChange={(e) => {
                    setBatchUnit(e.target.value);
                    persistCache((prev) => ({ ...prev, batchUnit: e.target.value }));
                  }}
                  placeholder="单位"
                  className="h-8 w-16 px-2 rounded-lg border border-slate-300 bg-white text-xs text-center"
                />
                <button
                  type="button"
                  onClick={applyBatchUnit}
                  className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  填充单位
                </button>
              </div>
              <div className="inline-flex items-center gap-1">
                <span className="text-xs text-slate-500">税率</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  aria-label="统一税率百分比"
                  value={batchTaxRate}
                  onChange={(e) => {
                    setBatchTaxRate(e.target.value);
                    persistCache((prev) => ({ ...prev, batchTaxRate: e.target.value }));
                  }}
                  placeholder="13"
                  className="h-8 w-16 px-2 rounded-lg border border-slate-300 bg-white text-xs text-center font-mono"
                />
                <span className="text-xs text-slate-500">%</span>
                <button
                  type="button"
                  onClick={applyBatchTaxRate}
                  className="h-8 px-2.5 rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 text-xs font-semibold text-teal-900 cursor-pointer whitespace-nowrap"
                >
                  应用税率
                </button>
              </div>
              <button
                type="button"
                onClick={handleSaveCatalogDraft}
                className="h-8 px-3 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-900 hover:bg-indigo-100 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                暂存开票字典
              </button>
            </div>
          )}
        </div>

        {draftLines.length === 0 ? (
          <div className="py-14 px-4 text-center space-y-2">
            <div className="text-base font-bold text-slate-600">
              {selectedSupplier
                ? `供应商「${selectedSupplier.name}」在 ${selectedMonth} 暂无入仓记录`
                : '请先在上方选择月份和供应商'}
            </div>
            <p className="text-sm text-slate-500 max-w-xl mx-auto">
              对账数据直接自动拉取自「库存表」中该月份的「入仓」流水。当库存表录入或导入该月入仓数据后，这里会自动按规格型号汇总数量。
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-center border-collapse text-xs sm:text-sm">
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 font-semibold shadow-[0_1px_0_0_rgb(203,213,225)]">
                  <tr>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">#</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">规格型号（自动拉取）</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">涉及项目 / 单号</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">
                      品名 <span className="text-rose-600">*</span>
                    </th>
                    <th className="py-2.5 px-2 whitespace-nowrap">
                      单位 <span className="text-rose-600">*</span>
                    </th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap bg-blue-50/70 text-blue-950">
                      入仓数量
                    </th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">
                      未税单价 RMB <span className="text-rose-600">*</span>
                    </th>
                    <th className="py-2.5 px-2 whitespace-nowrap">税率 %</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap bg-teal-50/70 text-teal-950">
                      开票单价(含税)
                    </th>
                    <th className="py-2.5 px-3 whitespace-nowrap bg-emerald-50/70 text-emerald-950">
                      开票金额 RMB
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {draftLines.map((row, idx) => {
                    const exclNum = Number(row.unitPriceExclTaxRaw);
                    const rateNum = normalizeTaxRate(
                      row.taxRateRaw !== undefined && row.taxRateRaw !== ''
                        ? Number(row.taxRateRaw)
                        : DEFAULT_TAX_RATE
                    );
                    const inclNum =
                      Number.isFinite(exclNum) && exclNum > 0
                        ? (computeTaxIncludedPrice(exclNum, rateNum) ?? 0)
                        : Number(row.unitPriceRaw);
                    const validPrice = Number.isFinite(inclNum) && inclNum > 0;
                    const rowAmount = validPrice ? roundCurrency(row.qty * inclNum) : 0;
                    const missingName = !row.productName.trim();
                    const missingUnit = !row.unit.trim();
                    const missingPrice = !validPrice;

                    return (
                      <tr key={row.modelCode} className="hover:bg-teal-50/25">
                        <td className="py-2 px-2 text-slate-400 font-mono tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {row.modelCode}
                        </td>
                        <td className="py-2 px-3 text-xs text-slate-600 whitespace-nowrap">
                          <div>{row.projectCodes.join('、') || '—'}</div>
                          <div className="text-[11px] text-slate-400 font-mono truncate max-w-[160px] mx-auto" title={row.orderNos.join(', ')}>
                            {row.movementCount} 笔入仓
                          </div>
                        </td>
                        <td className="py-2 px-2">
                          <input
                            type="text"
                            disabled={!canEditReconcile}
                            aria-label={`${row.modelCode} 品名`}
                            value={row.productName}
                            onChange={(e) => updateLine(idx, { productName: e.target.value })}
                            placeholder="如：毛巾架"
                            className={`w-32 sm:w-40 h-8 px-2.5 rounded-md border text-xs sm:text-sm disabled:bg-slate-100 ${
                              missingName
                                ? 'border-amber-400 bg-amber-50/70'
                                : 'border-slate-300 bg-white'
                            }`}
                          />
                        </td>
                        <td className="py-2 px-1.5">
                          <input
                            type="text"
                            disabled={!canEditReconcile}
                            aria-label={`${row.modelCode} 单位`}
                            value={row.unit}
                            onChange={(e) => updateLine(idx, { unit: e.target.value })}
                            placeholder="套"
                            className={`w-14 h-8 px-1.5 rounded-md border text-xs sm:text-sm text-center disabled:bg-slate-100 ${
                              missingUnit
                                ? 'border-amber-400 bg-amber-50/70'
                                : 'border-slate-300 bg-white'
                            }`}
                          />
                        </td>
                        <td className="py-2 px-2.5 font-mono tabular-nums font-bold text-blue-900 bg-blue-50/35 whitespace-nowrap">
                          {row.qty.toLocaleString()}
                        </td>
                        <td className="py-2 px-2">
                          <input
                            type="number"
                            disabled={!canEditReconcile}
                            step="0.01"
                            min="0"
                            aria-label={`${row.modelCode} 未税单价RMB`}
                            value={row.unitPriceExclTaxRaw ?? ''}
                            onChange={(e) =>
                              updateLine(idx, { unitPriceExclTaxRaw: e.target.value })
                            }
                            placeholder="未税价"
                            className={`w-24 h-8 px-2 rounded-md border text-xs sm:text-sm font-mono tabular-nums text-right disabled:bg-slate-100 ${
                              missingPrice
                                ? 'border-amber-400 bg-amber-50/70'
                                : 'border-slate-300 bg-white'
                            }`}
                          />
                        </td>
                        <td className="py-2 px-1.5">
                          <input
                            type="number"
                            disabled={!canEditReconcile}
                            step="0.5"
                            min="0"
                            max="100"
                            aria-label={`${row.modelCode} 税率`}
                            value={row.taxRateRaw ?? String(DEFAULT_TAX_RATE)}
                            onChange={(e) => updateLine(idx, { taxRateRaw: e.target.value })}
                            className="w-16 h-8 px-1.5 rounded-md border border-slate-300 bg-white text-xs sm:text-sm font-mono tabular-nums text-center disabled:bg-slate-100"
                          />
                        </td>
                        <td className="py-2 px-2.5 font-mono tabular-nums font-semibold text-teal-900 bg-teal-50/35 whitespace-nowrap">
                          {validPrice ? `¥${inclNum.toFixed(2)}` : '—'}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums font-bold text-emerald-900 bg-emerald-50/35 whitespace-nowrap">
                          {validPrice
                            ? rowAmount.toLocaleString('en-US', {
                                minimumFractionDigits: 1,
                                maximumFractionDigits: 2,
                              })
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-900 text-white font-bold">
                  <tr>
                    <td colSpan={5} className="py-2.5 px-4 text-left text-xs sm:text-sm">
                      总计（共 {draftLines.length} 个规格型号）
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">
                      {validation.totalQty.toLocaleString()}
                    </td>
                    <td colSpan={3} className="py-2.5 px-3 text-right text-xs text-slate-300">
                      按未税单价 × (1 + 税率%) 生成含税开票总额
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-emerald-300">
                      {formatRmbDisplay(validation.totalAmount)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Validation Status + Action Footer */}
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs sm:text-sm">
                {validation.valid ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="font-semibold text-emerald-800">{validation.message}</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="font-semibold text-amber-900">{validation.message}</span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowPreview((v) => !v)}
                  className="h-9 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Eye className="w-4 h-4" />
                  {showPreview ? '隐藏 Excel 样式预览' : '预览 Excel 样式'}
                </button>
                {(canEditReconcile || canDownloadReconcile) && (
                  <button
                    type="button"
                    disabled={!validation.valid || generating}
                    onClick={handleRequestGenerateExcel}
                    className="h-9 px-5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 text-white text-xs sm:text-sm font-bold hover:from-teal-700 hover:to-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed shadow-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    {generating ? '生成中...' : '一键生成对账 Excel 并归档'}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Live Excel Template Preview (exact match to reference screenshot) */}
      {showPreview && draftLines.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-600">
            <span className="font-bold text-slate-800">
              对账单 Excel 实时样式预览（严格锁定格式与表头/表尾）
            </span>
            <span>
              标题 14号 Calibri · 表头/开票工厂/开票资料 11号 宋体 · 明细字段 11号 等线
            </span>
          </div>
          <ReconciliationSheetPreview
            title={title}
            supplierFullName={supplierFullName.trim()}
            lines={validation.finalLines}
            totalQty={validation.totalQty}
            totalAmount={validation.totalAmount}
          />
        </div>
      )}

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
