import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type {
  AlertRecord,
  AlertType,
  AppDataState,
  ComputedOrderItem,
  ImportBatch,
  MovementType,
  OperationLog,
  OrderItem,
  PendingImportPayload,
  PendingImportRecord,
  PendingImportType,
  ProjectTeam,
  PurchaseOrder,
  StockMovement,
  Supplier,
  TailCancellation,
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

const LOCAL_STORAGE_KEY = 'oms_v1_demo_state';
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

  data: AppDataState;
  computedItems: ComputedOrderItem[];
  pendingAlertCount: number;
  pendingImportCount: number;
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
    payload: PendingImportPayload;
  }) => Promise<{ ok: boolean; message: string; pendingId: string }>;
  removePendingImportRow: (pendingId: string, rowId: string) => void;
  rejectPendingImport: (pendingId: string, reason?: string) => Promise<{ ok: boolean; message: string }>;
  approvePendingImport: (pendingId: string) => Promise<{ ok: boolean; message: string }>;

  // Master Data & Orders CRUD
  saveSupplier: (input: {
    id?: string;
    code?: string;
    name: string;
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
  const loading = false;
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  const currentRole: UserRole = 'admin';
  const operatorId = 'local_operator';
  const operatorName = '管理员';

  const showFeedback = useCallback((type: 'success' | 'error' | 'warning', text: string) => {
    setFeedbackBanner({ type, text });
  }, []);

  const clearFeedback = useCallback(() => setFeedbackBanner(null), []);

  const updateAndPersist = useCallback((updater: (prev: AppDataState) => AppDataState) => {
    setData((prev) => {
      const next = updater(prev);
      saveLocalData(next);
      return next;
    });
  }, []);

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
      updateAndPersist((prev) =>
        commitVersionedChange(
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
          }),
          {
            action: '全量数据导入',
            targetType: '系统迁移',
            targetLabel: `备份包 v${backup.version}`,
            oldValue: `${prev.suppliers.length} 供应商 / ${prev.orders.length} 单 / ${prev.stockMovements.length} 流水`,
            newValue: `${backup.counts.suppliers} 供应商 / ${backup.counts.orders} 单 / ${backup.counts.stockMovements} 流水`,
          }
        )
      );
      return {
        ok: true,
        message: `已恢复全部数据：${backup.counts.suppliers} 家供应商、${backup.counts.orders} 张订单、${backup.counts.orderItems} 行型号、${backup.counts.stockMovements} 条流水。`,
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

          resultMessage = `审核通过！已正式导入 ${newItems.length} 条订单明细（新建订单 ${newOrders.length} 张）。`;

          return commitVersionedChange(
            prev,
            () => ({
              orders: [...newOrders, ...prev.orders],
              orderItems: [...newItems, ...prev.orderItems],
              importBatches: [importBatch, ...prev.importBatches],
              pendingImports: prev.pendingImports.filter((p) => p.id !== pendingId),
            }),
            {
              action: '审核通过并导入订单',
              targetType: '导入批次',
              targetLabel: target.fileName,
              oldValue: `待审核 ${rows.length} 行`,
              newValue: `新建 ${newOrders.length} 张订单、${newItems.length} 行型号`,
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
        const updated: Supplier = {
          ...existing,
          code,
          name,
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
              oldValue: `${existing.code ? `[${existing.code}] ` : ''}${existing.name}（${existing.active ? '启用' : '停用'}）`,
              newValue: `${updated.code ? `[${updated.code}] ` : ''}${updated.name}（${updated.active ? '启用' : '停用'}）`,
            }
          )
        );
        return { ok: true, message: `已更新供应商“${name}”。`, supplier: updated };
      }

      const newSupplier: Supplier = {
        workspaceId: 'main',
        id: makeSafeId('sup'),
        code,
        name,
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

  const value: DataContextValue = {
    loading,
    currentRole,
    operatorName,
    data,
    computedItems,
    pendingAlertCount,
    pendingImportCount,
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
