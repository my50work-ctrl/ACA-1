import type {
  AlertType,
  ComputedOrderItem,
  MovementType,
  OrderItem,
  OrderItemStatus,
  PurchaseOrder,
  StockMovement,
} from '../types';

export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function getTodayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidDateStr(value: string): boolean {
  if (!DATE_REGEX.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function addDaysToDate(dateStr: string, days: number): string {
  if (!isValidDateStr(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const ry = dt.getUTCFullYear();
  const rm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

export function calculateOverdueDays(
  plannedDeliveryDate: string,
  unfulfilledQty: number,
  todayStr: string = getTodayDateStr()
): number {
  if (unfulfilledQty <= 0) return 0;
  if (!isValidDateStr(plannedDeliveryDate) || !isValidDateStr(todayStr)) return 0;
  const [py, pm, pd] = plannedDeliveryDate.split('-').map(Number);
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const pMs = Date.UTC(py, pm - 1, pd);
  const tMs = Date.UTC(ty, tm - 1, td);
  const diff = Math.floor((tMs - pMs) / (1000 * 60 * 60 * 24));
  return diff > 0 ? diff : 0;
}

export function deriveItemStatus(params: {
  orderQty: number;
  cancelledQty: number;
  totalIn: number;
  totalOut: number;
}): OrderItemStatus {
  const effectiveQty = Math.max(0, params.orderQty - params.cancelledQty);
  const unfulfilledQty = Math.max(0, effectiveQty - params.totalIn);
  const currentStock = params.totalIn - params.totalOut;

  if (unfulfilledQty > 0) {
    return params.totalIn === 0 ? '全未交' : '有尾数';
  }
  // unfulfilledQty === 0
  if (params.cancelledQty > 0) {
    return '取消尾数';
  }
  if (currentStock > 0) {
    return '已完结在仓';
  }
  if (currentStock === 0 && params.totalOut > 0) {
    return '已完结出货';
  }
  return '已完结在仓';
}

export function computeOrderItem(
  item: OrderItem,
  order: PurchaseOrder | undefined,
  allMovements: StockMovement[],
  todayStr: string = getTodayDateStr()
): ComputedOrderItem {
  const movements = allMovements
    .filter((m) => m.orderItemId === item.id)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));

  let totalIn = 0;
  let totalOut = 0;
  let lastInDate = '';
  let lastOutDate = '';
  let hasAnomaly = false;

  for (const m of movements) {
    if (m.type === '入仓') {
      totalIn += Number(m.qty) || 0;
      if (!lastInDate || m.date >= lastInDate) lastInDate = m.date;
    } else if (m.type === '装柜') {
      totalOut += Number(m.qty) || 0;
      if (!lastOutDate || m.date >= lastOutDate) lastOutDate = m.date;
    }
    if (m.isAnomaly) hasAnomaly = true;
  }

  const effectiveQty = Math.max(0, item.orderQty - item.cancelledQty);
  const currentStock = totalIn - totalOut;
  const unfulfilledQty = Math.max(0, effectiveQty - totalIn);
  const overDeliveryQty = Math.max(0, totalIn - effectiveQty);
  if (overDeliveryQty > 0) hasAnomaly = true;

  const status = deriveItemStatus({
    orderQty: item.orderQty,
    cancelledQty: item.cancelledQty,
    totalIn,
    totalOut,
  });

  const overdueDays =
    status === '取消尾数'
      ? 0
      : calculateOverdueDays(order?.plannedDeliveryDate || '', unfulfilledQty, todayStr);

  return {
    item,
    order,
    effectiveQty,
    totalIn,
    totalOut,
    currentStock,
    unfulfilledQty,
    overDeliveryQty,
    overdueDays,
    status,
    lastInDate,
    lastOutDate,
    movements,
    hasAnomaly,
  };
}

export function computeAllOrderItems(
  orders: PurchaseOrder[],
  orderItems: OrderItem[],
  movements: StockMovement[],
  todayStr: string = getTodayDateStr()
): ComputedOrderItem[] {
  const orderMap = new Map<string, PurchaseOrder>();
  for (const o of orders) orderMap.set(o.id, o);
  return orderItems.map((item) => computeOrderItem(item, orderMap.get(item.orderId), movements, todayStr));
}

export interface ParsedFileNameResult {
  orderNo: string;
  supplierName: string;
  projectCode: string;
  recognized: boolean;
}

const KNOWN_PROJECTS = ['AQ', 'TSI', 'MAC', 'MHW', 'NOR', 'NZ'];

export function parseOrderFileName(fileName: string): ParsedFileNameResult {
  const withoutExt = fileName.replace(/\.(xlsx|xls|csv)$/i, '').trim();
  // Match patterns like "AQ-PO20261020A -创想", "TSI-PO20260709-宏达", "AQ-PO20261020A_创想"
  const match = withoutExt.match(/^([A-Za-z0-9]+-[A-Za-z0-9]+)\s*[-_\s]+\s*(.+)$/);
  if (match) {
    const orderNo = match[1].trim().toUpperCase();
    const supplierName = match[2].trim();
    const prefix = orderNo.split('-')[0].toUpperCase();
    const projectCode = KNOWN_PROJECTS.includes(prefix) ? prefix : prefix;
    return {
      orderNo,
      supplierName,
      projectCode,
      recognized: Boolean(orderNo && supplierName),
    };
  }
  return {
    orderNo: '',
    supplierName: '',
    projectCode: '',
    recognized: false,
  };
}

export interface MovementCheckIssue {
  level: 'block' | 'confirm' | 'admin_override';
  alertType: AlertType;
  message: string;
  overQty?: number;
}

export function validateMovementInput(params: {
  computed: ComputedOrderItem;
  type: MovementType;
  date: string;
  qty: number;
  existingMovements: StockMovement[];
  editingMovementId?: string;
  todayStr?: string;
}): MovementCheckIssue[] {
  const issues: MovementCheckIssue[] = [];
  const { computed, type, date, qty, existingMovements, editingMovementId } = params;
  const todayStr = params.todayStr || getTodayDateStr();

  if (!isValidDateStr(date)) {
    issues.push({
      level: 'block',
      alertType: '日期异常',
      message: '日期格式不对，请填 2026-10-20 这种格式。',
    });
    return issues;
  }

  // Prevent dates more than 2 years in the future
  const maxFuture = addDaysToDate(todayStr, 730);
  if (date > maxFuture) {
    issues.push({
      level: 'block',
      alertType: '日期异常',
      message: `日期 ${date} 离现在太远了，请检查是不是填错了年份。`,
    });
  }

  if (!Number.isFinite(qty) || qty <= 0) {
    issues.push({
      level: 'block',
      alertType: '负库存',
      message: '数量必须大于 0，请重新填写。',
    });
    return issues;
  }

  // Recalculate base totals excluding the editing movement (if modifying)
  const otherMovements = existingMovements.filter(
    (m) => m.orderItemId === computed.item.id && m.id !== editingMovementId
  );
  const baseIn = otherMovements.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
  const baseOut = otherMovements.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
  const baseStock = baseIn - baseOut;
  const effectiveQty = Math.max(0, computed.item.orderQty - computed.item.cancelledQty);
  const baseUnfulfilled = Math.max(0, effectiveQty - baseIn);
  const baseStatus = deriveItemStatus({
    orderQty: computed.item.orderQty,
    cancelledQty: computed.item.cancelledQty,
    totalIn: baseIn,
    totalOut: baseOut,
  });

  // Duplicate check
  const isDuplicate = otherMovements.some(
    (m) => m.type === type && m.date === date && Number(m.qty) === Number(qty)
  );
  if (isDuplicate) {
    issues.push({
      level: 'confirm',
      alertType: '重复流水',
      message: '这条记录可能已经录过了（同订单、同型号、同类型、同日期、同数量），是否继续？',
    });
  }

  if (type === '入仓') {
    const newTotalIn = baseIn + qty;
    if (newTotalIn < baseOut) {
      issues.push({
        level: 'block',
        alertType: '负库存',
        message: `改完后累计入仓只有 ${newTotalIn} 个，小于已装柜 ${baseOut} 个，库存会变成负数，请先改装柜。`,
      });
    } else if (
      baseUnfulfilled === 0 &&
      (baseStatus === '已完结出货' || baseStatus === '已完结在仓' || baseStatus === '取消尾数')
    ) {
      issues.push({
        level: 'admin_override',
        alertType: '完结后收货',
        message: '这个订单已经完结，不能再收货，请核对订单号和型号。',
        overQty: qty,
      });
    } else if (qty > baseUnfulfilled) {
      const overQty = qty - baseUnfulfilled;
      issues.push({
        level: 'confirm',
        alertType: '超送',
        message: `超送 ${overQty} 个，订单有效只要 ${effectiveQty} 个，已入 ${baseIn} 个，请让供应商退货或核对订单。`,
        overQty,
      });
    }
  } else {
    // 装柜
    if (qty > baseStock) {
      issues.push({
        level: 'block',
        alertType: '装柜超库存',
        message: `库存只有 ${baseStock} 个，不能装 ${qty} 个，请核对。`,
      });
    }
  }

  return issues;
}

export function validateMovementDeletion(params: {
  movement: StockMovement;
  allMovements: StockMovement[];
}): { allowed: boolean; message?: string } {
  if (params.movement.type === '装柜') {
    return { allowed: true };
  }
  const remaining = params.allMovements.filter(
    (m) => m.orderItemId === params.movement.orderItemId && m.id !== params.movement.id
  );
  const totalIn = remaining.filter((m) => m.type === '入仓').reduce((s, m) => s + m.qty, 0);
  const totalOut = remaining.filter((m) => m.type === '装柜').reduce((s, m) => s + m.qty, 0);
  if (totalOut > totalIn) {
    return {
      allowed: false,
      message: `删除这条入仓后，累计入仓只剩 ${totalIn} 个，但已装柜 ${totalOut} 个，库存会变成负数。请先修改或删除装柜记录。`,
    };
  }
  return { allowed: true };
}

export function validateCancelTailInput(params: {
  unfulfilledQty: number;
  cancelQty: number;
}): { allowed: boolean; message?: string } {
  if (!Number.isFinite(params.cancelQty) || params.cancelQty <= 0) {
    return {
      allowed: false,
      message: '取消数量必须大于 0。',
    };
  }
  if (params.cancelQty > params.unfulfilledQty) {
    return {
      allowed: false,
      message: `最多只能取消 ${params.unfulfilledQty} 个，不能取消 ${params.cancelQty} 个。`,
    };
  }
  return { allowed: true };
}

export function formatMovementFeedback(params: {
  type: MovementType;
  qty: number;
  newTotalIn: number;
  newUnfulfilled: number;
  newStock: number;
}): string {
  if (params.type === '入仓') {
    return `已入仓 ${params.qty} 个，累计入仓 ${params.newTotalIn} 个，未交 ${params.newUnfulfilled} 个，当前库存 ${params.newStock} 个。`;
  }
  return `已装柜 ${params.qty} 个，当前库存 ${params.newStock} 个，未交 ${params.newUnfulfilled} 个。`;
}
