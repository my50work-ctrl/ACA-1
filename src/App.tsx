import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  BarChart3,
  Boxes,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  FileCheck2,
  FileSpreadsheet,
  Flame,
  FolderArchive,
  LogIn,
  Menu,
  Package,
  PackageCheck,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Truck,
  UserCheck,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DataProvider, useData } from './context/DataContext';
import { UnfulfilledReport } from './components/UnfulfilledReport';
import { UrgentOrdersReport } from './components/UrgentOrdersReport';
import { PendingImportsView } from './components/PendingImportsView';
import { AllOrdersReport } from './components/AllOrdersReport';
import { InventoryReport } from './components/InventoryReport';
import { ProductCatalogView } from './components/ProductCatalogView';
import { PurchaseOrderArchiveView } from './components/PurchaseOrderArchiveView';
import { PackingListArchiveView } from './components/PackingListArchiveView';
import { MonthlyReconciliationView } from './components/MonthlyReconciliationView';
import { ReconciliationArchiveView } from './components/ReconciliationArchiveView';
import { InvoiceArchiveView } from './components/InvoiceArchiveView';
import { AdminAndAlertsView, type AdminSubTab } from './components/AdminAndAlertsView';
import { AccountLoginModal } from './components/AccountLoginModal';
import { SupplierCombobox } from './components/SupplierCombobox';
import { OrderFormModal } from './components/OrderFormModal';
import { CancelTailModal } from './components/CancelTailModal';
import { ImportOrdersModal } from './components/ImportOrdersModal';
import { ImportMovementsModal } from './components/ImportMovementsModal';
import {
  getMonthlySupplierInboundSummary,
  getPreviousYearMonth,
  isFirstDayOfMonth,
} from './utils/reconciliationBilling';
import type { ComputedOrderItem, PermissionModuleKey } from './types';

type TopTab =
  | 'reports'
  | 'products'
  | 'reconcile'
  | 'poArchive'
  | 'packingArchive'
  | 'reconcileArchive'
  | 'invoices'
  | 'admin';
type ReportSubTab = 'pending' | 'unfulfilled' | 'urgent' | 'orders' | 'inventory';

const LOGO_URL = '/assets/aistudio/image_9b55f2df.png';

const Workspace: React.FC = () => {
  const {
    loading,
    activeAccount,
    can,
    data,
    computedItems,
    pendingAlertCount,
    pendingImportCount,
    pendingProductCount,
    feedbackBanner,
    clearFeedback,
  } = useData();

  const [activeTopTab, setActiveTopTab] = useState<TopTab>('reports');
  const [adminSubTab, setAdminSubTab] = useState<AdminSubTab>('master');
  const [activeReportTab, setActiveReportTab] = useState<ReportSubTab>('unfulfilled');
  const [reportsMenuOpen, setReportsMenuOpen] = useState(true);
  const [productsMenuOpen, setProductsMenuOpen] = useState(true);
  const [archivesMenuOpen, setArchivesMenuOpen] = useState(true);
  const [adminMenuOpen, setAdminMenuOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  const [supplierFilter, setSupplierFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal states
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ComputedOrderItem | null>(null);
  const [importOrdersOpen, setImportOrdersOpen] = useState(false);
  const [importMovementsOpen, setImportMovementsOpen] = useState(false);

  const [feedbackHovered, setFeedbackHovered] = useState(false);

  // Reset supplier filter cleanly if the selected supplier is deleted
  useEffect(() => {
    if (supplierFilter !== 'ALL' && !data.suppliers.some((s) => s.id === supplierFilter)) {
      setSupplierFilter('ALL');
    }
  }, [data.suppliers, supplierFilter]);

  // Auto-dismiss success/warning floating popups (paused while hovered)
  useEffect(() => {
    if (!feedbackBanner || feedbackHovered || feedbackBanner.type === 'error') return;
    const ms = feedbackBanner.type === 'success' ? 5000 : 8000;
    const timer = window.setTimeout(() => {
      clearFeedback();
    }, ms);
    return () => window.clearTimeout(timer);
  }, [feedbackBanner, feedbackHovered, clearFeedback]);

  // Granular per-module view flags
  const canViewPending = can('pending', 'view');
  const canViewUnfulfilled = can('unfulfilled', 'view');
  const canViewUrgent = can('urgent', 'view');
  const canViewOrders = can('orders', 'view');
  const canViewInventory = can('inventory', 'view');
  const canViewAnyReport =
    canViewPending || canViewUnfulfilled || canViewUrgent || canViewOrders || canViewInventory;

  const canViewProducts = can('products', 'view');
  const canViewReconcile = can('reconcile', 'view');
  const canViewPoArchive = can('poArchive', 'view');
  const canViewPackingArchive = can('packingArchive', 'view');
  const canViewReconcileArchive = can('reconcileArchive', 'view');
  const canViewInvoices = can('invoices', 'view');
  const canViewAnyArchiveGroup =
    canViewReconcile ||
    canViewPoArchive ||
    canViewPackingArchive ||
    canViewReconcileArchive ||
    canViewInvoices;

  const canViewMaster = can('masterData', 'view');
  const canViewAlerts = can('alertsLogs', 'view');
  const canViewTransfer = can('dataTransfer', 'view');
  const canViewAnyAdmin = canViewMaster || canViewAlerts || canViewTransfer;

  // Auto-redirect whenever the logged-in account does not have view permission on the active screen
  useEffect(() => {
    const activeModule: PermissionModuleKey =
      activeTopTab === 'reports'
        ? activeReportTab
        : activeTopTab === 'admin'
          ? adminSubTab === 'master'
            ? 'masterData'
            : adminSubTab === 'alerts'
              ? 'alertsLogs'
              : 'dataTransfer'
          : activeTopTab;

    if (can(activeModule, 'view')) return;

    const fallbackOrder: { top: TopTab; report?: ReportSubTab; admin?: AdminSubTab; mod: PermissionModuleKey }[] = [
      { top: 'reports', report: 'unfulfilled', mod: 'unfulfilled' },
      { top: 'reports', report: 'urgent', mod: 'urgent' },
      { top: 'reports', report: 'orders', mod: 'orders' },
      { top: 'reports', report: 'inventory', mod: 'inventory' },
      { top: 'reports', report: 'pending', mod: 'pending' },
      { top: 'products', mod: 'products' },
      { top: 'reconcile', mod: 'reconcile' },
      { top: 'poArchive', mod: 'poArchive' },
      { top: 'packingArchive', mod: 'packingArchive' },
      { top: 'reconcileArchive', mod: 'reconcileArchive' },
      { top: 'invoices', mod: 'invoices' },
      { top: 'admin', admin: 'master', mod: 'masterData' },
      { top: 'admin', admin: 'alerts', mod: 'alertsLogs' },
      { top: 'admin', admin: 'transfer', mod: 'dataTransfer' },
    ];
    const firstAllowed = fallbackOrder.find((item) => can(item.mod, 'view'));
    if (firstAllowed) {
      setActiveTopTab(firstAllowed.top);
      if (firstAllowed.report) setActiveReportTab(firstAllowed.report);
      if (firstAllowed.admin) setAdminSubTab(firstAllowed.admin);
    }
  }, [activeAccount, activeTopTab, activeReportTab, adminSubTab, can]);

  // Scoped KPI summary for the left sidebar report items
  const scopedStats = useMemo(() => {
    const items =
      supplierFilter === 'ALL'
        ? computedItems
        : computedItems.filter((c) => c.item.supplierId === supplierFilter);
    const unfulfilledItems = items.filter(
      (c) => c.unfulfilledQty > 0 && c.status !== '取消尾数'
    );
    const unfulfilledSum = unfulfilledItems.reduce((s, c) => s + c.unfulfilledQty, 0);
    const overdueCount = unfulfilledItems.filter((c) => c.overdueDays > 0).length;
    const orderIds = new Set(items.map((c) => c.item.orderId));
    const stockSum = items.reduce((s, c) => s + c.currentStock, 0);
    const movementCount = items.reduce((s, c) => s + c.movements.length, 0);
    const computedMap = new Map(items.map((c) => [c.item.id, c]));
    let urgentCount = 0;
    let urgentUnfulfilledSum = 0;
    for (const u of data.urgentOrders) {
      const c = computedMap.get(u.orderItemId);
      if (c && c.unfulfilledQty > 0 && c.status !== '取消尾数') {
        urgentCount += 1;
        urgentUnfulfilledSum += c.unfulfilledQty;
      }
    }
    return {
      unfulfilledSum,
      overdueCount,
      urgentCount,
      urgentUnfulfilledSum,
      orderCount: orderIds.size,
      itemCount: items.length,
      stockSum,
      movementCount,
    };
  }, [computedItems, data.urgentOrders, supplierFilter]);

  const reconcileStats = useMemo(() => {
    const prevMonth = getPreviousYearMonth();
    const isFirst = isFirstDayOfMonth();
    const list = getMonthlySupplierInboundSummary(
      data.stockMovements,
      data.suppliers,
      data.reconciliationArchives,
      prevMonth
    );
    const pendingCount = list.filter((x) => !x.alreadyArchived).length;
    return { prevMonth, isFirst, pendingCount };
  }, [data.stockMovements, data.suppliers, data.reconciliationArchives]);

  const openNewOrder = () => {
    setEditingOrderId(null);
    setOrderModalOpen(true);
  };

  const openEditOrder = (orderId: string) => {
    setEditingOrderId(orderId);
    setOrderModalOpen(true);
  };

  const selectReportTab = (tab: ReportSubTab) => {
    setActiveTopTab('reports');
    setActiveReportTab(tab);
    setReportsMenuOpen(true);
    setMobileNavOpen(false);
  };

  const selectTopSection = (tab: Exclude<TopTab, 'reports' | 'admin'>) => {
    setActiveTopTab(tab);
    setMobileNavOpen(false);
  };

  const selectAdminTab = (sub: AdminSubTab) => {
    setActiveTopTab('admin');
    setAdminSubTab(sub);
    setMobileNavOpen(false);
  };

  const renderSidebarNav = () => {
    const groupHeaderCls =
      'w-full px-2.5 py-1.5 rounded-md text-[11.5px] font-semibold tracking-wide text-slate-400 hover:text-slate-200 hover:bg-slate-800/50 flex items-center justify-between transition-colors cursor-pointer';

    const navItemCls = (isActive: boolean, accent: 'blue' | 'rose' = 'blue') =>
      `group w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
        isActive
          ? accent === 'rose'
            ? 'bg-rose-600 text-white shadow-xs'
            : 'bg-blue-600 text-white shadow-xs'
          : 'text-slate-300 hover:bg-slate-800/75 hover:text-white'
      }`;

    return (
      <div className="flex flex-col h-full text-slate-100 select-none">
        {/* 品牌标志区（ACA 标志 + 订单管理系统） */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            selectReportTab('unfulfilled');
          }}
          className="px-3.5 py-3 border-b border-slate-800/90 flex items-center gap-2.5 hover:bg-slate-800/40 transition-colors shrink-0"
        >
          <span className="bg-white rounded-md px-1.5 py-1 shadow-xs inline-flex items-center justify-center shrink-0">
            <img
              src={LOGO_URL}
              alt="ACA"
              className="h-[18px] w-auto object-contain"
            />
          </span>
          <span className="text-[14.5px] font-bold tracking-tight text-white whitespace-nowrap">
            订单管理系统
          </span>
        </a>

        {/* 统一折叠分组导航菜单 */}
        <nav aria-label="主导航" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-3">
          {/* 1. 报表中心 */}
          {canViewAnyReport && (
            <div className="space-y-1">
              <button
                type="button"
                aria-expanded={reportsMenuOpen}
                onClick={() => setReportsMenuOpen((v) => !v)}
                className={groupHeaderCls}
              >
                <span className="inline-flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5 text-sky-400" />
                  <span>报表中心</span>
                </span>
                {reportsMenuOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                )}
              </button>

              {reportsMenuOpen && (
                <div className="space-y-0.5">
                  {canViewPending && (
                    <button
                      type="button"
                      onClick={() => selectReportTab('pending')}
                      className={navItemCls(activeTopTab === 'reports' && activeReportTab === 'pending')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <ClipboardCheck
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'reports' && activeReportTab === 'pending'
                              ? 'text-white'
                              : 'text-violet-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">待审批排产表</span>
                      </span>
                      <span
                        className={`tabular-nums text-xs font-bold shrink-0 px-1.5 py-0.5 rounded ${
                          activeTopTab === 'reports' && activeReportTab === 'pending'
                            ? 'bg-white/20 text-white'
                            : pendingImportCount > 0
                              ? 'bg-violet-500/20 text-violet-300'
                              : 'text-slate-500'
                        }`}
                      >
                        {pendingImportCount}
                      </span>
                    </button>
                  )}

                  {canViewUnfulfilled && (
                    <button
                      type="button"
                      onClick={() => selectReportTab('unfulfilled')}
                      className={navItemCls(activeTopTab === 'reports' && activeReportTab === 'unfulfilled')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <ClipboardList
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'reports' && activeReportTab === 'unfulfilled'
                              ? 'text-white'
                              : 'text-amber-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">未交数表</span>
                      </span>
                      <span
                        title={scopedStats.overdueCount > 0 ? `逾期 ${scopedStats.overdueCount} 项` : '无逾期'}
                        className={`tabular-nums text-xs font-bold shrink-0 ${
                          activeTopTab === 'reports' && activeReportTab === 'unfulfilled'
                            ? 'text-white'
                            : 'text-amber-400'
                        }`}
                      >
                        {scopedStats.unfulfilledSum.toLocaleString()}
                      </span>
                    </button>
                  )}

                  {canViewUrgent && (
                    <button
                      type="button"
                      onClick={() => selectReportTab('urgent')}
                      className={navItemCls(
                        activeTopTab === 'reports' && activeReportTab === 'urgent',
                        'rose'
                      )}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Flame
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'reports' && activeReportTab === 'urgent'
                              ? 'text-white'
                              : 'text-rose-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">急货表</span>
                      </span>
                      <span
                        className={`tabular-nums text-xs font-bold shrink-0 px-1.5 py-0.5 rounded ${
                          activeTopTab === 'reports' && activeReportTab === 'urgent'
                            ? 'bg-white/20 text-white'
                            : scopedStats.urgentCount > 0
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'text-slate-500'
                        }`}
                      >
                        {scopedStats.urgentCount}
                      </span>
                    </button>
                  )}

                  {canViewOrders && (
                    <button
                      type="button"
                      onClick={() => selectReportTab('orders')}
                      className={navItemCls(activeTopTab === 'reports' && activeReportTab === 'orders')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Truck
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'reports' && activeReportTab === 'orders'
                              ? 'text-white'
                              : 'text-sky-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">总订单表</span>
                      </span>
                      <span
                        className={`tabular-nums text-xs font-bold shrink-0 ${
                          activeTopTab === 'reports' && activeReportTab === 'orders'
                            ? 'text-white'
                            : 'text-sky-400'
                        }`}
                      >
                        {scopedStats.orderCount.toLocaleString()}
                      </span>
                    </button>
                  )}

                  {canViewInventory && (
                    <button
                      type="button"
                      onClick={() => selectReportTab('inventory')}
                      className={navItemCls(activeTopTab === 'reports' && activeReportTab === 'inventory')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Package
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'reports' && activeReportTab === 'inventory'
                              ? 'text-white'
                              : 'text-emerald-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">库存表</span>
                      </span>
                      <span
                        className={`tabular-nums text-xs font-bold shrink-0 ${
                          activeTopTab === 'reports' && activeReportTab === 'inventory'
                            ? 'text-white'
                            : 'text-emerald-400'
                        }`}
                      >
                        {scopedStats.stockSum.toLocaleString()}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 2. 产品主数据 */}
          {canViewProducts && (
            <div className="pt-2 border-t border-slate-800/80 space-y-1">
              <button
                type="button"
                aria-expanded={productsMenuOpen}
                onClick={() => setProductsMenuOpen((v) => !v)}
                className={groupHeaderCls}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Boxes className="w-3.5 h-3.5 text-indigo-400" />
                  <span>产品主数据</span>
                </span>
                {productsMenuOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                )}
              </button>

              {productsMenuOpen && (
                <div className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => selectTopSection('products')}
                    className={navItemCls(activeTopTab === 'products')}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Boxes
                        className={`w-4 h-4 shrink-0 ${
                          activeTopTab === 'products' ? 'text-white' : 'text-indigo-400'
                        }`}
                      />
                      <span className="text-[13px] font-semibold whitespace-nowrap">产品库</span>
                    </span>
                    <span className="flex items-center gap-1 shrink-0 tabular-nums">
                      {pendingProductCount > 0 && (
                        <span
                          title={`待预审 ${pendingProductCount} 项`}
                          className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                            activeTopTab === 'products'
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          审{pendingProductCount}
                        </span>
                      )}
                      <span
                        className={`text-xs font-bold ${
                          activeTopTab === 'products' ? 'text-white' : 'text-indigo-400'
                        }`}
                      >
                        {data.productSkus.length.toLocaleString()}
                      </span>
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 3. 对账与档案库 */}
          {canViewAnyArchiveGroup && (
            <div className="pt-2 border-t border-slate-800/80 space-y-1">
              <button
                type="button"
                aria-expanded={archivesMenuOpen}
                onClick={() => setArchivesMenuOpen((v) => !v)}
                className={groupHeaderCls}
              >
                <span className="inline-flex items-center gap-1.5">
                  <FolderArchive className="w-3.5 h-3.5 text-teal-400" />
                  <span>对账与档案库</span>
                </span>
                {archivesMenuOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                )}
              </button>

              {archivesMenuOpen && (
                <div className="space-y-0.5">
                  {canViewReconcile && (
                    <button
                      type="button"
                      onClick={() => selectTopSection('reconcile')}
                      className={navItemCls(activeTopTab === 'reconcile')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <CalendarClock
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'reconcile' ? 'text-white' : 'text-teal-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">月度对账</span>
                      </span>
                      {reconcileStats.pendingCount > 0 && (
                        <span
                          className={`tabular-nums text-[11px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            activeTopTab === 'reconcile'
                              ? 'bg-white/20 text-white'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {reconcileStats.pendingCount}
                        </span>
                      )}
                    </button>
                  )}

                  {canViewPoArchive && (
                    <button
                      type="button"
                      onClick={() => selectTopSection('poArchive')}
                      className={navItemCls(activeTopTab === 'poArchive')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Archive
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'poArchive' ? 'text-white' : 'text-sky-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">采购订单库</span>
                      </span>
                      <span
                        className={`tabular-nums text-xs font-bold shrink-0 ${
                          activeTopTab === 'poArchive' ? 'text-white' : 'text-sky-400'
                        }`}
                      >
                        {data.poArchives.length}
                      </span>
                    </button>
                  )}

                  {canViewPackingArchive && (
                    <button
                      type="button"
                      onClick={() => selectTopSection('packingArchive')}
                      className={navItemCls(activeTopTab === 'packingArchive')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <PackageCheck
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'packingArchive' ? 'text-white' : 'text-cyan-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">装箱单库</span>
                      </span>
                      <span
                        className={`tabular-nums text-xs font-bold shrink-0 ${
                          activeTopTab === 'packingArchive' ? 'text-white' : 'text-cyan-400'
                        }`}
                      >
                        {data.packingListArchives.length}
                      </span>
                    </button>
                  )}

                  {canViewReconcileArchive && (
                    <button
                      type="button"
                      onClick={() => selectTopSection('reconcileArchive')}
                      className={navItemCls(activeTopTab === 'reconcileArchive')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <FolderArchive
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'reconcileArchive' ? 'text-white' : 'text-emerald-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">对账资料库</span>
                      </span>
                      <span
                        className={`tabular-nums text-xs font-bold shrink-0 ${
                          activeTopTab === 'reconcileArchive' ? 'text-white' : 'text-emerald-400'
                        }`}
                      >
                        {data.reconciliationArchives.length}
                      </span>
                    </button>
                  )}

                  {canViewInvoices && (
                    <button
                      type="button"
                      onClick={() => selectTopSection('invoices')}
                      className={navItemCls(activeTopTab === 'invoices')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <FileCheck2
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'invoices' ? 'text-white' : 'text-indigo-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">发票库</span>
                      </span>
                      <span
                        className={`tabular-nums text-xs font-bold shrink-0 ${
                          activeTopTab === 'invoices' ? 'text-white' : 'text-indigo-400'
                        }`}
                      >
                        {data.invoiceArchives.length}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 4. 管理后台 */}
          {canViewAnyAdmin && (
            <div className="pt-2 border-t border-slate-800/80 space-y-1">
              <button
                type="button"
                aria-expanded={adminMenuOpen}
                onClick={() => setAdminMenuOpen((v) => !v)}
                className={groupHeaderCls}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Settings2 className="w-3.5 h-3.5 text-slate-400" />
                  <span>管理后台</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  {canViewAlerts && pendingAlertCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold tabular-nums">
                      {pendingAlertCount}
                    </span>
                  )}
                  {adminMenuOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                  )}
                </span>
              </button>

              {adminMenuOpen && (
                <div className="space-y-0.5">
                  {canViewMaster && (
                    <button
                      type="button"
                      onClick={() => selectAdminTab('master')}
                      className={navItemCls(activeTopTab === 'admin' && adminSubTab === 'master')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Settings2
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'admin' && adminSubTab === 'master'
                              ? 'text-white'
                              : 'text-slate-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">基础管理</span>
                      </span>
                    </button>
                  )}
                  {canViewAlerts && (
                    <button
                      type="button"
                      onClick={() => selectAdminTab('alerts')}
                      className={navItemCls(activeTopTab === 'admin' && adminSubTab === 'alerts')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'admin' && adminSubTab === 'alerts'
                              ? 'text-white'
                              : 'text-rose-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">预警日志</span>
                      </span>
                      {pendingAlertCount > 0 && (
                        <span
                          className={`tabular-nums text-[11px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            activeTopTab === 'admin' && adminSubTab === 'alerts'
                              ? 'bg-white/20 text-white'
                              : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {pendingAlertCount}
                        </span>
                      )}
                    </button>
                  )}
                  {canViewTransfer && (
                    <button
                      type="button"
                      onClick={() => selectAdminTab('transfer')}
                      className={navItemCls(activeTopTab === 'admin' && adminSubTab === 'transfer')}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <FileSpreadsheet
                          className={`w-4 h-4 shrink-0 ${
                            activeTopTab === 'admin' && adminSubTab === 'transfer'
                              ? 'text-white'
                              : 'text-emerald-400'
                          }`}
                        />
                        <span className="text-[13px] font-semibold whitespace-nowrap">数据转移</span>
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </nav>

        {/* 当前登录账号与切换账号入口 */}
        <div className="px-2.5 py-2.5 border-t border-slate-800/90 space-y-2 shrink-0 bg-slate-950/40">
          <button
            type="button"
            onClick={() => setLoginModalOpen(true)}
            className="w-full px-2.5 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-800 border border-slate-700/80 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <span
                className={`w-7 h-7 rounded-md inline-flex items-center justify-center shrink-0 ${
                  activeAccount.isSuperAdmin
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-sky-500/20 text-sky-300'
                }`}
              >
                {activeAccount.isSuperAdmin ? (
                  <ShieldCheck className="w-4 h-4" />
                ) : (
                  <UserCheck className="w-4 h-4" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-bold text-white truncate">
                  {activeAccount.displayName}
                </span>
                <span className="block text-[10.5px] font-mono text-slate-400 truncate">
                  @{activeAccount.username}
                </span>
              </span>
            </span>
            <LogIn className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>

          <div className="px-1 text-[10.5px] leading-relaxed text-slate-400">
            <div>库存 = 累计入仓 − 累计装柜</div>
            <div>未交 = 有效订单 − 累计入仓</div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen w-full bg-[#eef2f6] text-slate-900 flex flex-col md:flex-row">
      {/* 桌面端左侧深海军蓝固定导航栏 */}
      <aside className="hidden md:flex md:flex-col md:w-[232px] xl:w-[240px] shrink-0 bg-[#0f172a] border-r border-slate-800 md:sticky md:top-0 md:h-screen z-50">
        {renderSidebarNav()}
      </aside>

      {/* 移动端顶部导航条 + 滑出抽屉 */}
      <header className="md:hidden sticky top-0 z-50 w-full bg-[#0f172a] border-b border-slate-800 text-white">
        <div className="px-3 h-12 flex items-center justify-between gap-2">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              selectReportTab('unfulfilled');
            }}
            className="flex items-center gap-2 min-w-0"
          >
            <span className="bg-white rounded px-1.5 py-0.5 inline-flex items-center shrink-0">
              <img src={LOGO_URL} alt="ACA" className="h-4 w-auto object-contain" />
            </span>
            <span className="text-[15px] font-bold tracking-tight whitespace-nowrap truncate">
              订单管理系统
            </span>
          </a>

          <button
            type="button"
            aria-label="展开导航菜单"
            onClick={() => setMobileNavOpen(true)}
            className="h-8 px-2.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4" />
            <span>菜单</span>
            {pendingAlertCount > 0 && (
              <span className="px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold tabular-nums">
                {pendingAlertCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* 移动端抽屉遮罩与左侧菜单 */}
      {mobileNavOpen && (
        <div className="md:hidden fixed inset-0 z-[70] flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-[248px] max-w-[82vw] h-full bg-[#0f172a] shadow-2xl flex flex-col z-10">
            <button
              type="button"
              aria-label="关闭导航菜单"
              onClick={() => setMobileNavOpen(false)}
              className="absolute top-3 right-2.5 p-1.5 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            {renderSidebarNav()}
          </aside>
        </div>
      )}

      {/* 右侧主工作区 */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* 报表页专属：单行冻结顶栏（供应商 + 搜索 + 新增订单 + 导入订单 + 预警） */}
        {activeTopTab === 'reports' && (
          <div className="md:sticky md:top-0 z-40 w-full bg-white border-b border-slate-300/80 shadow-[0_2px_6px_-2px_rgba(15,23,42,0.08)]">
            <div className="w-full px-3 sm:px-4 py-1.5 flex flex-wrap md:flex-nowrap items-center gap-2 bg-white">
              <div className="w-full sm:w-[228px] shrink-0">
                <SupplierCombobox
                  suppliers={data.suppliers}
                  value={supplierFilter}
                  onChange={setSupplierFilter}
                  compact
                />
              </div>

              <div className="relative flex-1 min-w-[160px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  aria-label="查找订单号或型号"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="查找订单号、型号或供应商..."
                  className="w-full h-8 pl-8 pr-3 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 focus:bg-white transition-colors"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0 w-full md:w-auto">
                {can('orders', 'edit') && (
                  <button
                    type="button"
                    onClick={openNewOrder}
                    className="flex-1 md:flex-none h-8 px-3.5 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 text-white text-sm font-semibold hover:from-blue-500 hover:to-blue-600 shadow-xs inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-all"
                  >
                    <Plus className="w-4 h-4" />
                    新增订单
                  </button>
                )}
                {can('orders', 'upload') && (
                  <button
                    type="button"
                    onClick={() => setImportOrdersOpen(true)}
                    className="flex-1 md:flex-none h-8 px-3 rounded-lg border border-blue-200 bg-blue-50/70 text-blue-900 text-sm font-semibold hover:bg-blue-100 hover:border-blue-300 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-blue-700" />
                    导入订单
                  </button>
                )}
                {canViewPending && pendingImportCount > 0 && (
                  <button
                    type="button"
                    onClick={() => selectReportTab('pending')}
                    title="查看待审批排产表"
                    className="h-8 px-2.5 rounded-lg bg-violet-600 text-white text-xs sm:text-sm font-bold hover:bg-violet-700 shadow-xs inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    <span>待审批 {pendingImportCount}</span>
                  </button>
                )}
                {canViewAlerts && pendingAlertCount > 0 && (
                  <button
                    type="button"
                    onClick={() => selectAdminTab('alerts')}
                    title="查看待处理预警"
                    className="h-8 px-2.5 rounded-lg bg-rose-600 text-white text-xs sm:text-sm font-bold hover:bg-rose-700 shadow-xs inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>预警 {pendingAlertCount}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        <main
          className={`w-full flex-1 ${
            activeTopTab === 'reports' ? 'px-3 sm:px-4 pt-1.5 pb-2' : 'px-3 sm:px-4 py-3 space-y-3'
          }`}
        >
          {/* 主内容区（不再内嵌反馈横幅，避免挤压报表高度与底部合计行） */}
          <section className="w-full">
            {loading ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-lg text-slate-500">
                正在加载最新数据...
              </div>
            ) : activeTopTab === 'reports' ? (
              activeReportTab === 'pending' ? (
                <PendingImportsView />
              ) : activeReportTab === 'unfulfilled' ? (
                <UnfulfilledReport
                  supplierFilter={supplierFilter}
                  searchQuery={searchQuery}
                />
              ) : activeReportTab === 'urgent' ? (
                <UrgentOrdersReport
                  supplierFilter={supplierFilter}
                  searchQuery={searchQuery}
                />
              ) : activeReportTab === 'orders' ? (
                <AllOrdersReport
                  supplierFilter={supplierFilter}
                  searchQuery={searchQuery}
                  onEditOrder={openEditOrder}
                  onCancelTail={(item) => setCancelTarget(item)}
                />
              ) : (
                <InventoryReport
                  supplierFilter={supplierFilter}
                  searchQuery={searchQuery}
                  onOpenImportInventory={() => setImportMovementsOpen(true)}
                />
              )
            ) : activeTopTab === 'products' ? (
              <ProductCatalogView />
            ) : activeTopTab === 'reconcile' ? (
              <MonthlyReconciliationView
                onGoToArchive={
                  canViewReconcileArchive
                    ? () => selectTopSection('reconcileArchive')
                    : undefined
                }
              />
            ) : activeTopTab === 'poArchive' ? (
              <PurchaseOrderArchiveView />
            ) : activeTopTab === 'packingArchive' ? (
              <PackingListArchiveView />
            ) : activeTopTab === 'reconcileArchive' ? (
              <ReconciliationArchiveView
                onGoToReconcile={
                  canViewReconcile ? () => selectTopSection('reconcile') : undefined
                }
                onGoToInvoices={
                  canViewInvoices ? () => selectTopSection('invoices') : undefined
                }
              />
            ) : activeTopTab === 'invoices' ? (
              <InvoiceArchiveView />
            ) : (
              <AdminAndAlertsView
                activeSubTab={adminSubTab}
                onSubTabChange={setAdminSubTab}
              />
            )}
          </section>
        </main>
      </div>

      {/* 账号登录与切换弹窗 */}
      <AccountLoginModal open={loginModalOpen} onClose={() => setLoginModalOpen(false)} />

      {/* 业务弹窗 */}
      <OrderFormModal
        open={orderModalOpen}
        editingOrderId={editingOrderId}
        defaultSupplierId={supplierFilter}
        onClose={() => setOrderModalOpen(false)}
        onOpenExistingOrder={(id) => {
          setEditingOrderId(id);
        }}
        onSubmittedToReview={() => selectReportTab('pending')}
      />

      <CancelTailModal
        open={Boolean(cancelTarget)}
        target={cancelTarget}
        onClose={() => setCancelTarget(null)}
      />

      <ImportOrdersModal
        open={importOrdersOpen}
        onClose={() => setImportOrdersOpen(false)}
        onSubmittedToReview={() => selectReportTab('pending')}
      />

      {activeTopTab === 'reports' && activeReportTab === 'inventory' && (
        <ImportMovementsModal
          open={importMovementsOpen}
          onClose={() => setImportMovementsOpen(false)}
          onSubmittedToReview={() => selectReportTab('pending')}
        />
      )}

      {/* 悬浮结果提示弹窗（不占用页面高度，不挤压报表和底部合计行） */}
      {feedbackBanner && (
        <div
          role={feedbackBanner.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          onMouseEnter={() => setFeedbackHovered(true)}
          onMouseLeave={() => setFeedbackHovered(false)}
          className={`fixed top-14 left-1/2 -translate-x-1/2 md:left-[calc(50%+105px)] z-[120] w-[calc(100vw-2rem)] max-w-lg rounded-2xl border shadow-[0_20px_45px_-12px_rgba(15,23,42,0.28)] px-4 py-3.5 flex items-start gap-3 transition-all ${
            feedbackBanner.type === 'success'
              ? 'bg-white border-emerald-300 ring-1 ring-emerald-500/15'
              : feedbackBanner.type === 'warning'
                ? 'bg-white border-amber-300 ring-1 ring-amber-500/15'
                : 'bg-white border-rose-300 ring-1 ring-rose-500/15'
          }`}
        >
          <span
            className={`w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 mt-0.5 ${
              feedbackBanner.type === 'success'
                ? 'bg-emerald-100 text-emerald-700'
                : feedbackBanner.type === 'warning'
                  ? 'bg-amber-100 text-amber-700'
                  : 'bg-rose-100 text-rose-700'
            }`}
          >
            {feedbackBanner.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : feedbackBanner.type === 'warning' ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <AlertCircle className="w-5 h-5" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div
              className={`text-xs font-bold tracking-wide mb-0.5 ${
                feedbackBanner.type === 'success'
                  ? 'text-emerald-700'
                  : feedbackBanner.type === 'warning'
                    ? 'text-amber-700'
                    : 'text-rose-700'
              }`}
            >
              {feedbackBanner.type === 'success'
                ? '操作完成'
                : feedbackBanner.type === 'warning'
                  ? '温馨提示'
                  : '操作未成功'}
            </div>
            <div className="text-sm font-semibold text-slate-900 leading-snug break-words">
              {feedbackBanner.text}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setFeedbackHovered(false);
              clearFeedback();
            }}
            aria-label="关闭提示"
            className="p-1.5 -mr-1 -mt-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <DataProvider>
        <Workspace />
      </DataProvider>
    </ErrorBoundary>
  );
}
