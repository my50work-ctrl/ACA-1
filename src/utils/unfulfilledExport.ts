import type { ComputedOrderItem } from '../types';
import { formatShortMonthDay } from './reconciliationMatrix';

export interface UnfulfilledModelGroup {
  key: string;
  modelCode: string;
  supplierName: string;
  orderCount: number;
  orderQtyTotal: number;
  totalInTotal: number;
  cancelledQtyTotal: number;
  unfulfilledTotal: number;
  maxOverdueDays: number;
  earliestDeliveryDate: string;
  allocationText: string;
  orders: ComputedOrderItem[];
}

export interface UnfulfilledExportSheets {
  summaryRows: (string | number)[][];
  detailRows: (string | number)[][];
  modelCount: number;
  orderLineCount: number;
  grandUnfulfilled: number;
}

/**
 * Groups unfulfilled order items by model (+ supplier) so factories see
 * total owed quantity per model first, then FIFO order allocation.
 */
export function groupUnfulfilledByModel(items: ComputedOrderItem[]): UnfulfilledModelGroup[] {
  const validItems = items.filter((c) => c.unfulfilledQty > 0 && c.status !== '取消尾数');
  const map = new Map<string, UnfulfilledModelGroup>();

  for (const c of validItems) {
    const key = `${c.item.modelCode.trim().toUpperCase()}__${c.item.supplierName.trim()}`;
    let g = map.get(key);
    if (!g) {
      g = {
        key,
        modelCode: c.item.modelCode.trim(),
        supplierName: c.item.supplierName.trim(),
        orderCount: 0,
        orderQtyTotal: 0,
        totalInTotal: 0,
        cancelledQtyTotal: 0,
        unfulfilledTotal: 0,
        maxOverdueDays: 0,
        earliestDeliveryDate: '',
        allocationText: '',
        orders: [],
      };
      map.set(key, g);
    }
    g.orders.push(c);
  }

  const groups = Array.from(map.values()).map((g) => {
    // Sort orders inside each model by earliest planned delivery date (FIFO), then overdue desc, then orderNo
    g.orders.sort((a, b) => {
      const da = a.order?.plannedDeliveryDate || '9999-12-31';
      const db = b.order?.plannedDeliveryDate || '9999-12-31';
      if (da !== db) return da.localeCompare(db);
      if (b.overdueDays !== a.overdueDays) return b.overdueDays - a.overdueDays;
      return a.item.orderNo.localeCompare(b.item.orderNo);
    });

    g.orderCount = g.orders.length;
    g.orderQtyTotal = g.orders.reduce((s, c) => s + c.item.orderQty, 0);
    g.totalInTotal = g.orders.reduce((s, c) => s + c.totalIn, 0);
    g.cancelledQtyTotal = g.orders.reduce((s, c) => s + c.item.cancelledQty, 0);
    g.unfulfilledTotal = g.orders.reduce((s, c) => s + c.unfulfilledQty, 0);
    g.maxOverdueDays = g.orders.reduce((m, c) => Math.max(m, c.overdueDays), 0);
    g.earliestDeliveryDate = g.orders[0]?.order?.plannedDeliveryDate || '';

    g.allocationText = g.orders
      .map((c, idx) => {
        const delivery = c.order?.plannedDeliveryDate
          ? `交期${formatShortMonthDay(c.order.plannedDeliveryDate)}`
          : '无交期';
        const overdue = c.overdueDays > 0 ? `，逾期${c.overdueDays}天` : '';
        return `${idx + 1}. ${c.item.orderNo}：欠${c.unfulfilledQty}（${delivery}${overdue}）`;
      })
      .join('\n');

    return g;
  });

  // Sort models: highest unfulfilled / most overdue first for factory urgency
  return groups.sort(
    (a, b) =>
      b.maxOverdueDays - a.maxOverdueDays ||
      b.unfulfilledTotal - a.unfulfilledTotal ||
      a.modelCode.localeCompare(b.modelCode)
  );
}

/**
 * Builds clean 2D array sheets for the factory-facing unfulfilled Excel workbook:
 * Sheet 1: 按型号汇总欠货 (total owed per model + readable FIFO allocation)
 * Sheet 2: 按型号拆订单明细 (grouped by model with subtotal rows and priority order)
 */
export function buildUnfulfilledExportSheets(params: {
  items: ComputedOrderItem[];
  supplierLabel: string;
  exportDate: string;
}): UnfulfilledExportSheets {
  const groups = groupUnfulfilledByModel(params.items);
  const grandOrderQty = groups.reduce((s, g) => s + g.orderQtyTotal, 0);
  const grandIn = groups.reduce((s, g) => s + g.totalInTotal, 0);
  const grandCancelled = groups.reduce((s, g) => s + g.cancelledQtyTotal, 0);
  const grandUnfulfilled = groups.reduce((s, g) => s + g.unfulfilledTotal, 0);
  const totalLines = groups.reduce((s, g) => s + g.orderCount, 0);

  // Sheet 1: 按型号汇总欠货
  const summaryRows: (string | number)[][] = [
    [`未交欠货汇总表（按型号合并）`],
    [`供应商：${params.supplierLabel}    导出日期：${params.exportDate}    涉及型号：${groups.length} 个    未交订单行：${totalLines} 条    合计欠货：${grandUnfulfilled} 件`],
    [`说明：请按下方“合计欠货数”安排生产，同一型号按“先交期先分配”顺序分配给对应订单（详细单行拆解见第 2 个工作表“按型号拆订单明细”）。`],
    [
      '序号',
      '型号',
      '供应商',
      '涉及订单数',
      '订单总数',
      '已入仓总数',
      '取消尾数',
      '合计欠货数',
      '最长逾期',
      '最早交期',
      '分配给哪些订单（按交期优先）',
    ],
  ];

  groups.forEach((g, idx) => {
    summaryRows.push([
      idx + 1,
      g.modelCode,
      g.supplierName,
      g.orderCount,
      g.orderQtyTotal,
      g.totalInTotal,
      g.cancelledQtyTotal,
      g.unfulfilledTotal,
      g.maxOverdueDays > 0 ? `逾期 ${g.maxOverdueDays} 天` : '正常',
      g.earliestDeliveryDate || '—',
      g.allocationText,
    ]);
  });

  summaryRows.push([
    '',
    `总计（${groups.length} 个型号）`,
    '',
    totalLines,
    grandOrderQty,
    grandIn,
    grandCancelled,
    grandUnfulfilled,
    '',
    '',
    '',
  ]);

  // Sheet 2: 按型号拆订单明细（按型号分组 + 小计）
  const detailRows: (string | number)[][] = [
    [`未交欠货明细表（按型号拆订单分配）`],
    [`供应商：${params.supplierLabel}    导出日期：${params.exportDate}    排序规则：按型号归组，组内按计划交货日期从早到晚优先分配`],
    [
      '型号',
      '型号合计欠货',
      '分配顺序',
      '采购单号',
      '供应商',
      '项目',
      '计划交货日期',
      '订单数量',
      '已入仓',
      '取消尾数',
      '本单欠货',
      '逾期状态',
      '产品状态',
      '备注',
    ],
  ];

  for (const g of groups) {
    g.orders.forEach((c, idx) => {
      detailRows.push([
        idx === 0 ? g.modelCode : '',
        idx === 0 ? g.unfulfilledTotal : '',
        `第 ${idx + 1} 批`,
        c.item.orderNo,
        c.item.supplierName,
        c.item.projectCode || '',
        c.order?.plannedDeliveryDate || '—',
        c.item.orderQty,
        c.totalIn,
        c.item.cancelledQty,
        c.unfulfilledQty,
        c.overdueDays > 0 ? `逾期 ${c.overdueDays} 天` : '正常',
        c.status,
        c.item.note || '',
      ]);
    });

    // Clear subtotal row per model when it has 2+ orders so factory never loses track
    if (g.orderCount > 1) {
      detailRows.push([
        `【小计】${g.modelCode}`,
        g.unfulfilledTotal,
        `共 ${g.orderCount} 单`,
        '',
        '',
        '',
        '',
        g.orderQtyTotal,
        g.totalInTotal,
        g.cancelledQtyTotal,
        g.unfulfilledTotal,
        g.maxOverdueDays > 0 ? `最长逾期 ${g.maxOverdueDays} 天` : '正常',
        '',
        '',
      ]);
    }
  }

  detailRows.push([
    `【全部总计】${groups.length} 个型号`,
    grandUnfulfilled,
    `共 ${totalLines} 单`,
    '',
    '',
    '',
    '',
    grandOrderQty,
    grandIn,
    grandCancelled,
    grandUnfulfilled,
    '',
    '',
    '',
  ]);

  return {
    summaryRows,
    detailRows,
    modelCount: groups.length,
    orderLineCount: totalLines,
    grandUnfulfilled,
  };
}
