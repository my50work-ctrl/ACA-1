import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import type {
  AlertRecord,
  AlertType,
  AppDataState,
  ColorPriceSpec,
  ComputedOrderItem,
  ImportBatch,
  InvoiceArchive,
  InvoiceCatalogEntry,
  ModulePermissionMap,
  MovementType,
  OperationLog,
  OrderItem,
  PackingListArchive,
  PendingImportPayload,
  PendingImportRecord,
  PendingImportType,
  PendingProductBatch,
  PendingProductReviewItem,
  PermissionAction,
  PermissionModuleKey,
  ProductColorKey,
  ProductMaster,
  ProductSkuEntry,
  ProductSpecs,
  ProjectTeam,
  PurchaseOrder,
  PurchaseOrderArchive,
  ReconciliationArchive,
  ReconciliationLineItem,
  StockMovement,
  Supplier,
  TailCancellation,
  UrgentOrderEntry,
  UrgentPriority,
  UserAccount,
  UserRole,
  VersionSnapshot,
  VersionSnapshotData,
} from '../types';
import {
  addDaysToDate,
  computeAllOrderItems,
  deriveItemStatus,
  getTodayDateStr,
  makeSafeId,
} from '../utils/orderMath';
import { createAdminPasswordConfig, verifyAdminPassword } from '../utils/adminSecurity';
import type { FullBackupPackage } from '../utils/dataTransfer';
import { deleteBinaryFile, importBinaryFiles, saveBinaryFile } from '../utils/fileVault';
import { fetchRemoteState, saveRemoteState } from '../utils/apiClient';
import { makeInvoiceCatalogKey } from '../utils/reconciliationBilling';
import {
  BUILTIN_ADMIN_ACCOUNT_ID,
  createAccountPasswordCredentials,
  ensureAccountsList,
  hasModulePermission,
  normalizePermissions,
  verifyAccountPassword,
} from '../utils/permissions';
import {
  EMPTY_PRODUCT_SPECS,
  isMisarchivedQuotePackingRecord,
  linkSkusToSharedMaster,
  syncOrderItemsToProductCatalog,
} from '../utils/productCatalog';
import {
  autoGroupMastersBySkuCoding,
  parseSkuCoding,
  resolveMasterBaseModel,
} from '../utils/skuCoding';
import {
  collectMasterLinkedSuppliers,
  computeTaxIncludedPrice,
  DEFAULT_TAX_RATE,
  getSupplierTaxRate,
  hasPositivePrice,
  linkColorSupplierWithoutOverwritingPrice,
  matchSupplierRecord,
  normalizePriceSpec,
  normalizeTaxRate,
  resolveMasterColorPricing,
  upsertColorSupplierPrice,
} from '../utils/productPricing';
import {
  applyInvoiceMarksToReconciliations,
  removeInvoiceMarksFromReconciliations,
} from '../utils/invoiceParser';
import { sheetToMatrixWithIsoDates } from '../utils/excelUtils';
import { verifyPOOriginalFileForSpecificOrder } from '../utils/poFileMatcher';

const LOCAL_STORAGE_KEY = 'oms_v1_demo_state';
const ACTIVE_ACCOUNT_KEY = 'oms_active_account_id_v1';
const DEMO_PURGE_FLAG = 'oms_demo_purged_v2';
const MAX_SNAPSHOTS = 20;

const KNOWN_DEMO_SUPPLIER_IDS = new Set(['sup_chuangxiang', 'sup_hongda', 'sup_shunda']);
const KNOWN_DEMO_ORDER_IDS = new Set([
  'ord_tsi_20260709',
  'ord_aq_20260910',
  'ord_ctn_20260815',
  'ord_nor_20261101',
]);
const KNOWN_DEMO_ITEM_IDS = new Set([
  'item_buyg_1',
  'item_buyg_2',
  'item_aq_over',
  'item_aq_open',
  'item_ctn_cancel',
  'item_ctn_part',
  'item_nor_full',
]);
const KNOWN_DEMO_MOVEMENT_IDS = new Set([
  'mv_1',
  'mv_2',
  'mv_3',
  'mv_4',
  'mv_5',
  'mv_6',
  'mv_7',
  'mv_8',
  'mv_9',
  'mv_10',
]);
const KNOWN_DEMO_TAIL_IDS = new Set(['tc_1']);
const KNOWN_DEMO_ALERT_IDS = new Set(['al_1']);
const KNOWN_DEMO_LOG_IDS = new Set(['log_1', 'log_2']);
const KNOWN_DEMO_PROJECT_IDS = new Set([
  'prj_AQ',
  'prj_TSI',
  'prj_MAC',
  'prj_MHW',
  'prj_NOR',
  'prj_NZ',
]);

function createEmptyData(): AppDataState {
  return {
    suppliers: [],
    projects: [],
    orders: [],
    orderItems: [],
    stockMovements: [],
    tailCancellations: [],
    alerts: [],
    importBatches: [],
    operationLogs: [],
    pendingImports: [],
    poArchives: [],
    reconciliationArchives: [],
    invoiceArchives: [],
    invoiceCatalog: {},
    accounts: ensureAccountsList([]),
    productMasters: [],
    productSkus: [],
    pendingProductBatches: [],
    packingListArchives: [],
    urgentOrders: [],
    versionSnapshots: [],
    version: 1,
    lastUpdatedAt: new Date().toISOString(),
    adminPassword: null,
  };
}

function cloneSnapshotData(state: AppDataState): VersionSnapshotData {
  return {
    suppliers: state.suppliers.map((s) => ({ ...s })),
    projects: state.projects.map((p) => ({ ...p })),
    orders: state.orders.map((o) => ({ ...o })),
    orderItems: state.orderItems.map((i) => ({ ...i })),
    stockMovements: state.stockMovements.map((m) => ({ ...m })),
    tailCancellations: state.tailCancellations.map((c) => ({ ...c })),
  };
}

function purgeKnownDemoRecords(parsed: AppDataState): AppDataState {
  const orders = parsed.orders.filter((o) => !KNOWN_DEMO_ORDER_IDS.has(o.id));
  const orderItems = parsed.orderItems.filter(
    (i) => !KNOWN_DEMO_ITEM_IDS.has(i.id) && !KNOWN_DEMO_ORDER_IDS.has(i.orderId)
  );
  const stockMovements = parsed.stockMovements.filter(
    (m) =>
      !KNOWN_DEMO_MOVEMENT_IDS.has(m.id) &&
      !KNOWN_DEMO_ORDER_IDS.has(m.orderId) &&
      !KNOWN_DEMO_ITEM_IDS.has(m.orderItemId)
  );
  const tailCancellations = parsed.tailCancellations.filter(
    (c) =>
      !KNOWN_DEMO_TAIL_IDS.has(c.id) &&
      !KNOWN_DEMO_ORDER_IDS.has(c.orderId) &&
      !KNOWN_DEMO_ITEM_IDS.has(c.orderItemId)
  );
  const alerts = parsed.alerts.filter((a) => !KNOWN_DEMO_ALERT_IDS.has(a.id));
  const operationLogs = parsed.operationLogs.filter((l) => !KNOWN_DEMO_LOG_IDS.has(l.id));

  // Keep any demo supplier/project ONLY if user-imported real orders reference it
  const usedSupplierIds = new Set(orders.map((o) => o.supplierId));
  const suppliers = parsed.suppliers.filter(
    (s) => !KNOWN_DEMO_SUPPLIER_IDS.has(s.id) || usedSupplierIds.has(s.id)
  );

  const usedProjectCodes = new Set([
    ...orders.map((o) => o.projectCode.toUpperCase()),
    ...orderItems.map((i) => i.projectCode.toUpperCase()),
  ]);
  const projects = parsed.projects.filter(
    (p) => !KNOWN_DEMO_PROJECT_IDS.has(p.id) || usedProjectCodes.has(p.code.toUpperCase())
  );

  return {
    ...parsed,
    suppliers,
    projects,
    orders,
    orderItems,
    stockMovements,
    tailCancellations,
    alerts,
    operationLogs,
  };
}

function normalizeLoadedState(raw: Partial<AppDataState>): AppDataState {
  const base = createEmptyData();
  return {
    suppliers: Array.isArray(raw.suppliers) ? raw.suppliers : base.suppliers,
    projects: Array.isArray(raw.projects) ? raw.projects : base.projects,
    orders: Array.isArray(raw.orders) ? raw.orders : base.orders,
    orderItems: Array.isArray(raw.orderItems) ? raw.orderItems : base.orderItems,
    stockMovements: Array.isArray(raw.stockMovements) ? raw.stockMovements : base.stockMovements,
    tailCancellations: Array.isArray(raw.tailCancellations)
      ? raw.tailCancellations
      : base.tailCancellations,
    alerts: Array.isArray(raw.alerts) ? raw.alerts : base.alerts,
    importBatches: Array.isArray(raw.importBatches) ? raw.importBatches : base.importBatches,
    operationLogs: Array.isArray(raw.operationLogs) ? raw.operationLogs : base.operationLogs,
    pendingImports: Array.isArray(raw.pendingImports) ? raw.pendingImports : base.pendingImports,
    poArchives: Array.isArray(raw.poArchives) ? raw.poArchives : base.poArchives,
    reconciliationArchives: Array.isArray(raw.reconciliationArchives)
      ? raw.reconciliationArchives
      : base.reconciliationArchives,
    invoiceArchives: Array.isArray(raw.invoiceArchives)
      ? raw.invoiceArchives
      : base.invoiceArchives,
    invoiceCatalog:
      raw.invoiceCatalog && typeof raw.invoiceCatalog === 'object' && !Array.isArray(raw.invoiceCatalog)
        ? (raw.invoiceCatalog as Record<string, InvoiceCatalogEntry>)
        : base.invoiceCatalog,
    accounts: ensureAccountsList(raw.accounts),
    ...(() => {
      const orderItems = Array.isArray(raw.orderItems) ? raw.orderItems : base.orderItems;
      const invoiceCatalog =
        raw.invoiceCatalog && typeof raw.invoiceCatalog === 'object' && !Array.isArray(raw.invoiceCatalog)
          ? (raw.invoiceCatalog as Record<string, InvoiceCatalogEntry>)
          : base.invoiceCatalog;
      const existingSkus = Array.isArray(raw.productSkus) ? raw.productSkus : [];
      const rawMasters = Array.isArray(raw.productMasters) ? raw.productMasters : [];
      const existingMasters: ProductMaster[] = rawMasters.map((m) => {
        if (typeof m.invoiceProductName === 'string') return m;
        // Legacy migration: keep factory productName untouched; pull invoiceProductName from invoiceCatalog if present
        const boundSku = existingSkus.find((s) => s.masterId === m.id);
        const skuModel = (boundSku?.modelCode || m.masterCode || '').trim().toUpperCase();
        const supId = boundSku?.supplierId || m.supplierId || '';
        const catEntry =
          (supId && skuModel ? invoiceCatalog[`${supId}::${skuModel}`] : undefined) ||
          (skuModel
            ? Object.values(invoiceCatalog).find(
                (e) => e.modelCode.trim().toUpperCase() === skuModel
              )
            : undefined);
        return {
          ...m,
          invoiceProductName: catEntry?.productName || '',
        };
      });
      const stockMovements = Array.isArray(raw.stockMovements)
        ? raw.stockMovements
        : base.stockMovements;
      // Split over-merged legacy families (e.g. 2147-1) & merge duplicate baseModel masters (e.g. AC6313 & AC6313B) FIRST
      // so packQty backfilling from order/stock notes attaches strictly to each exact variant master.
      const preGrouped = autoGroupMastersBySkuCoding(existingMasters, existingSkus);
      const synced = syncOrderItemsToProductCatalog(
        orderItems,
        preGrouped.masters,
        preGrouped.skus,
        invoiceCatalog,
        new Date().toISOString(),
        stockMovements
      );
      const finalGrouped =
        synced.addedCount > 0
          ? autoGroupMastersBySkuCoding(synced.masters, synced.skus)
          : { masters: synced.masters, skus: synced.skus };
      return {
        productMasters: finalGrouped.masters,
        productSkus: finalGrouped.skus,
      };
    })(),
    pendingProductBatches: Array.isArray(raw.pendingProductBatches)
      ? raw.pendingProductBatches.map((b) => ({
          ...b,
          items: Array.isArray(b.items)
            ? b.items.map((it) => ({
                ...it,
                specs: {
                  ...EMPTY_PRODUCT_SPECS,
                  ...it.specs,
                  invoiceProductName: it.specs?.invoiceProductName ?? '',
                },
              }))
            : [],
        }))
      : base.pendingProductBatches,
    packingListArchives: Array.isArray(raw.packingListArchives)
      ? raw.packingListArchives.filter((a) => !isMisarchivedQuotePackingRecord(a))
      : base.packingListArchives,
    urgentOrders: Array.isArray(raw.urgentOrders)
      ? raw.urgentOrders
      : base.urgentOrders,
    versionSnapshots: Array.isArray(raw.versionSnapshots)
      ? raw.versionSnapshots
      : base.versionSnapshots,
    version:
      typeof raw.version === 'number' && Number.isFinite(raw.version) && raw.version > 0
        ? Math.floor(raw.version)
        : 1,
    lastUpdatedAt:
      typeof raw.lastUpdatedAt === 'string' && raw.lastUpdatedAt
        ? raw.lastUpdatedAt
        : base.lastUpdatedAt,
    adminPassword:
      raw.adminPassword &&
      typeof raw.adminPassword.salt === 'string' &&
      typeof raw.adminPassword.hash === 'string'
        ? raw.adminPassword
        : null,
  };
}

function loadLocalData(): AppDataState {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      const empty = createEmptyData();
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(empty));
      window.localStorage.setItem(DEMO_PURGE_FLAG, '1');
      return empty;
    }
    const parsed = normalizeLoadedState(JSON.parse(raw) as Partial<AppDataState>);
    const alreadyPurged = window.localStorage.getItem(DEMO_PURGE_FLAG) === '1';
    if (!alreadyPurged) {
      const cleaned = purgeKnownDemoRecords(parsed);
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(cleaned));
      window.localStorage.setItem(DEMO_PURGE_FLAG, '1');
      return cleaned;
    }
    return parsed;
  } catch {
    return createEmptyData();
  }
}

function saveLocalData(state: AppDataState): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // If quota exceeded due to large snapshots, trim oldest snapshots and retry once
    try {
      const trimmed: AppDataState = {
        ...state,
        versionSnapshots: state.versionSnapshots.slice(0, 5),
      };
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Ignore unrecoverable quota error
    }
  }
}

function clampStr(val: string | undefined | null, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

export interface DataContextValue {
  loading: boolean;
  currentRole: UserRole;
  operatorName: string;
  activeAccount: UserAccount;
  can: (module: PermissionModuleKey, action: PermissionAction) => boolean;
  loginAccount: (username: string, password: string) => Promise<{ ok: boolean; message: string }>;
  switchAccountDirect: (accountId: string) => void;
  saveAccount: (input: {
    id?: string;
    username: string;
    displayName: string;
    password?: string;
    active: boolean;
    permissions: ModulePermissionMap;
    note?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  deleteAccount: (accountId: string) => Promise<{ ok: boolean; message: string }>;

  data: AppDataState;
  computedItems: ComputedOrderItem[];
  pendingAlertCount: number;
  pendingImportCount: number;
  pendingProductCount: number;
  feedbackBanner: { type: 'success' | 'error' | 'warning'; text: string } | null;
  showFeedback: (type: 'success' | 'error' | 'warning', text: string) => void;
  clearFeedback: () => void;

  // Password & Version Rollback
  hasAdminPassword: boolean;
  setAdminPassword: (newPassword: string) => Promise<{ ok: boolean; message: string }>;
  checkAdminPassword: (password: string) => Promise<boolean>;
  rollbackToSnapshot: (snapshotId: string) => Promise<{ ok: boolean; message: string }>;

  // Dangerous Clear Operations
  clearAllOrders: () => Promise<{ ok: boolean; message: string }>;
  clearAllInventory: () => Promise<{ ok: boolean; message: string }>;

  // Full Backup Restore
  importFullBackup: (backup: FullBackupPackage) => Promise<{ ok: boolean; message: string }>;

  // Staging Review Queue (待审核缓存区)
  submitPendingImport: (input: {
    importType: PendingImportType;
    fileName: string;
    supplierName: string;
    orderNo: string;
    errorCount: number;
    sourceFileId?: string;
    sourceFileSize?: number;
    sourceFileMimeType?: string;
    payload: PendingImportPayload;
  }) => Promise<{ ok: boolean; message: string; pendingId: string }>;
  removePendingImportRow: (pendingId: string, rowId: string) => void;
  rejectPendingImport: (pendingId: string, reason?: string) => Promise<{ ok: boolean; message: string }>;
  approvePendingImport: (pendingId: string) => Promise<{ ok: boolean; message: string }>;

  // Purchase Order Archive & Monthly Reconciliation Archives
  attachOrderArchiveFile: (
    orderId: string,
    file: File
  ) => Promise<{ ok: boolean; message: string }>;
  batchAssignVerifiedPOFiles: (
    assignments: { orderId: string; file: File }[]
  ) => Promise<{ ok: boolean; count: number; message: string }>;
  replacePOArchiveFile: (
    archiveId: string,
    file: File
  ) => Promise<{ ok: boolean; message: string }>;
  deletePOArchive: (archiveId: string) => Promise<{ ok: boolean; message: string }>;
  saveReconciliationArchive: (input: {
    yearMonth: string;
    title: string;
    supplierId: string;
    supplierName: string;
    supplierFullName: string;
    projectCodes: string[];
    items: ReconciliationLineItem[];
    totalQty: number;
    totalAmount: number;
    fileId: string;
    fileName: string;
    fileSize: number;
    triggerMode: 'auto_monthly' | 'manual';
    note?: string;
  }) => Promise<{ ok: boolean; message: string; archive: ReconciliationArchive }>;
  replaceReconciliationArchiveFile: (
    archiveId: string,
    file: File
  ) => Promise<{ ok: boolean; message: string }>;
  deleteReconciliationArchive: (archiveId: string) => Promise<{ ok: boolean; message: string }>;
  saveInvoiceArchive: (
    input: Omit<InvoiceArchive, 'id' | 'uploadedAt' | 'uploadedBy'>
  ) => Promise<{ ok: boolean; message: string; archive: InvoiceArchive }>;
  replaceInvoiceArchiveFile: (
    archiveId: string,
    file: File
  ) => Promise<{ ok: boolean; message: string }>;
  deleteInvoiceArchive: (archiveId: string) => Promise<{ ok: boolean; message: string }>;
  saveInvoiceCatalogDraft: (
    supplierId: string,
    entries: {
      modelCode: string;
      productName: string;
      unit: string;
      unitPriceExclTax?: number;
      taxRate?: number;
      unitPrice: number;
    }[],
    supplierFullName?: string
  ) => void;

  // Product Catalog & Pre-Review
  saveProductMasterAndSkus: (input: {
    masterId?: string;
    masterCode: string;
    baseModel?: string;
    imageFileId?: string;
    imageDataUrl?: string;
    specs: ProductSpecs;
    colorPrices?: Partial<Record<ProductColorKey, ColorPriceSpec>>;
    supplierId?: string;
    supplierName?: string;
    note?: string;
    skus: { id?: string; projectCode: string; modelCode: string }[];
  }) => Promise<{ ok: boolean; message: string }>;
  updateProductMasterInline: (
    masterId: string,
    patch: Partial<ProductSpecs> & {
      baseModel?: string;
      note?: string;
      colorPrices?: Partial<Record<ProductColorKey, ColorPriceSpec>>;
    }
  ) => Promise<{ ok: boolean; message: string }>;
  updateProductMasterImage: (
    masterId: string,
    imageDataUrl?: string,
    imageFileId?: string
  ) => Promise<{ ok: boolean; message: string }>;
  deleteProductMaster: (masterId: string) => Promise<{ ok: boolean; message: string }>;
  autoGroupProductMastersByCoding: () => Promise<{ ok: boolean; message: string; reduced: number }>;
  applyQuotePricesBatch: (
    rows: {
      supplierId?: string;
      supplierName: string;
      modelCode: string;
      projectCode?: string;
      sharedBaseModel?: string;
      unitPriceExclTax: number;
      taxRate?: number;
    }[]
  ) => Promise<{ ok: boolean; message: string; updatedCount: number; createdCount: number }>;
  linkProductSkusToMaster: (
    targetMasterId: string,
    skuIds: string[],
    options?: {
      customBaseModel?: string;
      skuColorOverrides?: Record<string, ProductColorKey>;
    }
  ) => Promise<{ ok: boolean; message: string }>;
  deleteProductSku: (skuId: string) => Promise<{ ok: boolean; message: string }>;
  submitPendingProductBatch: (input: {
    fileName: string;
    items: PendingProductReviewItem[];
  }) => Promise<{ ok: boolean; message: string }>;
  updatePendingProductItem: (
    batchId: string,
    itemId: string,
    patch: Partial<PendingProductReviewItem>
  ) => void;
  approvePendingProductItem: (
    batchId: string,
    itemId: string
  ) => Promise<{ ok: boolean; message: string }>;
  approveAllPendingProductBatch: (batchId: string) => Promise<{ ok: boolean; message: string }>;
  rejectPendingProductItem: (batchId: string, itemId: string) => void;
  deletePendingProductBatch: (batchId: string) => void;

  // Packing List Archive
  savePackingListArchive: (
    input: Omit<PackingListArchive, 'id' | 'generatedAt' | 'generatedBy'>
  ) => Promise<{ ok: boolean; message: string; archive: PackingListArchive }>;
  replacePackingListArchiveFile: (
    archiveId: string,
    file: File
  ) => Promise<{ ok: boolean; message: string }>;
  deletePackingListArchive: (archiveId: string) => Promise<{ ok: boolean; message: string }>;

  // Urgent Orders (急货表)
  addUrgentOrders: (
    items: {
      orderItemId: string;
      priority?: UrgentPriority;
      note?: string;
      source: 'manual_unfulfilled' | 'excel_import';
    }[]
  ) => { added: number; updated: number; message: string };
  updateUrgentOrder: (
    urgentId: string,
    patch: { priority?: UrgentPriority; note?: string }
  ) => void;
  removeUrgentOrder: (urgentId: string) => void;
  clearCompletedUrgentOrders: () => number;

  // Master Data & Orders CRUD
  saveSupplier: (input: {
    id?: string;
    code?: string;
    name: string;
    fullName?: string;
    taxRate?: number;
    contact: string;
    phone: string;
    note: string;
    active: boolean;
  }) => Promise<{ ok: boolean; message: string; supplier?: Supplier }>;
  deleteSupplier: (
    supplierId: string,
    options?: { cascade?: boolean }
  ) => Promise<{ ok: boolean; message: string }>;
  saveProject: (input: {
    id?: string;
    code: string;
    name: string;
    note: string;
  }) => Promise<{ ok: boolean; message: string }>;
  createOrder: (input: {
    supplierId: string;
    orderNo: string;
    orderDate: string;
    plannedDeliveryDate: string;
    projectCode: string;
    note: string;
    items: { modelCode: string; orderQty: number; note: string }[];
    importBatchId?: string;
  }) => Promise<{ ok: boolean; message: string; existingOrderId?: string }>;
  updateOrder: (input: {
    orderId: string;
    supplierId: string;
    orderNo: string;
    orderDate: string;
    plannedDeliveryDate: string;
    projectCode: string;
    note: string;
    items: { id?: string; modelCode: string; orderQty: number; note: string }[];
  }) => Promise<{ ok: boolean; message: string }>;
  deleteOrder: (
    orderId: string,
    options?: { cascade?: boolean }
  ) => Promise<{ ok: boolean; message: string }>;
  addStockMovement: (input: {
    orderItemId: string;
    type: MovementType;
    date: string;
    qty: number;
    note: string;
    isAnomaly?: boolean;
    anomalyType?: string;
    importBatchId?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  updateStockMovement: (input: {
    movementId: string;
    type: MovementType;
    date: string;
    qty: number;
    note: string;
    isAnomaly?: boolean;
    anomalyType?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  deleteStockMovement: (movementId: string) => Promise<{ ok: boolean; message: string }>;
  cancelTailQty: (input: {
    orderItemId: string;
    cancelQty: number;
    reason: string;
    note: string;
  }) => Promise<{ ok: boolean; message: string }>;
  recordAlert: (input: {
    type: AlertType;
    supplierName: string;
    orderNo: string;
    modelCode: string;
    qty: number;
    message: string;
    note?: string;
  }) => Promise<void>;
  handleAlert: (alertId: string, note: string) => Promise<void>;
  revertImportBatch: (batchId: string) => Promise<{ ok: boolean; message: string }>;
}

const DataContext = createContext<DataContextValue | null>(null);

export const DataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [data, setData] = useState<AppDataState>(() => loadLocalData());
  const [loading, setLoading] = useState(true);
  const [activeAccountId, setActiveAccountId] = useState<string>(() => {
    try {
      return window.localStorage.getItem(ACTIVE_ACCOUNT_KEY) || BUILTIN_ADMIN_ACCOUNT_ID;
    } catch {
      return BUILTIN_ADMIN_ACCOUNT_ID;
    }
  });
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  // 后端同步队列：始终只保留最新整库状态，避免并发写入互相覆盖
  const pendingServerStateRef = useRef<AppDataState | null>(null);
  const serverSaveRunningRef = useRef(false);
  const serverSaveFailedRef = useRef(false);
  const serverRetryTimerRef = useRef<number | null>(null);

  const runServerSaveLoop = useCallback(async function syncLoop(): Promise<void> {
    if (serverSaveRunningRef.current) return;
    serverSaveRunningRef.current = true;
    try {
      while (pendingServerStateRef.current) {
        const snapshot = pendingServerStateRef.current;
        pendingServerStateRef.current = null;
        const ok = await saveRemoteState(snapshot);
        if (ok) {
          serverSaveFailedRef.current = false;
          if (serverRetryTimerRef.current !== null) {
            window.clearTimeout(serverRetryTimerRef.current);
            serverRetryTimerRef.current = null;
          }
          continue;
        }
        if (!pendingServerStateRef.current) {
          pendingServerStateRef.current = snapshot;
        }
        if (!serverSaveFailedRef.current) {
          serverSaveFailedRef.current = true;
          setFeedbackBanner({
            type: 'warning',
            text: '后端服务暂不可用，数据已先保存在本机缓存，正在自动重试同步到 MySQL…',
          });
        }
        if (serverRetryTimerRef.current === null) {
          serverRetryTimerRef.current = window.setTimeout(() => {
            serverRetryTimerRef.current = null;
            void syncLoop();
          }, 5000);
        }
        break;
      }
    } finally {
      serverSaveRunningRef.current = false;
    }
  }, []);

  // 启动时优先从后端 MySQL 加载；库为空时把本机缓存迁移到服务端；后端不可达时退回本机缓存
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const remote = await fetchRemoteState();
      if (cancelled) return;
      if (remote && remote.state) {
        const normalized = normalizeLoadedState(remote.state);
        saveLocalData(normalized);
        setData(normalized);
      } else if (remote && !remote.state) {
        let initial: AppDataState;
        try {
          const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
          initial = raw
            ? normalizeLoadedState(JSON.parse(raw) as Partial<AppDataState>)
            : createEmptyData();
        } catch {
          initial = createEmptyData();
        }
        saveLocalData(initial);
        setData(initial);
        pendingServerStateRef.current = initial;
        void runServerSaveLoop();
      } else {
        setFeedbackBanner({
          type: 'warning',
          text: '后端服务暂不可用，当前以本机缓存模式运行；后端恢复后操作会自动同步到 MySQL。',
        });
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [runServerSaveLoop]);

  useEffect(
    () => () => {
      if (serverRetryTimerRef.current !== null) {
        window.clearTimeout(serverRetryTimerRef.current);
        serverRetryTimerRef.current = null;
      }
    },
    []
  );

  const activeAccount: UserAccount = useMemo(() => {
    const found = data.accounts.find((a) => a.id === activeAccountId && a.active);
    if (found) return found;
    return data.accounts.find((a) => a.isSuperAdmin) || ensureAccountsList([])[0];
  }, [activeAccountId, data.accounts]);

  const currentRole: UserRole = activeAccount.isSuperAdmin ? 'admin' : 'clerk';
  const operatorId = activeAccount.id;
  const operatorName = activeAccount.displayName || activeAccount.username;

  const can = useCallback(
    (module: PermissionModuleKey, action: PermissionAction) =>
      hasModulePermission(activeAccount, module, action),
    [activeAccount]
  );

  const pendingProductCount = useMemo(
    () =>
      data.pendingProductBatches.reduce(
        (sum, b) => sum + b.items.filter((i) => i.status === 'pending').length,
        0
      ),
    [data.pendingProductBatches]
  );

  const showFeedback = useCallback((type: 'success' | 'error' | 'warning', text: string) => {
    setFeedbackBanner({ type, text });
  }, []);

  const clearFeedback = useCallback(() => setFeedbackBanner(null), []);

  const updateAndPersist = useCallback((updater: (prev: AppDataState) => AppDataState) => {
    setData((prev) => {
      let next = updater(prev);
      // Automatically generate product catalog entries & backfill blank packQty whenever orders or stock movements change
      if (
        next.orderItems !== prev.orderItems ||
        next.stockMovements !== prev.stockMovements
      ) {
        const synced = syncOrderItemsToProductCatalog(
          next.orderItems,
          next.productMasters,
          next.productSkus,
          next.invoiceCatalog,
          new Date().toISOString(),
          next.stockMovements
        );
        if (synced.addedCount > 0 || synced.enrichedPackQtyCount > 0) {
          next = {
            ...next,
            productMasters: synced.masters,
            productSkus: synced.skus,
          };
        }
      }
      saveLocalData(next);
      pendingServerStateRef.current = next;
      void runServerSaveLoop();
      return next;
    });
  }, [runServerSaveLoop]);

  /**
   * Commits a business state change atomically while:
   * 1. Saving a rollback snapshot of the PREVIOUS state (vN)
   * 2. Bumping version to v(N+1)
   * 3. Appending an operation log entry linked directly to the rollback snapshot
   */
  const commitVersionedChange = useCallback(
    (
      prev: AppDataState,
      mutate: (draft: AppDataState, nowIso: string, nextVersion: number) => Partial<AppDataState>,
      logMeta: {
        action: string;
        targetType: string;
        targetLabel: string;
        oldValue: string;
        newValue: string;
        snapshotSummary?: string;
      }
    ): AppDataState => {
      const nowIso = new Date().toISOString();
      const prevVersion = prev.version || 1;
      const nextVersion = prevVersion + 1;

      const snapshot: VersionSnapshot = {
        id: makeSafeId('snap'),
        version: prevVersion,
        timestamp: nowIso,
        action: logMeta.action,
        summary:
          logMeta.snapshotSummary ||
          `回退至「${logMeta.action}」之前（v${prevVersion}，${prev.orders.length} 单 / ${prev.stockMovements.length} 条流水）`,
        operatorName,
        data: cloneSnapshotData(prev),
      };

      const logDoc: OperationLog = {
        workspaceId: 'main',
        id: makeSafeId('log'),
        operatorId,
        operatorName: clampStr(operatorName, 80),
        operatorRole: currentRole,
        action: clampStr(logMeta.action, 80),
        targetType: clampStr(logMeta.targetType, 60),
        targetLabel: clampStr(logMeta.targetLabel, 160),
        oldValue: clampStr(logMeta.oldValue, 500),
        newValue: clampStr(logMeta.newValue, 500),
        version: nextVersion,
        rollbackSnapshotId: snapshot.id,
        rollbackVersion: prevVersion,
        createdAt: nowIso,
      };

      const patch = mutate(prev, nowIso, nextVersion);
      return {
        ...prev,
        ...patch,
        version: nextVersion,
        lastUpdatedAt: nowIso,
        versionSnapshots: [snapshot, ...prev.versionSnapshots].slice(0, MAX_SNAPSHOTS),
        operationLogs: [logDoc, ...prev.operationLogs],
      };
    },
    [currentRole, operatorId, operatorName]
  );

  const appendSimpleLog = useCallback(
    (
      prev: AppDataState,
      entry: {
        action: string;
        targetType: string;
        targetLabel: string;
        oldValue: string;
        newValue: string;
      }
    ): OperationLog[] => {
      const logDoc: OperationLog = {
        workspaceId: 'main',
        id: makeSafeId('log'),
        operatorId,
        operatorName: clampStr(operatorName, 80),
        operatorRole: currentRole,
        action: clampStr(entry.action, 80),
        targetType: clampStr(entry.targetType, 60),
        targetLabel: clampStr(entry.targetLabel, 160),
        oldValue: clampStr(entry.oldValue, 500),
        newValue: clampStr(entry.newValue, 500),
        version: prev.version || 1,
        createdAt: new Date().toISOString(),
      };
      return [logDoc, ...prev.operationLogs];
    },
    [currentRole, operatorId, operatorName]
  );

  const computedItems = useMemo(
    () => computeAllOrderItems(data.orders, data.orderItems, data.stockMovements),
    [data.orders, data.orderItems, data.stockMovements]
  );

  const pendingAlertCount = useMemo(
    () => data.alerts.filter((a) => a.handleStatus === '待处理').length,
    [data.alerts]
  );

  const pendingImportCount = data.pendingImports.length;
  const hasAdminPassword = Boolean(data.adminPassword?.hash && data.adminPassword?.salt);

  // === Security Password ===
  const setAdminPassword: DataContextValue['setAdminPassword'] = useCallback(
    async (newPassword) => {
      try {
        const cfg = await createAdminPasswordConfig(newPassword);
        updateAndPersist((prev) => ({
          ...prev,
          adminPassword: cfg,
          operationLogs: appendSimpleLog(prev, {
            action: prev.adminPassword ? '修改操作密码' : '设置操作密码',
            targetType: '系统安全',
            targetLabel: '管理后台密码',
            oldValue: prev.adminPassword ? '已设置' : '未设置',
            newValue: '已更新加密密码',
          }),
        }));
        return { ok: true, message: '操作密码已保存并加密存储。' };
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : '设置密码失败。' };
      }
    },
    [appendSimpleLog, updateAndPersist]
  );

  const checkAdminPassword: DataContextValue['checkAdminPassword'] = useCallback(
    async (password) => verifyAdminPassword(password, data.adminPassword),
    [data.adminPassword]
  );

  // === Version Rollback ===
  const rollbackToSnapshot: DataContextValue['rollbackToSnapshot'] = useCallback(
    async (snapshotId) => {
      const target = data.versionSnapshots.find((s) => s.id === snapshotId);
      if (!target) {
        return { ok: false, message: '找不到该历史版本快照，可能已被更早的版本替换。' };
      }
      updateAndPersist((prev) =>
        commitVersionedChange(
          prev,
          () => ({
            suppliers: target.data.suppliers.map((s) => ({ ...s })),
            projects: target.data.projects.map((p) => ({ ...p })),
            orders: target.data.orders.map((o) => ({ ...o })),
            orderItems: target.data.orderItems.map((i) => ({ ...i })),
            stockMovements: target.data.stockMovements.map((m) => ({ ...m })),
            tailCancellations: target.data.tailCancellations.map((c) => ({ ...c })),
          }),
          {
            action: '版本回退',
            targetType: '系统版本',
            targetLabel: `回退至 v${target.version}`,
            oldValue: `v${prev.version}（${prev.orders.length} 单 / ${prev.stockMovements.length} 条流水）`,
            newValue: `已恢复至 v${target.version}（${target.data.orders.length} 单 / ${target.data.stockMovements.length} 条流水）`,
          }
        )
      );
      return {
        ok: true,
        message: `已成功回退至版本 v${target.version}，未交数表、总订单表、库存表已同步恢复。`,
      };
    },
    [commitVersionedChange, data.versionSnapshots, updateAndPersist]
  );

  // === Dangerous Clear Operations ===
  const clearAllOrders: DataContextValue['clearAllOrders'] = useCallback(async () => {
    const orderCount = data.orders.length;
    const itemCount = data.orderItems.length;
    const moveCount = data.stockMovements.length;
    updateAndPersist((prev) =>
      commitVersionedChange(
        prev,
        () => ({
          orders: [],
          orderItems: [],
          stockMovements: [],
          tailCancellations: [],
          urgentOrders: [],
        }),
        {
          action: '一键清空订单',
          targetType: '全量订单',
          targetLabel: '全部订单与关联库存',
          oldValue: `${orderCount} 张订单 / ${itemCount} 行型号 / ${moveCount} 条流水`,
          newValue: '已清空（保留供应商与项目）',
        }
      )
    );
    return {
      ok: true,
      message: `已清空全部订单（共 ${orderCount} 张订单、${itemCount} 行型号、${moveCount} 条关联流水），已保留供应商与项目，可随时在操作日志回退。`,
    };
  }, [commitVersionedChange, data.orderItems.length, data.orders.length, data.stockMovements.length, updateAndPersist]);

  const clearAllInventory: DataContextValue['clearAllInventory'] = useCallback(async () => {
    const moveCount = data.stockMovements.length;
    updateAndPersist((prev) =>
      commitVersionedChange(
        prev,
        () => ({
          stockMovements: [],
          orderItems: prev.orderItems.map((it) => ({
            ...it,
            status: deriveItemStatus({
              orderQty: it.orderQty,
              cancelledQty: it.cancelledQty,
              totalIn: 0,
              totalOut: 0,
            }),
          })),
        }),
        {
          action: '一键清空库存',
          targetType: '全量库存',
          targetLabel: '全部入仓/装柜流水',
          oldValue: `${moveCount} 条流水`,
          newValue: '已清空（保留全部订单）',
        }
      )
    );
    return {
      ok: true,
      message: `已清空全部库存流水（共 ${moveCount} 条），所有订单已保留并重算为未交状态，可随时在操作日志回退。`,
    };
  }, [commitVersionedChange, data.stockMovements.length, updateAndPersist]);

  // === Full Backup Restore ===
  const importFullBackup: DataContextValue['importFullBackup'] = useCallback(
    async (backup) => {
      const vaultRes = await importBinaryFiles(backup.payload.vaultFiles || []);
      updateAndPersist((prev) => {
        const rawMasters = Array.isArray(backup.payload.productMasters)
          ? backup.payload.productMasters
          : prev.productMasters;
        const rawSkus = Array.isArray(backup.payload.productSkus)
          ? backup.payload.productSkus
          : prev.productSkus;
        const groupedCatalog = autoGroupMastersBySkuCoding(rawMasters, rawSkus);

        const committed = commitVersionedChange(
          prev,
          () => ({
            suppliers: backup.payload.suppliers,
            projects: backup.payload.projects,
            orders: backup.payload.orders,
            orderItems: backup.payload.orderItems,
            stockMovements: backup.payload.stockMovements,
            tailCancellations: backup.payload.tailCancellations,
            alerts: backup.payload.alerts,
            importBatches: backup.payload.importBatches,
            pendingImports: backup.payload.pendingImports,
            poArchives: Array.isArray(backup.payload.poArchives)
              ? backup.payload.poArchives
              : prev.poArchives,
            reconciliationArchives: Array.isArray(backup.payload.reconciliationArchives)
              ? backup.payload.reconciliationArchives
              : prev.reconciliationArchives,
            invoiceArchives: Array.isArray(backup.payload.invoiceArchives)
              ? backup.payload.invoiceArchives
              : prev.invoiceArchives,
            invoiceCatalog:
              backup.payload.invoiceCatalog && typeof backup.payload.invoiceCatalog === 'object'
                ? backup.payload.invoiceCatalog
                : prev.invoiceCatalog,
            accounts: Array.isArray(backup.payload.accounts)
              ? ensureAccountsList(backup.payload.accounts)
              : prev.accounts,
            productMasters: groupedCatalog.masters,
            productSkus: groupedCatalog.skus,
            pendingProductBatches: Array.isArray(backup.payload.pendingProductBatches)
              ? backup.payload.pendingProductBatches
              : prev.pendingProductBatches,
            packingListArchives: Array.isArray(backup.payload.packingListArchives)
              ? backup.payload.packingListArchives.filter(
                  (a) => !isMisarchivedQuotePackingRecord(a)
                )
              : prev.packingListArchives,
            urgentOrders: Array.isArray(backup.payload.urgentOrders)
              ? backup.payload.urgentOrders
              : prev.urgentOrders,
            adminPassword:
              backup.payload.adminPassword !== undefined
                ? backup.payload.adminPassword
                : prev.adminPassword,
          }),
          {
            action: '全量数据导入',
            targetType: '系统迁移',
            targetLabel: `备份包 v${backup.version}（格式 V${backup.schemaVersion}）`,
            oldValue: `${prev.suppliers.length} 供应商 / ${prev.orders.length} 单 / ${prev.stockMovements.length} 流水`,
            newValue: `${backup.counts.suppliers} 供应商 / ${backup.counts.orders} 单 / ${backup.counts.productSkus} SKU / ${backup.counts.colorPriceCount} 分色价 / ${vaultRes.imported} 原文件`,
          }
        );

        // Preserve restored operation logs and version snapshots while keeping the new restore log & pre-restore safety snapshot on top
        const restoreLog = committed.operationLogs[0];
        const importedLogs = Array.isArray(backup.payload.operationLogs)
          ? backup.payload.operationLogs
          : [];
        const mergedLogs = restoreLog
          ? [restoreLog, ...importedLogs.filter((l) => l.id !== restoreLog.id)]
          : importedLogs;

        const safetySnap = committed.versionSnapshots[0];
        const importedSnaps = Array.isArray(backup.payload.versionSnapshots)
          ? backup.payload.versionSnapshots
          : [];
        const mergedSnaps = (
          safetySnap
            ? [safetySnap, ...importedSnaps.filter((s) => s.id !== safetySnap.id)]
            : importedSnaps
        ).slice(0, MAX_SNAPSHOTS);

        return {
          ...committed,
          operationLogs: mergedLogs,
          versionSnapshots: mergedSnaps,
        };
      });
      return {
        ok: true,
        message: `已完整恢复全部数据：${backup.counts.suppliers} 家供应商、${backup.counts.orders} 张订单、${backup.counts.productMasters} 款产品（${backup.counts.productSkus} SKU / ${backup.counts.colorPriceCount} 条分色报价）、${backup.counts.stockMovements} 条流水、${backup.counts.urgentOrders} 条急货${vaultRes.imported > 0 ? `及 ${vaultRes.imported} 份原始归档文件` : ''}。`,
      };
    },
    [commitVersionedChange, updateAndPersist]
  );

  // === Staging Review Queue (待审核缓存区) ===
  const submitPendingImport: DataContextValue['submitPendingImport'] = useCallback(
    async (input) => {
      const pendingId = makeSafeId('pend');
      const nowIso = new Date().toISOString();
      const record: PendingImportRecord = {
        id: pendingId,
        importType: input.importType,
        fileName: clampStr(input.fileName, 200),
        supplierName: clampStr(input.supplierName, 120),
        orderNo: clampStr(input.orderNo, 80),
        errorCount: Math.max(0, input.errorCount || 0),
        submittedBy: operatorName,
        submittedAt: nowIso,
        sourceFileId: input.sourceFileId,
        sourceFileSize: input.sourceFileSize,
        sourceFileMimeType: input.sourceFileMimeType,
        payload: input.payload,
      };
      const rowCount = input.payload.rows.length;
      updateAndPersist((prev) => ({
        ...prev,
        pendingImports: [record, ...prev.pendingImports],
        operationLogs: appendSimpleLog(prev, {
          action: `提交待审批排产（${input.importType}）`,
          targetType: '待审批排产表',
          targetLabel: record.fileName,
          oldValue: '待录入',
          newValue: `已暂存 ${rowCount} 条数据，等待审批通过`,
        }),
      }));
      return {
        ok: true,
        pendingId,
        message: `已提交 ${rowCount} 条数据到「报表 → 待审批排产表」，线下确认排产并审批通过后才会流入未交数表和总订单表。`,
      };
    },
    [appendSimpleLog, operatorName, updateAndPersist]
  );

  const removePendingImportRow: DataContextValue['removePendingImportRow'] = useCallback(
    (pendingId, rowId) => {
      updateAndPersist((prev) => ({
        ...prev,
        pendingImports: prev.pendingImports
          .map((p) => {
            if (p.id !== pendingId) return p;
            if (p.payload.kind === 'po') {
              return { ...p, payload: { ...p.payload, rows: p.payload.rows.filter((r) => r.rowId !== rowId) } };
            }
            if (p.payload.kind === 'master') {
              return { ...p, payload: { ...p.payload, rows: p.payload.rows.filter((r) => r.rowId !== rowId) } };
            }
            return { ...p, payload: { ...p.payload, rows: p.payload.rows.filter((r) => r.rowId !== rowId) } };
          })
          .filter((p) => p.payload.rows.length > 0),
      }));
    },
    [updateAndPersist]
  );

  const rejectPendingImport: DataContextValue['rejectPendingImport'] = useCallback(
    async (pendingId, reason) => {
      const target = data.pendingImports.find((p) => p.id === pendingId);
      if (!target) return { ok: false, message: '找不到该待审批批次。' };
      if (target.sourceFileId) {
        await deleteBinaryFile(target.sourceFileId);
      }
      updateAndPersist((prev) => ({
        ...prev,
        pendingImports: prev.pendingImports.filter((p) => p.id !== pendingId),
        operationLogs: appendSimpleLog(prev, {
          action: `驳回待审批排产（${target.importType}）`,
          targetType: '待审批排产表',
          targetLabel: target.fileName,
          oldValue: `待审批 ${target.payload.rows.length} 条`,
          newValue: reason ? `已驳回并删除（${reason}）` : '已驳回并删除',
        }),
      }));
      return { ok: true, message: `已驳回并清除待审批批次“${target.fileName}”，未改动未交数表与总订单表。` };
    },
    [appendSimpleLog, data.pendingImports, updateAndPersist]
  );

  const approvePendingImport: DataContextValue['approvePendingImport'] = useCallback(
    async (pendingId) => {
      const target = data.pendingImports.find((p) => p.id === pendingId);
      if (!target) return { ok: false, message: '找不到该待审核批次。' };
      if (!target.payload.rows.length) {
        return { ok: false, message: '该待审核批次没有有效数据行。' };
      }

      const batchId = makeSafeId('bat');
      let resultMessage = '';

      updateAndPersist((prev) => {
        const nowIso = new Date().toISOString();

        if (target.payload.kind === 'po') {
          const rows = target.payload.rows;
          const orderByKey = new Map<string, PurchaseOrder>();
          for (const o of prev.orders) {
            orderByKey.set(`${o.supplierId}::${o.orderNo.toUpperCase()}`, o);
          }
          const newOrders: PurchaseOrder[] = [];
          const newItems: OrderItem[] = [];
          const orderNote = target.payload.orderNote || '';

          for (const row of rows) {
            const key = `${row.supplierId}::${row.orderNo.toUpperCase()}`;
            let order = orderByKey.get(key);
            if (!order) {
              order = {
                workspaceId: 'main',
                id: makeSafeId('ord'),
                supplierId: row.supplierId,
                supplierName: clampStr(row.supplierName, 120),
                orderNo: clampStr(row.orderNo, 80),
                orderDate: row.orderDate,
                plannedDeliveryDate: row.plannedDeliveryDate,
                projectCode: clampStr(row.projectCode, 30),
                note: clampStr(orderNote || row.note, 500),
                importBatchId: batchId,
                sourceFileId: target.sourceFileId,
                sourceFileName: target.sourceFileId ? target.fileName : undefined,
                createdBy: operatorId,
                createdAt: nowIso,
              };
              orderByKey.set(key, order);
              newOrders.push(order);
            }
            newItems.push({
              workspaceId: 'main',
              id: makeSafeId('itm'),
              orderId: order.id,
              supplierId: order.supplierId,
              supplierName: order.supplierName,
              orderNo: order.orderNo,
              projectCode: row.projectCode || order.projectCode,
              modelCode: clampStr(row.modelCode, 100),
              orderQty: Number(row.orderQty),
              cancelledQty: 0,
              status: '全未交',
              note: clampStr(row.note, 500),
              importBatchId: batchId,
              createdBy: operatorId,
              createdAt: nowIso,
            });
          }

          // Promote attached original Excel file into 采购订单库 for every approved order
          const newPOArchives: PurchaseOrderArchive[] = [];
          if (target.sourceFileId) {
            const approvedOrders = newOrders.length
              ? newOrders
              : Array.from(
                  new Map(
                    rows.map((r) => {
                      const k = `${r.supplierId}::${r.orderNo.toUpperCase()}`;
                      return [k, orderByKey.get(k)!];
                    })
                  ).values()
                ).filter(Boolean);

            for (const ord of approvedOrders) {
              const ordItems = newItems.filter((i) => i.orderId === ord.id);
              const totalQty = ordItems.reduce((s, i) => s + Number(i.orderQty || 0), 0);
              const orderMonth = /^\d{4}-\d{2}/.test(ord.orderDate)
                ? ord.orderDate.slice(0, 7)
                : nowIso.slice(0, 7);
              newPOArchives.push({
                id: makeSafeId('poa'),
                orderId: ord.id,
                orderNo: ord.orderNo,
                supplierId: ord.supplierId,
                supplierName: ord.supplierName,
                projectCode: ord.projectCode || '',
                orderDate: ord.orderDate,
                orderMonth,
                plannedDeliveryDate: ord.plannedDeliveryDate,
                itemCount: ordItems.length,
                totalQty,
                fileId: target.sourceFileId,
                fileName: target.fileName,
                fileSize: target.sourceFileSize || 0,
                mimeType:
                  target.sourceFileMimeType ||
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                archivedAt: nowIso,
                archivedBy: operatorName,
                importBatchId: batchId,
                note: ord.note,
              });
            }
          }

          const importBatch: ImportBatch = {
            workspaceId: 'main',
            id: batchId,
            importType: '订单导入',
            fileName: target.fileName,
            supplierName: target.supplierName,
            orderNo: target.orderNo,
            successCount: newItems.length,
            errorCount: target.errorCount,
            importerName: operatorName,
            reverted: false,
            createdBy: operatorId,
            createdAt: nowIso,
          };

          resultMessage = newPOArchives.length
            ? `审核通过！已正式导入 ${newItems.length} 条订单明细（新建订单 ${newOrders.length} 张），原始采购单 Excel 已自动归档至「采购订单库」。`
            : `审核通过！已正式导入 ${newItems.length} 条订单明细（新建订单 ${newOrders.length} 张）。`;

          return commitVersionedChange(
            prev,
            () => ({
              orders: [...newOrders, ...prev.orders],
              orderItems: [...newItems, ...prev.orderItems],
              importBatches: [importBatch, ...prev.importBatches],
              pendingImports: prev.pendingImports.filter((p) => p.id !== pendingId),
              poArchives: newPOArchives.length
                ? [...newPOArchives, ...prev.poArchives]
                : prev.poArchives,
            }),
            {
              action: '审核通过并导入订单',
              targetType: '导入批次',
              targetLabel: target.fileName,
              oldValue: `待审核 ${rows.length} 行`,
              newValue: `新建 ${newOrders.length} 张订单、${newItems.length} 行型号${newPOArchives.length ? `（已归档原始 Excel）` : ''}`,
            }
          );
        }

        if (target.payload.kind === 'master') {
          const rows = target.payload.rows;
          const orderByKey = new Map<string, PurchaseOrder>();
          for (const o of prev.orders) {
            orderByKey.set(`${o.supplierId}::${o.orderNo.toUpperCase()}`, o);
          }
          const existingProjects = new Set(prev.projects.map((p) => p.code.toUpperCase()));
          const newProjects: ProjectTeam[] = [];
          const newOrders: PurchaseOrder[] = [];
          const newItems: OrderItem[] = [];
          const newMovements: StockMovement[] = [];

          for (const row of rows) {
            const projCode = clampStr(row.projectCode, 30).toUpperCase();
            if (projCode && !existingProjects.has(projCode)) {
              existingProjects.add(projCode);
              newProjects.push({
                workspaceId: 'main',
                id: makeSafeId('prj'),
                code: projCode,
                name: projCode,
                note: '总订单表导入自动创建',
                createdBy: operatorId,
                createdAt: nowIso,
              });
            }

            const key = `${row.supplierId}::${row.orderNo.toUpperCase()}`;
            let order = orderByKey.get(key);
            if (!order) {
              order = {
                workspaceId: 'main',
                id: makeSafeId('ord'),
                supplierId: row.supplierId,
                supplierName: clampStr(row.supplierName, 120),
                orderNo: clampStr(row.orderNo, 80).toUpperCase(),
                orderDate: row.orderDate,
                plannedDeliveryDate: row.plannedDeliveryDate,
                projectCode: projCode,
                note: '总订单表导入',
                importBatchId: batchId,
                createdBy: operatorId,
                createdAt: nowIso,
              };
              orderByKey.set(key, order);
              newOrders.push(order);
            }

            const totalIn = row.movements
              .filter((m) => m.type === '入仓')
              .reduce((s, m) => s + Number(m.qty || 0), 0);
            const totalOut = row.movements
              .filter((m) => m.type === '装柜')
              .reduce((s, m) => s + Number(m.qty || 0), 0);
            const cancelledQty = Math.max(0, Number(row.cancelledQty || 0));
            const derivedStatus = deriveItemStatus({
              orderQty: Number(row.orderQty),
              cancelledQty,
              totalIn,
              totalOut,
            });

            const itemId = makeSafeId('itm');
            newItems.push({
              workspaceId: 'main',
              id: itemId,
              orderId: order.id,
              supplierId: order.supplierId,
              supplierName: order.supplierName,
              orderNo: order.orderNo,
              projectCode: projCode || order.projectCode,
              modelCode: clampStr(row.modelCode, 100),
              orderQty: Number(row.orderQty),
              cancelledQty,
              status: derivedStatus,
              note: clampStr(row.note, 500),
              importBatchId: batchId,
              createdBy: operatorId,
              createdAt: nowIso,
            });

            for (const mv of row.movements) {
              if (!mv.qty || mv.qty <= 0) continue;
              newMovements.push({
                workspaceId: 'main',
                id: makeSafeId('mov'),
                orderItemId: itemId,
                orderId: order.id,
                supplierId: order.supplierId,
                supplierName: order.supplierName,
                orderNo: order.orderNo,
                modelCode: clampStr(row.modelCode, 100),
                type: mv.type,
                date: mv.date,
                qty: Number(mv.qty),
                note: clampStr(mv.note, 300),
                isAnomaly: false,
                anomalyType: '',
                importBatchId: batchId,
                createdBy: operatorId,
                createdByName: operatorName,
                createdAt: nowIso,
              });
            }
          }

          const importBatch: ImportBatch = {
            workspaceId: 'main',
            id: batchId,
            importType: '订单导入',
            fileName: target.fileName,
            supplierName: target.supplierName,
            orderNo: newOrders.length === 1 ? newOrders[0].orderNo : `共 ${newOrders.length} 张单`,
            successCount: newItems.length,
            errorCount: target.errorCount,
            importerName: operatorName,
            reverted: false,
            createdBy: operatorId,
            createdAt: nowIso,
          };

          resultMessage = `审核通过！已正式导入总订单表：${newOrders.length} 张订单、${newItems.length} 行型号、${newMovements.length} 笔流水。`;

          return commitVersionedChange(
            prev,
            () => ({
              projects: newProjects.length ? [...prev.projects, ...newProjects] : prev.projects,
              orders: [...newOrders, ...prev.orders],
              orderItems: [...newItems, ...prev.orderItems],
              stockMovements: [...newMovements, ...prev.stockMovements],
              importBatches: [importBatch, ...prev.importBatches],
              pendingImports: prev.pendingImports.filter((p) => p.id !== pendingId),
            }),
            {
              action: '审核通过并导入总订单表',
              targetType: '导入批次',
              targetLabel: target.fileName,
              oldValue: `待审核 ${rows.length} 行`,
              newValue: `新建 ${newOrders.length} 张单、${newItems.length} 行型号、${newMovements.length} 笔流水`,
            }
          );
        }

        // movements
        const rows = target.payload.rows;
        const newMoves: StockMovement[] = [];
        for (const row of rows) {
          const item = prev.orderItems.find((i) => i.id === row.orderItemId);
          if (!item) continue;
          newMoves.push({
            workspaceId: 'main',
            id: makeSafeId('mv'),
            orderItemId: item.id,
            orderId: item.orderId,
            supplierId: item.supplierId,
            supplierName: item.supplierName,
            orderNo: item.orderNo,
            modelCode: item.modelCode,
            type: row.type,
            date: row.date,
            qty: Number(row.qty),
            note: clampStr(row.note, 500),
            isAnomaly: row.isAnomaly,
            anomalyType: clampStr(row.anomalyType, 60),
            importBatchId: batchId,
            createdBy: operatorId,
            createdByName: operatorName,
            createdAt: nowIso,
          });
        }

        const nextMoves = [...prev.stockMovements, ...newMoves];
        const affectedSet = new Set(newMoves.map((m) => m.orderItemId));
        const nextOrderItems = prev.orderItems.map((it) => {
          if (!affectedSet.has(it.id)) return it;
          const relevant = nextMoves.filter((m) => m.orderItemId === it.id);
          const totalIn = relevant.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
          const totalOut = relevant.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
          return {
            ...it,
            status: deriveItemStatus({
              orderQty: it.orderQty,
              cancelledQty: it.cancelledQty,
              totalIn,
              totalOut,
            }),
          };
        });

        const importBatch: ImportBatch = {
          workspaceId: 'main',
          id: batchId,
          importType: '库存导入',
          fileName: target.fileName,
          supplierName: target.supplierName,
          orderNo: target.orderNo,
          successCount: newMoves.length,
          errorCount: target.errorCount,
          importerName: operatorName,
          reverted: false,
          createdBy: operatorId,
          createdAt: nowIso,
        };

        resultMessage = `审核通过！已正式同步 ${newMoves.length} 条库存流水，三张报表已全部重算。`;

        return commitVersionedChange(
          prev,
          () => ({
            stockMovements: nextMoves,
            orderItems: nextOrderItems,
            importBatches: [importBatch, ...prev.importBatches],
            pendingImports: prev.pendingImports.filter((p) => p.id !== pendingId),
          }),
          {
            action: '审核通过并导入库存流水',
            targetType: '导入批次',
            targetLabel: target.fileName,
            oldValue: `待审核 ${rows.length} 条`,
            newValue: `正式写入 ${newMoves.length} 条流水`,
          }
        );
      });

      return { ok: true, message: resultMessage || '已审核通过并正式导入。' };
    },
    [commitVersionedChange, data.pendingImports, operatorId, operatorName, updateAndPersist]
  );

  // === Supplier CRUD ===
  const saveSupplier: DataContextValue['saveSupplier'] = useCallback(
    async (input) => {
      const name = clampStr(input.name, 120);
      const code = clampStr(input.code || '', 40);
      if (!name) return { ok: false, message: '请填写供应商名称。' };
      const duplicate = data.suppliers.find((s) => s.name === name && s.id !== input.id);
      if (duplicate) {
        return { ok: false, message: `供应商“${name}”已经存在，请勿重复添加。` };
      }
      if (code) {
        const dupCode = data.suppliers.find(
          (s) => s.id !== input.id && (s.code || '').trim().toLowerCase() === code.toLowerCase()
        );
        if (dupCode) {
          return {
            ok: false,
            message: `供应商编码“${code}”已被“${dupCode.name}”使用，请更换编码。`,
          };
        }
      }

      if (input.id) {
        const existing = data.suppliers.find((s) => s.id === input.id);
        if (!existing) return { ok: false, message: '找不到这个供应商。' };
        const fullName =
          input.fullName !== undefined ? clampStr(input.fullName, 160) : existing.fullName || '';
        const taxRate =
          input.taxRate !== undefined
            ? normalizeTaxRate(input.taxRate)
            : normalizeTaxRate(existing.taxRate);
        const updated: Supplier = {
          ...existing,
          code,
          name,
          fullName,
          taxRate,
          contact: clampStr(input.contact, 80),
          phone: clampStr(input.phone, 40),
          note: clampStr(input.note, 300),
          active: input.active,
        };
        updateAndPersist((prev) =>
          commitVersionedChange(
            prev,
            () => ({
              suppliers: prev.suppliers.map((s) => (s.id === existing.id ? updated : s)),
            }),
            {
              action: '修改供应商',
              targetType: '供应商',
              targetLabel: name,
              oldValue: `${existing.code ? `[${existing.code}] ` : ''}${existing.name}（税率${normalizeTaxRate(existing.taxRate)}%，${existing.active ? '启用' : '停用'}）`,
              newValue: `${updated.code ? `[${updated.code}] ` : ''}${updated.name}（税率${taxRate}%，${updated.active ? '启用' : '停用'}）`,
            }
          )
        );
        return { ok: true, message: `已更新供应商“${name}”（固定税率 ${taxRate}%）。`, supplier: updated };
      }

      const taxRate = normalizeTaxRate(input.taxRate);
      const newSupplier: Supplier = {
        workspaceId: 'main',
        id: makeSafeId('sup'),
        code,
        name,
        fullName: clampStr(input.fullName || '', 160),
        taxRate,
        contact: clampStr(input.contact, 80),
        phone: clampStr(input.phone, 40),
        note: clampStr(input.note, 300),
        active: true,
        createdBy: operatorId,
        createdAt: new Date().toISOString(),
      };
      updateAndPersist((prev) =>
        commitVersionedChange(
          prev,
          () => ({
            suppliers: [...prev.suppliers, newSupplier],
          }),
          {
            action: '新增供应商',
            targetType: '供应商',
            targetLabel: name,
            oldValue: '无',
            newValue: `${code ? `编码：${code}，` : ''}名称：${name}`,
          }
        )
      );
      return { ok: true, message: `已新增供应商“${name}”。`, supplier: newSupplier };
    },
    [commitVersionedChange, data.suppliers, operatorId, updateAndPersist]
  );

  const deleteSupplier: DataContextValue['deleteSupplier'] = useCallback(
    async (supplierId, options) => {
      const target = data.suppliers.find((s) => s.id === supplierId);
      if (!target) return { ok: false, message: '找不到这个供应商。' };

      const linkedOrders = data.orders.filter((o) => o.supplierId === supplierId);
      const linkedOrderIds = new Set(linkedOrders.map((o) => o.id));
      const linkedItems = data.orderItems.filter(
        (i) => i.supplierId === supplierId || linkedOrderIds.has(i.orderId)
      );
      const linkedItemIds = new Set(linkedItems.map((i) => i.id));
      const linkedMoves = data.stockMovements.filter(
        (m) =>
          m.supplierId === supplierId ||
          linkedOrderIds.has(m.orderId) ||
          linkedItemIds.has(m.orderItemId)
      );

      if (
        !options?.cascade &&
        (linkedOrders.length > 0 || linkedItems.length > 0 || linkedMoves.length > 0)
      ) {
        return {
          ok: false,
          message: `供应商“${target.name}”下还有 ${linkedOrders.length} 张订单，请确认一并删除关联数据后再试。`,
        };
      }

      updateAndPersist((prev) =>
        commitVersionedChange(
          prev,
          () => ({
            suppliers: prev.suppliers.filter((s) => s.id !== supplierId),
            orders: prev.orders.filter((o) => !linkedOrderIds.has(o.id) && o.supplierId !== supplierId),
            orderItems: prev.orderItems.filter(
              (i) => !linkedItemIds.has(i.id) && i.supplierId !== supplierId
            ),
            stockMovements: prev.stockMovements.filter(
              (m) =>
                !linkedOrderIds.has(m.orderId) &&
                !linkedItemIds.has(m.orderItemId) &&
                m.supplierId !== supplierId
            ),
            tailCancellations: prev.tailCancellations.filter(
              (c) => !linkedOrderIds.has(c.orderId) && !linkedItemIds.has(c.orderItemId)
            ),
          }),
          {
            action: linkedOrders.length > 0 ? '删除供应商（含关联订单）' : '删除供应商',
            targetType: '供应商',
            targetLabel: target.name,
            oldValue: `${target.name}（关联 ${linkedOrders.length} 单 / ${linkedItems.length} 行 / ${linkedMoves.length} 条流水）`,
            newValue: '已删除',
          }
        )
      );

      return {
        ok: true,
        message:
          linkedOrders.length > 0 || linkedItems.length > 0 || linkedMoves.length > 0
            ? `已删除供应商“${target.name}”，并一并清除 ${linkedOrders.length} 张订单、${linkedMoves.length} 条流水。`
            : `已删除供应商“${target.name}”。`,
      };
    },
    [commitVersionedChange, data.orderItems, data.orders, data.stockMovements, data.suppliers, updateAndPersist]
  );

  // === Project CRUD ===
  const saveProject: DataContextValue['saveProject'] = useCallback(
    async (input) => {
      const code = clampStr(input.code, 30).toUpperCase();
      const name = clampStr(input.name, 80);
      if (!code || !name) return { ok: false, message: '请填写项目编码和项目名称。' };
      const dup = data.projects.find((p) => p.code === code && p.id !== input.id);
      if (dup) return { ok: false, message: `项目编码 ${code} 已存在。` };

      if (input.id) {
        const existing = data.projects.find((p) => p.id === input.id);
        if (!existing) return { ok: false, message: '找不到该项目。' };
        const updated: ProjectTeam = { ...existing, code, name, note: clampStr(input.note, 300) };
        updateAndPersist((prev) => ({
          ...prev,
          projects: prev.projects.map((p) => (p.id === existing.id ? updated : p)),
          operationLogs: appendSimpleLog(prev, {
            action: '修改项目',
            targetType: '项目',
            targetLabel: code,
            oldValue: existing.name,
            newValue: updated.name,
          }),
        }));
        return { ok: true, message: `已更新项目 ${code}。` };
      }

      const newPrj: ProjectTeam = {
        workspaceId: 'main',
        id: makeSafeId('prj'),
        code,
        name,
        note: clampStr(input.note, 300),
        createdBy: operatorId,
        createdAt: new Date().toISOString(),
      };
      updateAndPersist((prev) => ({
        ...prev,
        projects: [...prev.projects, newPrj],
        operationLogs: appendSimpleLog(prev, {
          action: '新增项目',
          targetType: '项目',
          targetLabel: code,
          oldValue: '无',
          newValue: `${code} · ${name}`,
        }),
      }));
      return { ok: true, message: `已新增项目 ${code}。` };
    },
    [appendSimpleLog, data.projects, operatorId, updateAndPersist]
  );

  // === Orders CRUD ===
  const createOrder: DataContextValue['createOrder'] = useCallback(
    async (input) => {
      const supplier = data.suppliers.find((s) => s.id === input.supplierId);
      if (!supplier) return { ok: false, message: '请先选择供应商。' };
      const orderNo = clampStr(input.orderNo, 80);
      if (!orderNo) return { ok: false, message: '请填写采购单号。' };

      const existing = data.orders.find(
        (o) => o.supplierId === supplier.id && o.orderNo.toUpperCase() === orderNo.toUpperCase()
      );
      if (existing) {
        return {
          ok: false,
          message: '这个订单号已经有了，是否打开旧订单？',
          existingOrderId: existing.id,
        };
      }

      if (!input.items.length) return { ok: false, message: '请至少添加一个型号。' };
      const modelSet = new Set<string>();
      for (const row of input.items) {
        const mc = clampStr(row.modelCode, 100);
        if (!mc) return { ok: false, message: '每一行都必须填写型号。' };
        if (modelSet.has(mc.toUpperCase())) {
          return { ok: false, message: `同一订单下型号“${mc}”重复了，请合并或修改。` };
        }
        modelSet.add(mc.toUpperCase());
        if (!Number.isFinite(row.orderQty) || row.orderQty <= 0) {
          return { ok: false, message: `型号“${mc}”的订单数量必须大于 0。` };
        }
      }

      const nowIso = new Date().toISOString();
      const orderDate = input.orderDate || getTodayDateStr();
      const plannedDeliveryDate = input.plannedDeliveryDate || addDaysToDate(orderDate, 90);
      const newOrder: PurchaseOrder = {
        workspaceId: 'main',
        id: makeSafeId('ord'),
        supplierId: supplier.id,
        supplierName: supplier.name,
        orderNo,
        orderDate,
        plannedDeliveryDate,
        projectCode: clampStr(input.projectCode, 30),
        note: clampStr(input.note, 500),
        importBatchId: clampStr(input.importBatchId || '', 128),
        createdBy: operatorId,
        createdAt: nowIso,
      };
      const newItems: OrderItem[] = input.items.map((row) => ({
        workspaceId: 'main',
        id: makeSafeId('itm'),
        orderId: newOrder.id,
        supplierId: supplier.id,
        supplierName: supplier.name,
        orderNo,
        projectCode: newOrder.projectCode,
        modelCode: clampStr(row.modelCode, 100),
        orderQty: Number(row.orderQty),
        cancelledQty: 0,
        status: '全未交',
        note: clampStr(row.note, 500),
        importBatchId: newOrder.importBatchId,
        createdBy: operatorId,
        createdAt: nowIso,
      }));

      updateAndPersist((prev) =>
        commitVersionedChange(
          prev,
          () => ({
            orders: [newOrder, ...prev.orders],
            orderItems: [...newItems, ...prev.orderItems],
          }),
          {
            action: '新增订单',
            targetType: '订单',
            targetLabel: `${supplier.name} / ${orderNo}`,
            oldValue: '无',
            newValue: `共 ${newItems.length} 个型号，合计 ${newItems.reduce((s, i) => s + i.orderQty, 0)} 个`,
          }
        )
      );
      return { ok: true, message: `已保存订单 ${orderNo}，共 ${newItems.length} 个型号。` };
    },
    [commitVersionedChange, data.orders, data.suppliers, operatorId, updateAndPersist]
  );

  const updateOrder: DataContextValue['updateOrder'] = useCallback(
    async (input) => {
      const existingOrder = data.orders.find((o) => o.id === input.orderId);
      if (!existingOrder) return { ok: false, message: '找不到这个订单。' };
      const supplier = data.suppliers.find((s) => s.id === input.supplierId);
      if (!supplier) return { ok: false, message: '请选择供应商。' };

      const orderNo = clampStr(input.orderNo, 80);
      const dup = data.orders.find(
        (o) =>
          o.id !== existingOrder.id &&
          o.supplierId === supplier.id &&
          o.orderNo.toUpperCase() === orderNo.toUpperCase()
      );
      if (dup) return { ok: false, message: `供应商“${supplier.name}”下已存在订单号 ${orderNo}。` };

      const seenModels = new Set<string>();
      for (const row of input.items) {
        const mc = clampStr(row.modelCode, 100);
        if (!mc) return { ok: false, message: '每一行都必须填写型号。' };
        if (seenModels.has(mc.toUpperCase())) {
          return { ok: false, message: `型号“${mc}”重复了，请检查。` };
        }
        seenModels.add(mc.toUpperCase());
        if (!Number.isFinite(row.orderQty) || row.orderQty <= 0) {
          return { ok: false, message: `型号“${mc}”的数量必须大于 0。` };
        }
        if (row.id) {
          const totalIn = data.stockMovements
            .filter((m) => m.orderItemId === row.id && m.type === '入仓')
            .reduce((s, m) => s + m.qty, 0);
          if (row.orderQty < totalIn) {
            return {
              ok: false,
              message: `型号“${mc}”已入仓 ${totalIn} 个，大于新订单数量 ${row.orderQty} 个，不能改。`,
            };
          }
        }
      }

      const oldItems = data.orderItems.filter((i) => i.orderId === existingOrder.id);
      const keptIds = new Set(input.items.map((r) => r.id).filter(Boolean) as string[]);
      for (const old of oldItems) {
        if (!keptIds.has(old.id)) {
          const hasMove = data.stockMovements.some((m) => m.orderItemId === old.id);
          if (hasMove) {
            return {
              ok: false,
              message: `型号“${old.modelCode}”已有入仓或装柜流水，不能删除，请保留该行或取消尾数。`,
            };
          }
        }
      }

      const updatedOrder: PurchaseOrder = {
        ...existingOrder,
        supplierId: supplier.id,
        supplierName: supplier.name,
        orderNo,
        orderDate: input.orderDate,
        plannedDeliveryDate: input.plannedDeliveryDate,
        projectCode: clampStr(input.projectCode, 30),
        note: clampStr(input.note, 500),
      };

      const nextItemsForOrder: OrderItem[] = input.items.map((row) => {
        const oldItem = row.id ? oldItems.find((i) => i.id === row.id) : undefined;
        const itemId = oldItem ? oldItem.id : makeSafeId('itm');
        const moves = data.stockMovements.filter((m) => m.orderItemId === itemId);
        const totalIn = moves.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
        const totalOut = moves.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
        const cancelledQty = Math.min(oldItem?.cancelledQty || 0, Number(row.orderQty));
        return {
          workspaceId: 'main',
          id: itemId,
          orderId: existingOrder.id,
          supplierId: supplier.id,
          supplierName: supplier.name,
          orderNo,
          projectCode: updatedOrder.projectCode,
          modelCode: clampStr(row.modelCode, 100),
          orderQty: Number(row.orderQty),
          cancelledQty,
          status: deriveItemStatus({
            orderQty: Number(row.orderQty),
            cancelledQty,
            totalIn,
            totalOut,
          }),
          note: clampStr(row.note, 500),
          importBatchId: oldItem?.importBatchId || '',
          createdBy: oldItem?.createdBy || operatorId,
        };
      });

      updateAndPersist((prev) =>
        commitVersionedChange(
          prev,
          () => ({
            orders: prev.orders.map((o) => (o.id === existingOrder.id ? updatedOrder : o)),
            orderItems: [
              ...prev.orderItems.filter((i) => i.orderId !== existingOrder.id),
              ...nextItemsForOrder,
            ],
          }),
          {
            action: '修改订单',
            targetType: '订单',
            targetLabel: `${supplier.name} / ${orderNo}`,
            oldValue: `单号 ${existingOrder.orderNo}，${oldItems.length} 行型号`,
            newValue: `单号 ${orderNo}，${nextItemsForOrder.length} 行型号`,
          }
        )
      );
      return { ok: true, message: `已更新订单 ${orderNo}。` };
    },
    [commitVersionedChange, data.orderItems, data.orders, data.stockMovements, data.suppliers, operatorId, updateAndPersist]
  );

  const deleteOrder: DataContextValue['deleteOrder'] = useCallback(
    async (orderId, options) => {
      const order = data.orders.find((o) => o.id === orderId);
      if (!order) return { ok: false, message: '找不到这个订单。' };
      const itemsToDelete = data.orderItems.filter((i) => i.orderId === orderId);
      const itemIds = new Set(itemsToDelete.map((i) => i.id));
      const movesToDelete = data.stockMovements.filter(
        (m) => m.orderId === orderId || itemIds.has(m.orderItemId)
      );

      if (!options?.cascade && movesToDelete.length > 0) {
        return {
          ok: false,
          message: '这个订单已经有入仓或装柜流水，请确认一并删除关联流水后再试。',
        };
      }

      updateAndPersist((prev) =>
        commitVersionedChange(
          prev,
          () => ({
            orders: prev.orders.filter((o) => o.id !== orderId),
            orderItems: prev.orderItems.filter((i) => i.orderId !== orderId),
            stockMovements: prev.stockMovements.filter(
              (m) => m.orderId !== orderId && !itemIds.has(m.orderItemId)
            ),
            tailCancellations: prev.tailCancellations.filter(
              (c) => c.orderId !== orderId && !itemIds.has(c.orderItemId)
            ),
            urgentOrders: prev.urgentOrders.filter(
              (u) => u.orderId !== orderId && !itemIds.has(u.orderItemId)
            ),
          }),
          {
            action: movesToDelete.length > 0 ? '删除订单（含流水）' : '删除订单',
            targetType: '订单',
            targetLabel: `${order.supplierName} / ${order.orderNo}`,
            oldValue: `共 ${itemsToDelete.length} 个型号、${movesToDelete.length} 条流水`,
            newValue: '已删除',
          }
        )
      );
      return {
        ok: true,
        message:
          movesToDelete.length > 0
            ? `已删除订单 ${order.orderNo}（含 ${movesToDelete.length} 条关联流水）。`
            : `已删除订单 ${order.orderNo}。`,
      };
    },
    [commitVersionedChange, data.orderItems, data.orders, data.stockMovements, updateAndPersist]
  );

  // === Stock Movements CRUD ===
  const addStockMovement: DataContextValue['addStockMovement'] = useCallback(
    async (input) => {
      const item = data.orderItems.find((i) => i.id === input.orderItemId);
      if (!item) return { ok: false, message: '找不到这个订单明细。' };
      const nowIso = new Date().toISOString();
      const newMove: StockMovement = {
        workspaceId: 'main',
        id: makeSafeId('mv'),
        orderItemId: item.id,
        orderId: item.orderId,
        supplierId: item.supplierId,
        supplierName: item.supplierName,
        orderNo: item.orderNo,
        modelCode: item.modelCode,
        type: input.type,
        date: input.date,
        qty: Number(input.qty),
        note: clampStr(input.note, 500),
        isAnomaly: Boolean(input.isAnomaly),
        anomalyType: clampStr(input.anomalyType || '', 60),
        importBatchId: clampStr(input.importBatchId || '', 128),
        createdBy: operatorId,
        createdByName: operatorName,
        createdAt: nowIso,
      };

      let msg = '';
      updateAndPersist((prev) => {
        const nextMoves = [...prev.stockMovements, newMove];
        const relevant = nextMoves.filter((m) => m.orderItemId === item.id);
        const totalIn = relevant.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
        const totalOut = relevant.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
        const effQty = Math.max(0, item.orderQty - item.cancelledQty);
        const unfulfilled = Math.max(0, effQty - totalIn);
        const stock = totalIn - totalOut;
        const nextStatus = deriveItemStatus({
          orderQty: item.orderQty,
          cancelledQty: item.cancelledQty,
          totalIn,
          totalOut,
        });
        msg =
          newMove.type === '入仓'
            ? `已入仓 ${newMove.qty} 个，累计入仓 ${totalIn} 个，未交 ${unfulfilled} 个，当前库存 ${stock} 个。`
            : `已装柜 ${newMove.qty} 个，当前库存 ${stock} 个，未交 ${unfulfilled} 个。`;

        return commitVersionedChange(
          prev,
          () => ({
            stockMovements: nextMoves,
            orderItems: prev.orderItems.map((i) =>
              i.id === item.id ? { ...i, status: nextStatus } : i
            ),
          }),
          {
            action: newMove.isAnomaly
              ? `异常${newMove.type}（${newMove.anomalyType}）`
              : `新增${newMove.type}`,
            targetType: '库存流水',
            targetLabel: `${item.orderNo} / ${item.modelCode}`,
            oldValue: `累计入仓 ${totalIn - (newMove.type === '入仓' ? newMove.qty : 0)} 个`,
            newValue: `${newMove.type} ${newMove.qty} 个（日期 ${newMove.date}）`,
          }
        );
      });
      return { ok: true, message: msg };
    },
    [commitVersionedChange, data.orderItems, operatorId, operatorName, updateAndPersist]
  );

  const updateStockMovement: DataContextValue['updateStockMovement'] = useCallback(
    async (input) => {
      const old = data.stockMovements.find((m) => m.id === input.movementId);
      if (!old) return { ok: false, message: '找不到这条流水。' };
      const updated: StockMovement = {
        ...old,
        type: input.type,
        date: input.date,
        qty: Number(input.qty),
        note: clampStr(input.note, 500),
        isAnomaly: Boolean(input.isAnomaly),
        anomalyType: clampStr(input.anomalyType || '', 60),
      };
      updateAndPersist((prev) => {
        const nextMoves = prev.stockMovements.map((m) => (m.id === old.id ? updated : m));
        const relevant = nextMoves.filter((m) => m.orderItemId === old.orderItemId);
        const totalIn = relevant.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
        const totalOut = relevant.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
        return commitVersionedChange(
          prev,
          () => ({
            stockMovements: nextMoves,
            orderItems: prev.orderItems.map((i) =>
              i.id === old.orderItemId
                ? {
                    ...i,
                    status: deriveItemStatus({
                      orderQty: i.orderQty,
                      cancelledQty: i.cancelledQty,
                      totalIn,
                      totalOut,
                    }),
                  }
                : i
            ),
          }),
          {
            action: '修改流水',
            targetType: '库存流水',
            targetLabel: `${old.orderNo} / ${old.modelCode}`,
            oldValue: `${old.type} ${old.qty} 个（${old.date}）`,
            newValue: `${updated.type} ${updated.qty} 个（${updated.date}）`,
          }
        );
      });
      return { ok: true, message: '流水已修改，库存和未交已自动重算。' };
    },
    [commitVersionedChange, data.stockMovements, updateAndPersist]
  );

  const deleteStockMovement: DataContextValue['deleteStockMovement'] = useCallback(
    async (movementId) => {
      const old = data.stockMovements.find((m) => m.id === movementId);
      if (!old) return { ok: false, message: '找不到这条流水。' };
      updateAndPersist((prev) => {
        const nextMoves = prev.stockMovements.filter((m) => m.id !== old.id);
        const relevant = nextMoves.filter((m) => m.orderItemId === old.orderItemId);
        const totalIn = relevant.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
        const totalOut = relevant.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
        return commitVersionedChange(
          prev,
          () => ({
            stockMovements: nextMoves,
            orderItems: prev.orderItems.map((i) =>
              i.id === old.orderItemId
                ? {
                    ...i,
                    status: deriveItemStatus({
                      orderQty: i.orderQty,
                      cancelledQty: i.cancelledQty,
                      totalIn,
                      totalOut,
                    }),
                  }
                : i
            ),
          }),
          {
            action: '删除流水',
            targetType: '库存流水',
            targetLabel: `${old.orderNo} / ${old.modelCode}`,
            oldValue: `${old.type} ${old.qty} 个（${old.date}）`,
            newValue: '已删除',
          }
        );
      });
      return { ok: true, message: '已删除流水，库存和未交已自动重算。' };
    },
    [commitVersionedChange, data.stockMovements, updateAndPersist]
  );

  // === Tail Cancellation ===
  const cancelTailQty: DataContextValue['cancelTailQty'] = useCallback(
    async (input) => {
      const item = data.orderItems.find((i) => i.id === input.orderItemId);
      if (!item) return { ok: false, message: '找不到订单明细。' };
      const moves = data.stockMovements.filter((m) => m.orderItemId === item.id);
      const totalIn = moves.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
      const totalOut = moves.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
      const effBefore = Math.max(0, item.orderQty - item.cancelledQty);
      const unfulfilledBefore = Math.max(0, effBefore - totalIn);

      if (input.cancelQty <= 0 || input.cancelQty > unfulfilledBefore) {
        return {
          ok: false,
          message: `最多只能取消 ${unfulfilledBefore} 个，不能取消 ${input.cancelQty} 个。`,
        };
      }

      const nextCancelled = item.cancelledQty + Number(input.cancelQty);
      const nextStatus = deriveItemStatus({
        orderQty: item.orderQty,
        cancelledQty: nextCancelled,
        totalIn,
        totalOut,
      });

      const cancelRec: TailCancellation = {
        workspaceId: 'main',
        id: makeSafeId('tc'),
        orderItemId: item.id,
        orderId: item.orderId,
        supplierId: item.supplierId,
        orderNo: item.orderNo,
        modelCode: item.modelCode,
        cancelQty: Number(input.cancelQty),
        reason: clampStr(input.reason, 200),
        note: clampStr(input.note, 300),
        operatorId,
        operatorName,
        createdAt: new Date().toISOString(),
      };

      updateAndPersist((prev) =>
        commitVersionedChange(
          prev,
          () => ({
            orderItems: prev.orderItems.map((i) =>
              i.id === item.id ? { ...i, cancelledQty: nextCancelled, status: nextStatus } : i
            ),
            tailCancellations: [cancelRec, ...prev.tailCancellations],
          }),
          {
            action: '取消尾数',
            targetType: '订单明细',
            targetLabel: `${item.orderNo} / ${item.modelCode}`,
            oldValue: `取消尾数 ${item.cancelledQty} 个，未交 ${unfulfilledBefore} 个`,
            newValue: `取消尾数 ${nextCancelled} 个，剩余未交 ${Math.max(0, unfulfilledBefore - input.cancelQty)} 个（${input.reason || '人工取消'}）`,
          }
        )
      );
      return {
        ok: true,
        message: `已取消尾数 ${input.cancelQty} 个，当前状态为“${nextStatus}”。`,
      };
    },
    [commitVersionedChange, data.orderItems, data.stockMovements, operatorId, operatorName, updateAndPersist]
  );

  // === Alerts ===
  const recordAlert: DataContextValue['recordAlert'] = useCallback(
    async (input) => {
      const alertDoc: AlertRecord = {
        workspaceId: 'main',
        id: makeSafeId('al'),
        type: input.type,
        supplierName: clampStr(input.supplierName, 120),
        orderNo: clampStr(input.orderNo, 80),
        modelCode: clampStr(input.modelCode, 100),
        qty: Math.max(0, Number(input.qty) || 0),
        message: clampStr(input.message, 400),
        handleStatus: '待处理',
        handlerName: '',
        note: clampStr(input.note || '', 300),
        createdBy: operatorId,
        createdAt: new Date().toISOString(),
      };
      updateAndPersist((prev) => ({
        ...prev,
        alerts: [alertDoc, ...prev.alerts],
      }));
    },
    [operatorId, updateAndPersist]
  );

  const handleAlert: DataContextValue['handleAlert'] = useCallback(
    async (alertId, note) => {
      const existing = data.alerts.find((a) => a.id === alertId);
      if (!existing) return;
      const safeNote = clampStr(note, 300);
      updateAndPersist((prev) => ({
        ...prev,
        alerts: prev.alerts.map((a) =>
          a.id === alertId
            ? { ...a, handleStatus: '已处理', handlerName: operatorName, note: safeNote }
            : a
        ),
        operationLogs: appendSimpleLog(prev, {
          action: '处理预警',
          targetType: '预警记录',
          targetLabel: `${existing.type} / ${existing.orderNo}`,
          oldValue: '待处理',
          newValue: `已处理（${safeNote || '已核对'}）`,
        }),
      }));
      showFeedback('success', '该预警已标记为已处理。');
    },
    [appendSimpleLog, data.alerts, operatorName, showFeedback, updateAndPersist]
  );

  // === Batch Revert ===
  const revertImportBatch: DataContextValue['revertImportBatch'] = useCallback(
    async (batchId) => {
      const batchRec = data.importBatches.find((b) => b.id === batchId);
      if (!batchRec || batchRec.reverted) {
        return { ok: false, message: '该批次不存在或已撤销。' };
      }

      if (batchRec.importType === '订单导入') {
        const batchOrderIds = new Set(
          data.orders.filter((o) => o.importBatchId === batchId).map((o) => o.id)
        );
        const batchItemIds = new Set(
          data.orderItems.filter((i) => i.importBatchId === batchId).map((i) => i.id)
        );
        const hasMovements = data.stockMovements.some(
          (m) =>
            (batchItemIds.has(m.orderItemId) || batchOrderIds.has(m.orderId)) &&
            m.importBatchId !== batchId
        );
        if (hasMovements) {
          return {
            ok: false,
            message: '这批导入的订单已有后续入仓或装柜流水，请改用操作日志里的「版本回退」。',
          };
        }
        updateAndPersist((prev) =>
          commitVersionedChange(
            prev,
            () => ({
              orders: prev.orders.filter((o) => o.importBatchId !== batchId),
              orderItems: prev.orderItems.filter((i) => i.importBatchId !== batchId),
              stockMovements: prev.stockMovements.filter((m) => m.importBatchId !== batchId),
              importBatches: prev.importBatches.map((b) =>
                b.id === batchId ? { ...b, reverted: true } : b
              ),
            }),
            {
              action: '撤销导入批次',
              targetType: '导入批次',
              targetLabel: batchRec.fileName,
              oldValue: `成功导入 ${batchRec.successCount} 行`,
              newValue: '已整批撤销',
            }
          )
        );
      } else {
        const movesToDelete = data.stockMovements.filter((m) => m.importBatchId === batchId);
        const remainingMoves = data.stockMovements.filter((m) => m.importBatchId !== batchId);
        const affectedItems = Array.from(new Set(movesToDelete.map((m) => m.orderItemId)));
        for (const itemId of affectedItems) {
          const itemMoves = remainingMoves.filter((m) => m.orderItemId === itemId);
          const tIn = itemMoves.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
          const tOut = itemMoves.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
          if (tOut > tIn) {
            return {
              ok: false,
              message: '撤销这批入仓流水后会导致负库存，请先处理后续装柜或使用「版本回退」。',
            };
          }
        }
        const affectedSet = new Set(affectedItems);
        updateAndPersist((prev) =>
          commitVersionedChange(
            prev,
            () => ({
              stockMovements: remainingMoves,
              orderItems: prev.orderItems.map((it) => {
                if (!affectedSet.has(it.id)) return it;
                const relevant = remainingMoves.filter((m) => m.orderItemId === it.id);
                const tIn = relevant.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
                const tOut = relevant.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
                return {
                  ...it,
                  status: deriveItemStatus({
                    orderQty: it.orderQty,
                    cancelledQty: it.cancelledQty,
                    totalIn: tIn,
                    totalOut: tOut,
                  }),
                };
              }),
              importBatches: prev.importBatches.map((b) =>
                b.id === batchId ? { ...b, reverted: true } : b
              ),
            }),
            {
              action: '撤销导入批次',
              targetType: '导入批次',
              targetLabel: batchRec.fileName,
              oldValue: `成功导入 ${batchRec.successCount} 条流水`,
              newValue: '已整批撤销',
            }
          )
        );
      }

      return { ok: true, message: `已撤销导入批次“${batchRec.fileName}”。` };
    },
    [commitVersionedChange, data.importBatches, data.orderItems, data.orders, data.stockMovements, updateAndPersist]
  );

  // === Purchase Order Archives & Monthly Reconciliation Archives ===
  const attachOrderArchiveFile: DataContextValue['attachOrderArchiveFile'] = useCallback(
    async (orderId, file) => {
      const order = data.orders.find((o) => o.id === orderId);
      if (!order) return { ok: false, message: '找不到对应的采购订单。' };
      const orderItemsForOrder = data.orderItems.filter((i) => i.orderId === order.id);
      const buffer = await file.arrayBuffer();

      // Strict consistency verification: orderNo + models + quantities must 100% match
      try {
        const wb = XLSX.read(buffer, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const matrix = ws ? sheetToMatrixWithIsoDates(ws) : [];
        const check = verifyPOOriginalFileForSpecificOrder(
          file.name,
          matrix,
          order,
          orderItemsForOrder
        );
        if (check.status !== 'matched') {
          const detail = check.diffs.length
            ? `（${check.diffs
                .slice(0, 3)
                .map((d) => d.message)
                .join('；')}${check.diffs.length > 3 ? ` 等共 ${check.diffs.length} 处差异` : ''}）`
            : '';
          return { ok: false, message: `${check.summaryMessage}${detail}` };
        }
      } catch {
        return {
          ok: false,
          message: `无法解析文件「${file.name}」，请上传有效的 Excel 采购订单原件。`,
        };
      }

      const fileId = makeSafeId('pofile');
      const mimeType =
        file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      await saveBinaryFile(fileId, file.name, buffer, mimeType);
      const nowIso = new Date().toISOString();
      const totalQty = orderItemsForOrder.reduce((s, i) => s + Number(i.orderQty || 0), 0);
      const orderMonth = /^\d{4}-\d{2}/.test(order.orderDate)
        ? order.orderDate.slice(0, 7)
        : nowIso.slice(0, 7);

      const newArchive: PurchaseOrderArchive = {
        id: makeSafeId('poa'),
        orderId: order.id,
        orderNo: order.orderNo,
        supplierId: order.supplierId,
        supplierName: order.supplierName,
        projectCode: order.projectCode || '',
        orderDate: order.orderDate,
        orderMonth,
        plannedDeliveryDate: order.plannedDeliveryDate,
        itemCount: orderItemsForOrder.length,
        totalQty,
        fileId,
        fileName: file.name,
        fileSize: buffer.byteLength,
        mimeType,
        archivedAt: nowIso,
        archivedBy: operatorName,
        importBatchId: order.importBatchId,
        note: order.note,
      };

      updateAndPersist((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === order.id ? { ...o, sourceFileId: fileId, sourceFileName: file.name } : o
        ),
        poArchives: [
          newArchive,
          ...prev.poArchives.filter((a) => a.orderId !== order.id),
        ],
        operationLogs: appendSimpleLog(prev, {
          action: '校验并归档采购订单原文件',
          targetType: '采购订单库',
          targetLabel: `${order.orderNo} / ${file.name}`,
          oldValue: order.sourceFileName || '无原文件',
          newValue: file.name,
        }),
      }));
      return {
        ok: true,
        message: `校验 100% 对齐！已将「${file.name}」归档至采购订单库并关联订单 ${order.orderNo}。`,
      };
    },
    [appendSimpleLog, data.orderItems, data.orders, operatorName, updateAndPersist]
  );

  const batchAssignVerifiedPOFiles: DataContextValue['batchAssignVerifiedPOFiles'] = useCallback(
    async (assignments) => {
      if (!assignments.length) {
        return { ok: false, count: 0, message: '没有可绑定的已校验采购单原件。' };
      }

      const prepared: {
        order: PurchaseOrder;
        fileId: string;
        fileName: string;
        archive: PurchaseOrderArchive;
      }[] = [];
      const nowIso = new Date().toISOString();

      for (const entry of assignments) {
        const order = data.orders.find((o) => o.id === entry.orderId);
        if (!order) continue;
        const orderItemsForOrder = data.orderItems.filter((i) => i.orderId === order.id);
        const buffer = await entry.file.arrayBuffer();
        const fileId = makeSafeId('pofile');
        const mimeType =
          entry.file.type ||
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        await saveBinaryFile(fileId, entry.file.name, buffer, mimeType);
        const totalQty = orderItemsForOrder.reduce((s, i) => s + Number(i.orderQty || 0), 0);
        const orderMonth = /^\d{4}-\d{2}/.test(order.orderDate)
          ? order.orderDate.slice(0, 7)
          : nowIso.slice(0, 7);

        prepared.push({
          order,
          fileId,
          fileName: entry.file.name,
          archive: {
            id: makeSafeId('poa'),
            orderId: order.id,
            orderNo: order.orderNo,
            supplierId: order.supplierId,
            supplierName: order.supplierName,
            projectCode: order.projectCode || '',
            orderDate: order.orderDate,
            orderMonth,
            plannedDeliveryDate: order.plannedDeliveryDate,
            itemCount: orderItemsForOrder.length,
            totalQty,
            fileId,
            fileName: entry.file.name,
            fileSize: buffer.byteLength,
            mimeType,
            archivedAt: nowIso,
            archivedBy: operatorName,
            importBatchId: order.importBatchId,
            note: order.note,
          },
        });
      }

      if (!prepared.length) {
        return { ok: false, count: 0, message: '未找到有效的目标订单。' };
      }

      const byOrderId = new Map(prepared.map((p) => [p.order.id, p]));
      const replacedOrderIds = new Set(prepared.map((p) => p.order.id));

      updateAndPersist((prev) => ({
        ...prev,
        orders: prev.orders.map((o) => {
          const hit = byOrderId.get(o.id);
          return hit ? { ...o, sourceFileId: hit.fileId, sourceFileName: hit.fileName } : o;
        }),
        poArchives: [
          ...prepared.map((p) => p.archive),
          ...prev.poArchives.filter((a) => !replacedOrderIds.has(a.orderId)),
        ],
        operationLogs: appendSimpleLog(prev, {
          action: '批量识别并归档采购订单原件',
          targetType: '采购订单库',
          targetLabel: prepared.map((p) => p.order.orderNo).slice(0, 5).join('、'),
          oldValue: `校验通过 ${prepared.length} 份原件`,
          newValue: `已自动分配至对应订单并同步归档`,
        }),
      }));

      return {
        ok: true,
        count: prepared.length,
        message: `已自动分配并归档 ${prepared.length} 份校验通过的采购单原件（同步更新总订单表与采购订单库）。`,
      };
    },
    [appendSimpleLog, data.orderItems, data.orders, operatorName, updateAndPersist]
  );

  const deletePOArchive: DataContextValue['deletePOArchive'] = useCallback(
    async (archiveId) => {
      const target = data.poArchives.find((a) => a.id === archiveId);
      if (!target) return { ok: false, message: '找不到该归档记录。' };
      const sharedElsewhere = data.poArchives.some(
        (a) => a.id !== archiveId && a.fileId === target.fileId
      );
      if (!sharedElsewhere && target.fileId) {
        await deleteBinaryFile(target.fileId);
      }
      updateAndPersist((prev) => ({
        ...prev,
        poArchives: prev.poArchives.filter((a) => a.id !== archiveId),
        orders: prev.orders.map((o) =>
          o.id === target.orderId && o.sourceFileId === target.fileId
            ? { ...o, sourceFileId: undefined, sourceFileName: undefined }
            : o
        ),
        operationLogs: appendSimpleLog(prev, {
          action: '删除采购单归档',
          targetType: '采购订单库',
          targetLabel: `${target.orderNo} / ${target.fileName}`,
          oldValue: target.fileName,
          newValue: '已移除归档',
        }),
      }));
      return { ok: true, message: `已从采购订单库移除「${target.fileName}」。` };
    },
    [appendSimpleLog, data.poArchives, updateAndPersist]
  );

  const saveInvoiceCatalogDraft: DataContextValue['saveInvoiceCatalogDraft'] = useCallback(
    (supplierId, entries, supplierFullName) => {
      const nowIso = new Date().toISOString();
      updateAndPersist((prev) => {
        const nextCatalog = { ...prev.invoiceCatalog };
        for (const e of entries) {
          const cleanModel = e.modelCode.trim();
          if (!cleanModel) continue;
          const key = makeInvoiceCatalogKey(supplierId, cleanModel);
          const normalized = normalizePriceSpec({
            unitPriceExclTax: e.unitPriceExclTax,
            taxRate: e.taxRate,
            invoiceUnitPrice: e.unitPrice,
          });
          nextCatalog[key] = {
            key,
            supplierId,
            modelCode: cleanModel,
            productName: e.productName.trim(),
            unit: e.unit.trim(),
            unitPriceExclTax: normalized.unitPriceExclTax,
            taxRate: normalized.taxRate,
            unitPrice: normalized.invoiceUnitPrice ?? (Number.isFinite(e.unitPrice) ? e.unitPrice : 0),
            updatedAt: nowIso,
          };
        }
        const nextSuppliers =
          supplierFullName && supplierFullName.trim()
            ? prev.suppliers.map((s) =>
                s.id === supplierId ? { ...s, fullName: supplierFullName.trim() } : s
              )
            : prev.suppliers;
        return {
          ...prev,
          suppliers: nextSuppliers,
          invoiceCatalog: nextCatalog,
        };
      });
    },
    [updateAndPersist]
  );

  const saveReconciliationArchive: DataContextValue['saveReconciliationArchive'] = useCallback(
    async (input) => {
      const nowIso = new Date().toISOString();
      const archive: ReconciliationArchive = {
        id: makeSafeId('rec'),
        yearMonth: input.yearMonth,
        title: input.title,
        supplierId: input.supplierId,
        supplierName: input.supplierName,
        supplierFullName: clampStr(input.supplierFullName, 160),
        projectCodes: input.projectCodes,
        items: input.items,
        totalQty: input.totalQty,
        totalAmount: input.totalAmount,
        fileId: input.fileId,
        fileName: input.fileName,
        fileSize: input.fileSize,
        generatedAt: nowIso,
        generatedBy: operatorName,
        triggerMode: input.triggerMode,
        note: input.note ? clampStr(input.note, 300) : undefined,
      };

      updateAndPersist((prev) => {
        const nextCatalog = { ...prev.invoiceCatalog };
        for (const item of input.items) {
          const key = makeInvoiceCatalogKey(input.supplierId, item.modelCode);
          nextCatalog[key] = {
            key,
            supplierId: input.supplierId,
            modelCode: item.modelCode,
            productName: item.productName,
            unit: item.unit,
            unitPriceExclTax: item.unitPriceExclTax,
            taxRate: item.taxRate ?? DEFAULT_TAX_RATE,
            unitPrice: item.unitPrice,
            updatedAt: nowIso,
          };
        }
        const nextSuppliers = prev.suppliers.map((s) =>
          s.id === input.supplierId
            ? { ...s, fullName: clampStr(input.supplierFullName, 160) }
            : s
        );
        return {
          ...prev,
          suppliers: nextSuppliers,
          invoiceCatalog: nextCatalog,
          reconciliationArchives: [archive, ...prev.reconciliationArchives],
          operationLogs: appendSimpleLog(prev, {
            action: '生成并归档月度对账单',
            targetType: '对账资料库',
            targetLabel: `${input.title} / ${input.supplierFullName}`,
            oldValue: `${input.yearMonth} 入仓对账`,
            newValue: `共 ${input.items.length} 个型号，数量 ${input.totalQty}，开票金额 ￥${input.totalAmount.toFixed(2)}`,
          }),
        };
      });

      return {
        ok: true,
        archive,
        message: `已生成「${input.fileName}」并自动归档至「对账资料库」。`,
      };
    },
    [appendSimpleLog, operatorName, updateAndPersist]
  );

  const deleteReconciliationArchive: DataContextValue['deleteReconciliationArchive'] = useCallback(
    async (archiveId) => {
      const target = data.reconciliationArchives.find((a) => a.id === archiveId);
      if (!target) return { ok: false, message: '找不到该对账归档记录。' };
      if (target.fileId) {
        await deleteBinaryFile(target.fileId);
      }
      updateAndPersist((prev) => ({
        ...prev,
        reconciliationArchives: prev.reconciliationArchives.filter((a) => a.id !== archiveId),
        operationLogs: appendSimpleLog(prev, {
          action: '删除对账归档',
          targetType: '对账资料库',
          targetLabel: `${target.title} / ${target.supplierFullName}`,
          oldValue: target.fileName,
          newValue: '已移除归档',
        }),
      }));
      return { ok: true, message: `已从对账资料库移除「${target.fileName}」。` };
    },
    [appendSimpleLog, data.reconciliationArchives, updateAndPersist]
  );

  // === Invoice Library (发票库 + 对账单已开票回写) ===
  const saveInvoiceArchive: DataContextValue['saveInvoiceArchive'] = useCallback(
    async (input) => {
      const nowIso = new Date().toISOString();
      const archive: InvoiceArchive = {
        ...input,
        id: makeSafeId('inv'),
        uploadedAt: nowIso,
        uploadedBy: operatorName,
      };
      const matchedCount = archive.items.filter((i) => i.matchStatus === 'matched').length;

      updateAndPersist((prev) => {
        const nextReconciliations = applyInvoiceMarksToReconciliations(
          prev.reconciliationArchives,
          archive
        );
        return {
          ...prev,
          invoiceArchives: [archive, ...prev.invoiceArchives],
          reconciliationArchives: nextReconciliations,
          operationLogs: appendSimpleLog(prev, {
            action: '上传并归档发票',
            targetType: '发票库',
            targetLabel: `${archive.invoiceNo} / ${archive.supplierFullName}`,
            oldValue: archive.fileName,
            newValue: `价税合计 ￥${archive.totalAmountInclTax.toFixed(2)}，已核销标记 ${matchedCount} 项对账型号`,
          }),
        };
      });

      return {
        ok: true,
        archive,
        message:
          matchedCount > 0
            ? `已归档原始发票「${archive.invoiceNo}」，并自动在对账资料库标记 ${matchedCount} 项型号为「已开票」！`
            : `已归档原始发票「${archive.invoiceNo}」（保留原始 PDF 文件）。`,
      };
    },
    [appendSimpleLog, operatorName, updateAndPersist]
  );

  const replaceInvoiceArchiveFile: DataContextValue['replaceInvoiceArchiveFile'] = useCallback(
    async (archiveId, file) => {
      const target = data.invoiceArchives.find((a) => a.id === archiveId);
      if (!target) return { ok: false, message: '找不到该发票归档。' };
      const buffer = await file.arrayBuffer();
      const mimeType =
        file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
      const newFileId = makeSafeId('invpdf');
      await saveBinaryFile(newFileId, file.name, buffer, mimeType);
      if (target.fileId) {
        await deleteBinaryFile(target.fileId);
      }
      const nowIso = new Date().toISOString();
      updateAndPersist((prev) => ({
        ...prev,
        invoiceArchives: prev.invoiceArchives.map((a) =>
          a.id === archiveId
            ? {
                ...a,
                fileId: newFileId,
                fileName: file.name,
                fileSize: buffer.byteLength,
                mimeType,
                uploadedAt: nowIso,
                uploadedBy: operatorName,
              }
            : a
        ),
        operationLogs: appendSimpleLog(prev, {
          action: '替换发票原文件',
          targetType: '发票库',
          targetLabel: target.invoiceNo,
          oldValue: target.fileName,
          newValue: file.name,
        }),
      }));
      return { ok: true, message: `已替换发票「${target.invoiceNo}」的原件为「${file.name}」。` };
    },
    [appendSimpleLog, data.invoiceArchives, operatorName, updateAndPersist]
  );

  const deleteInvoiceArchive: DataContextValue['deleteInvoiceArchive'] = useCallback(
    async (archiveId) => {
      const target = data.invoiceArchives.find((a) => a.id === archiveId);
      if (!target) return { ok: false, message: '找不到该发票归档。' };
      if (target.fileId) {
        await deleteBinaryFile(target.fileId);
      }
      updateAndPersist((prev) => ({
        ...prev,
        invoiceArchives: prev.invoiceArchives.filter((a) => a.id !== archiveId),
        reconciliationArchives: removeInvoiceMarksFromReconciliations(
          prev.reconciliationArchives,
          archiveId
        ),
        operationLogs: appendSimpleLog(prev, {
          action: '删除发票归档',
          targetType: '发票库',
          targetLabel: `${target.invoiceNo} / ${target.fileName}`,
          oldValue: target.fileName,
          newValue: '已移除归档并撤销对应已开票标记',
        }),
      }));
      return {
        ok: true,
        message: `已删除发票「${target.invoiceNo}」，关联对账记录的开票状态已同步还原。`,
      };
    },
    [appendSimpleLog, data.invoiceArchives, updateAndPersist]
  );

  // === Archive File Replacement (PO / Reconciliation / Packing List) ===
  const replacePOArchiveFile: DataContextValue['replacePOArchiveFile'] = useCallback(
    async (archiveId, file) => {
      const target = data.poArchives.find((a) => a.id === archiveId);
      if (!target) return { ok: false, message: '找不到该采购单归档。' };
      const buffer = await file.arrayBuffer();

      // Strict check against the archived order's orderNo + models + quantities
      const targetOrder = data.orders.find((o) => o.id === target.orderId);
      if (targetOrder) {
        const targetItems = data.orderItems.filter((i) => i.orderId === targetOrder.id);
        try {
          const wb = XLSX.read(buffer, { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const matrix = ws ? sheetToMatrixWithIsoDates(ws) : [];
          const check = verifyPOOriginalFileForSpecificOrder(
            file.name,
            matrix,
            targetOrder,
            targetItems
          );
          if (check.status !== 'matched') {
            const detail = check.diffs.length
              ? `（${check.diffs
                  .slice(0, 3)
                  .map((d) => d.message)
                  .join('；')}${check.diffs.length > 3 ? ` 等共 ${check.diffs.length} 处差异` : ''}）`
              : '';
            return { ok: false, message: `${check.summaryMessage}${detail}` };
          }
        } catch {
          return {
            ok: false,
            message: `无法解析「${file.name}」，请上传有效的 Excel 采购订单原件。`,
          };
        }
      }

      const mimeType =
        file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const newFileId = makeSafeId('pofile');
      await saveBinaryFile(newFileId, file.name, buffer, mimeType);
      if (target.fileId) {
        await deleteBinaryFile(target.fileId);
      }
      const nowIso = new Date().toISOString();
      updateAndPersist((prev) => ({
        ...prev,
        poArchives: prev.poArchives.map((a) =>
          a.id === archiveId
            ? {
                ...a,
                fileId: newFileId,
                fileName: file.name,
                fileSize: buffer.byteLength,
                mimeType,
                archivedAt: nowIso,
                archivedBy: operatorName,
              }
            : a
        ),
        orders: prev.orders.map((o) =>
          o.id === target.orderId
            ? { ...o, sourceFileId: newFileId, sourceFileName: file.name }
            : o
        ),
        operationLogs: appendSimpleLog(prev, {
          action: '替换采购单原文件',
          targetType: '采购订单库',
          targetLabel: `${target.orderNo}`,
          oldValue: target.fileName,
          newValue: file.name,
        }),
      }));
      return {
        ok: true,
        message: `校验对齐通过！已替换「${target.orderNo}」的原始采购单为「${file.name}」。`,
      };
    },
    [appendSimpleLog, data.orderItems, data.orders, data.poArchives, operatorName, updateAndPersist]
  );

  const replaceReconciliationArchiveFile: DataContextValue['replaceReconciliationArchiveFile'] =
    useCallback(
      async (archiveId, file) => {
        const target = data.reconciliationArchives.find((a) => a.id === archiveId);
        if (!target) return { ok: false, message: '找不到该对账归档。' };
        const buffer = await file.arrayBuffer();
        const mimeType =
          file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        const newFileId = makeSafeId('recfile');
        await saveBinaryFile(newFileId, file.name, buffer, mimeType);
        if (target.fileId) {
          await deleteBinaryFile(target.fileId);
        }
        const nowIso = new Date().toISOString();
        updateAndPersist((prev) => ({
          ...prev,
          reconciliationArchives: prev.reconciliationArchives.map((a) =>
            a.id === archiveId
              ? {
                  ...a,
                  fileId: newFileId,
                  fileName: file.name,
                  fileSize: buffer.byteLength,
                  generatedAt: nowIso,
                  generatedBy: operatorName,
                }
              : a
          ),
          operationLogs: appendSimpleLog(prev, {
            action: '替换对账单原文件',
            targetType: '对账资料库',
            targetLabel: `${target.title} / ${target.supplierFullName}`,
            oldValue: target.fileName,
            newValue: file.name,
          }),
        }));
        return { ok: true, message: `已替换为新对账单文件「${file.name}」。` };
      },
      [appendSimpleLog, data.reconciliationArchives, operatorName, updateAndPersist]
    );

  // === Accounts & Modular Permissions ===
  const loginAccount: DataContextValue['loginAccount'] = useCallback(
    async (username, password) => {
      const cleanUser = username.trim().toLowerCase();
      const target = data.accounts.find((a) => a.username.trim().toLowerCase() === cleanUser);
      if (!target) {
        return { ok: false, message: `账号「${username}」不存在，请核对后重试。` };
      }
      if (!target.active) {
        return { ok: false, message: `账号「${target.username}」已被管理员停用。` };
      }
      const ok = await verifyAccountPassword(target, password);
      if (!ok) {
        return { ok: false, message: '密码不正确，请重新输入。' };
      }
      setActiveAccountId(target.id);
      try {
        window.localStorage.setItem(ACTIVE_ACCOUNT_KEY, target.id);
      } catch {
        // Ignore storage error
      }
      return { ok: true, message: `已登录账号：${target.displayName}（${target.username}）` };
    },
    [data.accounts]
  );

  const switchAccountDirect: DataContextValue['switchAccountDirect'] = useCallback(
    (accountId) => {
      const target = data.accounts.find((a) => a.id === accountId && a.active);
      if (!target) return;
      setActiveAccountId(target.id);
      try {
        window.localStorage.setItem(ACTIVE_ACCOUNT_KEY, target.id);
      } catch {
        // Ignore
      }
    },
    [data.accounts]
  );

  const saveAccount: DataContextValue['saveAccount'] = useCallback(
    async (input) => {
      const cleanUsername = clampStr(input.username, 40);
      const cleanDisplay = clampStr(input.displayName, 60) || cleanUsername;
      if (!cleanUsername) return { ok: false, message: '登录账号不能为空。' };

      const dup = data.accounts.find(
        (a) =>
          a.username.trim().toLowerCase() === cleanUsername.toLowerCase() &&
          a.id !== input.id
      );
      if (dup) {
        return { ok: false, message: `账号「${cleanUsername}」已存在，请更换账号名。` };
      }

      const existing = input.id ? data.accounts.find((a) => a.id === input.id) : undefined;
      if (!existing && (!input.password || input.password.trim().length < 4)) {
        return { ok: false, message: '新建账号必须设置至少 4 位登录密码。' };
      }

      let passwordSalt = existing?.passwordSalt || '';
      let passwordHash = existing?.passwordHash || '';
      if (input.password && input.password.trim()) {
        try {
          const creds = await createAccountPasswordCredentials(input.password);
          passwordSalt = creds.passwordSalt;
          passwordHash = creds.passwordHash;
        } catch (err) {
          return {
            ok: false,
            message: err instanceof Error ? err.message : '密码格式不正确。',
          };
        }
      }

      const nowIso = new Date().toISOString();
      const nextPerms = existing?.isSuperAdmin
        ? existing.permissions
        : normalizePermissions(input.permissions);

      updateAndPersist((prev) => {
        if (existing) {
          return {
            ...prev,
            accounts: prev.accounts.map((a) =>
              a.id === existing.id
                ? {
                    ...a,
                    username: existing.isSuperAdmin ? a.username : cleanUsername,
                    displayName: cleanDisplay,
                    active: existing.isSuperAdmin ? true : input.active,
                    passwordSalt,
                    passwordHash,
                    permissions: existing.isSuperAdmin ? a.permissions : nextPerms,
                    note: clampStr(input.note, 200),
                    updatedAt: nowIso,
                  }
                : a
            ),
            operationLogs: appendSimpleLog(prev, {
              action: '更新账号权限',
              targetType: '账号管理',
              targetLabel: `${cleanDisplay} (${cleanUsername})`,
              oldValue: existing.displayName,
              newValue: existing.isSuperAdmin ? '管理员信息更新' : '已更新模块权限配置',
            }),
          };
        }

        const newAcct: UserAccount = {
          id: makeSafeId('acct'),
          username: cleanUsername,
          displayName: cleanDisplay,
          isSuperAdmin: false,
          active: input.active,
          passwordSalt,
          passwordHash,
          permissions: nextPerms,
          note: clampStr(input.note, 200),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        return {
          ...prev,
          accounts: [...prev.accounts, newAcct],
          operationLogs: appendSimpleLog(prev, {
            action: '新增分发账号',
            targetType: '账号管理',
            targetLabel: `${cleanDisplay} (${cleanUsername})`,
            oldValue: '—',
            newValue: '已按模块权限配置创建',
          }),
        };
      });

      return {
        ok: true,
        message: existing
          ? `已保存账号「${cleanDisplay}」的权限配置。`
          : `已创建可分发账号「${cleanUsername}」，可使用该账号密码登录对应权限界面。`,
      };
    },
    [appendSimpleLog, data.accounts, updateAndPersist]
  );

  const deleteAccount: DataContextValue['deleteAccount'] = useCallback(
    async (accountId) => {
      const target = data.accounts.find((a) => a.id === accountId);
      if (!target) return { ok: false, message: '找不到该账号。' };
      if (target.isSuperAdmin) {
        return { ok: false, message: '内置系统管理员账号不能删除。' };
      }
      updateAndPersist((prev) => ({
        ...prev,
        accounts: prev.accounts.filter((a) => a.id !== accountId),
        operationLogs: appendSimpleLog(prev, {
          action: '删除账号',
          targetType: '账号管理',
          targetLabel: `${target.displayName} (${target.username})`,
          oldValue: target.username,
          newValue: '已删除',
        }),
      }));
      if (activeAccountId === accountId) {
        setActiveAccountId(BUILTIN_ADMIN_ACCOUNT_ID);
      }
      return { ok: true, message: `已删除账号「${target.displayName}」。` };
    },
    [activeAccountId, appendSimpleLog, data.accounts, updateAndPersist]
  );

  // === Product Catalog & Pre-Review ===
  const saveProductMasterAndSkus: DataContextValue['saveProductMasterAndSkus'] = useCallback(
    async (input) => {
      const nowIso = new Date().toISOString();
      const validSkus = input.skus
        .map((s) => ({
          id: s.id,
          projectCode: clampStr(s.projectCode, 30).toUpperCase() || '默认',
          modelCode: clampStr(s.modelCode, 80),
        }))
        .filter((s) => Boolean(s.modelCode));

      if (validSkus.length === 0) {
        return { ok: false, message: '请至少填写一个项目产品型号（SKU）。' };
      }

      const masterId = input.masterId || makeSafeId('pm');
      const derivedBase =
        clampStr(input.baseModel, 80).toUpperCase() ||
        resolveMasterBaseModel({ masterCode: input.masterCode, baseModel: input.baseModel }, validSkus);
      const cleanMasterCode = clampStr(input.masterCode, 80) || derivedBase || validSkus[0].modelCode;

      updateAndPersist((prev) => {
        const existingMaster = prev.productMasters.find((m) => m.id === masterId);
        const exists = Boolean(existingMaster);
        const masterRecord: ProductMaster = {
          ...input.specs,
          id: masterId,
          masterCode: cleanMasterCode,
          baseModel: derivedBase || existingMaster?.baseModel || cleanMasterCode,
          colorPrices: input.colorPrices !== undefined ? input.colorPrices : existingMaster?.colorPrices,
          imageFileId: input.imageFileId !== undefined ? input.imageFileId : existingMaster?.imageFileId,
          imageDataUrl: input.imageDataUrl !== undefined ? input.imageDataUrl : existingMaster?.imageDataUrl,
          supplierId: input.supplierId || undefined,
          supplierName: input.supplierName || undefined,
          note: clampStr(input.note, 300),
          createdAt: exists ? existingMaster!.createdAt : nowIso,
          updatedAt: nowIso,
        };

        const nextMasters = exists
          ? prev.productMasters.map((m) => (m.id === masterId ? masterRecord : m))
          : [masterRecord, ...prev.productMasters];

        // Replace SKUs bound to this master and tag codingSystem / colorKey / colorLabel
        const keptOtherSkus = prev.productSkus.filter((s) => s.masterId !== masterId);
        const nextBoundSkus: ProductSkuEntry[] = validSkus.map((s) => {
          const prevSku = s.id ? prev.productSkus.find((x) => x.id === s.id) : undefined;
          const parsed = parseSkuCoding(s.modelCode, s.projectCode);
          return {
            id: prevSku?.id || makeSafeId('psku'),
            masterId,
            projectCode: s.projectCode,
            modelCode: s.modelCode,
            colorKey: parsed.colorKey,
            colorLabel: parsed.colorLabel,
            codingSystem: parsed.codingSystem,
            supplierId: input.supplierId || prevSku?.supplierId,
            supplierName: input.supplierName || prevSku?.supplierName,
            source: prevSku?.source || 'manual',
            createdAt: prevSku?.createdAt || nowIso,
            updatedAt: nowIso,
          };
        });

        // Sync invoiceCatalog ONLY from invoiceProductName / per-color pre-tax+tax pricing (never factory productName)
        const nextCatalog = { ...prev.invoiceCatalog };
        if (input.supplierId) {
          for (const sku of nextBoundSkus) {
            const colorPrice = resolveMasterColorPricing(
              masterRecord,
              sku.colorKey || parseSkuCoding(sku.modelCode, sku.projectCode).colorKey,
              { supplierId: input.supplierId, supplierName: input.supplierName }
            );
            const hasOwnPrice = hasPositivePrice(colorPrice);
            if (!masterRecord.invoiceProductName && !hasOwnPrice) continue;
            const key = makeInvoiceCatalogKey(input.supplierId, sku.modelCode);
            nextCatalog[key] = {
              key,
              supplierId: input.supplierId,
              modelCode: sku.modelCode,
              productName: masterRecord.invoiceProductName || nextCatalog[key]?.productName || '',
              unit: masterRecord.invoiceUnit || nextCatalog[key]?.unit || '套',
              unitPriceExclTax: hasOwnPrice
                ? colorPrice.unitPriceExclTax
                : nextCatalog[key]?.unitPriceExclTax,
              taxRate: hasOwnPrice
                ? colorPrice.taxRate ?? DEFAULT_TAX_RATE
                : nextCatalog[key]?.taxRate ?? DEFAULT_TAX_RATE,
              unitPrice:
                hasOwnPrice && colorPrice.invoiceUnitPrice && colorPrice.invoiceUnitPrice > 0
                  ? colorPrice.invoiceUnitPrice
                  : nextCatalog[key]?.unitPrice || 0,
              updatedAt: nowIso,
            };
          }
        }

        return {
          ...prev,
          productMasters: nextMasters,
          productSkus: [...nextBoundSkus, ...keptOtherSkus],
          invoiceCatalog: nextCatalog,
          operationLogs: appendSimpleLog(prev, {
            action: exists ? '编辑产品库档案' : '新增产品库档案',
            targetType: '产品库',
            targetLabel: `${cleanMasterCode} (${validSkus.length}个项目型号)`,
            oldValue: exists ? '已更新固定参数' : '—',
            newValue: `${input.specs.productName || input.specs.invoiceProductName || '未填名称'} · 箱容 ${input.specs.packQty || '—'}`,
          }),
        };
      });

      return {
        ok: true,
        message: `已保存产品档案「${cleanMasterCode}」（同步覆盖 ${validSkus.length} 个项目型号）。`,
      };
    },
    [appendSimpleLog, updateAndPersist]
  );

  const updateProductMasterInline: DataContextValue['updateProductMasterInline'] = useCallback(
    async (masterId, patch) => {
      const target = data.productMasters.find((m) => m.id === masterId);
      if (!target) return { ok: false, message: '找不到该产品档案。' };
      const nowIso = new Date().toISOString();

      updateAndPersist((prev) => {
        const nextMasters = prev.productMasters.map((m) => {
          if (m.id !== masterId) return m;
          const nextBase =
            patch.baseModel !== undefined
              ? clampStr(patch.baseModel, 80).toUpperCase() || m.baseModel || m.masterCode
              : m.baseModel;
          const mergedColorPrices =
            patch.colorPrices !== undefined
              ? Object.keys(patch.colorPrices).length > 0
                ? { ...patch.colorPrices }
                : undefined
              : m.colorPrices;
          return {
            ...m,
            ...patch,
            colorPrices: mergedColorPrices,
            baseModel: nextBase,
            masterCode: nextBase || m.masterCode,
            updatedAt: nowIso,
          };
        });

        const prevMaster = prev.productMasters.find((m) => m.id === masterId);
        const updatedMaster = nextMasters.find((m) => m.id === masterId);
        const boundSkus = prev.productSkus.filter((s) => s.masterId === masterId);
        const nextCatalog = { ...prev.invoiceCatalog };
        if (updatedMaster) {
          const linkedSuppliersMap = new Map<
            string,
            { supplierId: string; supplierName: string; code?: string }
          >();
          const collectIntoMap = (mTarget: ProductMaster | undefined) => {
            if (!mTarget) return;
            for (const ls of collectMasterLinkedSuppliers(
              mTarget,
              boundSkus,
              prev.suppliers,
              prev.orderItems
            )) {
              if (ls.supplierId && !linkedSuppliersMap.has(ls.supplierId)) {
                linkedSuppliersMap.set(ls.supplierId, {
                  supplierId: ls.supplierId,
                  supplierName: ls.supplierName,
                  code: ls.code,
                });
              }
            }
          };
          collectIntoMap(updatedMaster);
          if (patch.colorPrices !== undefined) {
            collectIntoMap(prevMaster);
          }

          for (const ls of linkedSuppliersMap.values()) {
            const supId = ls.supplierId;
            const supRec = prev.suppliers.find((s) => s.id === supId);
            const supTaxRate = normalizeTaxRate(supRec?.taxRate);
            for (const sku of boundSkus) {
              const colorPrice = resolveMasterColorPricing(
                updatedMaster,
                sku.colorKey || parseSkuCoding(sku.modelCode, sku.projectCode).colorKey,
                { supplierId: supId, supplierName: ls.supplierName, supplierCode: ls.code }
              );
              const hasOwnPrice = hasPositivePrice(colorPrice);
              const key = makeInvoiceCatalogKey(supId, sku.modelCode);
              if (patch.colorPrices !== undefined && !hasOwnPrice) {
                if (nextCatalog[key]) {
                  const keepName = updatedMaster.invoiceProductName || nextCatalog[key].productName || '';
                  if (keepName) {
                    nextCatalog[key] = {
                      ...nextCatalog[key],
                      productName: keepName,
                      unit: updatedMaster.invoiceUnit || nextCatalog[key].unit || '套',
                      unitPriceExclTax: undefined,
                      taxRate: supTaxRate,
                      unitPrice: 0,
                      updatedAt: nowIso,
                    };
                  } else {
                    delete nextCatalog[key];
                  }
                }
                continue;
              }
              if (!updatedMaster.invoiceProductName && !hasOwnPrice) continue;
              const excl = hasOwnPrice ? colorPrice.unitPriceExclTax : nextCatalog[key]?.unitPriceExclTax;
              const incl =
                excl && excl > 0
                  ? computeTaxIncludedPrice(excl, supTaxRate) || 0
                  : hasOwnPrice && colorPrice.invoiceUnitPrice && colorPrice.invoiceUnitPrice > 0
                    ? colorPrice.invoiceUnitPrice
                    : nextCatalog[key]?.unitPrice || 0;
              nextCatalog[key] = {
                key,
                supplierId: supId,
                modelCode: sku.modelCode,
                productName: updatedMaster.invoiceProductName || nextCatalog[key]?.productName || '',
                unit: updatedMaster.invoiceUnit || nextCatalog[key]?.unit || '套',
                unitPriceExclTax: excl,
                taxRate: supTaxRate,
                unitPrice: incl,
                updatedAt: nowIso,
              };
            }
          }
        }

        return {
          ...prev,
          productMasters: nextMasters,
          invoiceCatalog: nextCatalog,
          operationLogs: appendSimpleLog(prev, {
            action: '保存产品库行内参数',
            targetType: '产品库',
            targetLabel: updatedMaster?.baseModel || target.masterCode,
            oldValue: '行内填报/修改',
            newValue: `${updatedMaster?.productName || '—'} / 开票:${updatedMaster?.invoiceProductName || '—'}`,
          }),
        };
      });

      return {
        ok: true,
        message: `已保存「${target.baseModel || target.masterCode}」的产品参数并锁定已填字段。`,
      };
    },
    [appendSimpleLog, data.productMasters, updateAndPersist]
  );

  const updateProductMasterImage: DataContextValue['updateProductMasterImage'] = useCallback(
    async (masterId, imageDataUrl, imageFileId) => {
      const target = data.productMasters.find((m) => m.id === masterId);
      if (!target) return { ok: false, message: '找不到该产品档案。' };
      if (target.imageFileId && target.imageFileId !== imageFileId) {
        await deleteBinaryFile(target.imageFileId);
      }
      const nowIso = new Date().toISOString();
      updateAndPersist((prev) => ({
        ...prev,
        productMasters: prev.productMasters.map((m) =>
          m.id === masterId
            ? {
                ...m,
                imageDataUrl,
                imageFileId,
                updatedAt: nowIso,
              }
            : m
        ),
      }));
      return {
        ok: true,
        message: imageDataUrl
          ? `已更新「${target.baseModel || target.masterCode}」的产品图片。`
          : `已移除「${target.baseModel || target.masterCode}」的产品图片。`,
      };
    },
    [data.productMasters, updateAndPersist]
  );

  const deleteProductMaster: DataContextValue['deleteProductMaster'] = useCallback(
    async (masterId) => {
      const target = data.productMasters.find((m) => m.id === masterId);
      if (!target) return { ok: false, message: '找不到该产品档案。' };
      if (target.imageFileId) {
        await deleteBinaryFile(target.imageFileId);
      }
      updateAndPersist((prev) => ({
        ...prev,
        productMasters: prev.productMasters.filter((m) => m.id !== masterId),
        productSkus: prev.productSkus.filter((s) => s.masterId !== masterId),
        operationLogs: appendSimpleLog(prev, {
          action: '删除产品主档',
          targetType: '产品库',
          targetLabel: target.baseModel || target.masterCode,
          oldValue: target.productName || target.masterCode,
          newValue: '已删除',
        }),
      }));
      return { ok: true, message: `已删除产品主档「${target.baseModel || target.masterCode}」及其关联型号。` };
    },
    [appendSimpleLog, data.productMasters, updateAndPersist]
  );

  const autoGroupProductMastersByCoding: DataContextValue['autoGroupProductMastersByCoding'] =
    useCallback(async () => {
      const result = autoGroupMastersBySkuCoding(data.productMasters, data.productSkus);
      updateAndPersist((prev) => {
        const fresh = autoGroupMastersBySkuCoding(prev.productMasters, prev.productSkus);
        return {
          ...prev,
          productMasters: fresh.masters,
          productSkus: fresh.skus,
          operationLogs: appendSimpleLog(prev, {
            action: '按型号编码规则自动归组',
            targetType: '产品库',
            targetLabel: `合并 ${fresh.mergedGroupsCount} 组同款`,
            oldValue: `${prev.productMasters.length} 个主档`,
            newValue: `${fresh.masters.length} 个主档（精简 ${fresh.reducedMastersCount} 组）`,
          }),
        };
      });
      return {
        ok: true,
        reduced: result.reducedMastersCount,
        message:
          result.reducedMastersCount > 0
            ? `已按 ACA(MAC/NZ/MHW) · AQ(AQ/TSI) · NOR 编码规则自动归组同款与 7 色体系，精简合并 ${result.reducedMastersCount} 个重复主档！`
            : '已按编码规则校准全部型号的颜色标签与基础型号，当前产品库已是最佳归组状态。',
      };
    }, [appendSimpleLog, data.productMasters, data.productSkus, updateAndPersist]);

  const applyQuotePricesBatch: DataContextValue['applyQuotePricesBatch'] = useCallback(
    async (rows) => {
      if (!rows || rows.length === 0) {
        return { ok: false, message: '没有可导入的报价记录。', updatedCount: 0, createdCount: 0 };
      }
      const nowIso = new Date().toISOString();
      let updatedCount = 0;
      let createdCount = 0;

      updateAndPersist((prev) => {
        const masters = prev.productMasters.map((m) => ({
          ...m,
          colorPrices: m.colorPrices ? { ...m.colorPrices } : undefined,
        }));
        const skus = [...prev.productSkus];
        const nextCatalog = { ...prev.invoiceCatalog };

        for (const r of rows) {
          const modelCode = r.modelCode.trim();
          const excl = Number(r.unitPriceExclTax);
          if (!modelCode || !Number.isFinite(excl) || excl <= 0) continue;

          const supName = (r.supplierName || '').trim() || '未指定';
          const matchedSup = matchSupplierRecord(prev.suppliers, {
            supplierId: r.supplierId,
            supplierName: supName,
          });
          const effectiveSupId = matchedSup?.id || r.supplierId;
          const effectiveSupName = matchedSup?.name || supName;

          const parsed = parseSkuCoding(modelCode, r.projectCode);
          const projCode = (
            r.projectCode ||
            (parsed.codingSystem === 'NOR'
              ? 'NOR'
              : parsed.codingSystem === 'AQ'
                ? 'AQ'
                : 'MAC')
          )
            .trim()
            .toUpperCase();

          // Locate existing master by exact SKU modelCode first, then by sharedBaseModel (same quote row) or parsed baseModel
          let existingSku = skus.find(
            (s) => s.modelCode.trim().toUpperCase() === modelCode.toUpperCase()
          );
          let targetMaster = existingSku
            ? masters.find((m) => m.id === existingSku!.masterId)
            : undefined;
          const candidateBases = [
            (r.sharedBaseModel || '').trim().toUpperCase(),
            (parsed.baseModel || '').trim().toUpperCase(),
          ].filter(Boolean);
          if (!targetMaster) {
            for (const baseKey of candidateBases) {
              targetMaster = masters.find(
                (m) =>
                  (m.baseModel || '').trim().toUpperCase() === baseKey ||
                  (m.masterCode || '').trim().toUpperCase() === baseKey
              );
              if (targetMaster) break;
            }
          }

          const supFixedTaxRate = getSupplierTaxRate(prev.suppliers, {
            supplierId: effectiveSupId,
            supplierName: effectiveSupName,
          });
          const effectiveTaxRate =
            matchedSup?.taxRate !== undefined ? supFixedTaxRate : (r.taxRate ?? supFixedTaxRate);

          if (!targetMaster) {
            const normPrice = normalizePriceSpec({
              unitPriceExclTax: excl,
              taxRate: effectiveTaxRate,
            });
            const colorSpec = upsertColorSupplierPrice(
              undefined,
              {
                supplierId: effectiveSupId,
                supplierName: effectiveSupName,
                unitPriceExclTax: normPrice.unitPriceExclTax,
                taxRate: normPrice.taxRate,
                invoiceUnitPrice: normPrice.invoiceUnitPrice,
                updatedAt: nowIso,
                linkedSource: 'quote',
              }
            );
            const canonicalBase = candidateBases[0] || parsed.baseModel || modelCode;
            targetMaster = {
              ...EMPTY_PRODUCT_SPECS,
              id: makeSafeId('pm'),
              masterCode: canonicalBase,
              baseModel: canonicalBase,
              taxRate: normPrice.taxRate,
              colorPrices: { [parsed.colorKey]: colorSpec },
              supplierId: effectiveSupId,
              supplierName: effectiveSupName,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            masters.push(targetMaster);
            createdCount += 1;
          } else {
            const currentColorSpec = targetMaster.colorPrices?.[parsed.colorKey];
            const nextColorSpec = upsertColorSupplierPrice(
              currentColorSpec,
              {
                supplierId: effectiveSupId,
                supplierName: effectiveSupName,
                unitPriceExclTax: excl,
                taxRate: effectiveTaxRate,
                updatedAt: nowIso,
                linkedSource: 'quote',
              },
              {
                supplierId: targetMaster.supplierId,
                supplierName: targetMaster.supplierName,
              }
            );
            targetMaster.colorPrices = {
              ...(targetMaster.colorPrices || {}),
              [parsed.colorKey]: nextColorSpec,
            };
            // NEVER copy a single color's quote price onto master-level fallback fields; clear any stale legacy fallback
            targetMaster.unitPriceExclTax = undefined;
            targetMaster.invoiceUnitPrice = undefined;
            // NEVER overwrite productName, invoiceProductName, packQty, weights, or dimensions!
            targetMaster.updatedAt = nowIso;
            updatedCount += 1;
          }

          if (!existingSku) {
            const newSku: ProductSkuEntry = {
              id: makeSafeId('psku'),
              masterId: targetMaster.id,
              projectCode: projCode,
              modelCode,
              colorKey: parsed.colorKey,
              colorLabel: parsed.colorLabel,
              codingSystem: parsed.codingSystem,
              supplierId: effectiveSupId,
              supplierName: effectiveSupName,
              source: 'packing_import',
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            skus.push(newSku);
            existingSku = newSku;
          }

          if (effectiveSupId) {
            const key = makeInvoiceCatalogKey(effectiveSupId, modelCode);
            const effPrice = normalizePriceSpec({
              unitPriceExclTax: excl,
              taxRate: effectiveTaxRate,
            });
            nextCatalog[key] = {
              key,
              supplierId: effectiveSupId,
              modelCode,
              productName: nextCatalog[key]?.productName || targetMaster.invoiceProductName || '',
              unit: nextCatalog[key]?.unit || targetMaster.invoiceUnit || '套',
              unitPriceExclTax: effPrice.unitPriceExclTax,
              taxRate: effPrice.taxRate,
              unitPrice: effPrice.invoiceUnitPrice ?? 0,
              updatedAt: nowIso,
            };
          }
        }

        return {
          ...prev,
          productMasters: masters,
          productSkus: skus,
          invoiceCatalog: nextCatalog,
          operationLogs: appendSimpleLog(prev, {
            action: '批量导入供应商报价单（仅未税价）',
            targetType: '产品库',
            targetLabel: `更新 ${updatedCount} 条 / 新增 ${createdCount} 条`,
            oldValue: '原供应商报价',
            newValue: '按供应商独立保存未税价（不影响箱规/名称）',
          }),
        };
      });

      return {
        ok: true,
        updatedCount,
        createdCount,
        message: `报价单导入完成：更新 ${updatedCount} 条、新增 ${createdCount} 条型号未税价（各供应商独立保存，未改动箱规与品名）。`,
      };
    },
    [appendSimpleLog, updateAndPersist]
  );

  const linkProductSkusToMaster: DataContextValue['linkProductSkusToMaster'] = useCallback(
    async (targetMasterId, skuIds, options) => {
      if (!skuIds.length) return { ok: false, message: '请选择需要合并关联的项目型号。' };
      const nowIso = new Date().toISOString();
      updateAndPersist((prev) => {
        const linked = linkSkusToSharedMaster(
          targetMasterId,
          skuIds,
          prev.productMasters,
          prev.productSkus,
          nowIso,
          options
        );
        return {
          ...prev,
          productMasters: linked.masters,
          productSkus: linked.skus,
          operationLogs: appendSimpleLog(prev, {
            action: '手工合并同款产品',
            targetType: '产品库',
            targetLabel: `${options?.customBaseModel?.trim() || ''}（关联 ${skuIds.length} 个型号）`,
            oldValue: '独立产品记录',
            newValue: `已手工合并并共享固定参数`,
          }),
        };
      });
      return {
        ok: true,
        message: `已手工合并 ${skuIds.length} 个型号为同款共享产品，后续修改箱规与开票品名将同步生效。`,
      };
    },
    [appendSimpleLog, updateAndPersist]
  );

  const deleteProductSku: DataContextValue['deleteProductSku'] = useCallback(
    async (skuId) => {
      const target = data.productSkus.find((s) => s.id === skuId);
      if (!target) return { ok: false, message: '找不到该型号记录。' };
      updateAndPersist((prev) => {
        const nextSkus = prev.productSkus.filter((s) => s.id !== skuId);
        const usedMasterIds = new Set(nextSkus.map((s) => s.masterId));
        return {
          ...prev,
          productSkus: nextSkus,
          productMasters: prev.productMasters.filter((m) => usedMasterIds.has(m.id)),
        };
      });
      return { ok: true, message: `已删除型号「${target.modelCode}」。` };
    },
    [data.productSkus, updateAndPersist]
  );

  const submitPendingProductBatch: DataContextValue['submitPendingProductBatch'] = useCallback(
    async ({ fileName, items }) => {
      const nowIso = new Date().toISOString();
      const batch: PendingProductBatch = {
        id: makeSafeId('pbatch'),
        fileName,
        importedAt: nowIso,
        importedBy: operatorName,
        totalRows: items.length,
        conflictCount: items.filter((i) => i.hasMultiDimensionConflict).length,
        mismatchCount: items.filter((i) => i.hasCatalogMismatch).length,
        items,
      };
      updateAndPersist((prev) => ({
        ...prev,
        pendingProductBatches: [batch, ...prev.pendingProductBatches],
        operationLogs: appendSimpleLog(prev, {
          action: '导入箱单至产品库预审表',
          targetType: '产品库预审',
          targetLabel: fileName,
          oldValue: '—',
          newValue: `${items.length} 个型号（多尺寸冲突 ${batch.conflictCount} / 库差异 ${batch.mismatchCount}）`,
        }),
      }));
      return {
        ok: true,
        message: `已识别 ${items.length} 个型号进入「产品库预审表」（多尺寸冲突 ${batch.conflictCount} 项、与产品库差异 ${batch.mismatchCount} 项），请核对后审批入库。`,
      };
    },
    [appendSimpleLog, operatorName, updateAndPersist]
  );

  const updatePendingProductItem: DataContextValue['updatePendingProductItem'] = useCallback(
    (batchId, itemId, patch) => {
      updateAndPersist((prev) => ({
        ...prev,
        pendingProductBatches: prev.pendingProductBatches.map((b) =>
          b.id !== batchId
            ? b
            : {
                ...b,
                items: b.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
              }
        ),
      }));
    },
    [updateAndPersist]
  );

  const applyApprovedReviewItemToState = (
    prev: AppDataState,
    item: PendingProductReviewItem,
    nowIso: string
  ): {
    productMasters: ProductMaster[];
    productSkus: ProductSkuEntry[];
    invoiceCatalog: Record<string, InvoiceCatalogEntry>;
  } => {
    const normModel = item.modelCode.trim().toUpperCase();
    const normProj = (item.projectCode || '默认').trim().toUpperCase();
    const parsedCoding = parseSkuCoding(item.modelCode, normProj);
    const shareableBase =
      parsedCoding.codingSystem === 'ACA' ||
      parsedCoding.codingSystem === 'AQ' ||
      parsedCoding.codingSystem === 'NOR'
        ? parsedCoding.baseModel
        : '';

    const matchedSup = matchSupplierRecord(prev.suppliers, {
      supplierId: item.supplierId,
      supplierName: item.supplierName,
    });
    const resolvedSupId = matchedSup?.id || item.supplierId || undefined;
    const resolvedSupName = (matchedSup?.name || item.supplierName || '').trim();
    const hasRealSupplier = Boolean(resolvedSupId || (resolvedSupName && resolvedSupName !== '默认'));
    const supTaxRate = getSupplierTaxRate(prev.suppliers, {
      supplierId: resolvedSupId,
      supplierName: resolvedSupName,
    });

    if (item.resolution === 'keep_existing' && item.existingMasterId) {
      // Even when keeping existing box specs, still link the packing list's supplier onto this exact color (price stays blank if not quoted)
      let nextMasters = prev.productMasters;
      let nextSkus = prev.productSkus;
      if (hasRealSupplier) {
        nextMasters = prev.productMasters.map((m) => {
          if (m.id !== item.existingMasterId) return m;
          const nextColorSpec = linkColorSupplierWithoutOverwritingPrice(
            m.colorPrices?.[parsedCoding.colorKey],
            {
              supplierId: resolvedSupId,
              supplierName: resolvedSupName,
              taxRate: supTaxRate,
              linkedSource: 'packing_list',
              updatedAt: nowIso,
            },
            { supplierId: m.supplierId, supplierName: m.supplierName }
          );
          return {
            ...m,
            colorPrices: {
              ...(m.colorPrices || {}),
              [parsedCoding.colorKey]: nextColorSpec,
            },
            updatedAt: nowIso,
          };
        });
        const exactSkuExists = nextSkus.some(
          (s) =>
            s.modelCode.trim().toUpperCase() === normModel &&
            s.projectCode.trim().toUpperCase() === normProj
        );
        if (!exactSkuExists) {
          nextSkus = [
            {
              id: makeSafeId('psku'),
              masterId: item.existingMasterId,
              projectCode: normProj,
              modelCode: item.modelCode,
              colorKey: parsedCoding.colorKey,
              colorLabel: parsedCoding.colorLabel,
              codingSystem: parsedCoding.codingSystem,
              supplierId: resolvedSupId,
              supplierName: resolvedSupName || undefined,
              source: 'packing_import',
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            ...nextSkus,
          ];
        }
      }
      return {
        productMasters: nextMasters,
        productSkus: nextSkus,
        invoiceCatalog: prev.invoiceCatalog,
      };
    }

    // Use item.specs directly so inline edits to outer/inner dimensions, weights, or names are never clobbered
    const finalSpecs: ProductSpecs = { ...EMPTY_PRODUCT_SPECS, ...item.specs };
    const normPrice = normalizePriceSpec({
      unitPriceExclTax: finalSpecs.unitPriceExclTax,
      taxRate: supTaxRate,
      invoiceUnitPrice: finalSpecs.invoiceUnitPrice,
    });
    const hasIncomingPrice = Boolean(
      (normPrice.unitPriceExclTax && normPrice.unitPriceExclTax > 0) ||
        (normPrice.invoiceUnitPrice && normPrice.invoiceUnitPrice > 0)
    );

    const existingSku =
      prev.productSkus.find(
        (s) =>
          s.modelCode.trim().toUpperCase() === normModel &&
          s.projectCode.trim().toUpperCase() === normProj
      ) || prev.productSkus.find((s) => s.modelCode.trim().toUpperCase() === normModel);

    // Also match existing master by canonical baseModel so AC6313B merges cleanly into existing 6313 master!
    const existingBaseMaster = shareableBase
      ? prev.productMasters.find(
          (m) =>
            (m.baseModel || '').trim().toUpperCase() === shareableBase ||
            m.masterCode.trim().toUpperCase() === shareableBase
        )
      : undefined;

    let nextMasters = [...prev.productMasters];
    let nextSkus = [...prev.productSkus];
    let targetMasterId = existingSku?.masterId || existingBaseMaster?.id;

    if (targetMasterId) {
      nextMasters = nextMasters.map((m) => {
        if (m.id !== targetMasterId) return m;
        let nextColorPrices = m.colorPrices;
        if (hasIncomingPrice) {
          const updatedColorSpec = upsertColorSupplierPrice(
            m.colorPrices?.[parsedCoding.colorKey],
            {
              supplierId: resolvedSupId ?? m.supplierId,
              supplierName: resolvedSupName || m.supplierName || '默认',
              unitPriceExclTax: normPrice.unitPriceExclTax,
              taxRate: supTaxRate,
              invoiceUnitPrice: normPrice.invoiceUnitPrice,
              updatedAt: nowIso,
              linkedSource: 'packing_list',
            },
            { supplierId: m.supplierId, supplierName: m.supplierName }
          );
          nextColorPrices = {
            ...(m.colorPrices || {}),
            [parsedCoding.colorKey]: updatedColorSpec,
          };
        } else if (hasRealSupplier) {
          // Packing list has no price: auto-link this supplier to the exact color row with blank price
          const linkedColorSpec = linkColorSupplierWithoutOverwritingPrice(
            m.colorPrices?.[parsedCoding.colorKey],
            {
              supplierId: resolvedSupId,
              supplierName: resolvedSupName,
              taxRate: supTaxRate,
              linkedSource: 'packing_list',
              updatedAt: nowIso,
            },
            { supplierId: m.supplierId, supplierName: m.supplierName }
          );
          nextColorPrices = {
            ...(m.colorPrices || {}),
            [parsedCoding.colorKey]: linkedColorSpec,
          };
        }
        return {
          ...m,
          baseModel: m.baseModel || shareableBase || m.masterCode,
          material: finalSpecs.material || m.material,
          productName: finalSpecs.productName || m.productName,
          invoiceProductName: finalSpecs.invoiceProductName || m.invoiceProductName || '',
          invoiceUnit: finalSpecs.invoiceUnit || m.invoiceUnit,
          // NEVER write a single color's price to master-level fallback fields
          unitPriceExclTax: hasIncomingPrice ? undefined : m.unitPriceExclTax,
          taxRate: m.taxRate ?? DEFAULT_TAX_RATE,
          invoiceUnitPrice: hasIncomingPrice ? undefined : m.invoiceUnitPrice,
          colorPrices: nextColorPrices,
          packQty: finalSpecs.packQty ?? m.packQty,
          netWeightPerBox: finalSpecs.netWeightPerBox ?? m.netWeightPerBox,
          grossWeightPerBox: finalSpecs.grossWeightPerBox ?? m.grossWeightPerBox,
          outerLengthCm: finalSpecs.outerLengthCm ?? m.outerLengthCm,
          outerWidthCm: finalSpecs.outerWidthCm ?? m.outerWidthCm,
          outerHeightCm: finalSpecs.outerHeightCm ?? m.outerHeightCm,
          innerLengthMm: finalSpecs.innerLengthMm ?? m.innerLengthMm,
          innerWidthMm: finalSpecs.innerWidthMm ?? m.innerWidthMm,
          innerHeightMm: finalSpecs.innerHeightMm ?? m.innerHeightMm,
          packagingNote: finalSpecs.packagingNote || m.packagingNote,
          supplierId: m.supplierId || resolvedSupId,
          supplierName: m.supplierName || resolvedSupName || undefined,
          updatedAt: nowIso,
        };
      });
    } else {
      targetMasterId = makeSafeId('pm');
      let initialColorPrices: Partial<Record<ProductColorKey, ColorPriceSpec>> | undefined;
      if (hasIncomingPrice) {
        initialColorPrices = {
          [parsedCoding.colorKey]: upsertColorSupplierPrice(undefined, {
            supplierId: resolvedSupId,
            supplierName: resolvedSupName || '默认',
            unitPriceExclTax: normPrice.unitPriceExclTax,
            taxRate: supTaxRate,
            invoiceUnitPrice: normPrice.invoiceUnitPrice,
            updatedAt: nowIso,
            linkedSource: 'packing_list',
          }),
        };
      } else if (hasRealSupplier) {
        initialColorPrices = {
          [parsedCoding.colorKey]: linkColorSupplierWithoutOverwritingPrice(undefined, {
            supplierId: resolvedSupId,
            supplierName: resolvedSupName,
            taxRate: supTaxRate,
            linkedSource: 'packing_list',
            updatedAt: nowIso,
          }),
        };
      }
      nextMasters = [
        {
          ...EMPTY_PRODUCT_SPECS,
          ...finalSpecs,
          unitPriceExclTax: undefined,
          taxRate: supTaxRate,
          invoiceUnitPrice: undefined,
          colorPrices: initialColorPrices,
          id: targetMasterId,
          masterCode: shareableBase || item.modelCode,
          baseModel: shareableBase || parsedCoding.baseModel || item.modelCode,
          supplierId: resolvedSupId,
          supplierName: resolvedSupName || undefined,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        ...nextMasters,
      ];
    }

    const exactSkuExists = nextSkus.some(
      (s) =>
        s.modelCode.trim().toUpperCase() === normModel &&
        s.projectCode.trim().toUpperCase() === normProj
    );
    if (!exactSkuExists) {
      nextSkus = [
        {
          id: makeSafeId('psku'),
          masterId: targetMasterId,
          projectCode: normProj,
          modelCode: item.modelCode,
          colorKey: parsedCoding.colorKey,
          colorLabel: parsedCoding.colorLabel,
          codingSystem: parsedCoding.codingSystem,
          supplierId: resolvedSupId,
          supplierName: resolvedSupName || undefined,
          source: 'packing_import',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        ...nextSkus,
      ];
    }

    const nextCatalog = { ...prev.invoiceCatalog };
    if (resolvedSupId && (finalSpecs.invoiceProductName || hasIncomingPrice)) {
      const key = makeInvoiceCatalogKey(resolvedSupId, item.modelCode);
      nextCatalog[key] = {
        key,
        supplierId: resolvedSupId,
        modelCode: item.modelCode,
        productName: finalSpecs.invoiceProductName || nextCatalog[key]?.productName || '',
        unit: finalSpecs.invoiceUnit || nextCatalog[key]?.unit || '套',
        unitPriceExclTax: normPrice.unitPriceExclTax ?? nextCatalog[key]?.unitPriceExclTax,
        taxRate: supTaxRate,
        unitPrice:
          normPrice.invoiceUnitPrice && normPrice.invoiceUnitPrice > 0
            ? normPrice.invoiceUnitPrice
            : nextCatalog[key]?.unitPrice || 0,
        updatedAt: nowIso,
      };
    }

    return {
      productMasters: nextMasters,
      productSkus: nextSkus,
      invoiceCatalog: nextCatalog,
    };
  };

  const approvePendingProductItem: DataContextValue['approvePendingProductItem'] = useCallback(
    async (batchId, itemId) => {
      const batch = data.pendingProductBatches.find((b) => b.id === batchId);
      const item = batch?.items.find((i) => i.id === itemId && i.status === 'pending');
      if (!batch || !item) return { ok: false, message: '找不到该待预审产品项。' };
      const nowIso = new Date().toISOString();

      updateAndPersist((prev) => {
        const applied = applyApprovedReviewItemToState(prev, item, nowIso);
        const nextBatches = prev.pendingProductBatches
          .map((b) =>
            b.id !== batchId
              ? b
              : {
                  ...b,
                  items: b.items.map((it) =>
                    it.id === itemId ? { ...it, status: 'approved' as const } : it
                  ),
                }
          )
          .filter((b) => b.items.some((i) => i.status === 'pending'));

        return {
          ...prev,
          ...applied,
          pendingProductBatches: nextBatches,
        };
      });
      return { ok: true, message: `型号「${item.modelCode}」已预审通过并流入正式产品库。` };
    },
    [data.pendingProductBatches, updateAndPersist]
  );

  const approveAllPendingProductBatch: DataContextValue['approveAllPendingProductBatch'] =
    useCallback(
      async (batchId) => {
        const batch = data.pendingProductBatches.find((b) => b.id === batchId);
        if (!batch) return { ok: false, message: '找不到该预审批次。' };
        const pendingItems = batch.items.filter((i) => i.status === 'pending');
        if (!pendingItems.length) return { ok: false, message: '该批次已全部处理完毕。' };
        const nowIso = new Date().toISOString();

        updateAndPersist((prev) => {
          let working: AppDataState = prev;
          for (const item of pendingItems) {
            const applied = applyApprovedReviewItemToState(working, item, nowIso);
            working = { ...working, ...applied };
          }
          return {
            ...working,
            pendingProductBatches: prev.pendingProductBatches.filter((b) => b.id !== batchId),
            operationLogs: appendSimpleLog(working, {
              action: '批量预审通过入产品库',
              targetType: '产品库',
              targetLabel: batch.fileName,
              oldValue: `待预审 ${pendingItems.length} 项`,
              newValue: '已全部流入正式产品库',
            }),
          };
        });
        return {
          ok: true,
          message: `已批量预审通过 ${pendingItems.length} 个型号并流入正式产品库。`,
        };
      },
      [appendSimpleLog, data.pendingProductBatches, updateAndPersist]
    );

  const rejectPendingProductItem: DataContextValue['rejectPendingProductItem'] = useCallback(
    (batchId, itemId) => {
      updateAndPersist((prev) => ({
        ...prev,
        pendingProductBatches: prev.pendingProductBatches
          .map((b) =>
            b.id !== batchId
              ? b
              : {
                  ...b,
                  items: b.items.filter((it) => it.id !== itemId),
                }
          )
          .filter((b) => b.items.some((i) => i.status === 'pending')),
      }));
    },
    [updateAndPersist]
  );

  const deletePendingProductBatch: DataContextValue['deletePendingProductBatch'] = useCallback(
    (batchId) => {
      updateAndPersist((prev) => ({
        ...prev,
        pendingProductBatches: prev.pendingProductBatches.filter((b) => b.id !== batchId),
      }));
    },
    [updateAndPersist]
  );

  // === Packing List Archive (DOES NOT MUTATE ORDERS OR STOCK MOVEMENTS) ===
  const savePackingListArchive: DataContextValue['savePackingListArchive'] = useCallback(
    async (input) => {
      const nowIso = new Date().toISOString();
      const source = input.source || 'system_generated';
      const archive: PackingListArchive = {
        ...input,
        source,
        id: makeSafeId('pack'),
        generatedAt: nowIso,
        generatedBy: operatorName,
      };
      updateAndPersist((prev) => ({
        ...prev,
        packingListArchives: [archive, ...prev.packingListArchives],
        operationLogs: appendSimpleLog(prev, {
          action: source === 'imported_old' ? '归档旧装箱单原文件' : '生成并归档装箱单',
          targetType: '装箱单库',
          targetLabel: `${archive.title} / ${archive.supplierName}`,
          oldValue: source === 'imported_old' ? '产品库旧箱单导入' : '未影响库存与订单数',
          newValue: `${archive.totalBoxes} 箱 / ${archive.totalQty} 件 / ${archive.totalVolumeCbm.toFixed(2)} CBM`,
        }),
      }));
      return {
        ok: true,
        archive,
        message:
          source === 'imported_old'
            ? `已同步归档旧装箱单「${archive.fileName}」至装箱单库。`
            : `已生成装箱单「${archive.fileName}」并归档至装箱单库（未变动库存与订单数）。`,
      };
    },
    [appendSimpleLog, operatorName, updateAndPersist]
  );

  const replacePackingListArchiveFile: DataContextValue['replacePackingListArchiveFile'] =
    useCallback(
      async (archiveId, file) => {
        const target = data.packingListArchives.find((a) => a.id === archiveId);
        if (!target) return { ok: false, message: '找不到该装箱单归档。' };
        const buffer = await file.arrayBuffer();
        const mimeType =
          file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        const newFileId = makeSafeId('packfile');
        await saveBinaryFile(newFileId, file.name, buffer, mimeType);
        if (target.fileId) {
          await deleteBinaryFile(target.fileId);
        }
        const nowIso = new Date().toISOString();
        updateAndPersist((prev) => ({
          ...prev,
          packingListArchives: prev.packingListArchives.map((a) =>
            a.id === archiveId
              ? {
                  ...a,
                  fileId: newFileId,
                  fileName: file.name,
                  fileSize: buffer.byteLength,
                  generatedAt: nowIso,
                  generatedBy: operatorName,
                }
              : a
          ),
          operationLogs: appendSimpleLog(prev, {
            action: '替换装箱单原文件',
            targetType: '装箱单库',
            targetLabel: target.title,
            oldValue: target.fileName,
            newValue: file.name,
          }),
        }));
        return { ok: true, message: `已替换装箱单文件为「${file.name}」。` };
      },
      [appendSimpleLog, data.packingListArchives, operatorName, updateAndPersist]
    );

  const deletePackingListArchive: DataContextValue['deletePackingListArchive'] = useCallback(
    async (archiveId) => {
      const target = data.packingListArchives.find((a) => a.id === archiveId);
      if (!target) return { ok: false, message: '找不到该装箱单归档。' };
      if (target.fileId) {
        await deleteBinaryFile(target.fileId);
      }
      updateAndPersist((prev) => ({
        ...prev,
        packingListArchives: prev.packingListArchives.filter((a) => a.id !== archiveId),
        operationLogs: appendSimpleLog(prev, {
          action: '删除装箱单归档',
          targetType: '装箱单库',
          targetLabel: `${target.title} / ${target.fileName}`,
          oldValue: target.fileName,
          newValue: '已移除归档',
        }),
      }));
      return { ok: true, message: `已从装箱单库移除「${target.fileName}」。` };
    },
    [appendSimpleLog, data.packingListArchives, updateAndPersist]
  );

  // === Urgent Orders (急货表) ===
  const addUrgentOrders: DataContextValue['addUrgentOrders'] = useCallback(
    (inputs) => {
      if (!inputs.length) {
        return { added: 0, updated: 0, message: '请先选择至少一条要加入急货表的订单明细。' };
      }

      const itemById = new Map(data.orderItems.map((i) => [i.id, i]));
      const existingByItemId = new Map(data.urgentOrders.map((u) => [u.orderItemId, u]));
      const nowIso = new Date().toISOString();
      let added = 0;
      let updated = 0;

      const toAdd: UrgentOrderEntry[] = [];
      const updateMap = new Map<string, { priority?: UrgentPriority; note?: string }>();

      for (const req of inputs) {
        const orderItem = itemById.get(req.orderItemId);
        if (!orderItem) continue;
        const existing = existingByItemId.get(orderItem.id);
        if (existing) {
          updated += 1;
          updateMap.set(existing.id, {
            priority: req.priority ?? existing.priority,
            note: req.note !== undefined && req.note.trim() ? clampStr(req.note, 300) : existing.note,
          });
        } else {
          added += 1;
          const entry: UrgentOrderEntry = {
            id: makeSafeId('urg'),
            orderItemId: orderItem.id,
            orderId: orderItem.orderId,
            orderNo: orderItem.orderNo,
            modelCode: orderItem.modelCode,
            projectCode: orderItem.projectCode || '',
            supplierId: orderItem.supplierId,
            supplierName: orderItem.supplierName,
            priority: req.priority || '特急',
            note: clampStr(req.note || '', 300),
            source: req.source,
            addedBy: operatorName,
            addedAt: nowIso,
          };
          existingByItemId.set(orderItem.id, entry);
          toAdd.push(entry);
        }
      }

      if (added === 0 && updated === 0) {
        return { added: 0, updated: 0, message: '未找到有效的订单明细。' };
      }

      updateAndPersist((prev) => ({
        ...prev,
        urgentOrders: [
          ...toAdd,
          ...prev.urgentOrders.map((u) => {
            const patch = updateMap.get(u.id);
            return patch ? { ...u, ...patch } : u;
          }),
        ],
        operationLogs: appendSimpleLog(prev, {
          action: inputs[0]?.source === 'excel_import' ? '导入急货表' : '加入急货表',
          targetType: '急货表',
          targetLabel: `新增 ${added} 条${updated > 0 ? ` / 更新 ${updated} 条` : ''}`,
          oldValue: `原有 ${prev.urgentOrders.length} 条`,
          newValue: `现有 ${prev.urgentOrders.length + toAdd.length} 条急货`,
        }),
      }));

      const message =
        added > 0 && updated > 0
          ? `已新增 ${added} 条急货并更新 ${updated} 条已有急货，工厂可在「报表 → 急货表」查看优先生产清单。`
          : added > 0
            ? `已加入 ${added} 条订单明细到「急货表」，供工厂优先排产。`
            : `所选 ${updated} 条已在急货表中，已同步更新优先级/备注。`;

      return { added, updated, message };
    },
    [appendSimpleLog, data.orderItems, data.urgentOrders, operatorName, updateAndPersist]
  );

  const updateUrgentOrder: DataContextValue['updateUrgentOrder'] = useCallback(
    (urgentId, patch) => {
      updateAndPersist((prev) => ({
        ...prev,
        urgentOrders: prev.urgentOrders.map((u) =>
          u.id === urgentId
            ? {
                ...u,
                priority: patch.priority ?? u.priority,
                note: patch.note !== undefined ? clampStr(patch.note, 300) : u.note,
              }
            : u
        ),
      }));
    },
    [updateAndPersist]
  );

  const removeUrgentOrder: DataContextValue['removeUrgentOrder'] = useCallback(
    (urgentId) => {
      const target = data.urgentOrders.find((u) => u.id === urgentId);
      updateAndPersist((prev) => ({
        ...prev,
        urgentOrders: prev.urgentOrders.filter((u) => u.id !== urgentId),
        operationLogs: target
          ? appendSimpleLog(prev, {
              action: '移出急货表',
              targetType: '急货表',
              targetLabel: `${target.orderNo} / ${target.modelCode}`,
              oldValue: `优先级：${target.priority}`,
              newValue: '已移出急货优先生产表',
            })
          : prev.operationLogs,
      }));
    },
    [appendSimpleLog, data.urgentOrders, updateAndPersist]
  );

  const clearCompletedUrgentOrders: DataContextValue['clearCompletedUrgentOrders'] = useCallback(() => {
    const computedMap = new Map(computedItems.map((c) => [c.item.id, c]));
    const completedIds = new Set<string>();
    for (const u of data.urgentOrders) {
      const c = computedMap.get(u.orderItemId);
      if (!c || c.unfulfilledQty <= 0 || c.status === '取消尾数') {
        completedIds.add(u.id);
      }
    }
    if (completedIds.size === 0) return 0;

    updateAndPersist((prev) => ({
      ...prev,
      urgentOrders: prev.urgentOrders.filter((u) => !completedIds.has(u.id)),
      operationLogs: appendSimpleLog(prev, {
        action: '清理已交齐急货',
        targetType: '急货表',
        targetLabel: `共清理 ${completedIds.size} 条`,
        oldValue: `${prev.urgentOrders.length} 条`,
        newValue: `${prev.urgentOrders.length - completedIds.size} 条`,
      }),
    }));
    return completedIds.size;
  }, [appendSimpleLog, computedItems, data.urgentOrders, updateAndPersist]);

  const value: DataContextValue = {
    loading,
    currentRole,
    operatorName,
    activeAccount,
    can,
    loginAccount,
    switchAccountDirect,
    saveAccount,
    deleteAccount,
    data,
    computedItems,
    pendingAlertCount,
    pendingImportCount,
    pendingProductCount,
    feedbackBanner,
    showFeedback,
    clearFeedback,
    hasAdminPassword,
    setAdminPassword,
    checkAdminPassword,
    rollbackToSnapshot,
    clearAllOrders,
    clearAllInventory,
    importFullBackup,
    submitPendingImport,
    removePendingImportRow,
    rejectPendingImport,
    approvePendingImport,
    attachOrderArchiveFile,
    batchAssignVerifiedPOFiles,
    replacePOArchiveFile,
    deletePOArchive,
    saveReconciliationArchive,
    replaceReconciliationArchiveFile,
    deleteReconciliationArchive,
    saveInvoiceArchive,
    replaceInvoiceArchiveFile,
    deleteInvoiceArchive,
    saveInvoiceCatalogDraft,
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
    replacePackingListArchiveFile,
    deletePackingListArchive,
    addUrgentOrders,
    updateUrgentOrder,
    removeUrgentOrder,
    clearCompletedUrgentOrders,
    saveSupplier,
    deleteSupplier,
    saveProject,
    createOrder,
    updateOrder,
    deleteOrder,
    addStockMovement,
    updateStockMovement,
    deleteStockMovement,
    cancelTailQty,
    recordAlert,
    handleAlert,
    revertImportBatch,
  };

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
};

export function useData(): DataContextValue {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used inside DataProvider');
  return ctx;
}
