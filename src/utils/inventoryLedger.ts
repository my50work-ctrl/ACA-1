import type { ComputedOrderItem, StockMovement } from '../types';

export interface LedgerInboundSlot {
  date: string;
  dateDisplay: string;
  dateShort: string;
  boxCount: string;
  qty: number;
  note: string;
  createdByName: string;
  isAnomaly: boolean;
}

export interface LedgerOutboundSlot {
  date: string;
  dateDisplay: string;
  dateShort: string;
  qty: number;
  isSample: boolean;
  note: string;
  createdByName: string;
  isAnomaly: boolean;
}

export interface InventoryLedgerRow {
  itemId: string;
  modelCode: string;
  projectCode: string;
  packCapacity: string;
  packCapacityNum: number | null;
  totalInboundQty: number;
  totalOutboundQty: number;
  orderNo: string;
  supplierName: string;
  inbounds: LedgerInboundSlot[];
  outbounds: LedgerOutboundSlot[];
  balanceBoxes: string;
  balanceBoxesNum: number | null;
  balanceQty: number;
  unfulfilledQty: number;
  overDeliveryQty: number;
  hasAnomaly: boolean;
  status: ComputedOrderItem['status'];
}

export interface InventoryLedgerTable {
  rows: InventoryLedgerRow[];
  inboundSlots: number;
  outboundSlots: number;
  totals: {
    totalInboundQty: number;
    inboundSlotQtys: number[];
    inboundSlotBoxes: number[];
    outboundSlotQtys: number[];
    balanceBoxes: number;
    hasAnyBalanceBoxes: boolean;
    balanceQty: number;
  };
}

/** Format YYYY-MM-DD as YYYY/M/D to match the warehouse Excel layout. */
export function formatSlashDate(dateStr: string): string {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return dateStr || '';
  return `${m[1]}/${Number(m[2])}/${Number(m[3])}`;
}

/** Format YYYY-MM-DD as compact M/D (or YY/M/D when multiple years exist) so the table fits on one screen. */
export function formatCompactSlashDate(dateStr: string, includeYear: boolean): string {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return dateStr || '';
  if (includeYear) return `${m[1].slice(2)}/${Number(m[2])}/${Number(m[3])}`;
  return `${Number(m[2])}/${Number(m[3])}`;
}

export function formatBoxNumber(val: number): string {
  if (!Number.isFinite(val)) return '';
  if (Math.abs(val - Math.round(val)) < 0.001) return String(Math.round(val));
  return String(Math.round(val * 10) / 10);
}

export function extractPackCapacity(movements: StockMovement[]): {
  text: string;
  num: number | null;
} {
  for (let i = movements.length - 1; i >= 0; i -= 1) {
    const note = movements[i]?.note || '';
    const match = note.match(/箱容\s*[:：]?\s*(\d+(?:\.\d+)?)/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > 0) {
        return { text: match[1], num: n };
      }
    }
  }
  return { text: '', num: null };
}

export function extractOuterBoxCount(
  mv: StockMovement,
  packCapacityNum: number | null
): string {
  const note = mv.note || '';
  const match = note.match(/外箱\s*[:：]?\s*(\d+(?:\.\d+)?)\s*箱?/);
  if (match) return match[1];
  if (packCapacityNum && packCapacityNum > 0 && mv.qty > 0) {
    return formatBoxNumber(mv.qty / packCapacityNum);
  }
  return '';
}

export function isSampleShipment(mv: StockMovement): boolean {
  if (mv.type !== '装柜') return false;
  const note = mv.note || '';
  return note.includes('抽样装柜') || note.includes('抽样');
}

function compareMovements(a: StockMovement, b: StockMovement): number {
  const dateDiff = a.date.localeCompare(b.date);
  if (dateDiff !== 0) return dateDiff;
  return String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
}

/**
 * Builds the warehouse inventory ledger table.
 * Note: Any "抽样装柜" movement is merged chronologically into the regular "装柜数量"
 * columns (tagged with `isSample: true`) so there is no separate sample column group
 * while keeping total outbound and remaining balance 100% accurate.
 */
export function buildInventoryLedgerTable(
  items: ComputedOrderItem[],
  options?: { minInboundSlots?: number; minOutboundSlots?: number }
): InventoryLedgerTable {
  const minIn = options?.minInboundSlots ?? 2;
  const minOut = options?.minOutboundSlots ?? 2;

  const yearSet = new Set<string>();
  for (const c of items) {
    for (const mv of c.movements) {
      const ym = mv.date?.slice(0, 4);
      if (ym && /^\d{4}$/.test(ym)) yearSet.add(ym);
    }
  }
  const showShortYear = yearSet.size > 1;

  let maxIn = 0;
  let maxOut = 0;

  const rows: InventoryLedgerRow[] = items.map((c) => {
    const sorted = [...c.movements].sort(compareMovements);
    const pack = extractPackCapacity(sorted);

    const inbounds: LedgerInboundSlot[] = [];
    const outbounds: LedgerOutboundSlot[] = [];
    const inByDate = new Map<string, LedgerInboundSlot>();
    const outByKey = new Map<string, LedgerOutboundSlot>();

    for (const mv of sorted) {
      if (mv.type === '入仓') {
        const boxStr = extractOuterBoxCount(mv, pack.num);
        const existing = inByDate.get(mv.date);
        if (existing) {
          existing.qty += mv.qty;
          const prevBox = existing.boxCount ? Number(existing.boxCount) : NaN;
          const nextBox = boxStr ? Number(boxStr) : NaN;
          if (Number.isFinite(prevBox) && Number.isFinite(nextBox)) {
            existing.boxCount = formatBoxNumber(prevBox + nextBox);
          } else if (pack.num && pack.num > 0) {
            existing.boxCount = formatBoxNumber(existing.qty / pack.num);
          } else if (!existing.boxCount && boxStr) {
            existing.boxCount = boxStr;
          }
          if (mv.note && !existing.note.includes(mv.note)) {
            existing.note = existing.note ? `${existing.note}；${mv.note}` : mv.note;
          }
          existing.isAnomaly = existing.isAnomaly || Boolean(mv.isAnomaly);
        } else {
          const slot: LedgerInboundSlot = {
            date: mv.date,
            dateDisplay: formatSlashDate(mv.date),
            dateShort: formatCompactSlashDate(mv.date, showShortYear),
            boxCount: boxStr,
            qty: mv.qty,
            note: mv.note || '',
            createdByName: mv.createdByName || '',
            isAnomaly: Boolean(mv.isAnomaly),
          };
          inByDate.set(mv.date, slot);
          inbounds.push(slot);
        }
      } else {
        const sampleFlag = isSampleShipment(mv);
        const outKey = `${mv.date}::${sampleFlag ? 'sample' : 'normal'}`;
        const existing = outByKey.get(outKey);
        if (existing) {
          existing.qty += mv.qty;
          if (mv.note && !existing.note.includes(mv.note)) {
            existing.note = existing.note ? `${existing.note}；${mv.note}` : mv.note;
          }
          existing.isAnomaly = existing.isAnomaly || Boolean(mv.isAnomaly);
        } else {
          const slot: LedgerOutboundSlot = {
            date: mv.date,
            dateDisplay: formatSlashDate(mv.date),
            dateShort: formatCompactSlashDate(mv.date, showShortYear),
            qty: mv.qty,
            isSample: sampleFlag,
            note: mv.note || '',
            createdByName: mv.createdByName || '',
            isAnomaly: Boolean(mv.isAnomaly),
          };
          outByKey.set(outKey, slot);
          outbounds.push(slot);
        }
      }
    }

    if (inbounds.length > maxIn) maxIn = inbounds.length;
    if (outbounds.length > maxOut) maxOut = outbounds.length;

    let balanceBoxes = '';
    let balanceBoxesNum: number | null = null;
    if (c.currentStock > 0 && pack.num && pack.num > 0) {
      balanceBoxesNum = Math.round((c.currentStock / pack.num) * 10) / 10;
      balanceBoxes = formatBoxNumber(balanceBoxesNum);
    }

    return {
      itemId: c.item.id,
      modelCode: c.item.modelCode,
      projectCode: c.item.projectCode || '',
      packCapacity: pack.text,
      packCapacityNum: pack.num,
      totalInboundQty: c.totalIn,
      totalOutboundQty: c.totalOut,
      orderNo: c.item.orderNo,
      supplierName: c.item.supplierName,
      inbounds,
      outbounds,
      balanceBoxes,
      balanceBoxesNum,
      balanceQty: c.currentStock,
      unfulfilledQty: c.unfulfilledQty,
      overDeliveryQty: c.overDeliveryQty,
      hasAnomaly: sorted.some((m) => m.isAnomaly) || c.overDeliveryQty > 0,
      status: c.status,
    };
  });

  const inboundSlots = Math.max(minIn, maxIn);
  const outboundSlots = Math.max(minOut, maxOut);

  const inboundSlotQtys = Array<number>(inboundSlots).fill(0);
  const inboundSlotBoxes = Array<number>(inboundSlots).fill(0);
  const outboundSlotQtys = Array<number>(outboundSlots).fill(0);

  let totalInboundQty = 0;
  let balanceBoxes = 0;
  let hasAnyBalanceBoxes = false;
  let balanceQty = 0;

  for (const row of rows) {
    totalInboundQty += row.totalInboundQty;
    balanceQty += row.balanceQty;
    if (row.balanceBoxesNum !== null) {
      balanceBoxes += row.balanceBoxesNum;
      hasAnyBalanceBoxes = true;
    }
    row.inbounds.forEach((slot, idx) => {
      inboundSlotQtys[idx] += slot.qty;
      const b = Number(slot.boxCount);
      if (slot.boxCount && Number.isFinite(b)) inboundSlotBoxes[idx] += b;
    });
    row.outbounds.forEach((slot, idx) => {
      outboundSlotQtys[idx] += slot.qty;
    });
  }

  return {
    rows,
    inboundSlots,
    outboundSlots,
    totals: {
      totalInboundQty,
      inboundSlotQtys,
      inboundSlotBoxes,
      outboundSlotQtys,
      balanceBoxes: Math.round(balanceBoxes * 10) / 10,
      hasAnyBalanceBoxes,
      balanceQty,
    },
  };
}

export interface ExcelMergeRange {
  s: { r: number; c: number };
  e: { r: number; c: number };
}

/**
 * Builds an array-of-arrays + merge metadata matching the simplified ledger table:
 * Row 1: 产品型号 | 供应商 | 项目 | 箱容 | 入库数量 | 对应PO单号 | 入库数量 (×2N) | 装柜数量 (×2M) | 结余数量 (×2)
 * Row 2:                                                       日期|数量...     | 日期|数量...     | 箱数|货物数量
 */
export function buildInventoryLedgerExportMatrix(table: InventoryLedgerTable): {
  aoa: (string | number)[][];
  merges: ExcelMergeRange[];
  colWidths: number[];
} {
  const { inboundSlots, outboundSlots, rows, totals } = table;
  const headerTop: (string | number)[] = ['产品型号', '供应商', '项目', '箱容', '入库数量', '对应PO单号'];
  const headerSub: (string | number)[] = ['', '', '', '', '', ''];
  const colWidths: number[] = [18, 12, 8, 8, 11, 20];

  const merges: ExcelMergeRange[] = [
    { s: { r: 0, c: 0 }, e: { r: 1, c: 0 } },
    { s: { r: 0, c: 1 }, e: { r: 1, c: 1 } },
    { s: { r: 0, c: 2 }, e: { r: 1, c: 2 } },
    { s: { r: 0, c: 3 }, e: { r: 1, c: 3 } },
    { s: { r: 0, c: 4 }, e: { r: 1, c: 4 } },
    { s: { r: 0, c: 5 }, e: { r: 1, c: 5 } },
  ];

  let col = 6;
  merges.push({ s: { r: 0, c: col }, e: { r: 0, c: col + inboundSlots * 2 - 1 } });
  for (let i = 0; i < inboundSlots; i += 1) {
    headerTop.push(i === 0 ? '入库数量' : '', '');
    headerSub.push('日期', '数量');
    colWidths.push(12, 9);
  }
  col += inboundSlots * 2;

  merges.push({ s: { r: 0, c: col }, e: { r: 0, c: col + outboundSlots * 2 - 1 } });
  for (let i = 0; i < outboundSlots; i += 1) {
    headerTop.push(i === 0 ? '装柜数量' : '', '');
    headerSub.push('日期', '数量');
    colWidths.push(12, 9);
  }
  col += outboundSlots * 2;

  merges.push({ s: { r: 0, c: col }, e: { r: 0, c: col + 1 } });
  headerTop.push('结余数量', '');
  headerSub.push('箱数', '货物数量');
  colWidths.push(9, 11);

  const aoa: (string | number)[][] = [headerTop, headerSub];

  for (const row of rows) {
    const r: (string | number)[] = [
      row.modelCode,
      row.supplierName,
      row.projectCode,
      row.packCapacity ? Number(row.packCapacity) || row.packCapacity : '',
      row.totalInboundQty,
      row.orderNo,
    ];
    for (let i = 0; i < inboundSlots; i += 1) {
      const slot = row.inbounds[i];
      if (slot) r.push(slot.dateDisplay, slot.qty);
      else r.push('', '');
    }
    for (let i = 0; i < outboundSlots; i += 1) {
      const slot = row.outbounds[i];
      if (slot) r.push(slot.dateDisplay, slot.qty);
      else r.push('', '');
    }
    r.push(
      row.balanceBoxesNum !== null ? row.balanceBoxesNum : '',
      row.balanceQty
    );
    aoa.push(r);
  }

  const totalRow: (string | number)[] = ['合计', '', '', '', totals.totalInboundQty, `共 ${rows.length} 行`];
  for (let i = 0; i < inboundSlots; i += 1) {
    totalRow.push('', totals.inboundSlotQtys[i] || '');
  }
  for (let i = 0; i < outboundSlots; i += 1) {
    totalRow.push('', totals.outboundSlotQtys[i] || '');
  }
  totalRow.push(totals.hasAnyBalanceBoxes ? totals.balanceBoxes : '', totals.balanceQty);
  aoa.push(totalRow);

  return { aoa, merges, colWidths };
}
