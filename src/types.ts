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
  payload: PendingImportPayload;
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
