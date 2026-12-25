import type {
  PackingListArchive,
  PurchaseOrderArchive,
  ReconciliationArchive,
} from '../types';

export type POArchiveSortField =
  | 'archivedAt'
  | 'orderDate'
  | 'orderNo'
  | 'supplierName'
  | 'projectCode'
  | 'totalQty'
  | 'itemCount';

export type ReconciliationArchiveSortField =
  | 'yearMonth'
  | 'generatedAt'
  | 'supplierFullName'
  | 'totalQty'
  | 'totalAmount';

export type SortDirection = 'asc' | 'desc';

export interface ArchiveFilterQuery {
  supplierId: string; // 'ALL' or supplierId
  projectCode: string; // 'ALL' or projectCode
  month: string; // 'ALL' or 'YYYY-MM'
  search: string;
  source?: 'ALL' | 'system_generated' | 'imported_old';
}

export function filterAndSortPOArchives(
  archives: PurchaseOrderArchive[],
  query: ArchiveFilterQuery,
  sortField: POArchiveSortField = 'orderDate',
  sortDir: SortDirection = 'desc'
): PurchaseOrderArchive[] {
  const q = query.search.trim().toLowerCase();
  const filtered = archives.filter((a) => {
    if (query.supplierId !== 'ALL' && a.supplierId !== query.supplierId) return false;
    if (
      query.projectCode !== 'ALL' &&
      a.projectCode.toUpperCase() !== query.projectCode.toUpperCase()
    ) {
      return false;
    }
    if (query.month !== 'ALL' && a.orderMonth !== query.month) return false;
    if (q) {
      const hay = `${a.orderNo} ${a.supplierName} ${a.projectCode} ${a.fileName} ${a.note || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = sortDir === 'asc' ? 1 : -1;
  return [...filtered].sort((a, b) => {
    let cmp = 0;
    switch (sortField) {
      case 'orderDate':
        cmp = a.orderDate.localeCompare(b.orderDate);
        break;
      case 'archivedAt':
        cmp = a.archivedAt.localeCompare(b.archivedAt);
        break;
      case 'orderNo':
        cmp = a.orderNo.localeCompare(b.orderNo);
        break;
      case 'supplierName':
        cmp = a.supplierName.localeCompare(b.supplierName, 'zh-CN');
        break;
      case 'projectCode':
        cmp = a.projectCode.localeCompare(b.projectCode);
        break;
      case 'totalQty':
        cmp = a.totalQty - b.totalQty;
        break;
      case 'itemCount':
        cmp = a.itemCount - b.itemCount;
        break;
    }
    if (cmp !== 0) return cmp * dir;
    return b.archivedAt.localeCompare(a.archivedAt);
  });
}

export function filterAndSortReconciliationArchives(
  archives: ReconciliationArchive[],
  query: ArchiveFilterQuery,
  sortField: ReconciliationArchiveSortField = 'yearMonth',
  sortDir: SortDirection = 'desc'
): ReconciliationArchive[] {
  const q = query.search.trim().toLowerCase();
  const filtered = archives.filter((a) => {
    if (query.supplierId !== 'ALL' && a.supplierId !== query.supplierId) return false;
    if (
      query.projectCode !== 'ALL' &&
      !a.projectCodes.some((p) => p.toUpperCase() === query.projectCode.toUpperCase())
    ) {
      return false;
    }
    if (query.month !== 'ALL' && a.yearMonth !== query.month) return false;
    if (q) {
      const models = a.items.map((i) => `${i.productName} ${i.modelCode}`).join(' ');
      const hay = `${a.title} ${a.supplierName} ${a.supplierFullName} ${a.fileName} ${a.projectCodes.join(' ')} ${models}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = sortDir === 'asc' ? 1 : -1;
  return [...filtered].sort((a, b) => {
    let cmp = 0;
    switch (sortField) {
      case 'yearMonth':
        cmp = a.yearMonth.localeCompare(b.yearMonth);
        break;
      case 'generatedAt':
        cmp = a.generatedAt.localeCompare(b.generatedAt);
        break;
      case 'supplierFullName':
        cmp = a.supplierFullName.localeCompare(b.supplierFullName, 'zh-CN');
        break;
      case 'totalQty':
        cmp = a.totalQty - b.totalQty;
        break;
      case 'totalAmount':
        cmp = a.totalAmount - b.totalAmount;
        break;
    }
    if (cmp !== 0) return cmp * dir;
    return b.generatedAt.localeCompare(a.generatedAt);
  });
}

export type PackingArchiveSortField =
  | 'loadingDate'
  | 'generatedAt'
  | 'projectCode'
  | 'supplierName'
  | 'totalBoxes'
  | 'totalQty';

export function filterAndSortPackingListArchives(
  archives: PackingListArchive[],
  query: ArchiveFilterQuery,
  sortField: PackingArchiveSortField = 'generatedAt',
  sortDir: SortDirection = 'desc'
): PackingListArchive[] {
  const q = query.search.trim().toLowerCase();
  const filtered = archives.filter((a) => {
    if (query.supplierId !== 'ALL' && a.supplierId !== query.supplierId) return false;
    if (
      query.projectCode !== 'ALL' &&
      a.projectCode.toUpperCase() !== query.projectCode.toUpperCase()
    ) {
      return false;
    }
    if (query.month !== 'ALL' && a.yearMonth !== query.month) return false;
    if (query.source && query.source !== 'ALL') {
      const normalizedSource = a.source === 'imported_old' ? 'imported_old' : 'system_generated';
      if (normalizedSource !== query.source) return false;
    }
    if (q) {
      const models = a.items.map((i) => `${i.modelCode} ${i.productName} ${i.orderNo} ${i.cartonNoLabel}`).join(' ');
      const hay = `${a.title} ${a.projectCode} ${a.supplierName} ${a.supplierFullName} ${a.fileName} ${models}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = sortDir === 'asc' ? 1 : -1;
  return [...filtered].sort((a, b) => {
    let cmp = 0;
    switch (sortField) {
      case 'loadingDate':
        cmp = a.loadingDate.localeCompare(b.loadingDate);
        break;
      case 'generatedAt':
        cmp = a.generatedAt.localeCompare(b.generatedAt);
        break;
      case 'projectCode':
        cmp = a.projectCode.localeCompare(b.projectCode, 'zh-CN');
        break;
      case 'supplierName':
        cmp = a.supplierName.localeCompare(b.supplierName, 'zh-CN');
        break;
      case 'totalBoxes':
        cmp = a.totalBoxes - b.totalBoxes;
        break;
      case 'totalQty':
        cmp = a.totalQty - b.totalQty;
        break;
    }
    if (cmp !== 0) return cmp * dir;
    return b.generatedAt.localeCompare(a.generatedAt);
  });
}
