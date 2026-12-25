export type UserRole = 'admin' | 'clerk' | 'warehouse';

export type OrderItemStatus = '全未交' | '有尾数' | '取消尾数' | '已完结在仓' | '已完结出货';

export type MovementType = '入仓' | '装柜';

export type AlertType =
  | '超送'
  | '完结后收货'
  | '装柜超库存'
  | '重复流水'
  | '订单不存在'
  | '型号不存在'
  | '取消超未交'
  | '负库存'
  | '日期异常';

export interface UserProfile {
  workspaceId: 'main';
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Supplier {
  workspaceId: 'main';
  id: string;
  code?: string;
  name: string;
  fullName?: string; // 开票供应商全称（如：开平市润德五金有限公司）
  taxRate?: number; // 工厂固定开票税率（%，默认13）
  contact: string;
  phone: string;
  note: string;
  active: boolean;
  createdBy: string;
  createdAt?: string | unknown;
  updatedAt?: string | unknown;
}

export interface ProjectTeam {
  workspaceId: 'main';
  id: string;
  code: string;
  name: string;
  note: string;
  createdBy: string;
  createdAt?: string | unknown;
  updatedAt?: string | unknown;
}

export interface PurchaseOrder {
  workspaceId: 'main';
  id: string;
  supplierId: string;
  supplierName: string;
  orderNo: string;
  orderDate: string; // YYYY-MM-DD
  plannedDeliveryDate: string; // YYYY-MM-DD
  projectCode: string;
  note: string;
  importBatchId: string;
  sourceFileId?: string;
  sourceFileName?: string;
  createdBy: string;
  createdAt?: string | unknown;
  updatedAt?: string | unknown;
}

export interface OrderItem {
  workspaceId: 'main';
  id: string;
  orderId: string;
  supplierId: string;
  supplierName: string;
  orderNo: string;
  projectCode: string;
  modelCode: string;
  orderQty: number;
  cancelledQty: number;
  status: OrderItemStatus;
  note: string;
  importBatchId: string;
  createdBy: string;
  createdAt?: string | unknown;
  updatedAt?: string | unknown;
}

export interface StockMovement {
  workspaceId: 'main';
  id: string;
  orderItemId: string;
  orderId: string;
  supplierId: string;
  supplierName: string;
  orderNo: string;
  modelCode: string;
  type: MovementType;
  date: string; // YYYY-MM-DD
  qty: number;
  note: string;
  isAnomaly: boolean;
  anomalyType: string;
  importBatchId: string;
  createdBy: string;
  createdByName: string;
  createdAt?: string | unknown;
  updatedAt?: string | unknown;
}

export interface TailCancellation {
  workspaceId: 'main';
  id: string;
  orderItemId: string;
  orderId: string;
  supplierId: string;
  orderNo: string;
  modelCode: string;
  cancelQty: number;
  reason: string;
  note: string;
  operatorId: string;
  operatorName: string;
  createdAt?: string | unknown;
}

export interface AlertRecord {
  workspaceId: 'main';
  id: string;
  type: AlertType;
  supplierName: string;
  orderNo: string;
  modelCode: string;
  qty: number;
  message: string;
  handleStatus: '待处理' | '已处理';
  handlerName: string;
  note: string;
  createdBy: string;
  createdAt?: string | unknown;
  updatedAt?: string | unknown;
}

export interface ImportBatch {
  workspaceId: 'main';
  id: string;
  importType: '订单导入' | '库存导入';
  fileName: string;
  supplierName: string;
  orderNo: string;
  successCount: number;
  errorCount: number;
  importerName: string;
  reverted: boolean;
  createdBy: string;
  createdAt?: string | unknown;
  updatedAt?: string | unknown;
}

export interface OperationLog {
  workspaceId: 'main';
  id: string;
  operatorId: string;
  operatorName: string;
  operatorRole: UserRole;
  action: string;
  targetType: string;
  targetLabel: string;
  oldValue: string;
  newValue: string;
  version?: number;
  rollbackSnapshotId?: string;
  rollbackVersion?: number;
  createdAt?: string | unknown;
}

export type PendingImportType = '订单导入' | '总订单表导入' | '库存导入';

export interface PendingPOImportRow {
  rowId: string;
  supplierId: string;
  supplierName: string;
  orderNo: string;
  orderDate: string;
  plannedDeliveryDate: string;
  projectCode: string;
  modelCode: string;
  orderQty: number;
  note: string;
}

export interface PendingMasterImportRow {
  rowId: string;
  supplierId: string;
  supplierName: string;
  orderNo: string;
  orderDate: string;
  plannedDeliveryDate: string;
  projectCode: string;
  modelCode: string;
  orderQty: number;
  cancelledQty: number;
  note: string;
  movements: {
    type: MovementType;
    date: string;
    qty: number;
    note: string;
  }[];
}

export interface PendingMovementImportRow {
  rowId: string;
  orderItemId: string;
  orderNo: string;
  modelCode: string;
  supplierName: string;
  type: MovementType;
  date: string;
  qty: number;
  note: string;
  isAnomaly: boolean;
  anomalyType: string;
}

export type PendingImportPayload =
  | { kind: 'po'; orderNote?: string; rows: PendingPOImportRow[] }
  | { kind: 'master'; rows: PendingMasterImportRow[] }
  | { kind: 'movements'; rows: PendingMovementImportRow[] };

export interface PendingImportRecord {
  id: string;
  importType: PendingImportType;
  fileName: string;
  supplierName: string;
  orderNo: string;
  errorCount: number;
  submittedBy: string;
  submittedAt: string;
  sourceFileId?: string;
  sourceFileSize?: number;
  sourceFileMimeType?: string;
  payload: PendingImportPayload;
}

export interface PurchaseOrderArchive {
  id: string;
  orderId: string;
  orderNo: string;
  supplierId: string;
  supplierName: string;
  projectCode: string;
  orderDate: string; // YYYY-MM-DD
  orderMonth: string; // YYYY-MM
  plannedDeliveryDate: string;
  itemCount: number;
  totalQty: number;
  fileId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  archivedAt: string; // ISO
  archivedBy: string;
  importBatchId?: string;
  note?: string;
}

export interface InvoiceCatalogEntry {
  key: string; // `${supplierId}::${modelCode.toUpperCase()}`
  supplierId: string;
  modelCode: string;
  productName: string; // 品名
  unit: string; // 单位
  unitPriceExclTax?: number; // 未税单价RMB（基准价）
  taxRate?: number; // 税率（%，默认13）
  unitPrice: number; // 开票单价RMB（含税）
  updatedAt: string;
}

export interface ReconciliationLineItem {
  modelCode: string; // 规格型号
  productName: string; // 品名
  unit: string; // 单位
  qty: number; // 入仓数量
  unitPriceExclTax?: number; // 未税单价RMB（基准价）
  taxRate?: number; // 税率（%，默认13）
  unitPrice: number; // 开票单价RMB（含税）
  amount: number; // 开票金额RMB（含税）
  projectCodes: string[];
  orderNos: string[];
  movementCount: number;
  // 发票核销开票状态（由发票库自动匹配回写）
  invoiced?: boolean;
  invoicedQty?: number;
  invoiceId?: string;
  invoiceNo?: string;
  invoicedAt?: string;
}

export interface InvoiceLineItem {
  id: string;
  productName: string; // 发票品名 / 货物或应税劳务名称
  specification: string; // 规格型号
  unit: string; // 单位
  qty: number; // 数量
  unitPriceExclTax?: number; // 发票单价（不含税）
  amountExclTax?: number; // 金额（不含税）
  taxRate?: number; // 税率（%）
  taxAmount?: number; // 税额
  unitPriceInclTax?: number; // 含税单价
  amountInclTax?: number; // 含税金额
  // 与对账资料库匹配结果
  matchedReconciliationId?: string;
  matchedReconciliationTitle?: string;
  matchedModelCode?: string;
  matchedOrderNos?: string[];
  matchStatus: 'matched' | 'unmatched';
}

export interface InvoiceArchive {
  id: string;
  invoiceNo: string; // 发票号码
  invoiceDate: string; // YYYY-MM-DD
  yearMonth: string; // YYYY-MM
  supplierId: string;
  supplierName: string;
  supplierFullName: string; // 销方名称
  buyerName?: string; // 购方名称
  totalAmountExclTax: number; // 合计金额（不含税）
  totalTaxAmount: number; // 合计税额
  totalAmountInclTax: number; // 价税合计（含税）
  items: InvoiceLineItem[];
  matchedReconciliationIds: string[];
  fileId: string; // IndexedDB fileVault 中保存的原始 PDF 文件 ID
  fileName: string;
  fileSize: number;
  mimeType: string;
  uploadedAt: string;
  uploadedBy: string;
  note?: string;
}

export interface ReconciliationArchive {
  id: string;
  yearMonth: string; // YYYY-MM
  title: string; // XXXX年XX月份入库-澳享退税
  supplierId: string;
  supplierName: string;
  supplierFullName: string; // 开票供应商全称
  projectCodes: string[];
  items: ReconciliationLineItem[];
  totalQty: number;
  totalAmount: number;
  fileId: string;
  fileName: string;
  fileSize: number;
  generatedAt: string; // ISO
  generatedBy: string;
  triggerMode: 'auto_monthly' | 'manual';
  note?: string;
}

export type PermissionAction =
  | 'view'
  | 'upload'
  | 'edit'
  | 'delete'
  | 'replace'
  | 'download';

export type PermissionModuleKey =
  | 'pending'
  | 'unfulfilled'
  | 'urgent'
  | 'orders'
  | 'inventory'
  | 'products'
  | 'packingArchive'
  | 'poArchive'
  | 'reconcile'
  | 'reconcileArchive'
  | 'invoices'
  | 'masterData'
  | 'alertsLogs'
  | 'dataTransfer';

export type ModulePermissionMap = Record<PermissionModuleKey, PermissionAction[]>;

export interface UserAccount {
  id: string;
  username: string;
  displayName: string;
  isSuperAdmin: boolean; // 内置超级管理员，默认拥有全部模块全部权限
  active: boolean;
  passwordSalt: string;
  passwordHash: string;
  permissions: ModulePermissionMap;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierColorPriceEntry {
  supplierId?: string;
  supplierName: string; // 供应商简称（如 润德、创想）
  unitPriceExclTax?: number; // 该供应商未税单价RMB（基准价）
  taxRate?: number; // 该供应商税率（%，默认13）
  invoiceUnitPrice?: number; // 该供应商含税开票单价RMB
  updatedAt?: string;
  linkedSource?: 'quote' | 'packing_list' | 'order' | 'manual';
}

export interface ColorPriceSpec {
  unitPriceExclTax?: number; // 该颜色默认未税单价RMB（基准价）
  taxRate?: number; // 该颜色默认税率（%，默认13）
  invoiceUnitPrice?: number; // 该颜色默认开票单价RMB（含税 = 未税 × (1 + 税率/100)）
  supplierPrices?: Record<string, SupplierColorPriceEntry>; // 多供应商独立报价（key = supplierId 或供应商名称）
}

export interface ProductSpecs {
  material: string; // 材质（如 304）
  productName: string; // 产品名称（工厂常规叫法 / 装箱单用，如 衣钩、40cm圆七字管）
  invoiceProductName: string; // 开票品名（财务月度对账/退税开票用，如 毛巾架、五金挂件）
  invoiceUnit: string; // 开票单位（如 套）
  unitPriceExclTax?: number; // 默认未税单价RMB（基准价）
  taxRate?: number; // 默认税率（%，默认13）
  invoiceUnitPrice?: number; // 默认开票单价RMB（含税）
  packQty?: number; // 箱容（套/箱）
  netWeightPerBox?: number; // 净重/箱 (KG)
  grossWeightPerBox?: number; // 毛重/箱 (KG)
  outerLengthCm?: number; // 外箱长 (CM)
  outerWidthCm?: number; // 外箱宽 (CM)
  outerHeightCm?: number; // 外箱高 (CM)
  innerLengthMm?: number; // 内盒/内箱长 (CM，历史键名保留兼容已存数据)
  innerWidthMm?: number; // 内盒/内箱宽 (CM，历史键名保留兼容已存数据)
  innerHeightMm?: number; // 内盒/内箱高 (CM，历史键名保留兼容已存数据)
  packagingNote: string; // 包装/颜色/备注（如 拉丝金/AQ包装）
}

export type ProductColorKey =
  | 'chrome'
  | 'matte_black'
  | 'brushed_gold'
  | 'brushed_nickel'
  | 'gunmetal'
  | 'light_gold'
  | 'rose_gold'
  | 'mocha'
  | 'other';

export type SkuCodingSystem = 'ACA' | 'AQ' | 'NOR' | 'OTHER';

/**
 * 共享主产品（SPU）：同一个物理产品对应多个项目与多个颜色（如 AC6313 与 AC6313B），
 * 共享内外箱/重量/箱容/品名，同时通过 colorPrices 为每种颜色独立维护未税价与税率。
 */
export interface ProductMaster extends ProductSpecs {
  id: string;
  masterCode: string; // 款式/主产品编码（方便同款归组）
  baseModel?: string; // 原始基础型号（如 6501-8、6313、6507，用于跨 ACA / AQ / NOR 归组）
  colorPrices?: Partial<Record<ProductColorKey, ColorPriceSpec>>; // 按颜色区分的未税单价/税率/含税开票价
  imageFileId?: string; // fileVault 中归档的产品原图文件 ID
  imageDataUrl?: string; // 轻量压缩缩略图 DataURL，用于列表与预览快速渲染
  supplierId?: string;
  supplierName?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * 项目具体型号（SKU）：关联到某个 ProductMaster，支持跨项目共享固定参数。
 */
export interface ProductSkuEntry {
  id: string;
  masterId: string;
  projectCode: string; // 项目代码（如 AQ / MHW / MAC / TSI / NOR / NZ）
  modelCode: string; // 型号 / SKU（如 BUYG6507.TR）
  colorKey?: ProductColorKey; // 颜色编码（7 大标准色 + 巧克力色等）
  colorLabel?: string; // 颜色中文名称（如 镜光 / 喷漆哑黑 / 拉丝钛金封油）
  codingSystem?: SkuCodingSystem; // 编码体系：ACA(MAC/NZ/MHW) | AQ(AQ/TSI) | NOR
  supplierId?: string;
  supplierName?: string;
  source: 'order_auto' | 'packing_import' | 'manual';
  manualMerged?: boolean; // 人工手工合并标记：防止刷新/自动归组时被拆分
  manualColorKey?: ProductColorKey; // 人工指定的颜色归属：优先于自动编码解析
  createdAt: string;
  updatedAt: string;
}

export interface ProductDimensionVariant {
  id: string;
  label: string;
  sourceRowIndex: number;
  sourceFileName?: string;
  packQty?: number;
  netWeightPerBox?: number;
  grossWeightPerBox?: number;
  outerLengthCm?: number;
  outerWidthCm?: number;
  outerHeightCm?: number;
  innerLengthMm?: number;
  innerWidthMm?: number;
  innerHeightMm?: number;
  packagingNote?: string;
}

export interface ProductFieldDiff {
  field: keyof ProductSpecs;
  label: string;
  existingValue: string;
  incomingValue: string;
}

export interface PendingProductReviewItem {
  id: string;
  modelCode: string;
  projectCode: string;
  supplierId?: string;
  supplierName?: string;
  specs: ProductSpecs;
  sourceFileName: string;
  sourceRowCount: number;
  // 冲突 1：同一型号在导入的旧箱单中出现多种尺寸/箱容/重量
  hasMultiDimensionConflict: boolean;
  dimensionVariants: ProductDimensionVariant[];
  selectedVariantId?: string;
  // 冲突 2：与现有正式产品库的数据对不上
  existingSkuId?: string;
  existingMasterId?: string;
  hasCatalogMismatch: boolean;
  catalogDiffs: ProductFieldDiff[];
  resolution: 'approve_overwrite' | 'keep_existing';
  status: 'pending' | 'approved' | 'rejected';
}

export interface PendingProductBatch {
  id: string;
  fileName: string;
  importedAt: string;
  importedBy: string;
  totalRows: number;
  conflictCount: number;
  mismatchCount: number;
  items: PendingProductReviewItem[];
}

export interface PackingListLineItem {
  orderItemId: string;
  orderId: string;
  orderNo: string; // 对应PO单号
  projectCode: string; // 目的仓库 / 项目
  supplierId: string;
  supplierName: string;
  material: string; // 材质
  productName: string; // 产品名称
  modelCode: string; // SKU型号
  cartonNoLabel: string; // 装箱号（如 AQ-0023A-01-03 或 AQ-0023A-11）
  cartonStart: number;
  cartonEnd: number;
  boxCount: number; // 箱数
  packQty: number; // 套/箱
  shipQty: number; // 发货数量
  volumeCbm: number; // 体积 (m³)
  netWeightPerBox: number; // 净重/箱 (KG)
  totalNetWeight: number; // 总净重 (KG)
  grossWeightPerBox: number; // 毛重/箱 (KG)
  totalGrossWeight: number; // 总毛重 (KG)
  packagingNote: string; // 包装/颜色/备注
  outerLengthCm: number;
  outerWidthCm: number;
  outerHeightCm: number;
  innerLengthMm: number;
  innerWidthMm: number;
  innerHeightMm: number;
  grossWeightPerUnit: number; // 毛重/套
}

export type PackingListArchiveSource = 'system_generated' | 'imported_old';

export interface PackingListArchive {
  id: string;
  title: string; // e.g. AQ装箱单
  projectCode: string; // 项目 / 目的仓库
  supplierId: string;
  supplierName: string;
  supplierFullName: string; // 供应商全称/抬头
  supplierCode: string; // 供应商代码（如 0023A）
  loadingDate: string; // 装柜日期 YYYY-MM-DD
  yearMonth: string; // YYYY-MM
  items: PackingListLineItem[];
  totalBoxes: number;
  totalQty: number;
  totalVolumeCbm: number;
  totalNetWeight: number;
  totalGrossWeight: number;
  fileId: string;
  fileName: string;
  fileSize: number;
  generatedAt: string;
  generatedBy: string;
  source?: PackingListArchiveSource; // 区分系统勾选生成 vs 产品库旧箱单导入归档（默认 system_generated）
  note?: string;
}

export type UrgentPriority = '特急' | '高';

export interface UrgentOrderEntry {
  id: string;
  orderItemId: string; // 关联至 OrderItem，动态同步未交数表与总订单表实时数量
  orderId?: string;
  orderNo: string;
  modelCode: string;
  projectCode?: string;
  supplierId?: string;
  supplierName?: string;
  priority: UrgentPriority;
  note: string;
  source: 'manual_unfulfilled' | 'excel_import';
  addedAt: string;
  addedBy: string;
}

export interface VersionSnapshotData {
  suppliers: Supplier[];
  projects: ProjectTeam[];
  orders: PurchaseOrder[];
  orderItems: OrderItem[];
  stockMovements: StockMovement[];
  tailCancellations: TailCancellation[];
}

export interface VersionSnapshot {
  id: string;
  version: number;
  timestamp: string;
  action: string;
  summary: string;
  operatorName: string;
  data: VersionSnapshotData;
}

export interface AdminPasswordConfig {
  salt: string;
  hash: string;
  updatedAt: string;
}

export interface ComputedOrderItem {
  item: OrderItem;
  order?: PurchaseOrder;
  effectiveQty: number;
  totalIn: number;
  totalOut: number;
  currentStock: number;
  unfulfilledQty: number;
  overDeliveryQty: number;
  overdueDays: number;
  status: OrderItemStatus;
  lastInDate: string;
  lastOutDate: string;
  movements: StockMovement[];
  hasAnomaly: boolean;
}

export interface AppDataState {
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
  poArchives: PurchaseOrderArchive[];
  reconciliationArchives: ReconciliationArchive[];
  invoiceArchives: InvoiceArchive[];
  invoiceCatalog: Record<string, InvoiceCatalogEntry>;
  accounts: UserAccount[];
  productMasters: ProductMaster[];
  productSkus: ProductSkuEntry[];
  pendingProductBatches: PendingProductBatch[];
  packingListArchives: PackingListArchive[];
  urgentOrders: UrgentOrderEntry[];
  versionSnapshots: VersionSnapshot[];
  version: number;
  lastUpdatedAt: string;
  adminPassword: AdminPasswordConfig | null;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: '管理员',
  clerk: '文员',
  warehouse: '仓库',
};

export const STATUS_COLORS: Record<OrderItemStatus, string> = {
  全未交: 'bg-rose-50 text-rose-800 border-rose-300',
  有尾数: 'bg-amber-100 text-amber-900 border-amber-400',
  取消尾数: 'bg-violet-100 text-violet-900 border-violet-300',
  已完结在仓: 'bg-blue-100 text-blue-900 border-blue-400',
  已完结出货: 'bg-emerald-100 text-emerald-900 border-emerald-400',
};
