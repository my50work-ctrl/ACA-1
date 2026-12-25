import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Boxes,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  Edit3,
  FileSpreadsheet,
  GitCompareArrows,
  Image as ImageIcon,
  Layers,
  Link2,
  Lock,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import type {
  ColorPriceSpec,
  PendingProductBatch,
  PendingProductReviewItem,
  ProductColorKey,
  ProductDimensionVariant,
  ProductMaster,
  ProductSkuEntry,
  ProductSpecs,
  SkuCodingSystem,
} from '../types';
import {
  buildSampleOldPackingListMatrix,
  computeProductCompleteness,
  diffProductSpecs,
  EMPTY_PRODUCT_SPECS,
  extractPackingListArchiveSummaryFromMatrix,
  formatDimensions,
  lookupProductMasterForSku,
  parsePackingListMatrixToReviewItems,
} from '../utils/productCatalog';
import {
  collectMasterLinkedSuppliers,
  collectOrderSuppliersForSkus,
  DEFAULT_TAX_RATE,
  computeTaxIncludedPrice,
  getSupplierTaxRate,
  listColorSupplierPrices,
  makeSupplierPriceKey,
  masterMatchesSupplier,
  matchSupplierRecord,
  normalizeTaxRate,
  resolveColorPrice,
  resolveSkuPricing,
  resolveSupplierDisplay,
  upsertColorSupplierPrice,
} from '../utils/productPricing';
import {
  isLikelyQuoteFileName,
  isQuotePriceSheet,
  parseQuotePriceMatrix,
  type QuotePriceParseResult,
} from '../utils/quotePriceParser';
import {
  buildWorkbookArrayBufferFromMatrix,
  saveBinaryFile,
} from '../utils/fileVault';
import {
  getColorMeta,
  parseSkuCoding,
  PRODUCT_COLOR_CATALOG,
  resolveMasterBaseModel,
} from '../utils/skuCoding';
import { makeSafeId } from '../utils/orderMath';
import { exportRowsToExcel, sheetToMatrixWithIsoDates } from '../utils/excelUtils';
import { clearDraft, loadDraft, saveDraft } from '../utils/draftStorage';
import { Modal } from './Modal';
import { ConfirmModal } from './ConfirmModal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { InlineSupplierCombobox } from './InlineSupplierCombobox';

interface ProductEditorDraft {
  masterId?: string;
  masterCode: string;
  baseModel: string;
  supplierId: string;
  specs: ProductSpecs;
  note: string;
  skus: { id?: string; projectCode: string; modelCode: string }[];
}

interface InlineSupplierPriceDraft {
  supplierId?: string;
  supplierName: string;
  unitPriceExclTax: string;
  taxRate: string;
  removed?: boolean;
}

interface InlineColorPriceDraft {
  unitPriceExclTax?: string;
  taxRate?: string;
  supplierPrices?: Record<string, InlineSupplierPriceDraft>;
}

interface InlineSpecDraft {
  productName?: string;
  invoiceProductName?: string;
  unitPriceExclTax?: string;
  taxRate?: string;
  invoiceUnitPrice?: string;
  invoiceUnit?: string;
  material?: string;
  packQty?: string;
  netWeightPerBox?: string;
  grossWeightPerBox?: string;
  outerLengthCm?: string;
  outerWidthCm?: string;
  outerHeightCm?: string;
  innerLengthMm?: string;
  innerWidthMm?: string;
  innerHeightMm?: string;
  packagingNote?: string;
  colorPrices?: Partial<Record<ProductColorKey, InlineColorPriceDraft>>;
}

const PRODUCT_EDITOR_DRAFT_KEY = 'product_catalog_editor_v1';

function numToStr(v?: number): string {
  return v !== undefined && Number.isFinite(v) && v > 0 ? String(v) : '';
}

function strToOptNum(s: string): number | undefined {
  const n = Number(s.trim());
  return s.trim() !== '' && Number.isFinite(n) && n > 0 ? n : undefined;
}

async function compressProductImageFile(
  file: File
): Promise<{ dataUrl: string; buffer: ArrayBuffer; mimeType: string }> {
  const buffer = await file.arrayBuffer();
  const mimeType = file.type || 'image/jpeg';

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败'));
      el.src = rawDataUrl;
    });
    const maxSide = 360;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || 1) * scale));
    const height = Math.max(1, Math.round((img.height || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const compressed = canvas.toDataURL('image/jpeg', 0.84);
      return { dataUrl: compressed, buffer, mimeType };
    }
  } catch {
    // Fallback to raw DataURL if canvas compression fails
  }

  return { dataUrl: rawDataUrl, buffer, mimeType };
}

export const ProductCatalogView: React.FC = () => {
  const {
    data,
    can,
    pendingProductCount,
    showFeedback,
    saveProductMasterAndSkus,
    updateProductMasterInline,
    updateProductMasterImage,
    deleteProductMaster,
    autoGroupProductMastersByCoding,
    applyQuotePricesBatch,
    linkProductSkusToMaster,
    deleteProductSku,
    submitPendingProductBatch,
    updatePendingProductItem,
    approvePendingProductItem,
    approveAllPendingProductBatch,
    rejectPendingProductItem,
    deletePendingProductBatch,
    savePackingListArchive,
  } = useData();

  const canUpload = can('products', 'upload');
  const canEdit = can('products', 'edit');
  const canDelete = can('products', 'delete');
  const canDownload = can('products', 'download');

  const [activeTab, setActiveTab] = useState<'catalog' | 'review'>('catalog');
  const [filterProject, setFilterProject] = useState('ALL');
  const [filterSupplier, setFilterSupplier] = useState('ALL');
  const [filterCompleteness, setFilterCompleteness] = useState<'ALL' | 'COMPLETE' | 'INCOMPLETE'>('ALL');
  const [searchText, setSearchText] = useState('');
  const [selectedMasterIds, setSelectedMasterIds] = useState<string[]>([]);
  const [reviewFilterMode, setReviewFilterMode] = useState<'ALL' | 'CONFLICT' | 'MISMATCH'>('ALL');

  // Inline blank-editable & saved-locked state per product master
  const [inlineDrafts, setInlineDrafts] = useState<Record<string, InlineSpecDraft>>({});
  const [unlockedMasters, setUnlockedMasters] = useState<Record<string, boolean>>({});
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null);
  const [savingMasterId, setSavingMasterId] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editorDraft, setEditorDraft] = useState<ProductEditorDraft | null>(null);
  const [hasSavedDraftNotice, setHasSavedDraftNotice] = useState(false);

  const [confirmDeleteSku, setConfirmDeleteSku] = useState<ProductSkuEntry | null>(null);
  const [confirmDeleteMaster, setConfirmDeleteMaster] = useState<{
    master: ProductMaster;
    baseModel: string;
    skuCount: number;
  } | null>(null);
  const [confirmMergeOpen, setConfirmMergeOpen] = useState(false);
  const [mergeMasterIds, setMergeMasterIds] = useState<string[]>([]);
  const [mergeTargetMasterId, setMergeTargetMasterId] = useState('');
  const [mergeBaseModelInput, setMergeBaseModelInput] = useState('');
  const [mergeSkuColors, setMergeSkuColors] = useState<Record<string, ProductColorKey>>({});
  const [mergeSearchText, setMergeSearchText] = useState('');
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);
  const [uploading, setUploading] = useState(false);

  // Fast quote-only Excel import preview modal (model + supplier + pre-tax price only)
  const [quotePreview, setQuotePreview] = useState<{
    parsed: QuotePriceParseResult;
    supplierInput: string;
    taxRate: string;
    submitting: boolean;
  } | null>(null);

  // Image upload & preview modal
  const [imageUploadTargetId, setImageUploadTargetId] = useState<string | null>(null);
  const [previewImageMasterId, setPreviewImageMasterId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);

  // Close row action menu when clicking outside
  useEffect(() => {
    if (!openActionMenuId) return;
    const handleClick = () => setOpenActionMenuId(null);
    window.addEventListener('click', handleClick);
    return () => window.removeEventListener('click', handleClick);
  }, [openActionMenuId]);

  const projectOptions = useMemo(() => {
    const set = new Set<string>();
    data.projects.forEach((p) => p.code && set.add(p.code.toUpperCase()));
    data.productSkus.forEach((s) => s.projectCode && set.add(s.projectCode.toUpperCase()));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [data.projects, data.productSkus]);

  // Group SKUs by ProductMaster, plus parsed baseModel & 7-color matrix
  const masterRows = useMemo(() => {
    const skuByMaster = new Map<string, ProductSkuEntry[]>();
    for (const sku of data.productSkus) {
      const list = skuByMaster.get(sku.masterId) || [];
      list.push(sku);
      skuByMaster.set(sku.masterId, list);
    }

    const q = searchText.trim().toLowerCase();

    return data.productMasters
      .map((master) => {
        const skus = (skuByMaster.get(master.id) || []).sort(
          (a, b) =>
            a.projectCode.localeCompare(b.projectCode, 'zh-CN') ||
            a.modelCode.localeCompare(b.modelCode, 'zh-CN')
        );
        const completeness = computeProductCompleteness(master);
        const projects = Array.from(new Set(skus.map((s) => s.projectCode.toUpperCase())));
        const baseModel = resolveMasterBaseModel(master, skus);

        // Organize SKUs into color rows -> ACA / AQ / NOR / OTHER columns
        const colorMap = new Map<
          ProductColorKey,
          {
            colorKey: ProductColorKey;
            ACA: ProductSkuEntry[];
            AQ: ProductSkuEntry[];
            NOR: ProductSkuEntry[];
            OTHER: ProductSkuEntry[];
          }
        >();

        for (const sku of skus) {
          const parsed = parseSkuCoding(sku.modelCode, sku.projectCode);
          const colorKey: ProductColorKey = sku.manualColorKey || parsed.colorKey;
          const system: SkuCodingSystem = parsed.codingSystem;
          const bucket = colorMap.get(colorKey) || {
            colorKey,
            ACA: [],
            AQ: [],
            NOR: [],
            OTHER: [],
          };
          bucket[system].push(sku);
          colorMap.set(colorKey, bucket);
        }

        const colorMatrix = Array.from(colorMap.values()).sort(
          (a, b) => getColorMeta(a.colorKey).order - getColorMeta(b.colorKey).order
        );

        const linkedSuppliers = collectMasterLinkedSuppliers(
          master,
          skus,
          data.suppliers,
          data.orderItems
        );

        return {
          master,
          skus,
          completeness,
          projects,
          baseModel,
          colorMatrix,
          linkedSuppliers,
        };
      })
      .filter((row) => {
        if (filterProject !== 'ALL' && !row.projects.includes(filterProject)) {
          return false;
        }
        if (
          filterSupplier !== 'ALL' &&
          !masterMatchesSupplier(
            row.master,
            row.skus,
            filterSupplier,
            data.suppliers,
            data.orderItems
          )
        ) {
          return false;
        }
        if (filterCompleteness === 'COMPLETE' && !row.completeness.isComplete) return false;
        if (filterCompleteness === 'INCOMPLETE' && row.completeness.isComplete) return false;
        if (q) {
          const hay = [
            row.baseModel,
            row.master.masterCode,
            row.master.productName,
            row.master.invoiceProductName,
            row.master.packagingNote,
            row.master.supplierName || '',
            ...row.linkedSuppliers.map((ls) => `${ls.code} ${ls.supplierName}`),
            ...row.skus.map((s) => `${s.projectCode} ${s.modelCode} ${s.colorLabel || ''}`),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        return (
          b.skus.length - a.skus.length ||
          a.baseModel.localeCompare(b.baseModel, 'zh-CN')
        );
      });
  }, [
    data.orderItems,
    data.productMasters,
    data.productSkus,
    data.suppliers,
    filterProject,
    filterSupplier,
    filterCompleteness,
    searchText,
  ]);

  const visibleMasterIds = useMemo(() => masterRows.map((r) => r.master.id), [masterRows]);
  const selectedVisibleCount = useMemo(
    () => visibleMasterIds.filter((id) => selectedMasterIds.includes(id)).length,
    [visibleMasterIds, selectedMasterIds]
  );
  const allVisibleSelected =
    visibleMasterIds.length > 0 && selectedVisibleCount === visibleMasterIds.length;
  const someVisibleSelected =
    selectedVisibleCount > 0 && selectedVisibleCount < visibleMasterIds.length;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedMasterIds((prev) => prev.filter((id) => !visibleMasterIds.includes(id)));
    } else {
      setSelectedMasterIds((prev) => Array.from(new Set([...prev, ...visibleMasterIds])));
    }
  };

  const stats = useMemo(() => {
    let completeCount = 0;
    let sharedCount = 0;
    const skuCountByMaster = new Map<string, number>();
    for (const s of data.productSkus) {
      skuCountByMaster.set(s.masterId, (skuCountByMaster.get(s.masterId) || 0) + 1);
    }
    for (const m of data.productMasters) {
      if (computeProductCompleteness(m).isComplete) completeCount += 1;
      if ((skuCountByMaster.get(m.id) || 0) > 1) sharedCount += 1;
    }
    return {
      masterCount: data.productMasters.length,
      skuCount: data.productSkus.length,
      completeCount,
      incompleteCount: data.productMasters.length - completeCount,
      sharedCount,
    };
  }, [data.productMasters, data.productSkus]);

  const setInlineField = (
    masterId: string,
    field: Exclude<keyof InlineSpecDraft, 'colorPrices'>,
    value: string
  ) => {
    setInlineDrafts((prev) => ({
      ...prev,
      [masterId]: {
        ...(prev[masterId] || {}),
        [field]: value,
      },
    }));
  };

  const setInlineColorPriceField = (
    masterId: string,
    colorKey: ProductColorKey,
    field: 'unitPriceExclTax' | 'taxRate',
    value: string
  ) => {
    setInlineDrafts((prev) => {
      const prevMaster = prev[masterId] || {};
      const prevColorPrices = prevMaster.colorPrices || {};
      const prevColor = prevColorPrices[colorKey] || {};
      return {
        ...prev,
        [masterId]: {
          ...prevMaster,
          colorPrices: {
            ...prevColorPrices,
            [colorKey]: {
              ...prevColor,
              [field]: value,
            },
          },
        },
      };
    });
  };

  const setInlineSupplierPriceField = (
    masterId: string,
    colorKey: ProductColorKey,
    supplierKey: string,
    baseMeta: { supplierId?: string; supplierName: string; defaultTaxRate?: string },
    field: 'supplierId' | 'supplierName' | 'unitPriceExclTax' | 'taxRate' | 'removed',
    value: string | boolean
  ) => {
    setInlineDrafts((prev) => {
      const prevMaster = prev[masterId] || {};
      const prevColorPrices = prevMaster.colorPrices || {};
      const prevColor = prevColorPrices[colorKey] || {};
      const prevSupPrices = prevColor.supplierPrices || {};
      const prevEntry: InlineSupplierPriceDraft = prevSupPrices[supplierKey] || {
        supplierId: baseMeta.supplierId,
        supplierName: baseMeta.supplierName,
        unitPriceExclTax: '',
        taxRate: baseMeta.defaultTaxRate || String(DEFAULT_TAX_RATE),
      };
      const nextEntry: InlineSupplierPriceDraft = { ...prevEntry };
      if (field === 'supplierId' && typeof value === 'string') {
        if (!value) {
          nextEntry.supplierId = undefined;
          nextEntry.supplierName = '';
          nextEntry.taxRate = String(DEFAULT_TAX_RATE);
        } else {
          const sup = data.suppliers.find((s) => s.id === value);
          nextEntry.supplierId = sup?.id || value;
          nextEntry.supplierName = sup?.name || '';
          nextEntry.taxRate = String(
            sup ? normalizeTaxRate(sup.taxRate) : DEFAULT_TAX_RATE
          );
        }
      } else if (field === 'removed' && typeof value === 'boolean') {
        nextEntry.removed = value;
      } else if (typeof value === 'string' && field !== 'supplierId' && field !== 'removed') {
        nextEntry[field] = value;
      }
      return {
        ...prev,
        [masterId]: {
          ...prevMaster,
          colorPrices: {
            ...prevColorPrices,
            [colorKey]: {
              ...prevColor,
              supplierPrices: {
                ...prevSupPrices,
                [supplierKey]: nextEntry,
              },
            },
          },
        },
      };
    });
  };

  const addInlineSupplierPriceRow = (
    masterId: string,
    colorKey: ProductColorKey,
    visibleExistingRows: Array<{
      key: string;
      supplierId?: string;
      supplierName: string;
      unitPriceExclTax?: number;
      taxRate: number;
    }>
  ) => {
    const key = `new_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    setInlineDrafts((prev) => {
      const prevMaster = prev[masterId] || {};
      const prevColorPrices = prevMaster.colorPrices || {};
      const prevColor = prevColorPrices[colorKey] || {};
      const seededMap: Record<string, InlineSupplierPriceDraft> = {};
      // Preserve all currently visible rows (including order-auto / fallback blank rows) so clicking add NEVER replaces them
      for (const r of visibleExistingRows) {
        seededMap[r.key] = {
          supplierId: r.supplierId,
          supplierName: r.supplierName,
          unitPriceExclTax: numToStr(r.unitPriceExclTax),
          taxRate: String(r.taxRate),
        };
      }
      const prevSupPrices = prevColor.supplierPrices || {};
      // Leave supplier blank (请选择供应商) — never auto-select an unrelated factory without orders
      const mergedSupPrices: Record<string, InlineSupplierPriceDraft> = {
        ...seededMap,
        ...prevSupPrices,
        [key]: {
          supplierId: undefined,
          supplierName: '',
          unitPriceExclTax: '',
          taxRate: String(DEFAULT_TAX_RATE),
        },
      };
      return {
        ...prev,
        [masterId]: {
          ...prevMaster,
          colorPrices: {
            ...prevColorPrices,
            [colorKey]: {
              ...prevColor,
              supplierPrices: mergedSupPrices,
            },
          },
        },
      };
    });
  };

  const handleUnlockMasterInline = (
    master: ProductMaster,
    colorRows: Array<{
      colorKey: ProductColorKey;
      existingRows: Array<{
        key: string;
        supplierId?: string;
        supplierName: string;
        unitPriceExclTax?: number;
        taxRate: number;
      }>;
    }> = []
  ) => {
    setUnlockedMasters((prev) => ({ ...prev, [master.id]: true }));
    const initialColorPrices: Partial<Record<ProductColorKey, InlineColorPriceDraft>> = {};
    const stamp = Date.now().toString(36);

    const rowsToInit =
      colorRows.length > 0
        ? colorRows
        : (Object.keys(master.colorPrices || {}) as ProductColorKey[]).map((ck) => ({
            colorKey: ck,
            existingRows: listColorSupplierPrices(master, ck).map((sr) => ({
              key: sr.key,
              supplierId: sr.supplierId,
              supplierName: sr.supplierName || master.supplierName || '',
              unitPriceExclTax: sr.unitPriceExclTax,
              taxRate: sr.taxRate,
            })),
          }));

    rowsToInit.forEach(({ colorKey: ck, existingRows }, idx) => {
      const resolved = resolveColorPrice(master, ck);
      const supDraftMap: Record<string, InlineSupplierPriceDraft> = {};
      const usedSupIds = new Set<string>();
      const usedKeys = new Set<string>();
      for (const sr of existingRows) {
        supDraftMap[sr.key] = {
          supplierId: sr.supplierId,
          supplierName: sr.supplierName || master.supplierName || '',
          unitPriceExclTax: numToStr(sr.unitPriceExclTax),
          taxRate: String(getSupplierTaxRate(data.suppliers, { supplierId: sr.supplierId, supplierName: sr.supplierName })),
        };
        if (sr.supplierId) usedSupIds.add(sr.supplierId);
        usedKeys.add(makeSupplierPriceKey(sr.supplierId, sr.supplierName));
      }

      // Append 1 blank unselected row when clicking 编辑 (NEVER pre-select an unrelated factory without orders)
      const hasUnusedSupplier = data.suppliers.some(
        (s) => !usedSupIds.has(s.id) && !usedKeys.has(makeSupplierPriceKey(s.id, s.name))
      );
      if (hasUnusedSupplier || Object.keys(supDraftMap).length === 0) {
        const autoKey = `new_auto_${ck}_${stamp}_${idx}`;
        supDraftMap[autoKey] = {
          supplierId: undefined,
          supplierName: '',
          unitPriceExclTax: '',
          taxRate: String(DEFAULT_TAX_RATE),
        };
      }

      initialColorPrices[ck] = {
        unitPriceExclTax: numToStr(resolved.unitPriceExclTax),
        taxRate: String(resolved.taxRate),
        supplierPrices: supDraftMap,
      };
    });

    setInlineDrafts((prev) => {
      const prevMaster = prev[master.id] || {};
      const mergedColorPrices: Partial<Record<ProductColorKey, InlineColorPriceDraft>> = {
        ...initialColorPrices,
      };
      if (prevMaster.colorPrices) {
        for (const [ck, cVal] of Object.entries(prevMaster.colorPrices) as [
          ProductColorKey,
          InlineColorPriceDraft | undefined,
        ][]) {
          if (!cVal) continue;
          mergedColorPrices[ck] = {
            ...initialColorPrices[ck],
            ...cVal,
            supplierPrices: {
              ...(initialColorPrices[ck]?.supplierPrices || {}),
              ...(cVal.supplierPrices || {}),
            },
          };
        }
      }
      return {
        ...prev,
        [master.id]: {
          productName: prevMaster.productName ?? master.productName ?? '',
          invoiceProductName: prevMaster.invoiceProductName ?? master.invoiceProductName ?? '',
          unitPriceExclTax: prevMaster.unitPriceExclTax ?? numToStr(master.unitPriceExclTax),
          taxRate: prevMaster.taxRate ?? String(normalizeTaxRate(master.taxRate)),
          invoiceUnitPrice: prevMaster.invoiceUnitPrice ?? numToStr(master.invoiceUnitPrice),
          invoiceUnit: prevMaster.invoiceUnit ?? master.invoiceUnit ?? '套',
          material: prevMaster.material ?? master.material ?? '304',
          packQty: prevMaster.packQty ?? numToStr(master.packQty),
          netWeightPerBox: prevMaster.netWeightPerBox ?? numToStr(master.netWeightPerBox),
          grossWeightPerBox: prevMaster.grossWeightPerBox ?? numToStr(master.grossWeightPerBox),
          outerLengthCm: prevMaster.outerLengthCm ?? numToStr(master.outerLengthCm),
          outerWidthCm: prevMaster.outerWidthCm ?? numToStr(master.outerWidthCm),
          outerHeightCm: prevMaster.outerHeightCm ?? numToStr(master.outerHeightCm),
          innerLengthMm: prevMaster.innerLengthMm ?? numToStr(master.innerLengthMm),
          innerWidthMm: prevMaster.innerWidthMm ?? numToStr(master.innerWidthMm),
          innerHeightMm: prevMaster.innerHeightMm ?? numToStr(master.innerHeightMm),
          packagingNote: prevMaster.packagingNote ?? master.packagingNote ?? '',
          colorPrices: mergedColorPrices,
        },
      };
    });
  };

  const handleCancelUnlockMaster = (masterId: string) => {
    setUnlockedMasters((prev) => {
      const next = { ...prev };
      delete next[masterId];
      return next;
    });
    setInlineDrafts((prev) => {
      const next = { ...prev };
      delete next[masterId];
      return next;
    });
  };

  const handleSaveInlineMaster = async (master: ProductMaster) => {
    const draft = inlineDrafts[master.id];
    const isUnlocked = Boolean(unlockedMasters[master.id]);
    if (!draft || Object.keys(draft).length === 0) {
      if (isUnlocked) {
        handleCancelUnlockMaster(master.id);
        showFeedback('success', '已重新锁定该产品字段');
      } else {
        showFeedback('warning', '请先在空白字段中填写参数后再点击保存');
      }
      return;
    }

    const patch: Partial<ProductSpecs> & {
      colorPrices?: Partial<Record<ProductColorKey, ColorPriceSpec>>;
    } = {};
    let changed = false;

    const applyText = (
      key: 'productName' | 'invoiceProductName' | 'invoiceUnit' | 'material' | 'packagingNote'
    ) => {
      if (draft[key] === undefined) return;
      const val = draft[key]!.trim();
      const current = (master[key] || '').trim();
      if (val !== current) {
        patch[key] = val;
        changed = true;
      }
    };

    const applyNum = (
      key:
        | 'packQty'
        | 'netWeightPerBox'
        | 'grossWeightPerBox'
        | 'outerLengthCm'
        | 'outerWidthCm'
        | 'outerHeightCm'
        | 'innerLengthMm'
        | 'innerWidthMm'
        | 'innerHeightMm'
    ) => {
      if (draft[key] === undefined) return;
      const parsed = strToOptNum(draft[key]!);
      if (parsed !== master[key]) {
        patch[key] = parsed;
        changed = true;
      }
    };

    applyText('productName');
    applyText('invoiceProductName');
    applyText('invoiceUnit');
    applyText('material');
    applyText('packagingNote');

    applyNum('packQty');
    applyNum('netWeightPerBox');
    applyNum('grossWeightPerBox');
    applyNum('outerLengthCm');
    applyNum('outerWidthCm');
    applyNum('outerHeightCm');
    applyNum('innerLengthMm');
    applyNum('innerWidthMm');
    applyNum('innerHeightMm');

    // Merge per-color & per-supplier pre-tax price & tax rate updates without overwriting other suppliers
    if (draft.colorPrices && Object.keys(draft.colorPrices).length > 0) {
      const nextColorPrices: Partial<Record<ProductColorKey, ColorPriceSpec>> = {
        ...(master.colorPrices || {}),
      };
      let colorChanged = false;
      for (const [ck, cDraft] of Object.entries(draft.colorPrices) as [
        ProductColorKey,
        InlineColorPriceDraft | undefined,
      ][]) {
        if (!cDraft) continue;
        if (cDraft.supplierPrices && Object.keys(cDraft.supplierPrices).length > 0) {
          let updatedSpec: ColorPriceSpec | undefined = master.colorPrices?.[ck];
          const removePriceKeyFromSpec = (
            spec: ColorPriceSpec | undefined,
            key: string,
            preservePackingLink: boolean
          ): { nextSpec: ColorPriceSpec | undefined; changed: boolean } => {
            if (!spec) return { nextSpec: undefined, changed: false };
            if (spec.supplierPrices && key in spec.supplierPrices) {
              const nextMap = { ...spec.supplierPrices };
              const prevEntry = nextMap[key];
              if (preservePackingLink && prevEntry?.linkedSource === 'packing_list') {
                if (!prevEntry.unitPriceExclTax && !prevEntry.invoiceUnitPrice) {
                  return { nextSpec: spec, changed: false };
                }
                nextMap[key] = {
                  ...prevEntry,
                  unitPriceExclTax: undefined,
                  invoiceUnitPrice: undefined,
                };
              } else {
                delete nextMap[key];
              }
              const entries = Object.values(nextMap).filter(Boolean);
              if (entries.length === 0) {
                return { nextSpec: undefined, changed: true };
              }
              const firstActive = entries.find(
                (e) => e && e.unitPriceExclTax !== undefined && e.unitPriceExclTax > 0
              );
              return {
                nextSpec: {
                  unitPriceExclTax: firstActive?.unitPriceExclTax,
                  taxRate: firstActive?.taxRate ?? spec.taxRate ?? DEFAULT_TAX_RATE,
                  invoiceUnitPrice: firstActive?.invoiceUnitPrice,
                  supplierPrices: nextMap,
                },
                changed: true,
              };
            }
            if (
              !spec.supplierPrices &&
              ((spec.unitPriceExclTax ?? 0) > 0 || (spec.invoiceUnitPrice ?? 0) > 0)
            ) {
              return { nextSpec: undefined, changed: true };
            }
            return { nextSpec: spec, changed: false };
          };

          // Track active supplier keys on this color so duplicate rows can NEVER overwrite an existing supplier's price
          const activeSupplierKeys = new Set<string>();
          // Pre-register existing saved suppliers that are NOT modified/removed in draft
          if (updatedSpec?.supplierPrices) {
            for (const [ek, ev] of Object.entries(updatedSpec.supplierPrices)) {
              if (!ev) continue;
              if (ek in cDraft.supplierPrices) continue;
              if (
                (ev.unitPriceExclTax !== undefined && ev.unitPriceExclTax > 0) ||
                (ev.invoiceUnitPrice !== undefined && ev.invoiceUnitPrice > 0) ||
                ev.linkedSource === 'packing_list'
              ) {
                activeSupplierKeys.add(ek);
              }
            }
          }

          // Process existing rows before new_* rows so existing supplier keys always claim priority
          const orderedDraftEntries = Object.entries(cDraft.supplierPrices).sort(([ka], [kb]) => {
            const aNew = ka.startsWith('new_') ? 1 : 0;
            const bNew = kb.startsWith('new_') ? 1 : 0;
            return aNew - bNew;
          });

          for (const [origKey, sDraft] of orderedDraftEntries) {
            if (sDraft.removed) {
              if (!origKey.startsWith('new_')) {
                const res = removePriceKeyFromSpec(updatedSpec, origKey, true);
                updatedSpec = res.nextSpec;
                if (res.changed) colorChanged = true;
              }
              continue;
            }
            const rawDraftSupName = (sDraft.supplierName || '').trim();
            const rawDraftSupId = (sDraft.supplierId || '').trim();
            const excl = strToOptNum(sDraft.unitPriceExclTax);
            // Ignore auto-added / blank new rows when no supplier selected or no positive price entered
            if (origKey.startsWith('new_') && ((!rawDraftSupId && !rawDraftSupName) || !excl || excl <= 0)) {
              continue;
            }
            if (!rawDraftSupId && !rawDraftSupName) {
              if (!origKey.startsWith('new_')) {
                const res = removePriceKeyFromSpec(updatedSpec, origKey, true);
                updatedSpec = res.nextSpec;
                if (res.changed) colorChanged = true;
              }
              continue;
            }
            const existingSavedEntry =
              !origKey.startsWith('new_') ? updatedSpec?.supplierPrices?.[origKey] : undefined;
            // Clearing a saved pre-tax price (empty or <= 0) deletes the price and leaves it blank
            if (!origKey.startsWith('new_') && (!excl || excl <= 0)) {
              const res = removePriceKeyFromSpec(updatedSpec, origKey, true);
              updatedSpec = res.nextSpec;
              if (res.changed) colorChanged = true;
              continue;
            }
            const supName = rawDraftSupName || master.supplierName || '默认';
            const matchedSup = matchSupplierRecord(data.suppliers, {
              supplierId: rawDraftSupId || undefined,
              supplierName: supName,
            });
            const resolvedSupId = matchedSup?.id || (rawDraftSupId || undefined);
            const resolvedSupName = matchedSup?.name || supName;
            const nextKey = makeSupplierPriceKey(resolvedSupId, resolvedSupName);

            // Prevent duplicate supplier on the same color row from silently overwriting existing price!
            if (activeSupplierKeys.has(nextKey)) {
              const supLabel = matchedSup?.code
                ? `${matchedSup.code} · ${matchedSup.name}`
                : resolvedSupName;
              showFeedback(
                'warning',
                `「${supLabel}」在「${getColorMeta(ck).label}」下已存在报价，请直接修改已有行，不能重复添加覆盖。`
              );
              return;
            }
            activeSupplierKeys.add(nextKey);

            // If user switched supplier on an existing row while editing, drop the old key first
            if (
              !origKey.startsWith('new_') &&
              origKey !== nextKey &&
              updatedSpec?.supplierPrices &&
              origKey in updatedSpec.supplierPrices
            ) {
              const nextMap = { ...updatedSpec.supplierPrices };
              delete nextMap[origKey];
              updatedSpec = {
                ...updatedSpec,
                supplierPrices: Object.keys(nextMap).length > 0 ? nextMap : undefined,
              };
            }
            const supTaxRate = getSupplierTaxRate(data.suppliers, {
              supplierId: resolvedSupId,
              supplierName: resolvedSupName,
            });
            const prevSpecSnapshot = JSON.stringify(updatedSpec?.supplierPrices?.[origKey] ?? null);
            updatedSpec = upsertColorSupplierPrice(
              updatedSpec,
              {
                supplierId: resolvedSupId,
                supplierName: resolvedSupName,
                unitPriceExclTax: excl,
                taxRate: supTaxRate,
                linkedSource: existingSavedEntry?.linkedSource || 'manual',
              },
              {
                supplierId: master.supplierId,
                supplierName: master.supplierName,
              }
            );
            const nextSpecSnapshot = JSON.stringify(updatedSpec?.supplierPrices?.[nextKey] ?? null);
            if (prevSpecSnapshot !== nextSpecSnapshot || (!origKey.startsWith('new_') && origKey !== nextKey)) {
              colorChanged = true;
            }
          }
          if (updatedSpec && (updatedSpec.supplierPrices || updatedSpec.unitPriceExclTax)) {
            nextColorPrices[ck] = updatedSpec;
          } else {
            delete nextColorPrices[ck];
          }
          continue;
        }
        const existing = master.colorPrices?.[ck];
        const excl =
          cDraft.unitPriceExclTax !== undefined
            ? strToOptNum(cDraft.unitPriceExclTax)
            : existing?.unitPriceExclTax;
        const rate =
          cDraft.taxRate !== undefined && cDraft.taxRate.trim() !== ''
            ? normalizeTaxRate(Number(cDraft.taxRate))
            : normalizeTaxRate(existing?.taxRate ?? master.taxRate ?? DEFAULT_TAX_RATE);
        const incl =
          excl && excl > 0 ? computeTaxIncludedPrice(excl, rate) : undefined;

        if (
          excl !== existing?.unitPriceExclTax ||
          rate !== existing?.taxRate ||
          incl !== existing?.invoiceUnitPrice
        ) {
          if (excl && excl > 0) {
            nextColorPrices[ck] = upsertColorSupplierPrice(
              existing,
              {
                supplierId: master.supplierId,
                supplierName: master.supplierName || '默认',
                unitPriceExclTax: excl,
                taxRate: rate,
                invoiceUnitPrice: incl,
              },
              {
                supplierId: master.supplierId,
                supplierName: master.supplierName,
              }
            );
          } else {
            delete nextColorPrices[ck];
          }
          colorChanged = true;
        }
      }
      if (colorChanged) {
        patch.colorPrices = nextColorPrices;
        // NEVER copy a single color's price to master.unitPriceExclTax/invoiceUnitPrice — clear stale legacy master prices instead
        if (master.unitPriceExclTax !== undefined || master.invoiceUnitPrice !== undefined) {
          patch.unitPriceExclTax = undefined;
          patch.invoiceUnitPrice = undefined;
        }
        changed = true;
      }
    }

    if (!changed) {
      handleCancelUnlockMaster(master.id);
      showFeedback('warning', '字段内容未发生变化，已保持当前保存状态');
      return;
    }

    setSavingMasterId(master.id);
    try {
      const res = await updateProductMasterInline(master.id, patch);
      if (res.ok) {
        handleCancelUnlockMaster(master.id);
      }
      showFeedback(res.ok ? 'success' : 'error', res.message);
    } finally {
      setSavingMasterId(null);
    }
  };

  const triggerUploadMasterImage = (masterId: string) => {
    if (!canEdit) return;
    setImageUploadTargetId(masterId);
    window.setTimeout(() => {
      imageInputRef.current?.click();
    }, 0);
  };

  const handleMasterImageSelected = async (files: FileList | null) => {
    const targetId = imageUploadTargetId;
    if (!files || files.length === 0 || !targetId) return;
    const file = files[0];
    if (!file.type.startsWith('image/')) {
      showFeedback('error', '请选择 PNG / JPG / WebP 格式的产品图片');
      return;
    }
    try {
      const { dataUrl, buffer, mimeType } = await compressProductImageFile(file);
      const imageFileId = makeSafeId('pimg');
      await saveBinaryFile(imageFileId, file.name, buffer, mimeType);
      const res = await updateProductMasterImage(targetId, dataUrl, imageFileId);
      showFeedback(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      showFeedback(
        'error',
        `产品图片保存失败：${err instanceof Error ? err.message : '请重试'}`
      );
    } finally {
      setImageUploadTargetId(null);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  const handleAutoGroupByCoding = async () => {
    const res = await autoGroupProductMastersByCoding();
    showFeedback(res.reduced > 0 ? 'success' : 'warning', res.message);
  };

  const updateEditorDraft = (updater: (prev: ProductEditorDraft) => ProductEditorDraft) => {
    setEditorDraft((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      saveDraft(PRODUCT_EDITOR_DRAFT_KEY, next);
      return next;
    });
  };

  const openCreateEditor = () => {
    const cached = loadDraft<ProductEditorDraft | null>(PRODUCT_EDITOR_DRAFT_KEY, null);
    if (
      cached &&
      !cached.masterId &&
      (cached.masterCode ||
        cached.baseModel ||
        cached.specs.productName ||
        cached.specs.invoiceProductName ||
        cached.skus.some((s) => s.modelCode))
    ) {
      setEditorDraft({
        ...cached,
        baseModel: cached.baseModel || cached.masterCode || '',
        specs: { ...EMPTY_PRODUCT_SPECS, ...cached.specs },
      });
      setHasSavedDraftNotice(true);
    } else {
      const fresh: ProductEditorDraft = {
        masterCode: '',
        baseModel: '',
        supplierId: data.suppliers[0]?.id || '',
        specs: { ...EMPTY_PRODUCT_SPECS },
        note: '',
        skus: [{ projectCode: projectOptions[0] || 'AQ', modelCode: '' }],
      };
      setEditorDraft(fresh);
      setHasSavedDraftNotice(false);
    }
    setEditorOpen(true);
  };

  // Full edit-master modal intentionally removed per requirement: all edits happen inline on product cards.

  const handleSaveEditor = async () => {
    if (!editorDraft) return;
    const cleanedSkus = editorDraft.skus
      .map((s) => ({
        id: s.id,
        projectCode: (s.projectCode || '默认').trim().toUpperCase(),
        modelCode: s.modelCode.trim(),
      }))
      .filter((s) => s.modelCode);
    if (cleanedSkus.length === 0) {
      showFeedback('error', '请至少填写一个项目的产品型号');
      return;
    }
    const sup = data.suppliers.find((s) => s.id === editorDraft.supplierId);
    const derivedBase =
      editorDraft.baseModel.trim().toUpperCase() ||
      parseSkuCoding(cleanedSkus[0].modelCode, cleanedSkus[0].projectCode).baseModel ||
      cleanedSkus[0].modelCode;
    const res = await saveProductMasterAndSkus({
      masterId: editorDraft.masterId,
      masterCode: editorDraft.masterCode.trim() || derivedBase,
      baseModel: derivedBase,
      specs: editorDraft.specs,
      supplierId: sup?.id,
      supplierName: sup?.name,
      note: editorDraft.note.trim(),
      skus: cleanedSkus,
    });
    if (res.ok) {
      clearDraft(PRODUCT_EDITOR_DRAFT_KEY);
      setEditorOpen(false);
      setEditorDraft(null);
      setHasSavedDraftNotice(false);
    }
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  const toggleSelectMaster = (masterId: string) => {
    setSelectedMasterIds((prev) =>
      prev.includes(masterId) ? prev.filter((id) => id !== masterId) : [...prev, masterId]
    );
  };

  const initMergeModalWithMasters = (masterIds: string[]) => {
    const uniqueIds = Array.from(new Set(masterIds)).filter((id) =>
      data.productMasters.some((m) => m.id === id)
    );
    if (uniqueIds.length === 0) return;
    // Prefer the master with richest specs or shortest baseModel as default target
    const scored = uniqueIds.map((id) => {
      const m = data.productMasters.find((x) => x.id === id)!;
      const skus = data.productSkus.filter((s) => s.masterId === id);
      const comp = computeProductCompleteness(m).filled;
      const base = resolveMasterBaseModel(m, skus);
      return { id, comp, base };
    });
    scored.sort((a, b) => b.comp - a.comp || a.base.length - b.base.length);
    const defaultTarget = scored[0];
    const initialColors: Record<string, ProductColorKey> = {};
    for (const s of data.productSkus) {
      if (!uniqueIds.includes(s.masterId)) continue;
      const parsed = parseSkuCoding(s.modelCode, s.projectCode);
      initialColors[s.id] = s.manualColorKey || s.colorKey || parsed.colorKey;
    }
    setMergeMasterIds(uniqueIds);
    setMergeTargetMasterId(defaultTarget.id);
    setMergeBaseModelInput(defaultTarget.base);
    setMergeSkuColors(initialColors);
    setMergeSearchText('');
    setConfirmMergeOpen(true);
  };

  const openMergeSelected = () => {
    if (selectedMasterIds.length < 2) return;
    initMergeModalWithMasters(selectedMasterIds);
  };

  const handleConfirmMerge = async () => {
    if (!mergeTargetMasterId || mergeMasterIds.length < 2) return;
    const skuIds = data.productSkus
      .filter((s) => mergeMasterIds.includes(s.masterId))
      .map((s) => s.id);
    const res = await linkProductSkusToMaster(mergeTargetMasterId, skuIds, {
      customBaseModel: mergeBaseModelInput.trim() || undefined,
      skuColorOverrides: mergeSkuColors,
    });
    setConfirmMergeOpen(false);
    setMergeMasterIds([]);
    setSelectedMasterIds([]);
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  const handleUploadOldPackingFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      let totalItems = 0;
      let totalConflicts = 0;
      let totalMismatches = 0;
      let archivedPackingLists = 0;
      const failedFiles: string[] = [];

      for (const file of Array.from(files)) {
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, {
          type: 'array',
          cellDates: true,
          cellNF: true,
          sheetRows: 0,
        });

        let fileExtracted: PendingProductReviewItem[] = [];
        let firstDetectedMatrix: unknown[][] | null = null;
        const detectedQuotes: QuotePriceParseResult[] = [];
        const fileIsQuote = isLikelyQuoteFileName(file.name);
        let sawQuoteSheet = fileIsQuote;

        for (const sheetName of wb.SheetNames) {
          const sheet = wb.Sheets[sheetName];
          if (!sheet) continue;
          const matrix = sheetToMatrixWithIsoDates(sheet);

          // Fast route: quote-only supplier cost/price sheet (never archive to any library)
          if (fileIsQuote || isQuotePriceSheet(matrix, file.name)) {
            sawQuoteSheet = true;
            const qRes = parseQuotePriceMatrix(
              matrix,
              wb.SheetNames.length > 1 ? `${file.name} [${sheetName}]` : file.name,
              data.suppliers,
              DEFAULT_TAX_RATE
            );
            if (qRes.detected && qRes.rows.length > 0) {
              detectedQuotes.push(qRes);
            }
            continue;
          }

          const parsed = parsePackingListMatrixToReviewItems(
            matrix,
            wb.SheetNames.length > 1 ? `${file.name} [${sheetName}]` : file.name,
            data.productMasters,
            data.productSkus,
            data.suppliers
          );
          if (parsed.detected && parsed.items.length > 0) {
            if (!firstDetectedMatrix) {
              firstDetectedMatrix = matrix;
            }
            fileExtracted = [...fileExtracted, ...parsed.items];
          }
        }

        if (detectedQuotes.length > 0) {
          const firstQuote = detectedQuotes[0];
          const mergedQuote: QuotePriceParseResult = {
            ...firstQuote,
            rows: detectedQuotes.flatMap((q) => q.rows),
            skippedRowCount: detectedQuotes.reduce((s, q) => s + q.skippedRowCount, 0),
          };
          const rawDetectedSup = (mergedQuote.supplierName || '').trim();
          const hasRealDetectedSup = rawDetectedSup !== '' && rawDetectedSup !== '未指定';
          const detectedSup = hasRealDetectedSup
            ? matchSupplierRecord(data.suppliers, { supplierName: rawDetectedSup })
            : undefined;
          setQuotePreview({
            parsed: mergedQuote,
            supplierInput: hasRealDetectedSup ? detectedSup?.name || rawDetectedSup : '',
            taxRate: String(DEFAULT_TAX_RATE),
            submitting: false,
          });
          return;
        }

        // Quote files must NEVER fall through to packing list review or 装箱单库 archiving
        if (sawQuoteSheet) {
          failedFiles.push(`${file.name}（识别为报价单，未读到有效未税价，未归档至任何库）`);
          continue;
        }

        if (fileExtracted.length === 0) {
          failedFiles.push(file.name);
          continue;
        }

        totalItems += fileExtracted.length;
        totalConflicts += fileExtracted.filter((i) => i.hasMultiDimensionConflict).length;
        totalMismatches += fileExtracted.filter((i) => i.hasCatalogMismatch).length;

        await submitPendingProductBatch({
          fileName: file.name,
          items: fileExtracted,
        });

        // Also archive genuine old packing lists into PackingListArchive (never quote sheets)
        if (
          firstDetectedMatrix &&
          !isLikelyQuoteFileName(file.name) &&
          !isQuotePriceSheet(firstDetectedMatrix, file.name)
        ) {
          const summary = extractPackingListArchiveSummaryFromMatrix(
            firstDetectedMatrix,
            file.name,
            data.suppliers
          );
          if (summary) {
            const fileId = makeSafeId('pkg_old_file');
            await saveBinaryFile(
              fileId,
              file.name,
              buffer,
              file.type ||
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            );
            await savePackingListArchive({
              ...summary,
              fileId,
              fileSize: buffer.byteLength,
              source: 'imported_old',
            });
            archivedPackingLists += 1;
          }
        }
      }

      if (totalItems > 0) {
        setActiveTab('review');
        const notes: string[] = [`已导入 ${totalItems} 个型号至产品库预审表`];
        if (archivedPackingLists > 0) {
          notes.push(`已同步归档 ${archivedPackingLists} 份原始旧装箱单至「装箱单库」`);
        }
        if (totalConflicts > 0) notes.push(`高亮 ${totalConflicts} 项同型号多尺寸冲突`);
        if (totalMismatches > 0) notes.push(`高亮 ${totalMismatches} 项与现有产品库差异`);
        if (failedFiles.length > 0) notes.push(`${failedFiles.length} 份文件未识别到箱单表头`);
        showFeedback(totalConflicts > 0 || totalMismatches > 0 ? 'warning' : 'success', notes.join('；'));
      } else {
        showFeedback(
          'error',
          `未能识别到箱单或产品明细表头（需包含 SKU型号/型号 及 品名/箱容/尺寸/重量 等列）：${failedFiles.join('、')}`
        );
      }
    } catch (err) {
      showFeedback('error', `解析箱单失败：${err instanceof Error ? err.message : '请检查文件格式'}`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmQuoteImport = async () => {
    if (!quotePreview) return;
    const typedSup = quotePreview.supplierInput.trim();
    const matchedSup = typedSup
      ? matchSupplierRecord(data.suppliers, { supplierName: typedSup })
      : undefined;
    const overrideSupName = matchedSup?.name || typedSup;
    const overrideSupId = matchedSup?.id;
    const allRowsHaveSupplier = quotePreview.parsed.rows.every((row) => {
      const n = (row.supplierName || '').trim();
      return n !== '' && n !== '未指定';
    });
    if (!overrideSupName && !allRowsHaveSupplier) {
      showFeedback('error', '请先填写或选择供应商，再确认导入报价');
      return;
    }

    setQuotePreview((prev) => (prev ? { ...prev, submitting: true } : null));
    try {
      const rate = normalizeTaxRate(
        quotePreview.taxRate.trim() !== '' ? Number(quotePreview.taxRate) : DEFAULT_TAX_RATE
      );
      const flatRows = quotePreview.parsed.rows.flatMap((row) => {
        const primaryCanonical = row.modelCodes.find(
          (m) => (m.codingSystem === 'ACA' || m.codingSystem === 'AQ') && m.baseModel
        );
        return row.modelCodes.map((ref) => ({
          supplierId: overrideSupName ? overrideSupId : row.supplierId,
          supplierName: overrideSupName || row.supplierName,
          modelCode: ref.modelCode,
          projectCode: ref.projectHint,
          sharedBaseModel: primaryCanonical?.baseModel,
          unitPriceExclTax: row.unitPriceExclTax,
          taxRate: rate,
        }));
      });
      const res = await applyQuotePricesBatch(flatRows);
      showFeedback(res.ok ? 'success' : 'error', res.message);
      setQuotePreview(null);
      setActiveTab('catalog');
    } finally {
      setQuotePreview((prev) => (prev ? { ...prev, submitting: false } : null));
    }
  };

  const handleLoadSampleOldPackingList = async () => {
    const fileName = '创想-AQ旧箱单样例_20261215.xlsx';
    const matrix = buildSampleOldPackingListMatrix();
    const parsed = parsePackingListMatrixToReviewItems(
      matrix,
      fileName,
      data.productMasters,
      data.productSkus,
      data.suppliers
    );
    const res = await submitPendingProductBatch({
      fileName,
      items: parsed.items,
    });

    // Also archive sample old packing list Excel binary into PackingListArchive
    const summary = extractPackingListArchiveSummaryFromMatrix(matrix, fileName, data.suppliers);
    if (summary) {
      const buffer = buildWorkbookArrayBufferFromMatrix(matrix, 'AQ装箱单');
      const fileId = makeSafeId('pkg_old_file');
      await saveBinaryFile(
        fileId,
        fileName,
        buffer,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      await savePackingListArchive({
        ...summary,
        fileId,
        fileSize: buffer.byteLength,
        source: 'imported_old',
      });
    }

    setActiveTab('review');
    showFeedback(
      parsed.conflictCount > 0 || parsed.mismatchCount > 0 ? 'warning' : 'success',
      `${res.message}，并已同步归档至「装箱单库（旧箱单导入）」（识别 ${parsed.conflictCount} 项多尺寸冲突，${parsed.mismatchCount} 项与产品库差异）`
    );
  };

  const handleSelectVariant = (
    batchId: string,
    item: PendingProductReviewItem,
    variant: ProductDimensionVariant
  ) => {
    const nextSpecs: ProductSpecs = {
      ...item.specs,
      packQty: variant.packQty ?? item.specs.packQty,
      netWeightPerBox: variant.netWeightPerBox ?? item.specs.netWeightPerBox,
      grossWeightPerBox: variant.grossWeightPerBox ?? item.specs.grossWeightPerBox,
      outerLengthCm: variant.outerLengthCm ?? item.specs.outerLengthCm,
      outerWidthCm: variant.outerWidthCm ?? item.specs.outerWidthCm,
      outerHeightCm: variant.outerHeightCm ?? item.specs.outerHeightCm,
      innerLengthMm: variant.innerLengthMm ?? item.specs.innerLengthMm,
      innerWidthMm: variant.innerWidthMm ?? item.specs.innerWidthMm,
      innerHeightMm: variant.innerHeightMm ?? item.specs.innerHeightMm,
      packagingNote: variant.packagingNote || item.specs.packagingNote,
    };
    const { master: existingMaster } = lookupProductMasterForSku(
      item.modelCode,
      item.projectCode,
      data.productSkus,
      data.productMasters
    );
    const catalogDiffs = existingMaster ? diffProductSpecs(existingMaster, nextSpecs) : [];
    updatePendingProductItem(batchId, item.id, {
      selectedVariantId: variant.id,
      specs: nextSpecs,
      catalogDiffs,
      hasCatalogMismatch: catalogDiffs.length > 0,
    });
  };

  const handleInlineEditReviewSpec = (
    batchId: string,
    item: PendingProductReviewItem,
    patch: Partial<ProductSpecs>
  ) => {
    const nextSpecs: ProductSpecs = { ...EMPTY_PRODUCT_SPECS, ...item.specs, ...patch };
    const { master: existingMaster } = lookupProductMasterForSku(
      item.modelCode,
      item.projectCode,
      data.productSkus,
      data.productMasters
    );
    const catalogDiffs = existingMaster ? diffProductSpecs(existingMaster, nextSpecs) : [];
    const touchesVariantField =
      'packQty' in patch ||
      'netWeightPerBox' in patch ||
      'grossWeightPerBox' in patch ||
      'outerLengthCm' in patch ||
      'outerWidthCm' in patch ||
      'outerHeightCm' in patch ||
      'innerLengthMm' in patch ||
      'innerWidthMm' in patch ||
      'innerHeightMm' in patch ||
      'packagingNote' in patch;
    updatePendingProductItem(batchId, item.id, {
      specs: nextSpecs,
      ...(touchesVariantField ? { selectedVariantId: undefined } : {}),
      catalogDiffs,
      hasCatalogMismatch: catalogDiffs.length > 0,
    });
  };

  const openExportCatalogReview = () => {
    const rows = masterRows.flatMap(({ master, skus, baseModel, linkedSuppliers }) => {
      const targetSkus =
        skus.length > 0
          ? skus
          : [{ projectCode: '默认', modelCode: master.masterCode } as ProductSkuEntry];
      const supplierCodesLabel = linkedSuppliers.map((ls) => ls.displayLabel).join(' / ');
      return targetSkus.map((sku) => {
        const parsed = parseSkuCoding(sku.modelCode, sku.projectCode);
        const pricing = resolveSkuPricing(master, sku.modelCode, sku.projectCode);
        return {
          原始型号: baseModel,
          颜色表面处理: sku.colorLabel || parsed.colorLabel,
          编码体系: parsed.codingSystem,
          项目: sku.projectCode,
          SKU型号: sku.modelCode,
          材质: master.material || '304',
          产品名称: master.productName || '',
          开票品名: master.invoiceProductName || '',
          开票单位: master.invoiceUnit || '套',
          未税单价RMB: pricing.unitPriceExclTax ?? '',
          箱容_套每箱: master.packQty ?? '',
          净重_KG每箱: master.netWeightPerBox ?? '',
          毛重_KG每箱: master.grossWeightPerBox ?? '',
          外箱长CM: master.outerLengthCm ?? '',
          外箱宽CM: master.outerWidthCm ?? '',
          外箱高CM: master.outerHeightCm ?? '',
          内盒长CM: master.innerLengthMm ?? '',
          内盒宽CM: master.innerWidthMm ?? '',
          内盒高CM: master.innerHeightMm ?? '',
          包装颜色备注: master.packagingNote || '',
          关联供应商编码: supplierCodesLabel,
        };
      });
    });

    const today = new Date().toISOString().slice(0, 10);
    const fileName = `产品库主数据_${today}.xlsx`;

    setExportReview({
      title: '导出产品库主数据前审核',
      exportType: '产品库主数据（含 7 色编码归组与箱规开票）',
      fileName,
      supplierScope:
        filterSupplier === 'ALL'
          ? '全部供应商'
          : data.suppliers.find((s) => s.id === filterSupplier)?.name || '已选供应商',
      isMultiSupplier: filterSupplier === 'ALL' && data.suppliers.length > 1,
      projectScope: filterProject === 'ALL' ? '全部项目' : filterProject,
      stats: [
        { label: '产品主档数', value: masterRows.length, tone: 'blue' },
        { label: '导出型号行数', value: rows.length, tone: 'indigo' },
        { label: '跨项目同款组', value: stats.sharedCount, tone: 'emerald' },
        { label: '待补全参数', value: stats.incompleteCount, tone: stats.incompleteCount > 0 ? 'amber' : 'default' },
      ],
      highlights: [
        '包含原始型号、7 色编码体系归组（MAC/NZ/MHW、AQ/TSI、NOR）、产品名称、独立开票品名与单价、箱容及内外箱尺寸。',
        '可直接作为总箱单信息表二次维护并重新导入产品库预审表。',
      ],
      confirmLabel: '确认并导出产品库 Excel',
      onConfirm: () => {
        exportRowsToExcel({
          fileName,
          sheetName: '产品库',
          rows,
        });
        showFeedback('success', `已导出产品库 Excel（共 ${rows.length} 行项目型号）`);
      },
    });
  };

  const filteredBatches = useMemo(() => {
    return data.pendingProductBatches.map((batch) => {
      const items = batch.items.filter((item) => {
        if (reviewFilterMode === 'CONFLICT') return item.hasMultiDimensionConflict;
        if (reviewFilterMode === 'MISMATCH') return item.hasCatalogMismatch;
        return true;
      });
      return { batch, items };
    });
  }, [data.pendingProductBatches, reviewFilterMode]);

  const previewMaster = useMemo(
    () =>
      previewImageMasterId
        ? data.productMasters.find((m) => m.id === previewImageMasterId) || null
        : null,
    [data.productMasters, previewImageMasterId]
  );

  return (
    <div className="space-y-2.5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        multiple
        className="hidden"
        onChange={(e) => handleUploadOldPackingFiles(e.target.files)}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => handleMasterImageSelected(e.target.files)}
      />

      {/* 顶部冻结超紧凑操作栏（固定不随滚动消失，最大化下方产品展示区） */}
      <div
        data-testid="product-sticky-toolbar"
        className="sticky top-12 md:top-0 z-30 bg-white/95 backdrop-blur-xs rounded-xl border border-slate-200 shadow-xs"
      >
        {/* 第 1 行：标题 + Tab 切换 + 精简统计 + 核心操作按钮 */}
        <div className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="inline-flex items-center gap-1.5 shrink-0">
              <Boxes className="w-4 h-4 text-blue-700" />
              <h2 className="text-sm font-extrabold text-slate-900 whitespace-nowrap">产品库</h2>
            </div>

            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('catalog')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  activeTab === 'catalog'
                    ? 'bg-white text-blue-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                正式库
                <span className="px-1 rounded bg-blue-100 text-blue-800 text-[11px] font-mono">
                  {stats.skuCount}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('review')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  activeTab === 'review'
                    ? 'bg-white text-amber-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
                预审表
                {pendingProductCount > 0 && (
                  <span className="px-1 rounded bg-amber-500 text-white text-[11px] font-mono">
                    {pendingProductCount}
                  </span>
                )}
              </button>
            </div>

            <div className="hidden xl:flex items-center gap-2 text-[11px] text-slate-500 tabular-nums">
              <span>
                <strong className="text-slate-800">{stats.masterCount}</strong> 款
              </span>
              <span className="text-slate-300">|</span>
              <span>
                同款多色 <strong className="text-blue-700">{stats.sharedCount}</strong>
              </span>
              <span className="text-slate-300">|</span>
              <span>
                已齐 <strong className="text-emerald-700">{stats.completeCount}</strong> / 待补{' '}
                <strong className="text-amber-700">{stats.incompleteCount}</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {canEdit && data.productMasters.length > 1 && (
              <button
                type="button"
                onClick={handleAutoGroupByCoding}
                className="h-7 px-2.5 rounded-lg border border-violet-300 bg-violet-50 hover:bg-violet-100 text-violet-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                title="自动将 AC6313 / AC6313B / CH6501.8.TR 等同款不同色型号按原始型号归入同一产品卡片"
              >
                <Wand2 className="w-3.5 h-3.5" />
                自动归组同款
              </button>
            )}
            {canUpload && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="h-7 px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-2xs whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                {uploading ? '解析中...' : '导入箱单 / 报价单'}
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={openCreateEditor}
                className="h-7 px-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                新增
              </button>
            )}
            {canDownload && (
              <button
                type="button"
                disabled={masterRows.length === 0}
                onClick={openExportCatalogReview}
                className="h-7 px-2.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                导出
              </button>
            )}
          </div>
        </div>

        {/* 第 2 行：紧凑筛选 + 全选（仅正式库展示，冻结随动） */}
        {activeTab === 'catalog' && (
          <div className="px-3 py-1.5 bg-slate-50/80 rounded-b-xl flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {canEdit && masterRows.length > 0 && (
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer select-none pr-1.5 border-r border-slate-200">
                  <input
                    ref={selectAllCheckboxRef}
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    aria-label="全选当前产品列表"
                    className="w-3.5 h-3.5 accent-violet-600 cursor-pointer rounded"
                  />
                  <span>全选({masterRows.length})</span>
                </label>
              )}

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="搜型号 / 品名 / 颜色..."
                  className="h-7 pl-7 pr-2.5 w-48 sm:w-56 rounded-md border border-slate-300 bg-white text-xs"
                />
              </div>

              <select
                value={filterProject}
                onChange={(e) => setFilterProject(e.target.value)}
                className="h-7 px-2 rounded-md border border-slate-300 bg-white text-xs font-medium"
              >
                <option value="ALL">全部项目</option>
                {projectOptions.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>

              <select
                value={filterSupplier}
                onChange={(e) => setFilterSupplier(e.target.value)}
                className="h-7 px-2 rounded-md border border-slate-300 bg-white text-xs font-medium"
              >
                <option value="ALL">全部供应商</option>
                {data.suppliers.map((sup) => (
                  <option key={sup.id} value={sup.id}>
                    {sup.code ? `${sup.code} · ${sup.name}` : sup.name}
                  </option>
                ))}
              </select>

              <select
                value={filterCompleteness}
                onChange={(e) =>
                  setFilterCompleteness(e.target.value as 'ALL' | 'COMPLETE' | 'INCOMPLETE')
                }
                className="h-7 px-2 rounded-md border border-slate-300 bg-white text-xs font-medium"
              >
                <option value="ALL">全部完整度</option>
                <option value="COMPLETE">已齐全</option>
                <option value="INCOMPLETE">待补全</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              {canEdit && selectedMasterIds.length >= 2 ? (
                <button
                  type="button"
                  data-testid="merge-selected-btn"
                  onClick={openMergeSelected}
                  className="h-7 px-2.5 rounded-md bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  手工合并同款（已选 {selectedMasterIds.length}）
                </button>
              ) : (
                <div className="hidden lg:flex flex-wrap items-center gap-1 text-[10px] text-slate-600">
                  {PRODUCT_COLOR_CATALOG.filter((c) => c.key !== 'other').map((c) => (
                    <span
                      key={c.key}
                      title={`${c.label}${c.aqPrefix ? `（${c.aqPrefix}XXXX.TR）` : ''}`}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${c.cardBg} ${c.cardBorder} text-slate-700 whitespace-nowrap`}
                    >
                      <span className={`w-2 h-2 rounded-full ${c.swatchStyle}`} />
                      {c.key === 'mocha' ? '巧克力色' : c.shortLabel}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* TAB 1: 正式产品库 */}
      {activeTab === 'catalog' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          {masterRows.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <Boxes className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-base font-bold text-slate-700">暂无符合条件的产品记录</div>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                导入或审批采购订单后系统会自动生成各项目的产品型号；您也可以直接导入旧箱单/总价表，通过预审表快速补全箱规与分色未税单价。
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {canUpload && (
                  <button
                    type="button"
                    onClick={handleLoadSampleOldPackingList}
                    className="h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    导入旧箱单样例试算
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={openCreateEditor}
                    className="h-9 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold cursor-pointer"
                  >
                    手动新增产品
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 tabular-nums">
              {masterRows.map(({ master, skus, completeness, baseModel, colorMatrix, linkedSuppliers }) => {
                const checked = selectedMasterIds.includes(master.id);
                const draft = inlineDrafts[master.id] || {};
                const isUnlocked = Boolean(unlockedMasters[master.id]);
                const hasPendingDraft = Object.keys(draft).length > 0;
                const isSavingThis = savingMasterId === master.id;
                // Precompute displayed base supplier rows (saved quotes + live order suppliers) for every color row
                const colorRowBaseSuppliers = colorMatrix.map((row) => {
                  const savedSupRows = listColorSupplierPrices(master, row.colorKey);
                  const allColorSkus = [...row.ACA, ...row.AQ, ...row.NOR, ...row.OTHER];
                  const orderSupsForColor = collectOrderSuppliersForSkus(
                    data.orderItems,
                    allColorSkus,
                    data.suppliers
                  );
                  const existingRows: Array<{
                    key: string;
                    supplierId?: string;
                    supplierName: string;
                    unitPriceExclTax?: number;
                    taxRate: number;
                    hasSavedPrice: boolean;
                  }> = savedSupRows.map((sr) => ({
                    key: sr.key,
                    supplierId: sr.supplierId,
                    supplierName: sr.supplierName,
                    unitPriceExclTax: sr.unitPriceExclTax,
                    taxRate: getSupplierTaxRate(data.suppliers, {
                      supplierId: sr.supplierId,
                      supplierName: sr.supplierName,
                    }),
                    hasSavedPrice: Boolean(sr.unitPriceExclTax && sr.unitPriceExclTax > 0),
                  }));
                  // Automatically include every supplier that actually ordered this color's SKUs so user fills price directly
                  for (const os of orderSupsForColor) {
                    const osKey = makeSupplierPriceKey(os.supplierId, os.supplierName);
                    const alreadyIn = existingRows.some(
                      (r) =>
                        (os.supplierId && r.supplierId === os.supplierId) ||
                        makeSupplierPriceKey(r.supplierId, r.supplierName) === osKey
                    );
                    if (!alreadyIn) {
                      existingRows.push({
                        key: osKey,
                        supplierId: os.supplierId,
                        supplierName: os.supplierName,
                        unitPriceExclTax: undefined,
                        taxRate: getSupplierTaxRate(data.suppliers, {
                          supplierId: os.supplierId,
                          supplierName: os.supplierName,
                        }),
                        hasSavedPrice: false,
                      });
                    }
                  }
                  if (existingRows.length === 0 && linkedSuppliers.length === 1) {
                    const onlySup = linkedSuppliers[0];
                    const fallbackKey = makeSupplierPriceKey(
                      onlySup.supplierId,
                      onlySup.supplierName
                    );
                    existingRows.push({
                      key: fallbackKey,
                      supplierId: onlySup.supplierId,
                      supplierName: onlySup.supplierName || '',
                      unitPriceExclTax: undefined,
                      taxRate: getSupplierTaxRate(data.suppliers, {
                        supplierId: onlySup.supplierId,
                        supplierName: onlySup.supplierName,
                      }),
                      hasSavedPrice: false,
                    });
                  }
                  return { colorKey: row.colorKey, existingRows };
                });

                // Blank -> editable directly; populated -> locked unless unlocked
                const isTextEditable = (saved?: string) =>
                  canEdit && (!(saved || '').trim() || isUnlocked);
                const isNumEditable = (saved?: number) =>
                  canEdit && (!(saved !== undefined && Number.isFinite(saved) && saved > 0) || isUnlocked);

                const hasOuterDims = Boolean(
                  master.outerLengthCm && master.outerWidthCm && master.outerHeightCm
                );
                const hasInnerDims = Boolean(
                  master.innerLengthMm && master.innerWidthMm && master.innerHeightMm
                );
                const isOuterEditable = canEdit && (!hasOuterDims || isUnlocked);
                const isInnerEditable = canEdit && (!hasInnerDims || isUnlocked);

                const textVal = (
                  key:
                    | 'productName'
                    | 'invoiceProductName'
                    | 'invoiceUnit'
                    | 'material'
                    | 'packagingNote'
                ) => (draft[key] !== undefined ? draft[key]! : master[key] || '');

                const numVal = (
                  key:
                    | 'packQty'
                    | 'netWeightPerBox'
                    | 'grossWeightPerBox'
                    | 'outerLengthCm'
                    | 'outerWidthCm'
                    | 'outerHeightCm'
                    | 'innerLengthMm'
                    | 'innerWidthMm'
                    | 'innerHeightMm'
                ) => (draft[key] !== undefined ? draft[key]! : numToStr(master[key]));

                const showSaveToggle = isUnlocked || hasPendingDraft;

                return (
                  <div
                    key={master.id}
                    data-testid={`product-card-${baseModel}`}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                      const target = e.target as HTMLElement | null;
                      if (!target || target.tagName !== 'INPUT') return;
                      const inputEl = target as HTMLInputElement;
                      if (inputEl.type === 'checkbox' || inputEl.type === 'file') return;
                      if (inputEl.getAttribute('data-combobox-open') === 'true') return;
                      if (!canEdit || isSavingThis) return;
                      e.preventDefault();
                      void handleSaveInlineMaster(master);
                    }}
                    className={`p-2.5 sm:p-3 transition-colors ${
                      checked
                        ? 'bg-violet-50/45'
                        : isUnlocked
                        ? 'bg-blue-50/25'
                        : 'bg-white hover:bg-slate-50/40'
                    }`}
                  >
                    {/* 上半部分：左「原始型号 + 产品图片」 | 右「7色高亮 ACA / AQ / NOR 型号与分色未税/税率/含税单价矩阵」 */}
                    <div className="grid grid-cols-1 lg:grid-cols-[184px_1fr] gap-3">
                      {/* 左侧：勾选 + 原始型号 + 紧凑产品图 */}
                      <div className="flex flex-col gap-1.5 lg:border-r lg:border-slate-200 lg:pr-3">
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {canEdit && (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSelectMaster(master.id)}
                                aria-label={`选择产品 ${baseModel}`}
                                className="w-3.5 h-3.5 accent-violet-600 cursor-pointer shrink-0"
                              />
                            )}
                            <div
                              className="text-sm font-black font-mono text-slate-950 truncate"
                              title={`原始型号：${baseModel}`}
                            >
                              {baseModel}
                            </div>
                          </div>

                          {completeness.isComplete ? (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold shrink-0">
                              <CheckCircle2 className="w-3 h-3" />
                              齐全
                            </span>
                          ) : (
                            <span
                              title={`缺少：${completeness.missingLabels.join('、')}`}
                              className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold shrink-0"
                            >
                              {completeness.filled}/{completeness.total}
                            </span>
                          )}
                        </div>

                        {/* 产品图片预留区（紧凑高度 h-24） */}
                        <div className="relative group w-full h-24 rounded-lg border border-dashed border-slate-300 bg-slate-50 overflow-hidden flex items-center justify-center">
                          {master.imageDataUrl ? (
                            <>
                              <img
                                src={master.imageDataUrl}
                                alt={`${baseModel} 产品图片`}
                                onClick={() => setPreviewImageMasterId(master.id)}
                                className="w-full h-full object-contain bg-white cursor-zoom-in"
                              />
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    triggerUploadMasterImage(master.id);
                                  }}
                                  className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-slate-900/80 hover:bg-slate-900 text-white text-[10px] font-semibold inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                                >
                                  <Camera className="w-3 h-3" />
                                  更换
                                </button>
                              )}
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() => triggerUploadMasterImage(master.id)}
                              className="w-full h-full flex flex-col items-center justify-center gap-1 text-slate-400 hover:text-blue-700 hover:bg-blue-50/40 transition-colors cursor-pointer disabled:cursor-default"
                            >
                              <ImageIcon className="w-5 h-5" />
                              <span className="text-[10.5px] font-semibold">
                                {canEdit ? '上传产品图' : '暂无图片'}
                              </span>
                            </button>
                          )}
                        </div>

                        <div className="text-[10.5px] text-slate-500 flex items-start justify-between gap-1.5">
                          <div
                            className="flex flex-wrap items-center gap-1 min-w-0"
                            data-testid={`product-card-suppliers-${baseModel}`}
                          >
                            {linkedSuppliers.length === 0 ? (
                              <span className="text-slate-400">未关联供应商</span>
                            ) : (
                              linkedSuppliers.map((ls) => (
                                <span
                                  key={ls.key}
                                  title={ls.tooltip}
                                  className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold border leading-tight ${
                                    ls.hasCode
                                      ? 'bg-sky-50 text-sky-900 border-sky-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}
                                >
                                  {ls.displayLabel}
                                </span>
                              ))
                            )}
                          </div>
                          <span className="font-mono font-semibold text-slate-700 shrink-0 pt-0.5">
                            {skus.length}SKU·{colorMatrix.length}色
                          </span>
                        </div>
                      </div>

                      {/* 右侧：8 色高亮 SKU 编码对照 + 多供应商编码独立未税单价（固定税率移至供应商管理，含税价在月度对账展示） */}
                      <div className="min-w-0 flex flex-col justify-between gap-1.5">
                        <div className="rounded-lg border border-slate-200 overflow-x-auto bg-white">
                          <div className="min-w-[664px]">
                            {/* 表头 */}
                            <div className="grid grid-cols-[108px_1fr_1fr_1fr_142px_92px] bg-slate-100 border-b border-slate-200 text-[10.5px] font-bold text-slate-700">
                              <div className="px-2 py-1 border-r border-slate-200">颜色</div>
                              <div className="px-2 py-1 border-r border-slate-200">
                                ACA (MAC/NZ/MHW)
                              </div>
                              <div className="px-2 py-1 border-r border-slate-200">
                                AQ (AQ/TSI)
                              </div>
                              <div className="px-2 py-1 border-r border-slate-200">
                                NOR (NORICO)
                              </div>
                              <div
                                className="px-1.5 py-1 border-r border-slate-200 text-center text-slate-700"
                                title="关联供应商管理中的供应商编码"
                              >
                                供应商编码
                              </div>
                              <div className="px-1.5 py-1 text-right text-indigo-800">
                                未税价(¥)
                              </div>
                            </div>

                            {colorMatrix.length === 0 ? (
                              <div className="px-3 py-3 text-xs text-slate-400 text-center">
                                暂无关联项目型号
                              </div>
                            ) : (
                              <div className="divide-y divide-slate-200/80">
                                {colorMatrix.map((row, colorIdx) => {
                                  const meta = getColorMeta(row.colorKey);
                                  const baseSupRows = colorRowBaseSuppliers[colorIdx]?.existingRows || [];
                                  const colorDraft = draft.colorPrices?.[row.colorKey];
                                  const draftSupMap = colorDraft?.supplierPrices || {};

                                  // Combine saved quotes + auto order suppliers + inline draft rows (excluding removed)
                                  const supRowKeys: {
                                    key: string;
                                    supplierId?: string;
                                    supplierName: string;
                                    unitPriceExclTax?: number;
                                    taxRate: number;
                                    hasSavedPrice: boolean;
                                  }[] = baseSupRows
                                    .filter((sr) => !draftSupMap[sr.key]?.removed)
                                    .map((sr) => ({ ...sr }));
                                  for (const [dk, dv] of Object.entries(draftSupMap)) {
                                    if (dv.removed) continue;
                                    if (!supRowKeys.some((r) => r.key === dk)) {
                                      supRowKeys.push({
                                        key: dk,
                                        supplierId: dv.supplierId,
                                        supplierName: dv.supplierName,
                                        unitPriceExclTax: undefined,
                                        taxRate: getSupplierTaxRate(data.suppliers, {
                                          supplierId: dv.supplierId,
                                          supplierName: dv.supplierName,
                                        }),
                                        hasSavedPrice: false,
                                      });
                                    }
                                  }

                                  const renderFamilyCell = (list: ProductSkuEntry[]) => (
                                    <div className="px-1.5 py-1 flex flex-wrap items-center gap-1 min-w-0 border-r border-slate-200/80">
                                      {list.length === 0 ? (
                                        <span className="text-slate-300 text-xs font-mono select-none">
                                          —
                                        </span>
                                      ) : (
                                        list.map((sku) => (
                                          <span
                                            key={sku.id}
                                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/95 border border-slate-300/90 text-[10.5px] font-mono font-bold text-slate-900 shadow-2xs max-w-full"
                                          >
                                            <span className="px-1 rounded bg-slate-800 text-white text-[9.5px] font-sans font-bold shrink-0">
                                              {sku.projectCode}
                                            </span>
                                            <span className="truncate">{sku.modelCode}</span>
                                            {canDelete && skus.length > 1 && isUnlocked && (
                                              <button
                                                type="button"
                                                title="移除该型号关联"
                                                onClick={() => setConfirmDeleteSku(sku)}
                                                className="text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                                              >
                                                <X className="w-3 h-3" />
                                              </button>
                                            )}
                                          </span>
                                        ))
                                      )}
                                    </div>
                                  );

                                  return (
                                    <div key={row.colorKey} className={`${meta.cardBg}`}>
                                      <div className="grid grid-cols-[108px_1fr_1fr_1fr_234px] items-stretch">
                                        <div className="px-2 py-1 border-r border-slate-200/80 flex items-center gap-1.5 min-w-0">
                                          <span
                                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${meta.swatchStyle}`}
                                          />
                                          <span
                                            className="text-[11px] font-bold text-slate-900 truncate"
                                            title={meta.label}
                                          >
                                            {meta.label}
                                          </span>
                                        </div>
                                        {renderFamilyCell(row.ACA)}
                                        {renderFamilyCell(row.AQ)}
                                        {renderFamilyCell(row.NOR)}

                                        {/* 多供应商独立未税报价列（以供应商管理编码实时关联） */}
                                        <div className="divide-y divide-slate-200/70 flex flex-col justify-center bg-white/55">
                                          {supRowKeys.length === 0 && !isUnlocked && (
                                            <div className="grid grid-cols-[142px_92px] items-center min-h-[28px] text-[10.5px] text-slate-400">
                                              <div className="px-1 text-center border-r border-slate-200/80">
                                                —
                                              </div>
                                              <div className="px-1.5 text-right">—</div>
                                            </div>
                                          )}
                                          {supRowKeys.map((sr) => {
                                            const sDraft = draftSupMap[sr.key];
                                            const canEditRow =
                                              canEdit && (!sr.hasSavedPrice || isUnlocked);
                                            const exclVal =
                                              sDraft?.unitPriceExclTax !== undefined
                                                ? sDraft.unitPriceExclTax
                                                : numToStr(sr.unitPriceExclTax);
                                            const effSupId =
                                              sDraft?.supplierId !== undefined
                                                ? sDraft.supplierId
                                                : sr.supplierId;
                                            const effSupName =
                                              sDraft?.supplierName !== undefined
                                                ? sDraft.supplierName
                                                : sr.supplierName;
                                            const supDisplay = resolveSupplierDisplay(
                                              data.suppliers,
                                              {
                                                supplierId: effSupId,
                                                supplierName: effSupName,
                                              }
                                            );

                                            // Collect suppliers already present on OTHER rows of this exact color so they cannot be duplicated/overwritten
                                            const disabledSupIds = new Set<string>();
                                            const disabledSupNames = new Set<string>();
                                            for (const other of supRowKeys) {
                                              if (other.key === sr.key) continue;
                                              const otherDraft = draftSupMap[other.key];
                                              const otherId =
                                                otherDraft?.supplierId !== undefined
                                                  ? otherDraft.supplierId
                                                  : other.supplierId;
                                              const otherName =
                                                otherDraft?.supplierName !== undefined
                                                  ? otherDraft.supplierName
                                                  : other.supplierName;
                                              if (!otherId && !otherName) continue;
                                              const otherMatched = matchSupplierRecord(data.suppliers, {
                                                supplierId: otherId,
                                                supplierName: otherName,
                                              });
                                              if (otherMatched) {
                                                disabledSupIds.add(otherMatched.id);
                                                if (otherMatched.name) {
                                                  disabledSupNames.add(otherMatched.name.trim().toLowerCase());
                                                }
                                                if (otherMatched.code) {
                                                  disabledSupNames.add(otherMatched.code.trim().toLowerCase());
                                                }
                                              } else {
                                                if (otherId) disabledSupIds.add(otherId);
                                                if (otherName) disabledSupNames.add(otherName.trim().toLowerCase());
                                              }
                                            }

                                            return (
                                              <div
                                                key={sr.key}
                                                className="grid grid-cols-[142px_92px] items-stretch min-h-[28px]"
                                              >
                                                {/* 供应商编码 */}
                                                <div className="px-1 py-0.5 border-r border-slate-200/80 flex items-center justify-center gap-0.5 min-w-0">
                                                  {canEdit && isUnlocked ? (
                                                    <>
                                                      <InlineSupplierCombobox
                                                        suppliers={data.suppliers}
                                                        selectedSupplierId={supDisplay.supplierId}
                                                        selectedSupplierName={effSupName}
                                                        disabledSupplierIds={disabledSupIds}
                                                        disabledSupplierNames={disabledSupNames}
                                                        placeholder="搜供应商"
                                                        ariaLabel={`${baseModel} ${meta.label} 供应商编码`}
                                                        testId={`supplier-combobox-${baseModel}-${row.colorKey}-${sr.key}`}
                                                        onSelect={(sup) =>
                                                          setInlineSupplierPriceField(
                                                            master.id,
                                                            row.colorKey,
                                                            sr.key,
                                                            {
                                                              supplierId: effSupId,
                                                              supplierName: effSupName,
                                                              defaultTaxRate: String(sr.taxRate),
                                                            },
                                                            'supplierId',
                                                            sup ? sup.id : ''
                                                          )
                                                        }
                                                      />
                                                      {(sr.hasSavedPrice || (sr.key.startsWith('new_') && supRowKeys.length > 1)) && (
                                                        <button
                                                          type="button"
                                                          title={
                                                            sr.hasSavedPrice
                                                              ? '删除此条未税价（留空）'
                                                              : '移除新增空行'
                                                          }
                                                          aria-label={
                                                            sr.hasSavedPrice
                                                              ? `删除 ${baseModel} ${meta.label} ${supDisplay.displayLabel} 未税价`
                                                              : `移除 ${baseModel} ${meta.label} 新增报价行`
                                                          }
                                                          onClick={() =>
                                                            setInlineSupplierPriceField(
                                                              master.id,
                                                              row.colorKey,
                                                              sr.key,
                                                              {
                                                                supplierId: effSupId,
                                                                supplierName: effSupName,
                                                                defaultTaxRate: String(sr.taxRate),
                                                              },
                                                              'removed',
                                                              true
                                                            )
                                                          }
                                                          className="text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                                                        >
                                                          <X className="w-3 h-3" />
                                                        </button>
                                                      )}
                                                    </>
                                                  ) : (
                                                    <span
                                                      title={supDisplay.tooltip}
                                                      className={`font-mono text-[10.5px] font-bold truncate ${
                                                        supDisplay.hasCode
                                                          ? 'text-sky-900'
                                                          : 'text-slate-600'
                                                      }`}
                                                    >
                                                      {supDisplay.displayLabel}
                                                    </span>
                                                  )}
                                                </div>

                                                {/* 未税价 */}
                                                <div className="px-1.5 py-0.5 flex items-center justify-end">
                                                  {canEditRow ? (
                                                    <input
                                                      type="number"
                                                      step="0.01"
                                                      min="0"
                                                      title={
                                                        sr.hasSavedPrice
                                                          ? '可修改未税单价，清空并保存即可删除留空'
                                                          : '填写该供应商未税单价'
                                                      }
                                                      aria-label={`${baseModel} ${meta.label} ${supDisplay.displayLabel} 未税单价`}
                                                      value={exclVal}
                                                      onChange={(e) =>
                                                        setInlineSupplierPriceField(
                                                          master.id,
                                                          row.colorKey,
                                                          sr.key,
                                                          {
                                                            supplierId: effSupId,
                                                            supplierName: effSupName,
                                                            defaultTaxRate: String(sr.taxRate),
                                                          },
                                                          'unitPriceExclTax',
                                                          e.target.value
                                                        )
                                                      }
                                                      placeholder="填未税价"
                                                      className={`w-full h-5 px-1.5 rounded border text-[11px] font-mono text-right text-indigo-950 focus:outline-none focus:ring-1 focus:ring-indigo-500 ${
                                                        sr.key.startsWith('new_')
                                                          ? 'border-dashed border-indigo-400 bg-indigo-50/40'
                                                          : 'border-indigo-300 bg-white'
                                                      }`}
                                                    />
                                                  ) : (
                                                    <span className="text-[11px] font-mono font-bold text-indigo-950 px-0.5">
                                                      {sr.unitPriceExclTax
                                                        ? `¥${sr.unitPriceExclTax.toFixed(2)}`
                                                        : '—'}
                                                    </span>
                                                  )}
                                                </div>
                                              </div>
                                            );
                                          })}
                                          {canEdit && isUnlocked && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                addInlineSupplierPriceRow(
                                                  master.id,
                                                  row.colorKey,
                                                  supRowKeys
                                                )
                                              }
                                              className="w-full py-0.5 text-[10px] font-bold text-indigo-700 hover:bg-indigo-50 cursor-pointer flex items-center justify-center gap-0.5"
                                            >
                                              <Plus className="w-2.5 h-2.5" />
                                              再加一家供应商
                                            </button>
                                          )}
                                        </div>
                                      </div>

                                      {row.OTHER.length > 0 && (
                                        <div className="px-2 py-1 border-t border-slate-200/70 bg-white/60 flex flex-wrap items-center gap-1 text-[10.5px]">
                                          <span className="text-slate-500 font-semibold">其他：</span>
                                          {row.OTHER.map((sku) => (
                                            <span
                                              key={sku.id}
                                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-300 font-mono font-bold text-slate-800"
                                            >
                                              <span className="px-1 rounded bg-blue-100 text-blue-800 text-[9.5px] font-sans">
                                                {sku.projectCode}
                                              </span>
                                              {sku.modelCode}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* 下半部分：紧凑共享固定参数区（空白可填，已填自动锁定） */}
                    <div className="mt-2 pt-2 border-t border-slate-200/80">
                      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-12 gap-2 items-end">
                        {/* 1. 产品名称 */}
                        <div className="xl:col-span-2">
                          <label className="flex items-center justify-between text-[10.5px] font-bold text-slate-600 mb-0.5">
                            <span>产品名称</span>
                            {!isTextEditable(master.productName) && (
                              <Lock className="w-2.5 h-2.5 text-slate-400" />
                            )}
                          </label>
                          {isTextEditable(master.productName) ? (
                            <input
                              type="text"
                              value={textVal('productName')}
                              onChange={(e) =>
                                setInlineField(master.id, 'productName', e.target.value)
                              }
                              placeholder="工厂名称"
                              className="w-full h-7 px-2 rounded border border-blue-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                            />
                          ) : (
                            <div
                              title={master.productName}
                              className="h-7 px-2 rounded border border-slate-200 bg-slate-100/90 text-xs font-bold text-slate-900 flex items-center truncate"
                            >
                              {master.productName}
                            </div>
                          )}
                        </div>

                        {/* 2. 开票品名 */}
                        <div className="xl:col-span-2">
                          <label className="flex items-center justify-between text-[10.5px] font-bold text-indigo-800 mb-0.5">
                            <span>开票品名</span>
                            {!isTextEditable(master.invoiceProductName) && (
                              <Lock className="w-2.5 h-2.5 text-indigo-400" />
                            )}
                          </label>
                          {isTextEditable(master.invoiceProductName) ? (
                            <input
                              type="text"
                              value={textVal('invoiceProductName')}
                              onChange={(e) =>
                                setInlineField(master.id, 'invoiceProductName', e.target.value)
                              }
                              placeholder="退税品名"
                              className="w-full h-7 px-2 rounded border border-indigo-300 bg-indigo-50/20 text-xs text-indigo-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                            />
                          ) : (
                            <div
                              title={master.invoiceProductName}
                              className="h-7 px-2 rounded border border-indigo-200/80 bg-indigo-50/50 text-xs font-bold text-indigo-950 flex items-center truncate"
                            >
                              {master.invoiceProductName}
                            </div>
                          )}
                        </div>

                        {/* 3. 单位 & 材质 */}
                        <div className="xl:col-span-2 grid grid-cols-2 gap-1">
                          <div>
                            <label className="flex items-center justify-between text-[10.5px] font-bold text-slate-600 mb-0.5">
                              <span>单位</span>
                              {!isTextEditable(master.invoiceUnit) && (
                                <Lock className="w-2.5 h-2.5 text-slate-400" />
                              )}
                            </label>
                            {isTextEditable(master.invoiceUnit) ? (
                              <input
                                type="text"
                                value={textVal('invoiceUnit')}
                                onChange={(e) =>
                                  setInlineField(master.id, 'invoiceUnit', e.target.value)
                                }
                                placeholder="套"
                                className="w-full h-7 px-1 rounded border border-blue-300 bg-white text-xs text-center"
                              />
                            ) : (
                              <div className="h-7 px-1 rounded border border-slate-200 bg-slate-100/90 text-xs font-semibold text-slate-800 flex items-center justify-center">
                                {master.invoiceUnit}
                              </div>
                            )}
                          </div>
                          <div>
                            <label className="flex items-center justify-between text-[10.5px] font-bold text-slate-600 mb-0.5">
                              <span>材质</span>
                              {!isTextEditable(master.material) && (
                                <Lock className="w-2.5 h-2.5 text-slate-400" />
                              )}
                            </label>
                            {isTextEditable(master.material) ? (
                              <input
                                type="text"
                                value={textVal('material')}
                                onChange={(e) =>
                                  setInlineField(master.id, 'material', e.target.value)
                                }
                                placeholder="304"
                                className="w-full h-7 px-1 rounded border border-blue-300 bg-white text-xs font-mono text-center"
                              />
                            ) : (
                              <div className="h-7 px-1 rounded border border-slate-200 bg-slate-100/90 text-xs font-mono font-semibold text-slate-800 flex items-center justify-center">
                                {master.material}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* 4. 箱容 */}
                        <div className="xl:col-span-1">
                          <label className="flex items-center justify-between text-[10.5px] font-bold text-slate-600 mb-0.5">
                            <span>箱容</span>
                            {!isNumEditable(master.packQty) && (
                              <Lock className="w-2.5 h-2.5 text-slate-400" />
                            )}
                          </label>
                          {isNumEditable(master.packQty) ? (
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={numVal('packQty')}
                              onChange={(e) =>
                                setInlineField(master.id, 'packQty', e.target.value)
                              }
                              placeholder="套/箱"
                              className="w-full h-7 px-1.5 rounded border border-blue-300 bg-white text-xs font-mono"
                            />
                          ) : (
                            <div className="h-7 px-1.5 rounded border border-slate-200 bg-slate-100/90 text-xs font-mono font-bold text-slate-900 flex items-center justify-center">
                              {master.packQty}
                            </div>
                          )}
                        </div>

                        {/* 5. 净重 / 毛重 */}
                        <div className="xl:col-span-2 grid grid-cols-2 gap-1">
                          <div>
                            <label className="flex items-center justify-between text-[10.5px] font-bold text-slate-600 mb-0.5">
                              <span>净重</span>
                              {!isNumEditable(master.netWeightPerBox) && (
                                <Lock className="w-2.5 h-2.5 text-slate-400" />
                              )}
                            </label>
                            {isNumEditable(master.netWeightPerBox) ? (
                              <input
                                type="number"
                                step="0.1"
                                value={numVal('netWeightPerBox')}
                                onChange={(e) =>
                                  setInlineField(master.id, 'netWeightPerBox', e.target.value)
                                }
                                placeholder="KG"
                                className="w-full h-7 px-1.5 rounded border border-blue-300 bg-white text-xs font-mono"
                              />
                            ) : (
                              <div className="h-7 px-1.5 rounded border border-slate-200 bg-slate-100/90 text-xs font-mono font-semibold text-slate-800 flex items-center justify-center">
                                {master.netWeightPerBox}
                              </div>
                            )}
                          </div>
                          <div>
                            <label className="flex items-center justify-between text-[10.5px] font-bold text-slate-600 mb-0.5">
                              <span>毛重</span>
                              {!isNumEditable(master.grossWeightPerBox) && (
                                <Lock className="w-2.5 h-2.5 text-slate-400" />
                              )}
                            </label>
                            {isNumEditable(master.grossWeightPerBox) ? (
                              <input
                                type="number"
                                step="0.1"
                                value={numVal('grossWeightPerBox')}
                                onChange={(e) =>
                                  setInlineField(master.id, 'grossWeightPerBox', e.target.value)
                                }
                                placeholder="KG"
                                className="w-full h-7 px-1.5 rounded border border-blue-300 bg-white text-xs font-mono"
                              />
                            ) : (
                              <div className="h-7 px-1.5 rounded border border-slate-200 bg-slate-100/90 text-xs font-mono font-semibold text-slate-800 flex items-center justify-center">
                                {master.grossWeightPerBox}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* 6. 外箱尺寸 (CM) */}
                        <div className="col-span-2 xl:col-span-3">
                          <label className="flex items-center justify-between text-[10.5px] font-bold text-slate-600 mb-0.5">
                            <span>外箱长×宽×高 (CM)</span>
                            {!isOuterEditable && <Lock className="w-2.5 h-2.5 text-slate-400" />}
                          </label>
                          {isOuterEditable ? (
                            <div className="grid grid-cols-3 gap-1">
                              <input
                                type="number"
                                step="0.5"
                                placeholder="长"
                                value={numVal('outerLengthCm')}
                                onChange={(e) =>
                                  setInlineField(master.id, 'outerLengthCm', e.target.value)
                                }
                                className="h-7 px-1.5 rounded border border-blue-300 bg-white text-xs font-mono"
                              />
                              <input
                                type="number"
                                step="0.5"
                                placeholder="宽"
                                value={numVal('outerWidthCm')}
                                onChange={(e) =>
                                  setInlineField(master.id, 'outerWidthCm', e.target.value)
                                }
                                className="h-7 px-1.5 rounded border border-blue-300 bg-white text-xs font-mono"
                              />
                              <input
                                type="number"
                                step="0.5"
                                placeholder="高"
                                value={numVal('outerHeightCm')}
                                onChange={(e) =>
                                  setInlineField(master.id, 'outerHeightCm', e.target.value)
                                }
                                className="h-7 px-1.5 rounded border border-blue-300 bg-white text-xs font-mono"
                              />
                            </div>
                          ) : (
                            <div className="h-7 px-2 rounded border border-slate-200 bg-slate-100/90 text-xs font-mono font-semibold text-slate-800 flex items-center">
                              {formatDimensions(
                                master.outerLengthCm,
                                master.outerWidthCm,
                                master.outerHeightCm,
                                'CM'
                              )}
                            </div>
                          )}
                        </div>

                        {/* 第 2 行：内盒尺寸 + 包装备注 + 保存/编辑删除操作 */}
                        <div className="col-span-2 xl:col-span-4">
                          <label className="flex items-center justify-between text-[10.5px] font-bold text-slate-600 mb-0.5">
                            <span>内盒长×宽×高 (CM)</span>
                            {!isInnerEditable && <Lock className="w-2.5 h-2.5 text-slate-400" />}
                          </label>
                          {isInnerEditable ? (
                            <div className="grid grid-cols-3 gap-1">
                              <input
                                type="number"
                                step="0.5"
                                placeholder="长"
                                value={numVal('innerLengthMm')}
                                onChange={(e) =>
                                  setInlineField(master.id, 'innerLengthMm', e.target.value)
                                }
                                className="h-7 px-1.5 rounded border border-blue-300 bg-white text-xs font-mono"
                              />
                              <input
                                type="number"
                                step="0.5"
                                placeholder="宽"
                                value={numVal('innerWidthMm')}
                                onChange={(e) =>
                                  setInlineField(master.id, 'innerWidthMm', e.target.value)
                                }
                                className="h-7 px-1.5 rounded border border-blue-300 bg-white text-xs font-mono"
                              />
                              <input
                                type="number"
                                step="0.5"
                                placeholder="高"
                                value={numVal('innerHeightMm')}
                                onChange={(e) =>
                                  setInlineField(master.id, 'innerHeightMm', e.target.value)
                                }
                                className="h-7 px-1.5 rounded border border-blue-300 bg-white text-xs font-mono"
                              />
                            </div>
                          ) : (
                            <div className="h-7 px-2 rounded border border-slate-200 bg-slate-100/90 text-xs font-mono font-semibold text-slate-800 flex items-center">
                              {formatDimensions(
                                master.innerLengthMm,
                                master.innerWidthMm,
                                master.innerHeightMm,
                                'CM'
                              )}
                            </div>
                          )}
                        </div>

                        <div className="col-span-2 xl:col-span-5">
                          <label className="flex items-center justify-between text-[10.5px] font-bold text-slate-600 mb-0.5">
                            <span>包装 / 颜色 / 备注</span>
                            {!isTextEditable(master.packagingNote) && (
                              <Lock className="w-2.5 h-2.5 text-slate-400" />
                            )}
                          </label>
                          {isTextEditable(master.packagingNote) ? (
                            <input
                              type="text"
                              value={textVal('packagingNote')}
                              onChange={(e) =>
                                setInlineField(master.id, 'packagingNote', e.target.value)
                              }
                              placeholder="填写包装/备注"
                              className="w-full h-7 px-2 rounded border border-blue-300 bg-white text-xs"
                            />
                          ) : (
                            <div
                              title={master.packagingNote}
                              className="h-7 px-2 rounded border border-slate-200 bg-slate-100/90 text-xs text-slate-800 flex items-center truncate"
                            >
                              {master.packagingNote}
                            </div>
                          )}
                        </div>

                        <div className="col-span-2 xl:col-span-3 flex items-center justify-end gap-1.5 relative">
                          {/* 同位置非门逻辑按钮：编辑 ↔ 保存 */}
                          {canEdit && (
                            showSaveToggle ? (
                              <button
                                type="button"
                                disabled={isSavingThis}
                                onClick={() => handleSaveInlineMaster(master)}
                                aria-label={`保存 ${baseModel} 产品参数`}
                                data-testid={`product-toggle-btn-${baseModel}`}
                                className="h-7 px-3 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-2xs transition-colors whitespace-nowrap"
                              >
                                <Save className="w-3 h-3" />
                                {isSavingThis ? '保存中...' : '保存'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleUnlockMasterInline(master, colorRowBaseSuppliers)}
                                aria-label={`编辑 ${baseModel} 产品参数`}
                                data-testid={`product-toggle-btn-${baseModel}`}
                                className="h-7 px-3 rounded-md border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                              >
                                <Edit3 className="w-3 h-3" />
                                编辑
                              </button>
                            )
                          )}

                          {(canEdit || canDelete) && (
                            <div className="relative">
                              <button
                                type="button"
                                aria-label={`${baseModel} 更多操作`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenActionMenuId((prev) =>
                                    prev === master.id ? null : master.id
                                  );
                                }}
                                className="h-7 px-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <MoreHorizontal className="w-3.5 h-3.5" />
                                更多
                                <ChevronDown className="w-3 h-3 text-slate-400" />
                              </button>

                              {openActionMenuId === master.id && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="absolute right-0 bottom-8 z-30 w-40 rounded-lg border border-slate-200 bg-white shadow-lg py-1 text-xs"
                                >
                                  {canEdit && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenActionMenuId(null);
                                        initMergeModalWithMasters([master.id]);
                                      }}
                                      className="w-full px-3 py-2 text-left hover:bg-violet-50 text-violet-800 font-semibold flex items-center gap-2 cursor-pointer"
                                    >
                                      <Link2 className="w-3.5 h-3.5 text-violet-600" />
                                      手工合并同款...
                                    </button>
                                  )}
                                  {canEdit && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenActionMenuId(null);
                                        triggerUploadMasterImage(master.id);
                                      }}
                                      className="w-full px-3 py-2 text-left hover:bg-slate-50 text-slate-800 font-semibold flex items-center gap-2 cursor-pointer"
                                    >
                                      <Camera className="w-3.5 h-3.5 text-emerald-600" />
                                      {master.imageDataUrl ? '更换产品图片' : '上传产品图片'}
                                    </button>
                                  )}
                                  {canDelete && (
                                    <>
                                      {canEdit && <div className="my-1 border-t border-slate-100" />}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenActionMenuId(null);
                                          setConfirmDeleteMaster({
                                            master,
                                            baseModel,
                                            skuCount: skus.length,
                                          });
                                        }}
                                        className="w-full px-3 py-2 text-left hover:bg-rose-50 text-rose-700 font-bold flex items-center gap-2 cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                        删除该产品主档
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: 产品库预审表（旧箱单 / 总箱单导入） */}
      {activeTab === 'review' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-indigo-700" />
                旧箱单 / 总箱单快速识别预审区
              </div>
              <p className="text-xs text-slate-500">
                支持一次上传多份旧箱单或总箱单 Excel（自动识别双行合并外箱/内盒表头）。同一型号出现多种尺寸/重量时以
                <strong className="text-rose-700 mx-1">红橙色高亮</strong>
                提醒选择；与正式产品库已有参数不一致时以
                <strong className="text-violet-700 mx-1">紫橙色差异框</strong>
                对比呈现，确认预审通过后才会流入正式产品库。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canUpload && (
                <>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    上传旧箱单 / 总箱单 Excel
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadSampleOldPackingList}
                    className="h-9 px-3.5 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    导入旧箱单样例试算（含冲突）
                  </button>
                </>
              )}
            </div>
          </div>

          {data.pendingProductBatches.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setReviewFilterMode('ALL')}
                className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                  reviewFilterMode === 'ALL'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                查看全部预审项
              </button>
              <button
                type="button"
                onClick={() => setReviewFilterMode('CONFLICT')}
                className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                  reviewFilterMode === 'CONFLICT'
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}
              >
                仅看同型号多尺寸冲突
              </button>
              <button
                type="button"
                onClick={() => setReviewFilterMode('MISMATCH')}
                className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                  reviewFilterMode === 'MISMATCH'
                    ? 'bg-violet-600 text-white border-violet-600'
                    : 'bg-violet-50 text-violet-800 border-violet-200'
                }`}
              >
                仅看与产品库有差异项
              </button>
            </div>
          )}

          {data.pendingProductBatches.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center space-y-2">
              <GitCompareArrows className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-base font-bold text-slate-700">产品库预审表暂无待审核记录</div>
              <p className="text-xs text-slate-500">
                点击上方「上传旧箱单 / 总箱单 Excel」或「导入旧箱单样例试算」，系统将自动抽取箱容、毛重、净重、内外箱尺寸并高亮冲突差异。
              </p>
            </div>
          ) : (
            filteredBatches.map(({ batch, items }: { batch: PendingProductBatch; items: PendingProductReviewItem[] }) => {
              const pendingItems = batch.items.filter((i) => i.status === 'pending');
              const conflicts = batch.items.filter((i) => i.hasMultiDimensionConflict).length;
              const mismatches = batch.items.filter((i) => i.hasCatalogMismatch).length;
              return (
                <div
                  key={batch.id}
                  className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden"
                >
                  <div className="p-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900">{batch.fileName}</span>
                        <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-800 text-xs font-bold">
                          共 {batch.items.length} 个型号
                        </span>
                        <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-xs font-bold">
                          待审核 {pendingItems.length}
                        </span>
                        {conflicts > 0 && (
                          <span className="px-2 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-800 text-xs font-bold inline-flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            多尺寸冲突 {conflicts}
                          </span>
                        )}
                        {mismatches > 0 && (
                          <span className="px-2 py-0.5 rounded bg-violet-100 border border-violet-300 text-violet-900 text-xs font-bold">
                            与现有库差异 {mismatches}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        上传时间：{new Date(batch.importedAt).toLocaleString('zh-CN')} · 操作人：{batch.importedBy}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {canEdit && pendingItems.length > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await approveAllPendingProductBatch(batch.id);
                            showFeedback(res.ok ? 'success' : 'error', res.message);
                          }}
                          className="h-9 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          全部预审通过并流入产品库（{pendingItems.length}）
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => {
                            deletePendingProductBatch(batch.id);
                            showFeedback('success', `已移除预审批次「${batch.fileName}」`);
                          }}
                          className="h-9 px-3 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer"
                        >
                          删除批次
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="divide-y divide-slate-200">
                    {items.map((item) => {
                      const isApproved = item.status === 'approved';
                      const isRejected = item.status === 'rejected';
                      const rowBg = isApproved
                        ? 'bg-emerald-50/40'
                        : isRejected
                          ? 'bg-slate-50 opacity-60'
                          : item.hasMultiDimensionConflict
                            ? 'bg-rose-50/70'
                            : item.hasCatalogMismatch
                              ? 'bg-amber-50/60'
                              : 'bg-white';

                      return (
                        <div key={item.id} className={`p-3.5 space-y-2.5 ${rowBg}`}>
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 font-mono text-xs font-bold">
                                {item.projectCode}
                              </span>
                              <span className="font-mono font-extrabold text-base text-slate-900">
                                {item.modelCode}
                              </span>
                              <span className="text-sm font-semibold text-slate-700">
                                {item.specs.productName || '未填产品名称'}
                              </span>
                              {item.specs.invoiceProductName && (
                                <span className="text-xs px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 font-medium">
                                  开票：{item.specs.invoiceProductName}
                                </span>
                              )}
                              {item.supplierName && (
                                <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                                  {item.supplierName}
                                </span>
                              )}
                              {item.hasMultiDimensionConflict && (
                                <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-xs font-bold inline-flex items-center gap-1">
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  同型号存在 {item.dimensionVariants.length} 套不同尺寸/重量
                                </span>
                              )}
                              {item.hasCatalogMismatch && (
                                <span className="px-2 py-0.5 rounded bg-violet-600 text-white text-xs font-bold">
                                  与正式产品库有 {item.catalogDiffs.length} 项差异
                                </span>
                              )}
                              {isApproved && (
                                <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-xs font-bold">
                                  已预审流入产品库
                                </span>
                              )}
                              {isRejected && (
                                <span className="px-2 py-0.5 rounded bg-slate-400 text-white text-xs font-bold">
                                  已剔除
                                </span>
                              )}
                            </div>

                            {item.status === 'pending' && canEdit && (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await approvePendingProductItem(batch.id, item.id);
                                    showFeedback(res.ok ? 'success' : 'error', res.message);
                                  }}
                                  className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  预审通过
                                </button>
                                <button
                                  type="button"
                                  onClick={() => rejectPendingProductItem(batch.id, item.id)}
                                  className="h-8 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                                >
                                  剔除
                                </button>
                              </div>
                            )}
                          </div>

                          {/* 多尺寸冲突高亮选框 */}
                          {item.hasMultiDimensionConflict && (
                            <div className="rounded-lg border-2 border-rose-300 bg-rose-50 p-3 space-y-2">
                              <div className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                                <span>
                                  检测到同一型号在旧箱单中存在多套尺寸/箱规（供应商实际出货规格不统一），请点选要采纳的标准尺寸：
                                </span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                {item.dimensionVariants.map((variant, vIdx) => {
                                  const selected = item.selectedVariantId === variant.id;
                                  return (
                                    <button
                                      key={variant.id}
                                      type="button"
                                      disabled={item.status !== 'pending' || !canEdit}
                                      onClick={() => handleSelectVariant(batch.id, item, variant)}
                                      className={`text-left p-2.5 rounded-lg border text-xs transition-all cursor-pointer ${
                                        selected
                                          ? 'bg-white border-rose-600 ring-2 ring-rose-200 text-slate-900 font-bold'
                                          : 'bg-white/70 border-rose-200 text-slate-700 hover:bg-white'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-rose-800 font-bold">
                                          方案 {vIdx + 1}（原表第 {variant.sourceRowIndex} 行）
                                        </span>
                                        {selected && (
                                          <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px]">
                                            当前采纳
                                          </span>
                                        )}
                                      </div>
                                      <div className="mt-1 font-mono">{variant.label}</div>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* 与正式产品库差异高亮对比框 */}
                          {item.hasCatalogMismatch && item.catalogDiffs.length > 0 && (
                            <div className="rounded-lg border-2 border-violet-300 bg-violet-50/90 p-3 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-xs font-bold text-violet-950 flex items-center gap-1.5">
                                  <GitCompareArrows className="w-4 h-4 text-violet-700 shrink-0" />
                                  <span>与现有正式产品库数据不一致，请选择处理策略：</span>
                                </div>
                                {item.status === 'pending' && canEdit && (
                                  <div className="inline-flex rounded-md border border-violet-300 bg-white overflow-hidden text-xs">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updatePendingProductItem(batch.id, item.id, {
                                          resolution: 'approve_overwrite',
                                        })
                                      }
                                      className={`px-2.5 py-1 font-bold cursor-pointer ${
                                        item.resolution !== 'keep_existing'
                                          ? 'bg-violet-600 text-white'
                                          : 'text-slate-700 hover:bg-violet-50'
                                      }`}
                                    >
                                      以箱单覆盖产品库
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updatePendingProductItem(batch.id, item.id, {
                                          resolution: 'keep_existing',
                                        })
                                      }
                                      className={`px-2.5 py-1 font-bold cursor-pointer ${
                                        item.resolution === 'keep_existing'
                                          ? 'bg-slate-800 text-white'
                                          : 'text-slate-700 hover:bg-slate-100'
                                      }`}
                                    >
                                      保留产品库现有值
                                    </button>
                                  </div>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {item.catalogDiffs.map((diff) => (
                                  <div
                                    key={diff.field}
                                    className="px-2.5 py-1 rounded-md bg-white border border-violet-200 text-xs"
                                  >
                                    <span className="font-bold text-slate-700">{diff.label}：</span>
                                    <span className="line-through text-slate-500 font-mono">
                                      {diff.existingValue}
                                    </span>
                                    <span className="mx-1 text-violet-600 font-bold">→</span>
                                    <span className="font-mono font-extrabold text-violet-900">
                                      {diff.incomingValue}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* 可直接在线微调的核心参数条（产品名称与开票品名分离 + 外箱/内盒尺寸直接可改） */}
                          <div className="space-y-2.5 text-xs">
                            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                              <label className="block">
                                <span className="text-[11px] font-semibold text-slate-600">
                                  产品名称（箱单/工厂）
                                </span>
                                <input
                                  type="text"
                                  disabled={item.status !== 'pending' || !canEdit}
                                  value={item.specs.productName}
                                  onChange={(e) =>
                                    handleInlineEditReviewSpec(batch.id, item, {
                                      productName: e.target.value,
                                    })
                                  }
                                  placeholder="如：衣钩 / 双杆"
                                  className="w-full h-8 px-2 rounded border border-slate-300 bg-white text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[11px] font-semibold text-indigo-700">
                                  开票品名（选填）
                                </span>
                                <input
                                  type="text"
                                  disabled={item.status !== 'pending' || !canEdit}
                                  value={item.specs.invoiceProductName || ''}
                                  onChange={(e) =>
                                    handleInlineEditReviewSpec(batch.id, item, {
                                      invoiceProductName: e.target.value,
                                    })
                                  }
                                  placeholder="留空不覆盖现有"
                                  className="w-full h-8 px-2 rounded border border-indigo-200 bg-white text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[11px] text-indigo-700 font-semibold">
                                  未税单价(RMB) · 含税{' '}
                                  {(() => {
                                    const computed = item.specs.unitPriceExclTax
                                      ? computeTaxIncludedPrice(
                                          item.specs.unitPriceExclTax,
                                          normalizeTaxRate(item.specs.taxRate)
                                        )
                                      : item.specs.invoiceUnitPrice;
                                    return computed !== undefined ? `¥${computed.toFixed(2)}` : '—';
                                  })()}
                                </span>
                                <div className="flex gap-1">
                                  <input
                                    type="number"
                                    step="0.01"
                                    disabled={item.status !== 'pending' || !canEdit}
                                    value={numToStr(item.specs.unitPriceExclTax)}
                                    onChange={(e) => {
                                      const excl = strToOptNum(e.target.value);
                                      const rate = normalizeTaxRate(item.specs.taxRate);
                                      handleInlineEditReviewSpec(batch.id, item, {
                                        unitPriceExclTax: excl,
                                        taxRate: rate,
                                        invoiceUnitPrice: excl
                                          ? computeTaxIncludedPrice(excl, rate)
                                          : undefined,
                                      });
                                    }}
                                    placeholder="未税价"
                                    className="w-full h-8 px-1.5 rounded border border-indigo-300 bg-white text-xs font-mono"
                                  />
                                  <input
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="100"
                                    disabled={item.status !== 'pending' || !canEdit}
                                    value={String(normalizeTaxRate(item.specs.taxRate))}
                                    onChange={(e) => {
                                      const rate = normalizeTaxRate(Number(e.target.value));
                                      const excl = item.specs.unitPriceExclTax;
                                      handleInlineEditReviewSpec(batch.id, item, {
                                        taxRate: rate,
                                        invoiceUnitPrice: excl
                                          ? computeTaxIncludedPrice(excl, rate)
                                          : item.specs.invoiceUnitPrice,
                                      });
                                    }}
                                    title="税率 (%)"
                                    className="w-12 h-8 px-1 rounded border border-slate-300 bg-white text-xs font-mono text-center shrink-0"
                                  />
                                </div>
                              </label>
                              <label className="block">
                                <span className="text-[11px] text-slate-500">箱容(套/箱)</span>
                                <input
                                  type="number"
                                  disabled={item.status !== 'pending' || !canEdit}
                                  value={numToStr(item.specs.packQty)}
                                  onChange={(e) =>
                                    handleInlineEditReviewSpec(batch.id, item, {
                                      packQty: strToOptNum(e.target.value),
                                    })
                                  }
                                  className="w-full h-8 px-2 rounded border border-slate-300 bg-white text-xs font-mono"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[11px] text-slate-500">净重/箱(KG)</span>
                                <input
                                  type="number"
                                  step="0.1"
                                  disabled={item.status !== 'pending' || !canEdit}
                                  value={numToStr(item.specs.netWeightPerBox)}
                                  onChange={(e) =>
                                    handleInlineEditReviewSpec(batch.id, item, {
                                      netWeightPerBox: strToOptNum(e.target.value),
                                    })
                                  }
                                  className="w-full h-8 px-2 rounded border border-slate-300 bg-white text-xs font-mono"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[11px] text-slate-500">毛重/箱(KG)</span>
                                <input
                                  type="number"
                                  step="0.1"
                                  disabled={item.status !== 'pending' || !canEdit}
                                  value={numToStr(item.specs.grossWeightPerBox)}
                                  onChange={(e) =>
                                    handleInlineEditReviewSpec(batch.id, item, {
                                      grossWeightPerBox: strToOptNum(e.target.value),
                                    })
                                  }
                                  className="w-full h-8 px-2 rounded border border-slate-300 bg-white text-xs font-mono"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[11px] text-slate-500">包装/颜色/备注</span>
                                <input
                                  type="text"
                                  disabled={item.status !== 'pending' || !canEdit}
                                  value={item.specs.packagingNote}
                                  onChange={(e) =>
                                    handleInlineEditReviewSpec(batch.id, item, {
                                      packagingNote: e.target.value,
                                    })
                                  }
                                  className="w-full h-8 px-2 rounded border border-slate-300 bg-white text-xs"
                                />
                              </label>
                            </div>

                            {/* 外箱与内盒尺寸直接修改区 */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                              <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 py-2 flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-bold text-slate-700 whitespace-nowrap">
                                  外箱尺寸 (CM)：
                                </span>
                                <div className="grid grid-cols-3 gap-1.5 flex-1 min-w-[190px]">
                                  <label className="flex items-center gap-1">
                                    <span className="text-[11px] text-slate-500">长</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      aria-label={`${item.modelCode} 外箱长(CM)`}
                                      disabled={item.status !== 'pending' || !canEdit}
                                      value={numToStr(item.specs.outerLengthCm)}
                                      onChange={(e) =>
                                        handleInlineEditReviewSpec(batch.id, item, {
                                          outerLengthCm: strToOptNum(e.target.value),
                                        })
                                      }
                                      placeholder="长"
                                      className="w-full h-7 px-1.5 rounded border border-slate-300 bg-white font-mono text-xs"
                                    />
                                  </label>
                                  <label className="flex items-center gap-1">
                                    <span className="text-[11px] text-slate-500">宽</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      aria-label={`${item.modelCode} 外箱宽(CM)`}
                                      disabled={item.status !== 'pending' || !canEdit}
                                      value={numToStr(item.specs.outerWidthCm)}
                                      onChange={(e) =>
                                        handleInlineEditReviewSpec(batch.id, item, {
                                          outerWidthCm: strToOptNum(e.target.value),
                                        })
                                      }
                                      placeholder="宽"
                                      className="w-full h-7 px-1.5 rounded border border-slate-300 bg-white font-mono text-xs"
                                    />
                                  </label>
                                  <label className="flex items-center gap-1">
                                    <span className="text-[11px] text-slate-500">高</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      aria-label={`${item.modelCode} 外箱高(CM)`}
                                      disabled={item.status !== 'pending' || !canEdit}
                                      value={numToStr(item.specs.outerHeightCm)}
                                      onChange={(e) =>
                                        handleInlineEditReviewSpec(batch.id, item, {
                                          outerHeightCm: strToOptNum(e.target.value),
                                        })
                                      }
                                      placeholder="高"
                                      className="w-full h-7 px-1.5 rounded border border-slate-300 bg-white font-mono text-xs"
                                    />
                                  </label>
                                </div>
                              </div>

                              <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 py-2 flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-bold text-slate-700 whitespace-nowrap">
                                  内盒尺寸 (CM)：
                                </span>
                                <div className="grid grid-cols-3 gap-1.5 flex-1 min-w-[190px]">
                                  <label className="flex items-center gap-1">
                                    <span className="text-[11px] text-slate-500">长</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      aria-label={`${item.modelCode} 内盒长(CM)`}
                                      disabled={item.status !== 'pending' || !canEdit}
                                      value={numToStr(item.specs.innerLengthMm)}
                                      onChange={(e) =>
                                        handleInlineEditReviewSpec(batch.id, item, {
                                          innerLengthMm: strToOptNum(e.target.value),
                                        })
                                      }
                                      placeholder="长"
                                      className="w-full h-7 px-1.5 rounded border border-slate-300 bg-white font-mono text-xs"
                                    />
                                  </label>
                                  <label className="flex items-center gap-1">
                                    <span className="text-[11px] text-slate-500">宽</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      aria-label={`${item.modelCode} 内盒宽(CM)`}
                                      disabled={item.status !== 'pending' || !canEdit}
                                      value={numToStr(item.specs.innerWidthMm)}
                                      onChange={(e) =>
                                        handleInlineEditReviewSpec(batch.id, item, {
                                          innerWidthMm: strToOptNum(e.target.value),
                                        })
                                      }
                                      placeholder="宽"
                                      className="w-full h-7 px-1.5 rounded border border-slate-300 bg-white font-mono text-xs"
                                    />
                                  </label>
                                  <label className="flex items-center gap-1">
                                    <span className="text-[11px] text-slate-500">高</span>
                                    <input
                                      type="number"
                                      step="0.1"
                                      aria-label={`${item.modelCode} 内盒高(CM)`}
                                      disabled={item.status !== 'pending' || !canEdit}
                                      value={numToStr(item.specs.innerHeightMm)}
                                      onChange={(e) =>
                                        handleInlineEditReviewSpec(batch.id, item, {
                                          innerHeightMm: strToOptNum(e.target.value),
                                        })
                                      }
                                      placeholder="高"
                                      className="w-full h-7 px-1.5 rounded border border-slate-300 bg-white font-mono text-xs"
                                    />
                                  </label>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* 新增产品弹窗（仅用于新建；已建产品一律在卡片内通过 编辑 ↔ 保存 直接修改） */}
      <Modal
        open={editorOpen && Boolean(editorDraft) && !editorDraft?.masterId}
        onClose={() => setEditorOpen(false)}
        size="xl"
        title="新增产品（支持多项目同款绑定）"
        subtitle="同一产品的固定参数只需维护一次，保存后自动同步至所有绑定的项目型号、月度对账与装箱单。"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                clearDraft(PRODUCT_EDITOR_DRAFT_KEY);
                setEditorOpen(false);
                setEditorDraft(null);
              }}
              className="min-h-[40px] px-4 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold cursor-pointer"
            >
              放弃并清空草稿
            </button>
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="min-h-[40px] px-4 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-800 text-sm font-semibold cursor-pointer"
            >
              暂存关闭
            </button>
            <button
              type="button"
              onClick={handleSaveEditor}
              className="min-h-[40px] px-6 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold cursor-pointer"
            >
              保存产品主档
            </button>
          </>
        }
      >
        {editorDraft && (
          <div className="space-y-4">
            {hasSavedDraftNotice && (
              <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between">
                <span>已自动恢复上次未保存的编辑草稿，切换界面也不会丢失。</span>
                <button
                  type="button"
                  onClick={() => {
                    clearDraft(PRODUCT_EDITOR_DRAFT_KEY);
                    setHasSavedDraftNotice(false);
                  }}
                  className="text-amber-800 underline font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  清除草稿标记
                </button>
              </div>
            )}

            {/* 原始型号 + 跨项目关联型号列表 */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <div>
                    <div className="text-sm font-bold text-blue-950">
                      原始型号与跨项目 SKU 映射（ACA / AQ / NOR 7 色自动识别）
                    </div>
                    <div className="text-xs text-slate-600">
                      支持将 MAC/NZ/MHW（如 AC6501-8）、AQ/TSI（如 CH6501.8.TR）与 NOR（如 AR51-8.01）绑在同一原始型号下共享箱规。
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateEditorDraft((prev) => ({
                      ...prev,
                      skus: [...prev.skus, { projectCode: projectOptions[0] || 'AQ', modelCode: '' }],
                    }))
                  }
                  className="h-8 px-3 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  添加项目型号
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 bg-white px-3 py-2 rounded-lg border border-blue-200">
                <span className="text-xs font-bold text-slate-700 shrink-0">原始基础型号：</span>
                <input
                  type="text"
                  value={editorDraft.baseModel}
                  onChange={(e) =>
                    updateEditorDraft((prev) => ({
                      ...prev,
                      baseModel: e.target.value.toUpperCase(),
                      masterCode: e.target.value.toUpperCase(),
                    }))
                  }
                  placeholder="例如：6501-8 或 6501（留空自动识别）"
                  className="h-8 px-2.5 w-60 rounded border border-slate-300 font-mono text-xs font-bold uppercase"
                />
                <span className="text-[11px] text-slate-500">
                  显示在产品卡片左侧，用于归组同款多色 SKU
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {editorDraft.skus.map((sku, idx) => {
                  const parsed = parseSkuCoding(sku.modelCode, sku.projectCode);
                  const meta = getColorMeta(parsed.colorKey);
                  return (
                    <div
                      key={sku.id || idx}
                      className="flex items-center gap-2 bg-white p-2 rounded-lg border border-blue-200"
                    >
                      <input
                        type="text"
                        value={sku.projectCode}
                        onChange={(e) =>
                          updateEditorDraft((prev) => ({
                            ...prev,
                            skus: prev.skus.map((row, i) =>
                              i === idx ? { ...row, projectCode: e.target.value.toUpperCase() } : row
                            ),
                          }))
                        }
                        placeholder="项目(如AQ/MAC/NOR)"
                        className="w-20 h-8 px-2 rounded border border-slate-300 font-mono text-xs font-bold uppercase"
                      />
                      <input
                        type="text"
                        value={sku.modelCode}
                        onChange={(e) =>
                          updateEditorDraft((prev) => ({
                            ...prev,
                            skus: prev.skus.map((row, i) =>
                              i === idx ? { ...row, modelCode: e.target.value } : row
                            ),
                          }))
                        }
                        placeholder="该项目 SKU 型号"
                        className="flex-1 h-8 px-2 rounded border border-slate-300 font-mono text-xs"
                      />
                      {sku.modelCode.trim() && (
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-bold shrink-0 inline-flex items-center gap-1 ${meta.cardBg} ${meta.cardBorder} text-slate-800`}
                          title={`${parsed.codingSystem} · ${meta.label}`}
                        >
                          <span className={`w-2 h-2 rounded-full ${meta.swatchStyle}`} />
                          {meta.shortLabel}
                        </span>
                      )}
                      {editorDraft.skus.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            updateEditorDraft((prev) => ({
                              ...prev,
                              skus: prev.skus.filter((_, i) => i !== idx),
                            }))
                          }
                          className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 固定属性表单 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">
                  产品名称（工厂叫法 / 装箱单用）
                </span>
                <input
                  type="text"
                  value={editorDraft.specs.productName}
                  onChange={(e) =>
                    updateEditorDraft((prev) => ({
                      ...prev,
                      specs: { ...prev.specs, productName: e.target.value },
                    }))
                  }
                  placeholder="例如：衣钩 / 40cm圆七字管"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-bold text-indigo-800 mb-1">
                  开票品名（对账 / 退税开票用）
                </span>
                <input
                  type="text"
                  value={editorDraft.specs.invoiceProductName || ''}
                  onChange={(e) =>
                    updateEditorDraft((prev) => ({
                      ...prev,
                      specs: { ...prev.specs, invoiceProductName: e.target.value },
                    }))
                  }
                  placeholder="例如：毛巾架 / 五金挂件"
                  className="w-full h-9 px-2.5 rounded-lg border border-indigo-300 bg-indigo-50/20 text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">材质</span>
                <input
                  type="text"
                  value={editorDraft.specs.material}
                  onChange={(e) =>
                    updateEditorDraft((prev) => ({
                      ...prev,
                      specs: { ...prev.specs, material: e.target.value },
                    }))
                  }
                  placeholder="例如：304"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">开票单位</span>
                <input
                  type="text"
                  value={editorDraft.specs.invoiceUnit}
                  onChange={(e) =>
                    updateEditorDraft((prev) => ({
                      ...prev,
                      specs: { ...prev.specs, invoiceUnit: e.target.value },
                    }))
                  }
                  placeholder="套 / 个 / 支"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-bold text-indigo-800 mb-1">
                  基准未税单价 (RMB) / 税率%
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step="0.01"
                    value={numToStr(editorDraft.specs.unitPriceExclTax)}
                    onChange={(e) => {
                      const excl = strToOptNum(e.target.value);
                      const rate = normalizeTaxRate(editorDraft.specs.taxRate);
                      updateEditorDraft((prev) => ({
                        ...prev,
                        specs: {
                          ...prev.specs,
                          unitPriceExclTax: excl,
                          taxRate: rate,
                          invoiceUnitPrice: excl ? computeTaxIncludedPrice(excl, rate) : undefined,
                        },
                      }));
                    }}
                    placeholder="未税单价"
                    className="flex-1 h-9 px-2.5 rounded-lg border border-indigo-300 text-sm font-mono"
                  />
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    value={String(normalizeTaxRate(editorDraft.specs.taxRate))}
                    onChange={(e) => {
                      const rate = normalizeTaxRate(Number(e.target.value));
                      updateEditorDraft((prev) => {
                        const excl = prev.specs.unitPriceExclTax;
                        return {
                          ...prev,
                          specs: {
                            ...prev.specs,
                            taxRate: rate,
                            invoiceUnitPrice: excl
                              ? computeTaxIncludedPrice(excl, rate)
                              : prev.specs.invoiceUnitPrice,
                          },
                        };
                      });
                    }}
                    title="税率 (%)"
                    className="w-16 h-9 px-1.5 rounded-lg border border-slate-300 text-sm font-mono text-center"
                  />
                  <span className="text-xs font-mono font-bold text-emerald-700 whitespace-nowrap">
                    {editorDraft.specs.invoiceUnitPrice
                      ? `含税¥${editorDraft.specs.invoiceUnitPrice.toFixed(2)}`
                      : '%'}
                  </span>
                </div>
              </label>

              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">箱容 (套/箱)</span>
                <input
                  type="number"
                  value={numToStr(editorDraft.specs.packQty)}
                  onChange={(e) =>
                    updateEditorDraft((prev) => ({
                      ...prev,
                      specs: { ...prev.specs, packQty: strToOptNum(e.target.value) },
                    }))
                  }
                  placeholder="例如：50"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm font-mono"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">净重/箱 (KG)</span>
                <input
                  type="number"
                  step="0.1"
                  value={numToStr(editorDraft.specs.netWeightPerBox)}
                  onChange={(e) =>
                    updateEditorDraft((prev) => ({
                      ...prev,
                      specs: { ...prev.specs, netWeightPerBox: strToOptNum(e.target.value) },
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm font-mono"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">毛重/箱 (KG)</span>
                <input
                  type="number"
                  step="0.1"
                  value={numToStr(editorDraft.specs.grossWeightPerBox)}
                  onChange={(e) =>
                    updateEditorDraft((prev) => ({
                      ...prev,
                      specs: { ...prev.specs, grossWeightPerBox: strToOptNum(e.target.value) },
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm font-mono"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">关联供应商</span>
                <select
                  value={editorDraft.supplierId}
                  onChange={(e) =>
                    updateEditorDraft((prev) => ({ ...prev, supplierId: e.target.value }))
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="">不限定</option>
                  {data.suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code ? `${s.code} · ${s.name}` : s.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 p-3 bg-slate-50/70">
                <div className="text-xs font-bold text-slate-700 mb-2">外箱尺寸 (CM)</div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    step="0.5"
                    placeholder="长"
                    value={numToStr(editorDraft.specs.outerLengthCm)}
                    onChange={(e) =>
                      updateEditorDraft((prev) => ({
                        ...prev,
                        specs: { ...prev.specs, outerLengthCm: strToOptNum(e.target.value) },
                      }))
                    }
                    className="h-9 px-2 rounded border border-slate-300 bg-white font-mono text-sm"
                  />
                  <input
                    type="number"
                    step="0.5"
                    placeholder="宽"
                    value={numToStr(editorDraft.specs.outerWidthCm)}
                    onChange={(e) =>
                      updateEditorDraft((prev) => ({
                        ...prev,
                        specs: { ...prev.specs, outerWidthCm: strToOptNum(e.target.value) },
                      }))
                    }
                    className="h-9 px-2 rounded border border-slate-300 bg-white font-mono text-sm"
                  />
                  <input
                    type="number"
                    step="0.5"
                    placeholder="高"
                    value={numToStr(editorDraft.specs.outerHeightCm)}
                    onChange={(e) =>
                      updateEditorDraft((prev) => ({
                        ...prev,
                        specs: { ...prev.specs, outerHeightCm: strToOptNum(e.target.value) },
                      }))
                    }
                    className="h-9 px-2 rounded border border-slate-300 bg-white font-mono text-sm"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-3 bg-slate-50/70">
                <div className="text-xs font-bold text-slate-700 mb-2">内盒尺寸 (CM)</div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    step="0.5"
                    placeholder="长"
                    value={numToStr(editorDraft.specs.innerLengthMm)}
                    onChange={(e) =>
                      updateEditorDraft((prev) => ({
                        ...prev,
                        specs: { ...prev.specs, innerLengthMm: strToOptNum(e.target.value) },
                      }))
                    }
                    className="h-9 px-2 rounded border border-slate-300 bg-white font-mono text-sm"
                  />
                  <input
                    type="number"
                    step="0.5"
                    placeholder="宽"
                    value={numToStr(editorDraft.specs.innerWidthMm)}
                    onChange={(e) =>
                      updateEditorDraft((prev) => ({
                        ...prev,
                        specs: { ...prev.specs, innerWidthMm: strToOptNum(e.target.value) },
                      }))
                    }
                    className="h-9 px-2 rounded border border-slate-300 bg-white font-mono text-sm"
                  />
                  <input
                    type="number"
                    step="0.5"
                    placeholder="高"
                    value={numToStr(editorDraft.specs.innerHeightMm)}
                    onChange={(e) =>
                      updateEditorDraft((prev) => ({
                        ...prev,
                        specs: { ...prev.specs, innerHeightMm: strToOptNum(e.target.value) },
                      }))
                    }
                    className="h-9 px-2 rounded border border-slate-300 bg-white font-mono text-sm"
                  />
                </div>
              </div>
            </div>

            <label className="block">
              <span className="block text-xs font-bold text-slate-700 mb-1">包装 / 颜色 / 备注</span>
              <input
                type="text"
                value={editorDraft.specs.packagingNote}
                onChange={(e) =>
                  updateEditorDraft((prev) => ({
                    ...prev,
                    specs: { ...prev.specs, packagingNote: e.target.value },
                  }))
                }
                placeholder="例如：拉丝金/AQ包装"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
              />
            </label>
          </div>
        )}
      </Modal>

      {/* 合并为同款跨项目共享产品弹窗 */}
      <Modal
        open={confirmMergeOpen}
        onClose={() => setConfirmMergeOpen(false)}
        size="lg"
        title="手工合并为同款产品"
        subtitle="将系统未能自动识别的同款不同色型号手工合并为同一产品卡片，共享产品名称、开票品名、箱容及内外箱尺寸，并完整保留各颜色单价。"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmMergeOpen(false)}
              className="min-h-[38px] px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="confirm-manual-merge-btn"
              disabled={mergeMasterIds.length < 2 || !mergeTargetMasterId}
              onClick={handleConfirmMerge}
              className="min-h-[38px] px-5 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
            >
              确认合并为同款（{mergeMasterIds.length} 组）
            </button>
          </>
        }
      >
        {(() => {
          const selectedMastersList = mergeMasterIds
            .map((mid) => data.productMasters.find((x) => x.id === mid))
            .filter((m): m is ProductMaster => Boolean(m));
          const allMergeSkus = data.productSkus.filter((s) =>
            mergeMasterIds.includes(s.masterId)
          );
          const candidateMasters = data.productMasters
            .filter((m) => !mergeMasterIds.includes(m.id))
            .filter((m) => {
              const q = mergeSearchText.trim().toLowerCase();
              if (!q) return false;
              const mSkus = data.productSkus.filter((s) => s.masterId === m.id);
              const hay = [
                m.baseModel,
                m.masterCode,
                m.productName,
                m.invoiceProductName,
                ...mSkus.map((s) => s.modelCode),
              ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();
              return hay.includes(q);
            })
            .slice(0, 8);

          // Check if two different merged masters share the same target color & both have prices (hint user to pick distinct colors!)
          const colorPriceSources = new Map<ProductColorKey, Set<string>>();
          for (const s of allMergeSkus) {
            const cKey =
              mergeSkuColors[s.id] ||
              s.manualColorKey ||
              s.colorKey ||
              parseSkuCoding(s.modelCode, s.projectCode).colorKey;
            const srcMaster = data.productMasters.find((m) => m.id === s.masterId);
            const oldCKey = s.manualColorKey || s.colorKey || parseSkuCoding(s.modelCode, s.projectCode).colorKey;
            const hasP = Boolean(
              srcMaster &&
                (listColorSupplierPrices(srcMaster, oldCKey).some(
                  (p) => p.unitPriceExclTax && p.unitPriceExclTax > 0
                ) ||
                  (srcMaster.unitPriceExclTax ?? 0) > 0)
            );
            if (hasP) {
              const set = colorPriceSources.get(cKey) || new Set<string>();
              set.add(s.masterId);
              colorPriceSources.set(cKey, set);
            }
          }
          const hasColorPriceCollision = Array.from(colorPriceSources.values()).some(
            (set) => set.size > 1
          );

          return (
            <div className="space-y-3.5" data-testid="manual-merge-modal">
              {/* 添加更多产品一起合并（支持从单张卡片点「更多 -> 手工合并同款」进入） */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700">
                    1. 参与合并的产品卡片（点击单选决定优先保留哪张卡片的已填参数，空白项自动互补）
                  </span>
                  <div className="relative w-56">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      data-testid="merge-add-search-input"
                      value={mergeSearchText}
                      onChange={(e) => setMergeSearchText(e.target.value)}
                      placeholder="搜型号再加入合并..."
                      className="w-full h-7 pl-7 pr-2 rounded-md border border-slate-300 bg-white text-xs"
                    />
                  </div>
                </div>

                {candidateMasters.length > 0 && (
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-1.5 flex flex-wrap gap-1.5">
                    {candidateMasters.map((cm) => {
                      const cSkus = data.productSkus.filter((s) => s.masterId === cm.id);
                      const cBase = resolveMasterBaseModel(cm, cSkus);
                      return (
                        <button
                          key={cm.id}
                          type="button"
                          onClick={() => {
                            setMergeMasterIds((prev) => [...prev, cm.id]);
                            setMergeSkuColors((prev) => {
                              const next = { ...prev };
                              for (const s of cSkus) {
                                const parsed = parseSkuCoding(s.modelCode, s.projectCode);
                                next[s.id] = s.manualColorKey || s.colorKey || parsed.colorKey;
                              }
                              return next;
                            });
                            setMergeSearchText('');
                          }}
                          className="px-2 py-1 rounded bg-white border border-indigo-300 hover:bg-indigo-100 text-xs font-mono font-bold text-indigo-900 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          {cBase}
                          {cm.productName ? (
                            <span className="font-sans font-normal text-slate-600">
                              · {cm.productName}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {selectedMastersList.map((m) => {
                    const mSkus = data.productSkus.filter((s) => s.masterId === m.id);
                    const mBase = resolveMasterBaseModel(m, mSkus);
                    return (
                      <div
                        key={m.id}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border ${
                          mergeTargetMasterId === m.id
                            ? 'border-violet-600 bg-violet-50/70'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                          <input
                            type="radio"
                            name="mergeMasterTarget"
                            checked={mergeTargetMasterId === m.id}
                            onChange={() => {
                              setMergeTargetMasterId(m.id);
                              setMergeBaseModelInput(mBase);
                            }}
                            className="mt-0.5 accent-violet-600"
                          />
                          <div className="text-xs space-y-0.5 min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              <span className="font-mono text-violet-900 mr-1.5">{mBase}</span>
                              {m.productName || m.invoiceProductName || ''}
                              <span className="text-slate-500 font-normal ml-1">
                                （{mSkus.map((s) => `${s.projectCode}:${s.modelCode}`).join('、')}）
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600 font-mono">
                              箱容 {m.packQty ?? '—'} · 外箱{' '}
                              {formatDimensions(m.outerLengthCm, m.outerWidthCm, m.outerHeightCm, 'CM')} · 内盒{' '}
                              {formatDimensions(m.innerLengthMm, m.innerWidthMm, m.innerHeightMm, 'CM')}
                            </div>
                          </div>
                        </label>
                        {selectedMastersList.length > 1 && (
                          <button
                            type="button"
                            title="移出本次合并"
                            onClick={() => {
                              const nextIds = mergeMasterIds.filter((id) => id !== m.id);
                              setMergeMasterIds(nextIds);
                              if (mergeTargetMasterId === m.id && nextIds[0]) {
                                setMergeTargetMasterId(nextIds[0]);
                              }
                            }}
                            className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 合并后主型号命名 */}
              <div className="flex items-center gap-2.5 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <label className="text-xs font-bold text-slate-700 whitespace-nowrap">
                  2. 合并后主型号：
                </label>
                <input
                  type="text"
                  data-testid="merge-base-model-input"
                  value={mergeBaseModelInput}
                  onChange={(e) => setMergeBaseModelInput(e.target.value)}
                  placeholder="如 KS6845-1"
                  className="h-7 px-2.5 w-52 rounded border border-slate-300 bg-white font-mono text-xs font-bold text-slate-900"
                />
                <span className="text-[11px] text-slate-500">
                  合并后永久生效，刷新或自动归组不会拆分
                </span>
              </div>

              {/* 各型号颜色归属设置（避免同色覆盖不同颜色单价） */}
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-700">
                  3. 确认各型号颜色归属（不同颜色将独立保留各自的未税单价）
                </div>
                {hasColorPriceCollision && (
                  <div className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-[11px] font-semibold text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                    检测到两个待合并型号目前归属同一颜色且均有单价，建议在下方为它们分别指定对应颜色（如镜光 / 喷漆哑黑），避免单价冲突。
                  </div>
                )}
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-52 overflow-y-auto bg-white">
                  {allMergeSkus.map((sku) => {
                    const srcMaster = data.productMasters.find((m) => m.id === sku.masterId);
                    const oldColor =
                      sku.manualColorKey ||
                      sku.colorKey ||
                      parseSkuCoding(sku.modelCode, sku.projectCode).colorKey;
                    const curColor = mergeSkuColors[sku.id] || oldColor;
                    const priceList = srcMaster
                      ? listColorSupplierPrices(srcMaster, oldColor)
                      : [];
                    const priceSummary = priceList
                      .filter((p) => p.unitPriceExclTax && p.unitPriceExclTax > 0)
                      .map((p) => {
                        const supDisp = resolveSupplierDisplay(data.suppliers, {
                          supplierId: p.supplierId,
                          supplierName: p.supplierName,
                        });
                        return `${supDisp.displayLabel}: ¥${p.unitPriceExclTax!.toFixed(2)}`;
                      })
                      .join(' / ');
                    return (
                      <div
                        key={sku.id}
                        className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[10px] font-bold shrink-0">
                            {sku.projectCode}
                          </span>
                          <span className="font-mono font-bold text-slate-900 truncate">
                            {sku.modelCode}
                          </span>
                          {priceSummary ? (
                            <span className="text-[11px] font-mono text-indigo-800 bg-indigo-50 px-1.5 py-0.5 rounded truncate">
                              {priceSummary}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">暂无单价</span>
                          )}
                        </div>
                        <select
                          aria-label={`设置 ${sku.modelCode} 颜色`}
                          data-testid={`merge-sku-color-${sku.modelCode}`}
                          value={curColor}
                          onChange={(e) =>
                            setMergeSkuColors((prev) => ({
                              ...prev,
                              [sku.id]: e.target.value as ProductColorKey,
                            }))
                          }
                          className="h-7 px-2 rounded border border-slate-300 bg-white text-xs font-medium text-slate-800 shrink-0"
                        >
                          {PRODUCT_COLOR_CATALOG.map((c) => (
                            <option key={c.key} value={c.key}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}
      </Modal>

      <ConfirmModal
        open={Boolean(confirmDeleteSku)}
        title="确认删除产品型号"
        message={
          confirmDeleteSku
            ? `确定删除项目「${confirmDeleteSku.projectCode}」下的型号「${confirmDeleteSku.modelCode}」吗？此操作不会删除历史订单数据。`
            : ''
        }
        danger
        onConfirm={async () => {
          if (!confirmDeleteSku) return;
          const res = await deleteProductSku(confirmDeleteSku.id);
          setConfirmDeleteSku(null);
          showFeedback(res.ok ? 'success' : 'error', res.message);
        }}
        onCancel={() => setConfirmDeleteSku(null)}
      />

      <ConfirmModal
        open={Boolean(confirmDeleteMaster)}
        title="确认删除整组产品主档"
        message={
          confirmDeleteMaster
            ? `确定删除原始型号「${confirmDeleteMaster.baseModel}」及其关联的 ${confirmDeleteMaster.skuCount} 个 SKU 型号吗？此操作不会影响已有历史订单数据。`
            : ''
        }
        danger
        onConfirm={async () => {
          if (!confirmDeleteMaster) return;
          const res = await deleteProductMaster(confirmDeleteMaster.master.id);
          setConfirmDeleteMaster(null);
          showFeedback(res.ok ? 'success' : 'error', res.message);
        }}
        onCancel={() => setConfirmDeleteMaster(null)}
      />

      {/* 产品图片大图预览与更换弹窗 */}
      <Modal
        open={Boolean(previewMaster && previewMaster.imageDataUrl)}
        onClose={() => setPreviewImageMasterId(null)}
        size="md"
        title={
          previewMaster
            ? `产品图片预览 · ${resolveMasterBaseModel(previewMaster)}`
            : '产品图片预览'
        }
        footer={
          previewMaster ? (
            <>
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await updateProductMasterImage(
                        previewMaster.id,
                        undefined,
                        undefined
                      );
                      setPreviewImageMasterId(null);
                      showFeedback(res.ok ? 'success' : 'error', res.message);
                    }}
                    className="min-h-[38px] px-4 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-sm font-semibold cursor-pointer"
                  >
                    移除图片
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const id = previewMaster.id;
                      setPreviewImageMasterId(null);
                      triggerUploadMasterImage(id);
                    }}
                    className="min-h-[38px] px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    更换图片
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setPreviewImageMasterId(null)}
                className="min-h-[38px] px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold cursor-pointer"
              >
                关闭
              </button>
            </>
          ) : undefined
        }
      >
        {previewMaster?.imageDataUrl && (
          <div className="flex flex-col items-center gap-3">
            <img
              src={previewMaster.imageDataUrl}
              alt={previewMaster.masterCode}
              className="max-h-[420px] w-auto object-contain rounded-lg border border-slate-200 bg-white"
            />
            <div className="text-xs text-slate-500">
              {previewMaster.productName || previewMaster.invoiceProductName || previewMaster.masterCode}
            </div>
          </div>
        )}
      </Modal>

      <datalist id="product-supplier-options">
        {data.suppliers.map((s) => (
          <option key={s.id} value={s.name} />
        ))}
      </datalist>

      <datalist id="quote-supplier-options">
        {data.suppliers.map((s) => (
          <option key={s.id} value={s.name}>
            {s.code ? `${s.code} · ${s.name}` : s.name}
          </option>
        ))}
      </datalist>

      {/* 报价单极速导入确认弹窗（支持填写/指定供应商 + 型号 + 未税价） */}
      <Modal
        open={Boolean(quotePreview)}
        onClose={() => {
          if (!quotePreview?.submitting) setQuotePreview(null);
        }}
        title={`报价单极速导入确认 · ${quotePreview?.parsed.fileName || ''}`}
        size="xl"
        footer={
          quotePreview ? (() => {
            const typedSup = quotePreview.supplierInput.trim();
            const allRowsHaveSupplier = quotePreview.parsed.rows.every((r) => {
              const n = (r.supplierName || '').trim();
              return n !== '' && n !== '未指定';
            });
            const missingSupplier = !typedSup && !allRowsHaveSupplier;
            return (
              <>
                <button
                  type="button"
                  disabled={quotePreview.submitting}
                  onClick={() => setQuotePreview(null)}
                  className="min-h-[38px] px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={quotePreview.submitting || missingSupplier}
                  onClick={() => void handleConfirmQuoteImport()}
                  className="min-h-[38px] px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  {quotePreview.submitting ? '导入中...' : '确认导入未税价'}
                </button>
              </>
            );
          })() : undefined
        }
      >
        {quotePreview && (() => {
          const typedSup = quotePreview.supplierInput.trim();
          const matchedSup = typedSup
            ? matchSupplierRecord(data.suppliers, { supplierName: typedSup })
            : undefined;
          const overrideSupName = matchedSup?.name || typedSup;
          const overrideSupId = matchedSup?.id;
          const allRowsHaveSupplier = quotePreview.parsed.rows.every((r) => {
            const n = (r.supplierName || '').trim();
            return n !== '' && n !== '未指定';
          });
          const missingSupplier = !overrideSupName && !allRowsHaveSupplier;

          return (
          <div className="space-y-3" data-testid="quote-preview-modal">
            <div className="flex flex-wrap items-center justify-between gap-2.5 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 text-xs text-indigo-950">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <label className="inline-flex items-center gap-1.5 font-bold">
                  <span className="whitespace-nowrap">导入供应商</span>
                  <input
                    type="text"
                    list="quote-supplier-options"
                    data-testid="quote-supplier-input"
                    value={quotePreview.supplierInput}
                    onChange={(e) =>
                      setQuotePreview((prev) =>
                        prev ? { ...prev, supplierInput: e.target.value } : null
                      )
                    }
                    placeholder={allRowsHaveSupplier ? '留空按行匹配，或填名称/编码覆盖' : '请填写供应商名称或编码'}
                    className={`w-44 h-7 px-2 rounded border bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400 ${
                      missingSupplier ? 'border-amber-500 bg-amber-50/40' : 'border-indigo-300'
                    }`}
                  />
                </label>
                {matchedSup ? (
                  <span
                    data-testid="quote-supplier-matched-badge"
                    className="px-1.5 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-900 font-mono text-[11px] font-bold whitespace-nowrap"
                  >
                    已关联 {matchedSup.code ? `${matchedSup.code} · ` : ''}{matchedSup.name}
                  </span>
                ) : overrideSupName ? (
                  <span
                    data-testid="quote-supplier-matched-badge"
                    className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-bold whitespace-nowrap"
                  >
                    将按「{overrideSupName}」导入
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-amber-800 whitespace-nowrap">
                    请填写供应商确定报价归属
                  </span>
                )}
                <span>
                  有效行：<strong>{quotePreview.parsed.rows.length}</strong> 行
                </span>
                {quotePreview.parsed.skippedRowCount > 0 && (
                  <span className="text-amber-800">
                    跳过无价行：{quotePreview.parsed.skippedRowCount}
                  </span>
                )}
                <span className="text-slate-600">仅更新未税价（不影响箱规、品名与其他供应商报价）</span>
              </div>
              <label className="inline-flex items-center gap-1.5 font-bold shrink-0">
                <span>默认税率</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  value={quotePreview.taxRate}
                  onChange={(e) =>
                    setQuotePreview((prev) =>
                      prev ? { ...prev, taxRate: e.target.value } : null
                    )
                  }
                  className="w-16 h-7 px-1.5 rounded border border-indigo-300 bg-white font-mono text-center text-xs"
                />
                <span>%</span>
              </label>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[380px]">
              <table className="w-full text-center border-collapse text-xs">
                <thead className="bg-slate-100 text-slate-700 font-bold sticky top-0">
                  <tr>
                    <th className="py-2 px-2.5 border-b border-slate-200">供应商</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 text-left">关联型号 (ACA/AQ/NOR)</th>
                    <th className="py-2 px-2.5 border-b border-slate-200">颜色</th>
                    <th className="py-2 px-2.5 border-b border-slate-200">价格来源</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 text-right">未税价(¥)</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 text-right">含税开票价(¥)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {quotePreview.parsed.rows.map((row) => {
                    const effRate = normalizeTaxRate(
                      quotePreview.taxRate.trim() !== ''
                        ? Number(quotePreview.taxRate)
                        : DEFAULT_TAX_RATE
                    );
                    const effIncl = computeTaxIncludedPrice(row.unitPriceExclTax, effRate) ?? 0;
                    const primaryColor = row.modelCodes[0]?.colorLabel || '—';
                    const rawRowSup = (row.supplierName || '').trim();
                    const rowSupName =
                      overrideSupName || (rawRowSup !== '未指定' ? rawRowSup : '');
                    const rowSupId = overrideSupName ? overrideSupId : row.supplierId;
                    return (
                      <tr key={`${row.rowIndex}-${row.supplierName}`} className="hover:bg-slate-50">
                        <td className="py-1.5 px-2.5 font-mono font-bold text-sky-900 whitespace-nowrap">
                          {(() => {
                            if (!rowSupName) {
                              return <span className="text-amber-700">待填写</span>;
                            }
                            const sd = resolveSupplierDisplay(data.suppliers, {
                              supplierId: rowSupId,
                              supplierName: rowSupName,
                            });
                            return (
                              <span title={sd.tooltip}>
                                {sd.hasCode ? `${sd.code} · ${sd.supplierName}` : sd.displayLabel}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="py-1.5 px-2.5 text-left">
                          <div className="flex flex-wrap gap-1">
                            {row.modelCodes.map((mc) => (
                              <span
                                key={`${row.rowIndex}-${mc.modelCode}`}
                                className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono font-bold text-slate-900"
                              >
                                <span className="text-[10px] text-slate-500 mr-1">
                                  {mc.codingSystem}
                                </span>
                                {mc.modelCode}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">
                          {primaryColor}
                        </td>
                        <td className="py-1.5 px-2.5 whitespace-nowrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                              row.priceSource === 'new'
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {row.priceSource === 'new'
                              ? '新价'
                              : row.priceSource === 'current'
                                ? '现价'
                                : '报价'}
                          </span>
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono font-bold text-indigo-900 tabular-nums">
                          ¥{row.unitPriceExclTax.toFixed(2)}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono font-bold text-emerald-800 tabular-nums">
                          ¥{effIncl.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          );
        })()}
      </Modal>

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
