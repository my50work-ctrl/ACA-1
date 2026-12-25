import type {
  AdminPasswordConfig,
  AlertRecord,
  AppDataState,
  ComputedOrderItem,
  ImportBatch,
  InvoiceArchive,
  InvoiceCatalogEntry,
  OperationLog,
  OrderItem,
  PackingListArchive,
  PendingImportRecord,
  PendingProductBatch,
  ProductColorKey,
  ProductMaster,
  ProductSkuEntry,
  ProjectTeam,
  PurchaseOrder,
  PurchaseOrderArchive,
  ReconciliationArchive,
  StockMovement,
  Supplier,
  TailCancellation,
  UrgentOrderEntry,
  UserAccount,
  VersionSnapshot,
} from '../types';
import type { SerializedVaultFile } from './fileVault';
import {
  DEFAULT_TAX_RATE,
  computeTaxIncludedPrice,
  masterMatchesSupplier,
  normalizeTaxRate,
  resolveMasterColorPricing,
} from './productPricing';
import { getColorMeta, parseSkuCoding, resolveMasterBaseModel } from './skuCoding';

export const LEGACY_FULL_BACKUP_FORMAT = 'ACA_OMS_FULL_BACKUP_V1';
export const FULL_BACKUP_FORMAT = 'ACA_OMS_FULL_BACKUP_V2';
export const SUPPLIER_PACKAGE_FORMAT = 'ACA_SUPPLIER_PACKAGE_V2';

export interface FullBackupCounts {
  suppliers: number;
  projects: number;
  orders: number;
  orderItems: number;
  stockMovements: number;
  tailCancellations: number;
  alerts: number;
  importBatches: number;
  operationLogs: number;
  pendingImports: number;
  poArchives: number;
  packingListArchives: number;
  reconciliationArchives: number;
  invoiceArchives: number;
  invoiceCatalog: number;
  productMasters: number;
  productSkus: number;
  colorPriceCount: number;
  manualMergedSkuCount: number;
  pendingProductBatches: number;
  urgentOrders: number;
  accounts: number;
  versionSnapshots: number;
  hasAdminPassword: boolean;
  vaultFiles: number;
  vaultTotalBytes: number;
}

export interface FullBackupPackage {
  format: typeof FULL_BACKUP_FORMAT | typeof LEGACY_FULL_BACKUP_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  version: number;
  counts: FullBackupCounts;
  payload: {
    suppliers: Supplier[];
    projects: ProjectTeam[];
    orders: PurchaseOrder[];
    orderItems: OrderItem[];
    stockMovements: StockMovement[];
    tailCancellations: TailCancellation[];
    alerts: AlertRecord[];
    importBatches: ImportBatch[];
    operationLogs: OperationLog[];
    pendingImports: PendingImportRecord[];
    poArchives?: PurchaseOrderArchive[];
    reconciliationArchives?: ReconciliationArchive[];
    invoiceArchives?: InvoiceArchive[];
    invoiceCatalog?: Record<string, InvoiceCatalogEntry>;
    accounts?: UserAccount[];
    productMasters?: ProductMaster[];
    productSkus?: ProductSkuEntry[];
    pendingProductBatches?: PendingProductBatch[];
    packingListArchives?: PackingListArchive[];
    urgentOrders?: UrgentOrderEntry[];
    versionSnapshots?: VersionSnapshot[];
    adminPassword?: AdminPasswordConfig | null;
    lastUpdatedAt?: string;
    vaultFiles?: SerializedVaultFile[];
  };
}

export interface SupplierExportItemRow {
  itemId: string;
  orderId: string;
  orderNo: string;
  orderDate: string;
  plannedDeliveryDate: string;
  projectCode: string;
  modelCode: string;
  orderQty: number;
  cancelledQty: number;
  effectiveQty: number;
  totalIn: number;
  totalOut: number;
  currentStock: number;
  unfulfilledQty: number;
  overDeliveryQty: number;
  overdueDays: number;
  status: string;
  urgentPriority?: string;
  lastInDate: string;
  lastOutDate: string;
  unitPriceExclTax?: number;
  taxRate: number;
  invoiceUnitPrice?: number;
  note: string;
  movements: {
    id: string;
    type: '入仓' | '装柜';
    date: string;
    qty: number;
    note: string;
  }[];
}

export interface SupplierProductColorQuoteRow {
  colorKey: ProductColorKey;
  colorLabel: string;
  skus: {
    projectCode: string;
    modelCode: string;
    manualMerged?: boolean;
  }[];
  unitPriceExclTax?: number;
  taxRate: number;
  invoiceUnitPrice?: number;
}

export interface SupplierProductExportRow {
  masterId: string;
  baseModel: string;
  productName: string;
  invoiceProductName: string;
  invoiceUnit: string;
  material: string;
  packQty?: number;
  netWeightPerBox?: number;
  grossWeightPerBox?: number;
  outerLengthCm?: number;
  outerWidthCm?: number;
  outerHeightCm?: number;
  innerLengthCm?: number;
  innerWidthCm?: number;
  innerHeightCm?: number;
  packagingNote: string;
  colorQuotes: SupplierProductColorQuoteRow[];
}

export interface SupplierSubSystemPackage {
  format: typeof SUPPLIER_PACKAGE_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  version: number;
  supplier: {
    id: string;
    code: string;
    name: string;
    fullName: string;
    taxRate: number;
    contact: string;
    phone: string;
    note: string;
    active: boolean;
  };
  summary: {
    orderCount: number;
    itemCount: number;
    movementCount: number;
    urgentCount: number;
    productMasterCount: number;
    productSkuCount: number;
    colorQuoteCount: number;
    poArchiveCount: number;
    packingArchiveCount: number;
    reconciliationArchiveCount: number;
    invoiceArchiveCount: number;
    totalOrderQty: number;
    totalCancelledQty: number;
    totalIn: number;
    totalOut: number;
    totalStock: number;
    totalUnfulfilled: number;
  };
  projects: { code: string; name: string }[];
  orders: PurchaseOrder[];
  items: SupplierExportItemRow[];
  urgentOrders: UrgentOrderEntry[];
  products: SupplierProductExportRow[];
  invoiceCatalog: InvoiceCatalogEntry[];
  poArchives: PurchaseOrderArchive[];
  packingListArchives: PackingListArchive[];
  reconciliationArchives: ReconciliationArchive[];
  invoiceArchives: InvoiceArchive[];
}

export function countCatalogTransferHighlights(
  productMasters: ProductMaster[] = [],
  productSkus: ProductSkuEntry[] = []
): { colorPriceCount: number; manualMergedSkuCount: number } {
  let colorPriceCount = 0;
  for (const m of productMasters) {
    if (!m.colorPrices) continue;
    for (const spec of Object.values(m.colorPrices)) {
      if (!spec) continue;
      if (spec.supplierPrices && Object.keys(spec.supplierPrices).length > 0) {
        for (const sp of Object.values(spec.supplierPrices)) {
          if (
            sp &&
            typeof sp.unitPriceExclTax === 'number' &&
            Number.isFinite(sp.unitPriceExclTax) &&
            sp.unitPriceExclTax > 0
          ) {
            colorPriceCount += 1;
          }
        }
      } else if (
        typeof spec.unitPriceExclTax === 'number' &&
        Number.isFinite(spec.unitPriceExclTax) &&
        spec.unitPriceExclTax > 0
      ) {
        colorPriceCount += 1;
      }
    }
  }
  const manualMergedSkuCount = productSkus.filter(
    (s) => Boolean(s.manualMerged || s.manualColorKey)
  ).length;
  return { colorPriceCount, manualMergedSkuCount };
}

export function collectReferencedVaultFileIds(data: AppDataState): Set<string> {
  const ids = new Set<string>();
  for (const p of data.pendingImports) if (p.sourceFileId) ids.add(p.sourceFileId);
  for (const a of data.poArchives) if (a.fileId) ids.add(a.fileId);
  for (const a of data.reconciliationArchives) if (a.fileId) ids.add(a.fileId);
  for (const a of data.invoiceArchives || []) if (a.fileId) ids.add(a.fileId);
  for (const a of data.packingListArchives) if (a.fileId) ids.add(a.fileId);
  for (const m of data.productMasters) if (m.imageFileId) ids.add(m.imageFileId);
  return ids;
}

export function buildFullBackupPackage(
  data: AppDataState,
  exportedAt = new Date().toISOString(),
  vaultFiles: SerializedVaultFile[] = []
): FullBackupPackage {
  const vaultTotalBytes = vaultFiles.reduce((s, f) => s + (Number(f.size) || 0), 0);
  const { colorPriceCount, manualMergedSkuCount } = countCatalogTransferHighlights(
    data.productMasters,
    data.productSkus
  );
  const invoiceCatalogCount =
    data.invoiceCatalog && typeof data.invoiceCatalog === 'object'
      ? Object.keys(data.invoiceCatalog).length
      : 0;

  return {
    format: FULL_BACKUP_FORMAT,
    schemaVersion: 2,
    exportedAt,
    version: data.version || 1,
    counts: {
      suppliers: data.suppliers.length,
      projects: data.projects.length,
      orders: data.orders.length,
      orderItems: data.orderItems.length,
      stockMovements: data.stockMovements.length,
      tailCancellations: data.tailCancellations.length,
      alerts: data.alerts.length,
      importBatches: data.importBatches.length,
      operationLogs: data.operationLogs.length,
      pendingImports: data.pendingImports.length,
      poArchives: data.poArchives.length,
      packingListArchives: data.packingListArchives.length,
      reconciliationArchives: data.reconciliationArchives.length,
      invoiceArchives: (data.invoiceArchives || []).length,
      invoiceCatalog: invoiceCatalogCount,
      productMasters: data.productMasters.length,
      productSkus: data.productSkus.length,
      colorPriceCount,
      manualMergedSkuCount,
      pendingProductBatches: data.pendingProductBatches.length,
      urgentOrders: data.urgentOrders.length,
      accounts: data.accounts.length,
      versionSnapshots: (data.versionSnapshots || []).length,
      hasAdminPassword: Boolean(data.adminPassword?.hash),
      vaultFiles: vaultFiles.length,
      vaultTotalBytes,
    },
    payload: {
      suppliers: data.suppliers,
      projects: data.projects,
      orders: data.orders,
      orderItems: data.orderItems,
      stockMovements: data.stockMovements,
      tailCancellations: data.tailCancellations,
      alerts: data.alerts,
      importBatches: data.importBatches,
      operationLogs: data.operationLogs,
      pendingImports: data.pendingImports,
      poArchives: data.poArchives,
      reconciliationArchives: data.reconciliationArchives,
      invoiceArchives: data.invoiceArchives || [],
      invoiceCatalog: data.invoiceCatalog,
      accounts: data.accounts,
      productMasters: data.productMasters,
      productSkus: data.productSkus,
      pendingProductBatches: data.pendingProductBatches,
      packingListArchives: data.packingListArchives,
      urgentOrders: data.urgentOrders,
      versionSnapshots: data.versionSnapshots || [],
      adminPassword: data.adminPassword ?? null,
      lastUpdatedAt: data.lastUpdatedAt,
      vaultFiles,
    },
  };
}

export function parseFullBackupPackage(
  raw: unknown
): { ok: true; backup: FullBackupPackage } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: '备份文件内容不是有效的 JSON 对象。' };
  }
  const obj = raw as Record<string, unknown>;
  const isV2 = obj.format === FULL_BACKUP_FORMAT;
  const isV1 = obj.format === LEGACY_FULL_BACKUP_FORMAT;
  if (!isV2 && !isV1) {
    return {
      ok: false,
      error: `无法识别的数据包格式（支持 ${FULL_BACKUP_FORMAT} / ${LEGACY_FULL_BACKUP_FORMAT}），请确认上传的是本系统导出的全量备份文件。`,
    };
  }
  const payload = obj.payload as Record<string, unknown> | undefined;
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: '备份文件缺少 payload 数据主体。' };
  }

  const requiredArrays = [
    'suppliers',
    'projects',
    'orders',
    'orderItems',
    'stockMovements',
  ] as const;

  for (const key of requiredArrays) {
    if (!Array.isArray(payload[key])) {
      return { ok: false, error: `备份文件字段 ${key} 缺失或格式不正确。` };
    }
  }

  const suppliers = payload.suppliers as Supplier[];
  const projects = payload.projects as ProjectTeam[];
  const orders = payload.orders as PurchaseOrder[];
  const orderItems = payload.orderItems as OrderItem[];
  const stockMovements = payload.stockMovements as StockMovement[];
  const tailCancellations = Array.isArray(payload.tailCancellations)
    ? (payload.tailCancellations as TailCancellation[])
    : [];
  const alerts = Array.isArray(payload.alerts) ? (payload.alerts as AlertRecord[]) : [];
  const importBatches = Array.isArray(payload.importBatches)
    ? (payload.importBatches as ImportBatch[])
    : [];
  const operationLogs = Array.isArray(payload.operationLogs)
    ? (payload.operationLogs as OperationLog[])
    : [];
  const pendingImports = Array.isArray(payload.pendingImports)
    ? (payload.pendingImports as PendingImportRecord[])
    : [];

  const poArchives = Array.isArray(payload.poArchives)
    ? (payload.poArchives as PurchaseOrderArchive[])
    : undefined;
  const reconciliationArchives = Array.isArray(payload.reconciliationArchives)
    ? (payload.reconciliationArchives as ReconciliationArchive[])
    : undefined;
  const invoiceArchives = Array.isArray(payload.invoiceArchives)
    ? (payload.invoiceArchives as InvoiceArchive[])
    : undefined;
  const invoiceCatalog =
    payload.invoiceCatalog && typeof payload.invoiceCatalog === 'object' && !Array.isArray(payload.invoiceCatalog)
      ? (payload.invoiceCatalog as Record<string, InvoiceCatalogEntry>)
      : undefined;
  const accounts = Array.isArray(payload.accounts)
    ? (payload.accounts as UserAccount[])
    : undefined;
  const productMasters = Array.isArray(payload.productMasters)
    ? (payload.productMasters as ProductMaster[])
    : undefined;
  const productSkus = Array.isArray(payload.productSkus)
    ? (payload.productSkus as ProductSkuEntry[])
    : undefined;
  const pendingProductBatches = Array.isArray(payload.pendingProductBatches)
    ? (payload.pendingProductBatches as PendingProductBatch[])
    : undefined;
  const packingListArchives = Array.isArray(payload.packingListArchives)
    ? (payload.packingListArchives as PackingListArchive[])
    : undefined;
  const urgentOrders = Array.isArray(payload.urgentOrders)
    ? (payload.urgentOrders as UrgentOrderEntry[])
    : undefined;
  const versionSnapshots = Array.isArray(payload.versionSnapshots)
    ? (payload.versionSnapshots as VersionSnapshot[])
    : undefined;
  const rawAdminPwd = payload.adminPassword as Record<string, unknown> | null | undefined;
  const adminPassword: AdminPasswordConfig | null | undefined =
    rawAdminPwd === null
      ? null
      : rawAdminPwd &&
          typeof rawAdminPwd === 'object' &&
          typeof rawAdminPwd.salt === 'string' &&
          typeof rawAdminPwd.hash === 'string'
        ? {
            salt: rawAdminPwd.salt,
            hash: rawAdminPwd.hash,
            updatedAt:
              typeof rawAdminPwd.updatedAt === 'string'
                ? rawAdminPwd.updatedAt
                : new Date().toISOString(),
          }
        : undefined;
  const lastUpdatedAt =
    typeof payload.lastUpdatedAt === 'string' ? payload.lastUpdatedAt : undefined;
  const vaultFiles = Array.isArray(payload.vaultFiles)
    ? (payload.vaultFiles as SerializedVaultFile[]).filter(
        (f) => f && typeof f.id === 'string' && typeof f.base64 === 'string'
      )
    : [];
  const vaultTotalBytes = vaultFiles.reduce((s, f) => s + (Number(f.size) || 0), 0);
  const { colorPriceCount, manualMergedSkuCount } = countCatalogTransferHighlights(
    productMasters || [],
    productSkus || []
  );

  return {
    ok: true,
    backup: {
      format: isV2 ? FULL_BACKUP_FORMAT : LEGACY_FULL_BACKUP_FORMAT,
      schemaVersion: isV2 ? 2 : 1,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      version:
        typeof obj.version === 'number' && Number.isFinite(obj.version) && obj.version > 0
          ? Math.floor(obj.version)
          : 1,
      counts: {
        suppliers: suppliers.length,
        projects: projects.length,
        orders: orders.length,
        orderItems: orderItems.length,
        stockMovements: stockMovements.length,
        tailCancellations: tailCancellations.length,
        alerts: alerts.length,
        importBatches: importBatches.length,
        operationLogs: operationLogs.length,
        pendingImports: pendingImports.length,
        poArchives: poArchives?.length ?? 0,
        packingListArchives: packingListArchives?.length ?? 0,
        reconciliationArchives: reconciliationArchives?.length ?? 0,
        invoiceArchives: invoiceArchives?.length ?? 0,
        invoiceCatalog: invoiceCatalog ? Object.keys(invoiceCatalog).length : 0,
        productMasters: productMasters?.length ?? 0,
        productSkus: productSkus?.length ?? 0,
        colorPriceCount,
        manualMergedSkuCount,
        pendingProductBatches: pendingProductBatches?.length ?? 0,
        urgentOrders: urgentOrders?.length ?? 0,
        accounts: accounts?.length ?? 0,
        versionSnapshots: versionSnapshots?.length ?? 0,
        hasAdminPassword: Boolean(adminPassword?.hash),
        vaultFiles: vaultFiles.length,
        vaultTotalBytes,
      },
      payload: {
        suppliers,
        projects,
        orders,
        orderItems,
        stockMovements,
        tailCancellations,
        alerts,
        importBatches,
        operationLogs,
        pendingImports,
        poArchives,
        reconciliationArchives,
        invoiceArchives,
        invoiceCatalog,
        accounts,
        productMasters,
        productSkus,
        pendingProductBatches,
        packingListArchives,
        urgentOrders,
        versionSnapshots,
        adminPassword,
        lastUpdatedAt,
        vaultFiles,
      },
    },
  };
}

export function buildSupplierSubSystemPackage(
  data: AppDataState,
  computedItems: ComputedOrderItem[],
  supplierId: string,
  exportedAt = new Date().toISOString()
): SupplierSubSystemPackage | null {
  const supplier = data.suppliers.find((s) => s.id === supplierId);
  if (!supplier) return null;

  const supplierTaxRate = normalizeTaxRate(supplier.taxRate ?? DEFAULT_TAX_RATE);
  const supplierFilter = {
    supplierId: supplier.id,
    supplierName: supplier.name,
    supplierCode: supplier.code,
  };

  const orders = data.orders.filter((o) => o.supplierId === supplierId);
  const scopedComputed = computedItems.filter((c) => c.item.supplierId === supplierId);
  const scopedOrderItemIds = new Set(scopedComputed.map((c) => c.item.id));

  const urgentOrders = (data.urgentOrders || []).filter(
    (u) => u.supplierId === supplierId || scopedOrderItemIds.has(u.orderItemId)
  );
  const urgentByItemId = new Map<string, UrgentOrderEntry>();
  for (const u of urgentOrders) {
    urgentByItemId.set(u.orderItemId, u);
  }

  // Group SKUs by masterId and build strictly supplier-isolated product catalog
  const skusByMaster = new Map<string, ProductSkuEntry[]>();
  const skuByModelUpper = new Map<string, { sku: ProductSkuEntry; master: ProductMaster }>();
  const masterById = new Map<string, ProductMaster>();
  for (const m of data.productMasters || []) {
    masterById.set(m.id, m);
  }
  for (const sku of data.productSkus || []) {
    const arr = skusByMaster.get(sku.masterId) || [];
    arr.push(sku);
    skusByMaster.set(sku.masterId, arr);
    const parent = masterById.get(sku.masterId);
    if (parent) {
      const upper = sku.modelCode.trim().toUpperCase();
      if (!skuByModelUpper.has(upper) || sku.supplierId === supplierId) {
        skuByModelUpper.set(upper, { sku, master: parent });
      }
    }
  }

  const products: SupplierProductExportRow[] = [];
  let productSkuCount = 0;
  let colorQuoteCount = 0;

  for (const master of data.productMasters || []) {
    const skus = skusByMaster.get(master.id) || [];
    if (!masterMatchesSupplier(master, skus, supplierId, data.suppliers, data.orderItems)) {
      continue;
    }

    const baseModel = resolveMasterBaseModel(master, skus);
    const colorMap = new Map<ProductColorKey, ProductSkuEntry[]>();
    for (const sku of skus) {
      const parsed = parseSkuCoding(sku.modelCode, sku.projectCode);
      const cKey: ProductColorKey = sku.manualColorKey || parsed.colorKey;
      const list = colorMap.get(cKey) || [];
      list.push(sku);
      colorMap.set(cKey, list);
    }

    const colorQuotes: SupplierProductColorQuoteRow[] = [];
    const sortedColors = Array.from(colorMap.entries()).sort(
      (a, b) => getColorMeta(a[0]).order - getColorMeta(b[0]).order
    );

    for (const [colorKey, colorSkus] of sortedColors) {
      const resolved = resolveMasterColorPricing(master, colorKey, supplierFilter);
      const unitPriceExclTax =
        typeof resolved.unitPriceExclTax === 'number' && resolved.unitPriceExclTax > 0
          ? resolved.unitPriceExclTax
          : undefined;
      const invoiceUnitPrice =
        unitPriceExclTax !== undefined
          ? computeTaxIncludedPrice(unitPriceExclTax, supplierTaxRate)
          : undefined;
      if (unitPriceExclTax !== undefined) {
        colorQuoteCount += 1;
      }
      productSkuCount += colorSkus.length;
      colorQuotes.push({
        colorKey,
        colorLabel: getColorMeta(colorKey).label,
        skus: colorSkus.map((s) => ({
          projectCode: s.projectCode,
          modelCode: s.modelCode,
          manualMerged: s.manualMerged,
        })),
        unitPriceExclTax,
        taxRate: supplierTaxRate,
        invoiceUnitPrice,
      });
    }

    products.push({
      masterId: master.id,
      baseModel,
      productName: master.productName || '',
      invoiceProductName: master.invoiceProductName || '',
      invoiceUnit: master.invoiceUnit || '套',
      material: master.material || '',
      packQty: master.packQty,
      netWeightPerBox: master.netWeightPerBox,
      grossWeightPerBox: master.grossWeightPerBox,
      outerLengthCm: master.outerLengthCm,
      outerWidthCm: master.outerWidthCm,
      outerHeightCm: master.outerHeightCm,
      innerLengthCm: master.innerLengthMm,
      innerWidthCm: master.innerWidthMm,
      innerHeightCm: master.innerHeightMm,
      packagingNote: master.packagingNote || '',
      colorQuotes,
    });
  }

  products.sort((a, b) => a.baseModel.localeCompare(b.baseModel, 'zh-CN'));

  const projectCodeSet = new Set<string>();
  for (const c of scopedComputed) {
    if (c.item.projectCode) projectCodeSet.add(c.item.projectCode);
  }
  const projects = data.projects
    .filter((p) => projectCodeSet.has(p.code))
    .map((p) => ({ code: p.code, name: p.name }));

  const items: SupplierExportItemRow[] = scopedComputed
    .sort((a, b) => {
      const ordDiff = b.item.orderNo.localeCompare(a.item.orderNo, 'zh-CN');
      if (ordDiff !== 0) return ordDiff;
      return a.item.modelCode.localeCompare(b.item.modelCode, 'zh-CN');
    })
    .map((c) => {
      const match = skuByModelUpper.get(c.item.modelCode.trim().toUpperCase());
      let unitPriceExclTax: number | undefined;
      if (match) {
        const parsed = parseSkuCoding(c.item.modelCode, c.item.projectCode);
        const cKey: ProductColorKey = match.sku.manualColorKey || parsed.colorKey;
        const resolved = resolveMasterColorPricing(match.master, cKey, supplierFilter);
        if (typeof resolved.unitPriceExclTax === 'number' && resolved.unitPriceExclTax > 0) {
          unitPriceExclTax = resolved.unitPriceExclTax;
        }
      }
      const invoiceUnitPrice =
        unitPriceExclTax !== undefined
          ? computeTaxIncludedPrice(unitPriceExclTax, supplierTaxRate)
          : undefined;
      return {
        itemId: c.item.id,
        orderId: c.item.orderId,
        orderNo: c.item.orderNo,
        orderDate: c.order?.orderDate || '',
        plannedDeliveryDate: c.order?.plannedDeliveryDate || '',
        projectCode: c.item.projectCode,
        modelCode: c.item.modelCode,
        orderQty: c.item.orderQty,
        cancelledQty: c.item.cancelledQty,
        effectiveQty: c.effectiveQty,
        totalIn: c.totalIn,
        totalOut: c.totalOut,
        currentStock: c.currentStock,
        unfulfilledQty: c.unfulfilledQty,
        overDeliveryQty: c.overDeliveryQty,
        overdueDays: c.overdueDays,
        status: c.status,
        urgentPriority: urgentByItemId.get(c.item.id)?.priority,
        lastInDate: c.lastInDate,
        lastOutDate: c.lastOutDate,
        unitPriceExclTax,
        taxRate: supplierTaxRate,
        invoiceUnitPrice,
        note: c.item.note,
        movements: c.movements.map((m) => ({
          id: m.id,
          type: m.type,
          date: m.date,
          qty: m.qty,
          note: m.note,
        })),
      };
    });

  const poArchives = (data.poArchives || []).filter((a) => a.supplierId === supplierId);
  const packingListArchives = (data.packingListArchives || []).filter(
    (a) => a.supplierId === supplierId
  );
  const reconciliationArchives = (data.reconciliationArchives || []).filter(
    (a) => a.supplierId === supplierId
  );
  const invoiceArchives = (data.invoiceArchives || []).filter(
    (a) => a.supplierId === supplierId
  );
  const invoiceCatalog = Object.values(data.invoiceCatalog || {}).filter(
    (e) => e && e.supplierId === supplierId
  );

  const movementCount = items.reduce((s, it) => s + it.movements.length, 0);

  return {
    format: SUPPLIER_PACKAGE_FORMAT,
    schemaVersion: 2,
    exportedAt,
    version: data.version || 1,
    supplier: {
      id: supplier.id,
      code: supplier.code || '',
      name: supplier.name,
      fullName: supplier.fullName || '',
      taxRate: supplierTaxRate,
      contact: supplier.contact,
      phone: supplier.phone,
      note: supplier.note,
      active: supplier.active,
    },
    summary: {
      orderCount: orders.length,
      itemCount: items.length,
      movementCount,
      urgentCount: urgentOrders.length,
      productMasterCount: products.length,
      productSkuCount,
      colorQuoteCount,
      poArchiveCount: poArchives.length,
      packingArchiveCount: packingListArchives.length,
      reconciliationArchiveCount: reconciliationArchives.length,
      invoiceArchiveCount: invoiceArchives.length,
      totalOrderQty: items.reduce((s, it) => s + it.orderQty, 0),
      totalCancelledQty: items.reduce((s, it) => s + it.cancelledQty, 0),
      totalIn: items.reduce((s, it) => s + it.totalIn, 0),
      totalOut: items.reduce((s, it) => s + it.totalOut, 0),
      totalStock: items.reduce((s, it) => s + it.currentStock, 0),
      totalUnfulfilled: items.reduce((s, it) => s + it.unfulfilledQty, 0),
    },
    projects,
    orders,
    items,
    urgentOrders,
    products,
    invoiceCatalog,
    poArchives,
    packingListArchives,
    reconciliationArchives,
    invoiceArchives,
  };
}

export function buildSupplierExcelSheets(
  pkg: SupplierSubSystemPackage
): { sheetName: string; rows: Record<string, string | number>[] }[] {
  const sheets: { sheetName: string; rows: Record<string, string | number>[] }[] = [];

  if (pkg.items.length > 0) {
    sheets.push({
      sheetName: '订单与库存明细',
      rows: pkg.items.map((it) => ({
        供应商编码: pkg.supplier.code || '',
        供应商: pkg.supplier.name,
        采购单号: it.orderNo,
        项目: it.projectCode,
        产品型号: it.modelCode,
        急货等级: it.urgentPriority || '',
        下单日期: it.orderDate,
        计划交货日期: it.plannedDeliveryDate,
        订单数量: it.orderQty,
        取消尾数: it.cancelledQty,
        有效订单: it.effectiveQty,
        累计入仓: it.totalIn,
        累计装柜: it.totalOut,
        当前在仓: it.currentStock,
        未交欠数: it.unfulfilledQty,
        逾期天数: it.overdueDays,
        状态: it.status,
        '未税单价(¥)': it.unitPriceExclTax ?? '',
        '税率(%)': it.taxRate,
        '含税开票价(¥)': it.invoiceUnitPrice ?? '',
        最近入仓: it.lastInDate,
        最近装柜: it.lastOutDate,
        备注: it.note,
      })),
    });
  }

  const productRows: Record<string, string | number>[] = [];
  for (const prod of pkg.products) {
    const outerDim =
      prod.outerLengthCm && prod.outerWidthCm && prod.outerHeightCm
        ? `${prod.outerLengthCm}×${prod.outerWidthCm}×${prod.outerHeightCm}`
        : '';
    const innerDim =
      prod.innerLengthCm && prod.innerWidthCm && prod.innerHeightCm
        ? `${prod.innerLengthCm}×${prod.innerWidthCm}×${prod.innerHeightCm}`
        : '';
    for (const cq of prod.colorQuotes) {
      productRows.push({
        供应商编码: pkg.supplier.code || '',
        供应商: pkg.supplier.name,
        基础型号: prod.baseModel,
        颜色: cq.colorLabel,
        关联SKU型号: cq.skus.map((s) => `${s.projectCode}:${s.modelCode}`).join(' / '),
        产品名称: prod.productName,
        开票品名: prod.invoiceProductName,
        开票单位: prod.invoiceUnit,
        材质: prod.material,
        '箱容(套/箱)': prod.packQty ?? '',
        '净重(KG)': prod.netWeightPerBox ?? '',
        '毛重(KG)': prod.grossWeightPerBox ?? '',
        '外箱长×宽×高(CM)': outerDim,
        '内盒长×宽×高(CM)': innerDim,
        '未税单价(¥)': cq.unitPriceExclTax ?? '',
        '税率(%)': cq.taxRate,
        '含税开票价(¥)': cq.invoiceUnitPrice ?? '',
        包装备注: prod.packagingNote,
      });
    }
  }
  if (productRows.length > 0) {
    sheets.push({
      sheetName: '产品参数与分色报价',
      rows: productRows,
    });
  }

  if (pkg.urgentOrders.length > 0) {
    const itemMap = new Map(pkg.items.map((it) => [it.itemId, it]));
    sheets.push({
      sheetName: '急货清单',
      rows: pkg.urgentOrders.map((u) => {
        const it = itemMap.get(u.orderItemId);
        return {
          紧急程度: u.priority,
          采购单号: u.orderNo,
          项目: u.projectCode || it?.projectCode || '',
          型号: u.modelCode,
          计划交期: it?.plannedDeliveryDate || '',
          订单数量: it?.orderQty ?? '',
          已入仓: it?.totalIn ?? '',
          未交欠数: it?.unfulfilledQty ?? '',
          急货备注: u.note || '',
          加入时间: u.addedAt,
        };
      }),
    });
  }

  if (pkg.reconciliationArchives.length > 0 || pkg.invoiceArchives.length > 0) {
    const summaryRows: Record<string, string | number>[] = [
      ...pkg.reconciliationArchives.map((r) => ({
        归档类型: '月度对账单',
        月份: r.yearMonth,
        单据标题或号码: r.title,
        项目: r.projectCodes.join('、'),
        总数量: r.totalQty,
        '含税金额(¥)': r.totalAmount,
        文件名: r.fileName,
        归档时间: r.generatedAt,
      })),
      ...pkg.invoiceArchives.map((inv) => ({
        归档类型: '进项发票',
        月份: inv.yearMonth,
        单据标题或号码: inv.invoiceNo,
        项目: '',
        总数量: inv.items.reduce((s, it) => s + (it.qty || 0), 0),
        '含税金额(¥)': inv.totalAmountInclTax,
        文件名: inv.fileName,
        归档时间: inv.uploadedAt,
      })),
    ];
    sheets.push({
      sheetName: '对账与发票汇总',
      rows: summaryRows,
    });
  }

  return sheets;
}

export function triggerJsonDownload(fileName: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
