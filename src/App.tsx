import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  Menu,
  Package,
  Plus,
  Search,
  Settings2,
  Truck,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DataProvider, useData } from './context/DataContext';
import { UnfulfilledReport } from './components/UnfulfilledReport';
import { PendingImportsView } from './components/PendingImportsView';
import { AllOrdersReport } from './components/AllOrdersReport';
import { InventoryReport } from './components/InventoryReport';
import { AdminAndAlertsView, type AdminSubTab } from './components/AdminAndAlertsView';
import { SupplierCombobox } from './components/SupplierCombobox';
import { OrderFormModal } from './components/OrderFormModal';
import { CancelTailModal } from './components/CancelTailModal';
import { ImportOrdersModal } from './components/ImportOrdersModal';
import { ImportMovementsModal } from './components/ImportMovementsModal';
import type { ComputedOrderItem } from './types';

type TopTab = 'reports' | 'admin';
type ReportSubTab = 'pending' | 'unfulfilled' | 'orders' | 'inventory';

const LOGO_URL = '/assets/aistudio/image_9b55f2df.png';

const Workspace: React.FC = () => {
  const {
    loading,
    currentRole,
    data,
    computedItems,
    pendingAlertCount,
    pendingImportCount,
    feedbackBanner,
    clearFeedback,
  } = useData();

  const [activeTopTab, setActiveTopTab] = useState<TopTab>('reports');
  const [adminSubTab, setAdminSubTab] = useState<AdminSubTab>('master');
  const [activeReportTab, setActiveReportTab] = useState<ReportSubTab>('unfulfilled');
  const [reportsMenuOpen, setReportsMenuOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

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
    return {
      unfulfilledSum,
      overdueCount,
      orderCount: orderIds.size,
      itemCount: items.length,
      stockSum,
      movementCount,
    };
  }, [computedItems, supplierFilter]);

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

  const selectAdminTab = (sub: AdminSubTab) => {
    setActiveTopTab('admin');
    setAdminSubTab(sub);
    setMobileNavOpen(false);
  };

  const renderSidebarNav = () => (
    <div className="flex flex-col h-full text-slate-100 select-none">
      {/* 品牌标志区（ACA 标志 + 订单管理系统） */}
      <a
        href="#top"
        onClick={(e) => {
          e.preventDefault();
          selectReportTab('unfulfilled');
        }}
        className="px-2.5 py-3 border-b border-slate-800/90 flex items-center gap-2 hover:bg-slate-800/40 transition-colors shrink-0"
      >
        <span className="bg-white rounded-md px-1.5 py-1 shadow-xs inline-flex items-center justify-center shrink-0">
          <img
            src={LOGO_URL}
            alt="ACA"
            className="h-[18px] w-auto object-contain"
          />
        </span>
        <span className="text-[14px] font-bold tracking-tight text-white whitespace-nowrap">
          订单管理系统
        </span>
      </a>

      {/* 导航菜单区 */}
      <nav aria-label="主导航" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-2">
        {/* 分组：报表 */}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              if (activeTopTab !== 'reports') {
                setActiveTopTab('reports');
                setReportsMenuOpen(true);
              } else {
                setReportsMenuOpen((v) => !v);
              }
            }}
            className={`w-full px-3 py-2 rounded-lg text-sm font-bold flex items-center justify-between transition-colors cursor-pointer ${
              activeTopTab === 'reports'
                ? 'text-white bg-slate-800/80'
                : 'text-slate-300 hover:text-white hover:bg-slate-800/50'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-sky-400" />
              <span>报表</span>
            </span>
            {reportsMenuOpen ? (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {reportsMenuOpen && (
            <div className="pl-2 space-y-1.5 pt-0.5">
              {/* 待审批排产表（预备表，审批通过后流入未交数表与总订单表） */}
              <button
                type="button"
                onClick={() => selectReportTab('pending')}
                className={`w-full px-2.5 py-2.5 rounded-xl text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
                  activeTopTab === 'reports' && activeReportTab === 'pending'
                    ? 'bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-sm ring-1 ring-violet-400/30'
                    : 'bg-slate-900/60 text-slate-200 hover:bg-slate-800 border border-slate-800/80'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0 ${
                      activeTopTab === 'reports' && activeReportTab === 'pending'
                        ? 'bg-white/20 text-white'
                        : 'bg-violet-500/20 text-violet-300'
                    }`}
                  >
                    <ClipboardCheck className="w-4 h-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-bold leading-tight truncate">待审批排产表</span>
                    <span
                      className={`block text-[11px] leading-tight mt-0.5 truncate ${
                        activeTopTab === 'reports' && activeReportTab === 'pending'
                          ? 'text-violet-100'
                          : 'text-slate-400'
                      }`}
                    >
                      {pendingImportCount > 0 ? '待线下确认排产' : '暂无待审批批次'}
                    </span>
                  </span>
                </span>
                <span
                  className={`tabular-nums text-base font-extrabold shrink-0 ${
                    activeTopTab === 'reports' && activeReportTab === 'pending'
                      ? 'text-white'
                      : pendingImportCount > 0
                        ? 'text-violet-300'
                        : 'text-slate-500'
                  }`}
                >
                  {pendingImportCount}
                </span>
              </button>

              {/* 未交数表 */}
              <button
                type="button"
                onClick={() => selectReportTab('unfulfilled')}
                className={`w-full px-2.5 py-2.5 rounded-xl text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
                  activeTopTab === 'reports' && activeReportTab === 'unfulfilled'
                    ? 'bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-sm ring-1 ring-amber-400/30'
                    : 'bg-slate-900/60 text-slate-200 hover:bg-slate-800 border border-slate-800/80'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0 ${
                      activeTopTab === 'reports' && activeReportTab === 'unfulfilled'
                        ? 'bg-white/20 text-white'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    <ClipboardList className="w-4 h-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight truncate">未交数表</span>
                    <span
                      className={`block text-[11px] tabular-nums leading-tight mt-0.5 truncate ${
                        activeTopTab === 'reports' && activeReportTab === 'unfulfilled'
                          ? 'text-amber-100'
                          : 'text-slate-400'
                      }`}
                    >
                      {scopedStats.overdueCount > 0 ? `逾期 ${scopedStats.overdueCount} 项` : '无逾期'}
                    </span>
                  </span>
                </span>
                <span
                  className={`tabular-nums text-base font-extrabold shrink-0 ${
                    activeTopTab === 'reports' && activeReportTab === 'unfulfilled'
                      ? 'text-white'
                      : 'text-amber-400'
                  }`}
                >
                  {scopedStats.unfulfilledSum}
                </span>
              </button>

              {/* 总订单表 */}
              <button
                type="button"
                onClick={() => selectReportTab('orders')}
                className={`w-full px-2.5 py-2.5 rounded-xl text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
                  activeTopTab === 'reports' && activeReportTab === 'orders'
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm ring-1 ring-blue-400/30'
                    : 'bg-slate-900/60 text-slate-200 hover:bg-slate-800 border border-slate-800/80'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0 ${
                      activeTopTab === 'reports' && activeReportTab === 'orders'
                        ? 'bg-white/20 text-white'
                        : 'bg-blue-500/20 text-blue-300'
                    }`}
                  >
                    <Truck className="w-4 h-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight truncate">总订单表</span>
                    <span
                      className={`block text-[11px] tabular-nums leading-tight mt-0.5 truncate ${
                        activeTopTab === 'reports' && activeReportTab === 'orders'
                          ? 'text-blue-100'
                          : 'text-slate-400'
                      }`}
                    >
                      共 {scopedStats.itemCount} 行明细
                    </span>
                  </span>
                </span>
                <span
                  className={`tabular-nums text-base font-extrabold shrink-0 ${
                    activeTopTab === 'reports' && activeReportTab === 'orders'
                      ? 'text-white'
                      : 'text-sky-400'
                  }`}
                >
                  {scopedStats.orderCount}
                </span>
              </button>

              {/* 库存表 */}
              <button
                type="button"
                onClick={() => selectReportTab('inventory')}
                className={`w-full px-2.5 py-2.5 rounded-xl text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
                  activeTopTab === 'reports' && activeReportTab === 'inventory'
                    ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm ring-1 ring-emerald-400/30'
                    : 'bg-slate-900/60 text-slate-200 hover:bg-slate-800 border border-slate-800/80'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0 ${
                      activeTopTab === 'reports' && activeReportTab === 'inventory'
                        ? 'bg-white/20 text-white'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    <Package className="w-4 h-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight truncate">库存表</span>
                    <span
                      className={`block text-[11px] tabular-nums leading-tight mt-0.5 truncate ${
                        activeTopTab === 'reports' && activeReportTab === 'inventory'
                          ? 'text-emerald-100'
                          : 'text-slate-400'
                      }`}
                    >
                      {scopedStats.movementCount} 条流水
                    </span>
                  </span>
                </span>
                <span
                  className={`tabular-nums text-base font-extrabold shrink-0 ${
                    activeTopTab === 'reports' && activeReportTab === 'inventory'
                      ? 'text-white'
                      : 'text-emerald-400'
                  }`}
                >
                  {scopedStats.stockSum}
                </span>
              </button>
            </div>
          )}
        </div>

        <div className="border-t border-slate-800/90 my-2" />

        {/* 分组：管理后台 */}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => selectAdminTab(adminSubTab)}
            className={`w-full px-3 py-2.5 rounded-xl text-sm font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
              activeTopTab === 'admin'
                ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm ring-1 ring-indigo-400/30'
                : 'text-slate-200 hover:text-white hover:bg-slate-800/70'
            }`}
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Settings2 className="w-4 h-4 shrink-0 text-indigo-300" />
              <span className="truncate">管理后台</span>
            </span>
            {pendingAlertCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10.5px] font-bold tabular-nums shrink-0">
                {pendingAlertCount}
              </span>
            )}
          </button>

          <div className="pl-2 space-y-1">
            <button
              type="button"
              onClick={() => selectAdminTab('master')}
              className={`w-full px-3 py-1.5 rounded-lg text-xs font-semibold text-left flex items-center justify-between transition-colors cursor-pointer ${
                activeTopTab === 'admin' && adminSubTab === 'master'
                  ? 'bg-slate-800 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
              }`}
            >
              <span>基础管理</span>
            </button>
            <button
              type="button"
              onClick={() => selectAdminTab('alerts')}
              className={`w-full px-3 py-1.5 rounded-lg text-xs font-semibold text-left flex items-center justify-between transition-colors cursor-pointer ${
                activeTopTab === 'admin' && adminSubTab === 'alerts'
                  ? 'bg-slate-800 text-rose-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
              }`}
            >
              <span>预警日志</span>
              {pendingAlertCount > 0 && (
                <span className="text-[11px] font-bold text-rose-400 tabular-nums">
                  {pendingAlertCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => selectAdminTab('transfer')}
              className={`w-full px-3 py-1.5 rounded-lg text-xs font-semibold text-left flex items-center justify-between transition-colors cursor-pointer ${
                activeTopTab === 'admin' && adminSubTab === 'transfer'
                  ? 'bg-slate-800 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
              }`}
            >
              <span>数据转移</span>
            </button>
          </div>
        </div>
      </nav>

      {/* 左侧栏底部简洁口径说明 */}
      <div className="px-3.5 py-3 border-t border-slate-800/90 text-[11px] leading-relaxed text-slate-400 shrink-0">
        <div>库存 = 累计入仓 − 累计装柜</div>
        <div>未交 = 有效订单 − 累计入仓</div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen w-full bg-[#eef2f6] text-slate-900 flex flex-col md:flex-row">
      {/* 桌面端左侧深海军蓝固定导航栏 */}
      <aside className="hidden md:flex md:flex-col md:w-[206px] xl:w-[210px] shrink-0 bg-[#0f172a] border-r border-slate-800 md:sticky md:top-0 md:h-screen z-50">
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
                {currentRole !== 'warehouse' && (
                  <>
                    <button
                      type="button"
                      onClick={openNewOrder}
                      className="flex-1 md:flex-none h-8 px-3.5 rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 text-white text-sm font-semibold hover:from-blue-500 hover:to-blue-600 shadow-xs inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-all"
                    >
                      <Plus className="w-4 h-4" />
                      新增订单
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportOrdersOpen(true)}
                      className="flex-1 md:flex-none h-8 px-3 rounded-lg border border-blue-200 bg-blue-50/70 text-blue-900 text-sm font-semibold hover:bg-blue-100 hover:border-blue-300 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-blue-700" />
                      导入订单
                    </button>
                  </>
                )}
                {pendingImportCount > 0 && (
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
                {pendingAlertCount > 0 && (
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
            ) : (
              <AdminAndAlertsView
                activeSubTab={adminSubTab}
                onSubTabChange={setAdminSubTab}
              />
            )}
          </section>
        </main>
      </div>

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
