import type {
  AlertRecord,
  AppDataState,
  ComputedOrderItem,
  ImportBatch,
  OperationLog,
  OrderItem,
  PendingImportRecord,
  ProjectTeam,
  PurchaseOrder,
  StockMovement,
  Supplier,
  TailCancellation,
} from '../types';

export const FULL_BACKUP_FORMAT = 'ACA_OMS_FULL_BACKUP_V1';
export const SUPPLIER_PACKAGE_FORMAT = 'ACA_SUPPLIER_PACKAGE_V1';

export interface FullBackupPackage {
  format: typeof FULL_BACKUP_FORMAT;
  exportedAt: string;
  version: number;
  counts: {
    suppliers: number;
    projects: number;
    orders: number;
    orderItems: number;
    stockMovements: number;
    tailCancellations: number;
    alerts: number;
    pendingImports: number;
  };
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
  lastInDate: string;
  lastOutDate: string;
  note: string;
  movements: {
    id: string;
    type: '入仓' | '装柜';
    date: string;
    qty: number;
    note: string;
  }[];
}

export interface SupplierSubSystemPackage {
  format: typeof SUPPLIER_PACKAGE_FORMAT;
  exportedAt: string;
  version: number;
  supplier: {
    id: string;
    name: string;
    contact: string;
    phone: string;
    note: string;
    active: boolean;
  };
  summary: {
    orderCount: number;
    itemCount: number;
    movementCount: number;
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
}

export function buildFullBackupPackage(
  data: AppDataState,
  exportedAt = new Date().toISOString()
): FullBackupPackage {
  return {
    format: FULL_BACKUP_FORMAT,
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
      pendingImports: data.pendingImports.length,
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
  if (obj.format !== FULL_BACKUP_FORMAT) {
    return {
      ok: false,
      error: `无法识别的数据包格式（需要 ${FULL_BACKUP_FORMAT}），请确认上传的是本系统导出的全量备份文件。`,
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

  return {
    ok: true,
    backup: {
      format: FULL_BACKUP_FORMAT,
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
        pendingImports: pendingImports.length,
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

  const orders = data.orders.filter((o) => o.supplierId === supplierId);
  const scopedComputed = computedItems.filter((c) => c.item.supplierId === supplierId);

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
    .map((c) => ({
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
      lastInDate: c.lastInDate,
      lastOutDate: c.lastOutDate,
      note: c.item.note,
      movements: c.movements.map((m) => ({
        id: m.id,
        type: m.type,
        date: m.date,
        qty: m.qty,
        note: m.note,
      })),
    }));

  const movementCount = items.reduce((s, it) => s + it.movements.length, 0);

  return {
    format: SUPPLIER_PACKAGE_FORMAT,
    exportedAt,
    version: data.version || 1,
    supplier: {
      id: supplier.id,
      name: supplier.name,
      contact: supplier.contact,
      phone: supplier.phone,
      note: supplier.note,
      active: supplier.active,
    },
    summary: {
      orderCount: orders.length,
      itemCount: items.length,
      movementCount,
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
  };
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
