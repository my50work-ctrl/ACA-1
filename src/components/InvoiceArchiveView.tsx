import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  CheckCircle2,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Filter,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import type { InvoiceArchive, InvoiceLineItem } from '../types';
import { getBinaryFile, saveBinaryFile, triggerBinaryDownload } from '../utils/fileVault';
import { formatRmbDisplay, roundCurrency } from '../utils/reconciliationBilling';
import {
  matchInvoiceLinesToReconciliations,
  parseInvoiceTextToDraft,
  parseInvoiceXmlToDraft,
  type ParsedInvoiceDraft,
} from '../utils/invoiceParser';
import { extractTextFromPdfBuffer } from '../utils/pdfTextExtractor';
import {
  DEFAULT_TAX_RATE,
  computeTaxIncludedPrice,
  normalizeTaxRate,
  roundMoney,
} from '../utils/productPricing';
import { sheetToMatrixWithIsoDates } from '../utils/excelUtils';
import { makeSafeId } from '../utils/orderMath';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface PendingUploadState {
  file: File;
  buffer: ArrayBuffer;
  mimeType: string;
  draft: ParsedInvoiceDraft;
  note: string;
}

export const InvoiceArchiveView: React.FC = () => {
  const {
    data,
    can,
    saveInvoiceArchive,
    replaceInvoiceArchiveFile,
    deleteInvoiceArchive,
    showFeedback,
  } = useData();

  const canUpload = can('invoices', 'upload');
  const canDownload = can('invoices', 'download');
  const canReplace = can('invoices', 'replace');
  const canDelete = can('invoices', 'delete');

  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [matchFilter, setMatchFilter] = useState<'ALL' | 'matched' | 'unmatched'>('ALL');
  const [keyword, setKeyword] = useState('');
  const [parsing, setParsing] = useState(false);

  const [pendingUpload, setPendingUpload] = useState<PendingUploadState | null>(null);
  const [savingUpload, setSavingUpload] = useState(false);

  const [previewInvoice, setPreviewInvoice] = useState<InvoiceArchive | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);

  const [replaceTarget, setReplaceTarget] = useState<InvoiceArchive | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  // Clean up object URL whenever preview closes or changes
  useEffect(() => {
    return () => {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [previewBlobUrl]);

  const monthOptions = useMemo(() => {
    const set = new Set<string>();
    for (const inv of data.invoiceArchives) {
      if (inv.yearMonth) set.add(inv.yearMonth);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [data.invoiceArchives]);

  const filteredInvoices = useMemo(() => {
    const kw = keyword.trim().toUpperCase();
    return data.invoiceArchives
      .filter((inv) => {
        if (supplierFilter !== 'ALL' && inv.supplierId !== supplierFilter) return false;
        if (monthFilter !== 'ALL' && inv.yearMonth !== monthFilter) return false;
        const matchedCount = inv.items.filter((i) => i.matchStatus === 'matched').length;
        if (matchFilter === 'matched' && matchedCount === 0) return false;
        if (matchFilter === 'unmatched' && matchedCount > 0) return false;
        if (kw) {
          const hay = [
            inv.invoiceNo,
            inv.supplierName,
            inv.supplierFullName,
            inv.fileName,
            ...inv.items.map((i) => `${i.productName} ${i.specification} ${(i.matchedOrderNos || []).join(' ')}`),
          ]
            .join(' ')
            .toUpperCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          b.invoiceDate.localeCompare(a.invoiceDate) ||
          b.uploadedAt.localeCompare(a.uploadedAt)
      );
  }, [data.invoiceArchives, keyword, matchFilter, monthFilter, supplierFilter]);

  // Flat list of all reconciliation archive line items for manual binding dropdowns
  const reconciliationOptions = useMemo(() => {
    const opts: {
      value: string;
      archiveId: string;
      archiveTitle: string;
      supplierId: string;
      supplierName: string;
      yearMonth: string;
      modelCode: string;
      productName: string;
      qty: number;
      unitPriceExclTax?: number;
      taxRate?: number;
      amount: number;
      orderNos: string[];
      invoiced?: boolean;
      invoiceNo?: string;
    }[] = [];

    for (const arc of data.reconciliationArchives) {
      for (const item of arc.items) {
        opts.push({
          value: `${arc.id}::${item.modelCode}`,
          archiveId: arc.id,
          archiveTitle: `${arc.title} (${arc.supplierName})`,
          supplierId: arc.supplierId,
          supplierName: arc.supplierName,
          yearMonth: arc.yearMonth,
          modelCode: item.modelCode,
          productName: item.productName,
          qty: item.qty,
          unitPriceExclTax: item.unitPriceExclTax,
          taxRate: item.taxRate,
          amount: item.amount,
          orderNos: item.orderNos || [],
          invoiced: item.invoiced,
          invoiceNo: item.invoiceNo,
        });
      }
    }
    return opts;
  }, [data.reconciliationArchives]);

  const stats = useMemo(() => {
    const totalCount = filteredInvoices.length;
    const totalInclTax = roundCurrency(
      filteredInvoices.reduce((s, i) => s + (i.totalAmountInclTax || 0), 0)
    );
    const matchedLines = filteredInvoices.reduce(
      (s, i) => s + i.items.filter((l) => l.matchStatus === 'matched').length,
      0
    );
    const pdfCount = filteredInvoices.filter(
      (i) => i.mimeType === 'application/pdf' || i.fileName.toLowerCase().endsWith('.pdf')
    ).length;
    return { totalCount, totalInclTax, matchedLines, pdfCount };
  }, [filteredInvoices]);

  const handleSelectInvoiceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setParsing(true);
    try {
      const buffer = await file.arrayBuffer();
      const lowerName = file.name.toLowerCase();
      let draft: ParsedInvoiceDraft;
      let mimeType = file.type || 'application/octet-stream';

      if (lowerName.endsWith('.pdf') || mimeType === 'application/pdf') {
        mimeType = 'application/pdf';
        let extractedText = '';
        try {
          extractedText = await extractTextFromPdfBuffer(buffer);
        } catch {
          extractedText = '';
        }
        draft = parseInvoiceTextToDraft(
          extractedText,
          file.name,
          data.suppliers,
          data.reconciliationArchives
        );
      } else if (lowerName.endsWith('.xml')) {
        mimeType = 'application/xml';
        const xmlText = new TextDecoder('utf-8').decode(buffer);
        draft = parseInvoiceXmlToDraft(
          xmlText,
          file.name,
          data.suppliers,
          data.reconciliationArchives
        );
      } else {
        // Fallback: Excel / CSV invoice list -> join rows into text for draft parsing
        const wb = XLSX.read(buffer, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const matrix = ws ? sheetToMatrixWithIsoDates(ws) : [];
        const plain = matrix
          .map((row) => row.map((c) => String(c ?? '').trim()).filter(Boolean).join(' '))
          .filter(Boolean)
          .join('\n');
        draft = parseInvoiceTextToDraft(
          plain,
          file.name,
          data.suppliers,
          data.reconciliationArchives
        );
      }

      setPendingUpload({
        file,
        buffer,
        mimeType,
        draft,
        note: '',
      });
    } catch (err) {
      showFeedback(
        'error',
        `解析发票文件失败：${err instanceof Error ? err.message : '请确认文件格式有效'}`
      );
    } finally {
      setParsing(false);
    }
  };

  const updateDraftField = <K extends keyof ParsedInvoiceDraft>(
    key: K,
    val: ParsedInvoiceDraft[K]
  ) => {
    setPendingUpload((prev) => {
      if (!prev) return prev;
      const nextDraft: ParsedInvoiceDraft = { ...prev.draft, [key]: val };
      if (key === 'invoiceDate' && typeof val === 'string' && /^\d{4}-\d{2}/.test(val)) {
        nextDraft.yearMonth = val.slice(0, 7);
      }
      if (key === 'supplierId' && typeof val === 'string') {
        const sup = data.suppliers.find((s) => s.id === val);
        if (sup) {
          nextDraft.supplierName = sup.name;
          if (!nextDraft.supplierFullName) {
            nextDraft.supplierFullName = sup.fullName || sup.name;
          }
        }
        nextDraft.items = matchInvoiceLinesToReconciliations(
          nextDraft.items,
          val,
          nextDraft.supplierFullName,
          data.reconciliationArchives
        );
      }
      return { ...prev, draft: nextDraft };
    });
  };

  const updateDraftItem = (
    lineId: string,
    patch: Partial<InvoiceLineItem>
  ) => {
    setPendingUpload((prev) => {
      if (!prev) return prev;
      const nextItems = prev.draft.items.map((it) => {
        if (it.id !== lineId) return it;
        const merged = { ...it, ...patch };
        const qty = Number(merged.qty) || 0;
        const exclUnit = Number(merged.unitPriceExclTax) || 0;
        const rate = normalizeTaxRate(merged.taxRate ?? DEFAULT_TAX_RATE);
        if (
          patch.qty !== undefined ||
          patch.unitPriceExclTax !== undefined ||
          patch.taxRate !== undefined
        ) {
          const amtExcl = roundMoney(qty * exclUnit);
          const taxAmt = roundMoney(amtExcl * (rate / 100));
          merged.amountExclTax = amtExcl;
          merged.taxRate = rate;
          merged.taxAmount = taxAmt;
          merged.unitPriceInclTax = computeTaxIncludedPrice(exclUnit, rate);
          merged.amountInclTax = roundMoney(amtExcl + taxAmt);
        }
        return merged;
      });
      const totalExcl = roundMoney(
        nextItems.reduce((s, i) => s + (i.amountExclTax || 0), 0)
      );
      const totalTax = roundMoney(
        nextItems.reduce((s, i) => s + (i.taxAmount || 0), 0)
      );
      const totalIncl = roundMoney(
        nextItems.reduce((s, i) => s + (i.amountInclTax || 0), 0)
      );
      return {
        ...prev,
        draft: {
          ...prev.draft,
          items: nextItems,
          totalAmountExclTax: totalExcl || prev.draft.totalAmountExclTax,
          totalTaxAmount: totalTax || prev.draft.totalTaxAmount,
          totalAmountInclTax: totalIncl || prev.draft.totalAmountInclTax,
        },
      };
    });
  };

  const bindLineToReconciliationOption = (lineId: string, optionValue: string) => {
    if (!optionValue) {
      updateDraftItem(lineId, {
        matchedReconciliationId: undefined,
        matchedReconciliationTitle: undefined,
        matchedModelCode: undefined,
        matchedOrderNos: undefined,
        matchStatus: 'unmatched',
      });
      return;
    }
    const opt = reconciliationOptions.find((o) => o.value === optionValue);
    if (!opt) return;
    updateDraftItem(lineId, {
      matchedReconciliationId: opt.archiveId,
      matchedReconciliationTitle: opt.archiveTitle,
      matchedModelCode: opt.modelCode,
      matchedOrderNos: opt.orderNos,
      matchStatus: 'matched',
    });
  };

  const handleAddLineFromUninvoiced = (optionValue: string) => {
    const opt = reconciliationOptions.find((o) => o.value === optionValue);
    if (!opt) return;
    const taxRate = normalizeTaxRate(opt.taxRate ?? DEFAULT_TAX_RATE);
    const exclUnit =
      opt.unitPriceExclTax && opt.unitPriceExclTax > 0
        ? opt.unitPriceExclTax
        : opt.qty > 0
          ? roundMoney(opt.amount / opt.qty / (1 + taxRate / 100))
          : 0;
    const amtExcl = roundMoney(exclUnit * opt.qty);
    const taxAmt = roundMoney(opt.amount - amtExcl);

    const newLine: InvoiceLineItem = {
      id: makeSafeId('invl'),
      productName: opt.productName,
      specification: opt.modelCode,
      unit: '套',
      qty: opt.qty,
      unitPriceExclTax: exclUnit,
      amountExclTax: amtExcl,
      taxRate,
      taxAmount: taxAmt,
      unitPriceInclTax: computeTaxIncludedPrice(exclUnit, taxRate),
      amountInclTax: opt.amount,
      matchedReconciliationId: opt.archiveId,
      matchedReconciliationTitle: opt.archiveTitle,
      matchedModelCode: opt.modelCode,
      matchedOrderNos: opt.orderNos,
      matchStatus: 'matched',
    };

    setPendingUpload((prev) => {
      if (!prev) return prev;
      const nextItems = [...prev.draft.items, newLine];
      return {
        ...prev,
        draft: {
          ...prev.draft,
          supplierId: prev.draft.supplierId || opt.supplierId,
          supplierName: prev.draft.supplierName || opt.supplierName,
          items: nextItems,
          totalAmountExclTax: roundMoney(
            nextItems.reduce((s, i) => s + (i.amountExclTax || 0), 0)
          ),
          totalTaxAmount: roundMoney(
            nextItems.reduce((s, i) => s + (i.taxAmount || 0), 0)
          ),
          totalAmountInclTax: roundMoney(
            nextItems.reduce((s, i) => s + (i.amountInclTax || 0), 0)
          ),
        },
      };
    });
  };

  const handleAddBlankLine = () => {
    const blank: InvoiceLineItem = {
      id: makeSafeId('invl'),
      productName: '',
      specification: '',
      unit: '套',
      qty: 1,
      unitPriceExclTax: 0,
      amountExclTax: 0,
      taxRate: DEFAULT_TAX_RATE,
      taxAmount: 0,
      unitPriceInclTax: 0,
      amountInclTax: 0,
      matchStatus: 'unmatched',
    };
    setPendingUpload((prev) =>
      prev ? { ...prev, draft: { ...prev.draft, items: [...prev.draft.items, blank] } } : prev
    );
  };

  const handleRemoveDraftLine = (lineId: string) => {
    setPendingUpload((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        draft: {
          ...prev.draft,
          items: prev.draft.items.filter((i) => i.id !== lineId),
        },
      };
    });
  };

  const handleConfirmUpload = async () => {
    if (!pendingUpload) return;
    const { draft, file, buffer, mimeType, note } = pendingUpload;
    if (!draft.invoiceNo.trim()) {
      showFeedback('warning', '请填写发票号码后再归档。');
      return;
    }

    setSavingUpload(true);
    try {
      const fileId = makeSafeId('invpdf');
      await saveBinaryFile(fileId, file.name, buffer, mimeType);
      const matchedRecIds = Array.from(
        new Set(
          draft.items
            .filter((i) => i.matchStatus === 'matched' && i.matchedReconciliationId)
            .map((i) => i.matchedReconciliationId!)
        )
      );
      const sup = data.suppliers.find((s) => s.id === draft.supplierId);

      const res = await saveInvoiceArchive({
        invoiceNo: draft.invoiceNo.trim(),
        invoiceDate: draft.invoiceDate || new Date().toISOString().slice(0, 10),
        yearMonth:
          draft.yearMonth || (draft.invoiceDate || new Date().toISOString()).slice(0, 7),
        supplierId: sup?.id || draft.supplierId || 'unassigned',
        supplierName: sup?.name || draft.supplierName || draft.supplierFullName || '未匹配供应商',
        supplierFullName:
          draft.supplierFullName.trim() || sup?.fullName || sup?.name || '未识别销方',
        buyerName: draft.buyerName.trim() || '佛山市顺德区澳享商贸有限公司',
        totalAmountExclTax: roundMoney(draft.totalAmountExclTax),
        totalTaxAmount: roundMoney(draft.totalTaxAmount),
        totalAmountInclTax: roundMoney(draft.totalAmountInclTax),
        items: draft.items,
        matchedReconciliationIds: matchedRecIds,
        fileId,
        fileName: file.name,
        fileSize: buffer.byteLength,
        mimeType,
        note: note.trim() || undefined,
      });

      if (res.ok) {
        showFeedback('success', res.message);
        setPendingUpload(null);
      } else {
        showFeedback('error', res.message);
      }
    } catch (err) {
      showFeedback(
        'error',
        `归档发票失败：${err instanceof Error ? err.message : '存储异常'}`
      );
    } finally {
      setSavingUpload(false);
    }
  };

  const handleOpenPreview = async (inv: InvoiceArchive) => {
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    setPreviewInvoice(inv);
    setPreviewLoading(true);
    try {
      const stored = await getBinaryFile(inv.fileId);
      if (stored) {
        const blob = new Blob([stored.data], {
          type: inv.mimeType || stored.mimeType || 'application/pdf',
        });
        setPreviewBlobUrl(URL.createObjectURL(blob));
      }
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleClosePreview = () => {
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    setPreviewInvoice(null);
  };

  const handleRequestDownload = (inv: InvoiceArchive) => {
    const matchedCount = inv.items.filter((i) => i.matchStatus === 'matched').length;
    setExportReview({
      title: '下载原始发票文件前核对',
      exportType: '发票库原始归档文件（原件留存）',
      fileName: inv.fileName,
      supplierScope: inv.supplierFullName || inv.supplierName,
      isMultiSupplier: false,
      projectScope: `开票日期 ${inv.invoiceDate}`,
      warnings: [
        `请核对发票号码「${inv.invoiceNo}」与销方「${inv.supplierFullName}」是否准确无误。`,
      ],
      stats: [
        { label: '发票号码', value: inv.invoiceNo, tone: 'blue' },
        { label: '价税合计', value: formatRmbDisplay(inv.totalAmountInclTax), tone: 'emerald' },
        { label: '已匹配型号', value: `${matchedCount} / ${inv.items.length} 行`, tone: 'indigo' },
        { label: '原件大小', value: formatFileSize(inv.fileSize), tone: 'default' },
      ],
      highlights: [
        '系统完整保留上传时的原始 PDF / 电子发票文件，未做任何改动。',
      ],
      confirmLabel: '确认无误并下载原件',
      onConfirm: async () => {
        const stored = await getBinaryFile(inv.fileId);
        if (!stored) {
          showFeedback('error', '未在本地文件库中找到该发票原始文件，请重新上传或通过数据迁移恢复。');
          return;
        }
        triggerBinaryDownload(
          stored.data,
          inv.fileName || stored.fileName,
          inv.mimeType || stored.mimeType || 'application/pdf'
        );
        showFeedback('success', `已下载原始发票文件「${inv.fileName}」。`);
      },
    });
  };

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !replaceTarget) return;
    const res = await replaceInvoiceArchiveFile(replaceTarget.id, file);
    showFeedback(res.ok ? 'success' : 'error', res.message);
    setReplaceTarget(null);
  };

  const handleDelete = async (inv: InvoiceArchive) => {
    const res = await deleteInvoiceArchive(inv.id);
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  const uninvoicedOptions = useMemo(
    () => reconciliationOptions.filter((o) => !o.invoiced),
    [reconciliationOptions]
  );

  return (
    <div className="space-y-4">
      {/* Compact Header & Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">发票库</h2>
              <p className="text-xs text-slate-500">
                上传 PDF / XML 发票自动识别并匹配对账资料，标记订单型号已开票并永久留存原始 PDF
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden lg:flex items-center gap-3 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
              <span>
                共 <strong className="text-slate-900">{stats.totalCount}</strong> 张发票（PDF{' '}
                <strong className="text-indigo-700">{stats.pdfCount}</strong>）
              </span>
              <span className="text-slate-300">|</span>
              <span>
                已核销 <strong className="text-emerald-700">{stats.matchedLines}</strong> 项型号
              </span>
              <span className="text-slate-300">|</span>
              <span>
                价税合计 <strong className="text-slate-900">{formatRmbDisplay(stats.totalInclTax)}</strong>
              </span>
            </div>

            {canUpload && (
              <>
                <input
                  ref={uploadInputRef}
                  type="file"
                  accept=".pdf,.xml,.xlsx,.xls,.csv"
                  onChange={handleSelectInvoiceFile}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={parsing}
                  onClick={() => uploadInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-4 h-4" />
                  {parsing ? '正在解析发票...' : '上传发票 (PDF / XML)'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <div className="inline-flex items-center gap-1 text-xs text-slate-500 mr-1">
            <Filter className="w-3.5 h-3.5" />
            筛选：
          </div>
          <select
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="ALL">全部供应商</option>
            {data.suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="ALL">全部月份</option>
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={matchFilter}
            onChange={(e) => setMatchFilter(e.target.value as 'ALL' | 'matched' | 'unmatched')}
            className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="ALL">全部核销状态</option>
            <option value="matched">已关联对账型号</option>
            <option value="unmatched">未关联对账</option>
          </select>

          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜发票号 / 销方 / 规格型号 / 订单号..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:bg-white focus:border-indigo-400 outline-none"
            />
          </div>
        </div>
      </div>

      {/* Hidden replace input */}
      <input
        ref={replaceInputRef}
        type="file"
        accept=".pdf,.xml,.xlsx,.xls"
        onChange={handleReplaceFile}
        className="hidden"
      />

      {/* Invoice Archive Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {filteredInvoices.length === 0 ? (
          <div className="py-14 text-center space-y-2.5">
            <FileText className="w-10 h-10 text-slate-300 mx-auto" />
            <div className="text-sm font-medium text-slate-700">暂无发票归档记录</div>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              点击右上角「上传发票 (PDF / XML)」，系统会自动提取发票号码、销方、品名型号及金额，并与「对账资料库」匹配标记已开票。
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-3 font-semibold">发票号码 / 原件</th>
                  <th className="py-2.5 px-3 font-semibold">开票日期</th>
                  <th className="py-2.5 px-3 font-semibold">销方 / 供应商</th>
                  <th className="py-2.5 px-3 font-semibold text-right">价税合计 (RMB)</th>
                  <th className="py-2.5 px-3 font-semibold">已匹配对账型号与订单</th>
                  <th className="py-2.5 px-3 font-semibold text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.map((inv) => {
                  const matchedItems = inv.items.filter((i) => i.matchStatus === 'matched');
                  const isPdf =
                    inv.mimeType === 'application/pdf' ||
                    inv.fileName.toLowerCase().endsWith('.pdf');
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-slate-900">
                            {inv.invoiceNo}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              isPdf
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : 'bg-blue-50 text-blue-700 border border-blue-200'
                            }`}
                          >
                            {isPdf ? 'PDF原件' : '电子发票'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[240px]">
                          {inv.fileName} · {formatFileSize(inv.fileSize)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{inv.invoiceDate}</div>
                        <div className="text-[11px] text-slate-400">{inv.yearMonth}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{inv.supplierFullName}</div>
                        <div className="text-[11px] text-slate-500">
                          简称：{inv.supplierName}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="font-bold text-slate-900">
                          {formatRmbDisplay(inv.totalAmountInclTax)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          未税 {formatRmbDisplay(inv.totalAmountExclTax)} + 税{' '}
                          {formatRmbDisplay(inv.totalTaxAmount)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        {matchedItems.length > 0 ? (
                          <div className="flex flex-wrap gap-1 max-w-md">
                            {matchedItems.map((m) => (
                              <span
                                key={m.id}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px]"
                                title={m.matchedReconciliationTitle || ''}
                              >
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                <span className="font-mono font-semibold">
                                  {m.matchedModelCode || m.specification}
                                </span>
                                <span>×{m.qty}</span>
                                {m.matchedOrderNos && m.matchedOrderNos.length > 0 && (
                                  <span className="text-emerald-600">
                                    ({m.matchedOrderNos.slice(0, 2).join(',')})
                                  </span>
                                )}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-700 text-[11px]">
                            未关联对账型号（共 {inv.items.length} 行明细）
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenPreview(inv)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                            title="预览原始发票 PDF 与明细"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            预览
                          </button>
                          {canDownload && (
                            <button
                              type="button"
                              onClick={() => handleRequestDownload(inv)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 cursor-pointer"
                              title="下载原始发票文件"
                            >
                              <Download className="w-3.5 h-3.5" />
                              原件
                            </button>
                          )}
                          {canReplace && (
                            <button
                              type="button"
                              onClick={() => {
                                setReplaceTarget(inv);
                                replaceInputRef.current?.click();
                              }}
                              className="p-1.5 rounded border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                              title="替换发票原件"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDelete(inv)}
                              className="p-1.5 rounded border border-rose-200 hover:bg-rose-50 text-rose-600 cursor-pointer"
                              title="删除发票并撤销对账开票标记"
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

      {/* Upload & Match Review Modal */}
      {pendingUpload && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <FileCheck2 className="w-5 h-5 text-indigo-600" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    核对解析结果并关联对账资料（保留原始文件：{pendingUpload.file.name}）
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    已自动识别发票内容并匹配对账资料库，确认归档后对应订单型号将自动标记为「已开票」
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingUpload(null)}
                className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {pendingUpload.draft.parseNotes.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-1">
                  {pendingUpload.draft.parseNotes.map((n, idx) => (
                    <div key={idx}>• {n}</div>
                  ))}
                </div>
              )}

              {/* Header metadata inputs */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    发票号码 *
                  </label>
                  <input
                    type="text"
                    value={pendingUpload.draft.invoiceNo}
                    onChange={(e) => updateDraftField('invoiceNo', e.target.value)}
                    placeholder="如 26442000000123456789"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    开票日期
                  </label>
                  <input
                    type="date"
                    value={pendingUpload.draft.invoiceDate}
                    onChange={(e) => updateDraftField('invoiceDate', e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    归属供应商
                  </label>
                  <select
                    value={pendingUpload.draft.supplierId}
                    onChange={(e) => updateDraftField('supplierId', e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">请选择供应商</option>
                    {data.suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.fullName || s.name})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    销方名称
                  </label>
                  <input
                    type="text"
                    value={pendingUpload.draft.supplierFullName}
                    onChange={(e) => updateDraftField('supplierFullName', e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    不含税合计 (RMB)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={pendingUpload.draft.totalAmountExclTax}
                    onChange={(e) =>
                      updateDraftField('totalAmountExclTax', Number(e.target.value) || 0)
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    合计税额 (RMB)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={pendingUpload.draft.totalTaxAmount}
                    onChange={(e) =>
                      updateDraftField('totalTaxAmount', Number(e.target.value) || 0)
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    价税合计 (含税 RMB)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={pendingUpload.draft.totalAmountInclTax}
                    onChange={(e) =>
                      updateDraftField('totalAmountInclTax', Number(e.target.value) || 0)
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-indigo-300 rounded-lg font-semibold text-indigo-700"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    备注
                  </label>
                  <input
                    type="text"
                    value={pendingUpload.note}
                    onChange={(e) =>
                      setPendingUpload((p) => (p ? { ...p, note: e.target.value } : p))
                    }
                    placeholder="选填..."
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Line items & Reconciliation matching */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-emerald-600" />
                    <span className="text-xs font-bold text-slate-800">
                      发票明细与对账资料匹配（已匹配{' '}
                      {pendingUpload.draft.items.filter((i) => i.matchStatus === 'matched').length}{' '}
                      / {pendingUpload.draft.items.length} 行）
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {uninvoicedOptions.length > 0 && (
                      <select
                        value=""
                        onChange={(e) => {
                          if (e.target.value) handleAddLineFromUninvoiced(e.target.value);
                        }}
                        className="px-2.5 py-1 text-xs bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-lg"
                      >
                        <option value="">+ 从未开票对账单快捷添加型号...</option>
                        {uninvoicedOptions.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.yearMonth} {o.supplierName} · {o.modelCode} ({o.productName}) ×{o.qty}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={handleAddBlankLine}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 hover:bg-slate-100 text-xs text-slate-700 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      手动加行
                    </button>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2 px-2.5">发票品名</th>
                        <th className="py-2 px-2.5">规格型号</th>
                        <th className="py-2 px-2 w-16 text-right">数量</th>
                        <th className="py-2 px-2 w-24 text-right">未税单价</th>
                        <th className="py-2 px-2 w-16 text-right">税率%</th>
                        <th className="py-2 px-2 w-24 text-right">含税金额</th>
                        <th className="py-2 px-2.5 min-w-[240px]">关联对账资料（标记已开票）</th>
                        <th className="py-2 px-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pendingUpload.draft.items.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-6 text-center text-slate-400">
                            尚未解析出明细行，可点击上方「从未开票对账单快捷添加型号」或「手动加行」进行核销绑定。
                          </td>
                        </tr>
                      ) : (
                        pendingUpload.draft.items.map((line) => {
                          const boundVal =
                            line.matchedReconciliationId && line.matchedModelCode
                              ? `${line.matchedReconciliationId}::${line.matchedModelCode}`
                              : '';
                          return (
                            <tr key={line.id}>
                              <td className="py-1.5 px-2">
                                <input
                                  type="text"
                                  value={line.productName}
                                  onChange={(e) =>
                                    updateDraftItem(line.id, { productName: e.target.value })
                                  }
                                  className="w-full px-2 py-1 border border-slate-200 rounded text-xs"
                                />
                              </td>
                              <td className="py-1.5 px-2">
                                <input
                                  type="text"
                                  value={line.specification}
                                  onChange={(e) =>
                                    updateDraftItem(line.id, { specification: e.target.value })
                                  }
                                  className="w-28 px-2 py-1 border border-slate-200 rounded text-xs font-mono"
                                />
                              </td>
                              <td className="py-1.5 px-2">
                                <input
                                  type="number"
                                  value={line.qty}
                                  onChange={(e) =>
                                    updateDraftItem(line.id, { qty: Number(e.target.value) || 0 })
                                  }
                                  className="w-16 px-1.5 py-1 border border-slate-200 rounded text-xs text-right"
                                />
                              </td>
                              <td className="py-1.5 px-2">
                                <input
                                  type="number"
                                  step="0.01"
                                  value={line.unitPriceExclTax ?? ''}
                                  onChange={(e) =>
                                    updateDraftItem(line.id, {
                                      unitPriceExclTax: Number(e.target.value) || 0,
                                    })
                                  }
                                  className="w-20 px-1.5 py-1 border border-slate-200 rounded text-xs text-right"
                                />
                              </td>
                              <td className="py-1.5 px-2">
                                <input
                                  type="number"
                                  step="1"
                                  value={line.taxRate ?? DEFAULT_TAX_RATE}
                                  onChange={(e) =>
                                    updateDraftItem(line.id, {
                                      taxRate: Number(e.target.value) || DEFAULT_TAX_RATE,
                                    })
                                  }
                                  className="w-14 px-1.5 py-1 border border-slate-200 rounded text-xs text-right"
                                />
                              </td>
                              <td className="py-1.5 px-2 text-right font-semibold text-slate-800 whitespace-nowrap">
                                {formatRmbDisplay(line.amountInclTax || 0)}
                              </td>
                              <td className="py-1.5 px-2">
                                <select
                                  value={boundVal}
                                  onChange={(e) =>
                                    bindLineToReconciliationOption(line.id, e.target.value)
                                  }
                                  className={`w-full px-2 py-1 rounded text-xs border ${
                                    line.matchStatus === 'matched'
                                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-medium'
                                      : 'bg-white border-slate-200 text-slate-600'
                                  }`}
                                >
                                  <option value="">暂不关联对账记录</option>
                                  {reconciliationOptions.map((o) => (
                                    <option key={o.value} value={o.value}>
                                      {o.yearMonth} {o.supplierName} · {o.modelCode} ×{o.qty}
                                      {o.orderNos.length ? ` [${o.orderNos.slice(0, 2).join(',')}]` : ''}
                                      {o.invoiced ? ' (已开票)' : ''}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1.5 px-1 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveDraftLine(line.id)}
                                  className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                  title="删除此行"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="text-xs text-slate-500">
                原件 <strong className="text-slate-700">{pendingUpload.file.name}</strong> (
                {formatFileSize(pendingUpload.buffer.byteLength)}) 将以原始格式永久归档
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPendingUpload(null)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-white cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={savingUpload}
                  onClick={handleConfirmUpload}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {savingUpload ? '归档中...' : '确认归档原始 PDF 并标记已开票'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Original PDF & Details Preview Modal */}
      {previewInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  发票原件预览 · {previewInvoice.invoiceNo}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {previewInvoice.supplierFullName} · 开票日期 {previewInvoice.invoiceDate} · 价税合计{' '}
                  {formatRmbDisplay(previewInvoice.totalAmountInclTax)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {canDownload && (
                  <button
                    type="button"
                    onClick={() => handleRequestDownload(previewInvoice)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    下载原件
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClosePreview}
                  className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
              <div className="lg:col-span-7 bg-slate-100 border-r border-slate-200 flex items-center justify-center min-h-0">
                {previewLoading ? (
                  <div className="text-xs text-slate-500">正在加载原始发票文件...</div>
                ) : previewBlobUrl &&
                  (previewInvoice.mimeType === 'application/pdf' ||
                    previewInvoice.fileName.toLowerCase().endsWith('.pdf')) ? (
                  <iframe
                    src={previewBlobUrl}
                    title={`发票PDF预览-${previewInvoice.invoiceNo}`}
                    className="w-full h-full border-0"
                  />
                ) : (
                  <div className="p-6 text-center space-y-2">
                    <FileText className="w-10 h-10 text-slate-400 mx-auto" />
                    <div className="text-xs text-slate-600">
                      原始文件「{previewInvoice.fileName}」已保存在系统档案库中，可点击右上角「下载原件」查看。
                    </div>
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 p-4 overflow-y-auto space-y-3 bg-white">
                <div className="text-xs font-bold text-slate-800">已识别发票明细与核销状态</div>
                {previewInvoice.items.length === 0 ? (
                  <div className="text-xs text-slate-400">暂无结构化明细行</div>
                ) : (
                  <div className="space-y-2">
                    {previewInvoice.items.map((item) => (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {item.productName || '—'}
                          </span>
                          <span className="font-mono text-indigo-700 font-semibold">
                            {item.specification || '—'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-600">
                          <span>
                            数量 {item.qty} {item.unit} · 未税单价 ¥
                            {(item.unitPriceExclTax || 0).toFixed(2)} ({item.taxRate ?? 13}%)
                          </span>
                          <span className="font-semibold text-slate-900">
                            {formatRmbDisplay(item.amountInclTax || 0)}
                          </span>
                        </div>
                        {item.matchStatus === 'matched' ? (
                          <div className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">
                            ✓ 已核销对账：{item.matchedReconciliationTitle}
                            {item.matchedOrderNos?.length
                              ? ` · 订单 ${item.matchedOrderNos.join('、')}`
                              : ''}
                          </div>
                        ) : (
                          <div className="text-[11px] text-amber-700">未关联对账型号</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Export Review Modal for downloading original invoice */}
      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
