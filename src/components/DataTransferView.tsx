import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  DatabaseBackup,
  Download,
  FileJson,
  FileSpreadsheet,
  HardDrive,
  Search,
  ShieldCheck,
  Truck,
  Upload,
} from 'lucide-react';
import { PasswordModal } from './PasswordModal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { useData } from '../context/DataContext';
import {
  buildFullBackupPackage,
  buildSupplierExcelSheets,
  buildSupplierSubSystemPackage,
  collectReferencedVaultFileIds,
  countCatalogTransferHighlights,
  parseFullBackupPackage,
  triggerJsonDownload,
  type FullBackupPackage,
} from '../utils/dataTransfer';
import {
  exportAllBinaryFiles,
  formatFileSize,
  getVaultStorageStats,
} from '../utils/fileVault';
import { exportMultiSheetExcel } from '../utils/excelUtils';
import { getTodayDateStr } from '../utils/orderMath';
import { formatIsoDateTime, formatVersionLabel } from '../utils/adminSecurity';
import { DEFAULT_TAX_RATE, normalizeTaxRate } from '../utils/productPricing';
import { filterSuppliersFuzzy } from '../utils/supplierSearch';

export const DataTransferView: React.FC = () => {
  const { data, computedItems, importFullBackup, showFeedback } = useData();
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    () => data.suppliers[0]?.id || ''
  );
  const [supplierQuery, setSupplierQuery] = useState('');
  const [pendingBackup, setPendingBackup] = useState<FullBackupPackage | null>(null);
  const [backupFileName, setBackupFileName] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);
  const [packingBackup, setPackingBackup] = useState(false);
  const [vaultStats, setVaultStats] = useState<{ fileCount: number; totalBytes: number }>({
    fileCount: 0,
    totalBytes: 0,
  });

  useEffect(() => {
    let active = true;
    void getVaultStorageStats().then((stats) => {
      if (active) setVaultStats(stats);
    });
    return () => {
      active = false;
    };
  }, [
    data.poArchives.length,
    data.packingListArchives.length,
    data.reconciliationArchives.length,
    data.invoiceArchives.length,
    data.pendingImports.length,
    data.productMasters.length,
    data.version,
  ]);

  const catalogHighlights = useMemo(
    () => countCatalogTransferHighlights(data.productMasters, data.productSkus),
    [data.productMasters, data.productSkus]
  );

  const invoiceCatalogCount = useMemo(
    () => (data.invoiceCatalog ? Object.keys(data.invoiceCatalog).length : 0),
    [data.invoiceCatalog]
  );

  const filteredSuppliers = useMemo(() => {
    const q = supplierQuery.trim();
    if (!q) return data.suppliers;
    const fuzzy = filterSuppliersFuzzy(data.suppliers, q);
    // Also match numeric/text supplier code directly
    const qLower = q.toLowerCase();
    const byCode = data.suppliers.filter((s) =>
      (s.code || '').toLowerCase().includes(qLower)
    );
    const seen = new Set<string>();
    const out = [];
    for (const s of [...byCode, ...fuzzy]) {
      if (!seen.has(s.id)) {
        seen.add(s.id);
        out.push(s);
      }
    }
    return out;
  }, [data.suppliers, supplierQuery]);

  const effectiveSupplierId = filteredSuppliers.some((s) => s.id === selectedSupplierId)
    ? selectedSupplierId
    : filteredSuppliers[0]?.id || data.suppliers[0]?.id || '';

  const supplierPreview = useMemo(() => {
    if (!effectiveSupplierId) return null;
    return buildSupplierSubSystemPackage(data, computedItems, effectiveSupplierId);
  }, [data, computedItems, effectiveSupplierId]);

  const supplierExcelSheets = useMemo(
    () => (supplierPreview ? buildSupplierExcelSheets(supplierPreview) : []),
    [supplierPreview]
  );

  const handleExportFullBackup = async () => {
    setPackingBackup(true);
    try {
      const refIds = collectReferencedVaultFileIds(data);
      const allVaultFiles = await exportAllBinaryFiles();
      const pkg = buildFullBackupPackage(data, new Date().toISOString(), allVaultFiles);
      const today = getTodayDateStr();
      const fileName = `订单管理系统_全量迁移包V2_${formatVersionLabel(data.version)}_${today}.json`;

      setExportReview({
        title: '导出前审核 · 全系统完整备份包 V2（含全部新增字段与原始文件）',
        exportType: '全系统数据 + 归档原文件一键迁移包（JSON V2）',
        fileName,
        supplierScope: `全部供应商（共 ${pkg.counts.suppliers} 家）`,
        isMultiSupplier: pkg.counts.suppliers > 1,
        projectScope: `全部项目（共 ${pkg.counts.projects} 个）`,
        versionLabel: formatVersionLabel(data.version),
        stats: [
          {
            label: '订单 / 明细',
            value: `${pkg.counts.orders} 单 / ${pkg.counts.orderItems} 行`,
            tone: 'blue',
          },
          {
            label: '库存流水 / 急货',
            value: `${pkg.counts.stockMovements} 条 / ${pkg.counts.urgentOrders} 急`,
            tone: 'emerald',
          },
          {
            label: '产品库 / SKU',
            value: `${pkg.counts.productMasters} 款 / ${pkg.counts.productSkus} 型号`,
            tone: 'indigo',
          },
          {
            label: '分色价 / 手工合并',
            value: `${pkg.counts.colorPriceCount} 价 / ${pkg.counts.manualMergedSkuCount} 合`,
            tone: 'indigo',
          },
          {
            label: '四库归档',
            value: `采${pkg.counts.poArchives} · 箱${pkg.counts.packingListArchives} · 账${pkg.counts.reconciliationArchives} · 票${pkg.counts.invoiceArchives}`,
            tone: 'amber',
          },
          {
            label: '内嵌原文件',
            value: `${pkg.counts.vaultFiles} 份 (${formatFileSize(pkg.counts.vaultTotalBytes)})`,
            tone: pkg.counts.vaultFiles > 0 ? 'emerald' : 'default',
          },
          {
            label: '日志 / 快照 / 预警',
            value: `${pkg.counts.operationLogs} / ${pkg.counts.versionSnapshots} / ${pkg.counts.alerts}`,
            tone: 'default',
          },
          {
            label: '账号 / 密码',
            value: `${pkg.counts.accounts} 账号 · ${pkg.counts.hasAdminPassword ? '含密码' : '未设密'}`,
            tone: 'default',
          },
        ],
        warnings: [
          '此迁移包包含系统内全部业务数据、多供应商分色报价、权限账号与操作密码及全部归档原件（Excel / PDF 发票 / 产品图），仅供系统备份或迁移使用，切勿直接发给供应商！',
        ],
        highlights: [
          `完整打包供应商（含编码/开票全称/固定税率）、项目、总订单、库存流水、急货表、产品库（含多供应商分色报价、手工合并同款与自定义颜色、CM 内外箱参数及缩略图）、开票目录（${pkg.counts.invoiceCatalog} 条）。`,
          `完整打包待审批排产（${pkg.counts.pendingImports} 批）、产品预审表（${pkg.counts.pendingProductBatches} 批）、四库归档（采购单/装箱单/对账单/发票）、操作日志（${pkg.counts.operationLogs} 条）、版本回退快照（${pkg.counts.versionSnapshots} 份）、账号权限及操作密码配置。`,
          `共内嵌 ${pkg.counts.vaultFiles} 份原始归档二进制文件（系统引用 ${refIds.size} 份），在任意全新空白浏览器导入此单文件即可 100% 还原全部数据并直接预览/下载历史原件。`,
        ],
        confirmLabel: '确认并下载完整迁移包',
        onConfirm: () => {
          triggerJsonDownload(fileName, pkg);
          showFeedback(
            'success',
            `已导出完整迁移包 V2（${pkg.counts.orders} 张订单、${pkg.counts.productMasters} 款产品/${pkg.counts.colorPriceCount} 条分色报价、${pkg.counts.vaultFiles} 份原始归档文件）。`
          );
        },
      });
    } finally {
      setPackingBackup(false);
    }
  };

  const handlePickBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsedJson = JSON.parse(text) as unknown;
      const result = parseFullBackupPackage(parsedJson);
      if (result.ok === false) {
        setPendingBackup(null);
        showFeedback('error', result.error);
        return;
      }
      setBackupFileName(file.name);
      setPendingBackup(result.backup);
    } catch {
      setPendingBackup(null);
      showFeedback('error', '无法解析该文件，请确认选择的是有效的 .json 备份文件。');
    }
  };

  const executeRestoreBackup = async () => {
    if (!pendingBackup) return;
    const res = await importFullBackup(pendingBackup);
    setPendingBackup(null);
    setBackupFileName('');
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  const handleExportSupplierJson = () => {
    if (!supplierPreview) return;
    const today = getTodayDateStr();
    const codeTag = supplierPreview.supplier.code ? `${supplierPreview.supplier.code}_` : '';
    const fileName = `供应商分系统数据包_${codeTag}${supplierPreview.supplier.name}_${today}.json`;

    setExportReview({
      title: `导出前审核 · 「${supplierPreview.supplier.name}」分系统数据包 V2`,
      exportType: '供应商分系统数据包（JSON V2）',
      fileName,
      supplierScope: `${supplierPreview.supplier.code ? `[${supplierPreview.supplier.code}] ` : ''}${supplierPreview.supplier.name}（税率 ${supplierPreview.supplier.taxRate}%）`,
      isMultiSupplier: false,
      projectScope: supplierPreview.projects.map((p) => p.code).join('、') || '无',
      versionLabel: formatVersionLabel(data.version),
      stats: [
        { label: '订单 / 明细', value: `${supplierPreview.summary.orderCount} 单 / ${supplierPreview.summary.itemCount} 行`, tone: 'indigo' },
        { label: '关联产品 / 报价', value: `${supplierPreview.summary.productMasterCount} 款 / ${supplierPreview.summary.colorQuoteCount} 价`, tone: 'blue' },
        { label: '流水 / 急货', value: `${supplierPreview.summary.movementCount} 条 / ${supplierPreview.summary.urgentCount} 急`, tone: 'amber' },
        { label: '累计入仓 / 在仓', value: `${supplierPreview.summary.totalIn} / ${supplierPreview.summary.totalStock}`, tone: 'emerald' },
        { label: '未交欠数', value: supplierPreview.summary.totalUnfulfilled, tone: 'amber' },
        {
          label: '四库归档',
          value: `采${supplierPreview.summary.poArchiveCount} · 箱${supplierPreview.summary.packingArchiveCount} · 账${supplierPreview.summary.reconciliationArchiveCount} · 票${supplierPreview.summary.invoiceArchiveCount}`,
          tone: 'default',
        },
      ],
      highlights: [
        `仅包含供应商「${supplierPreview.supplier.name}」的专属资料（编码、开票全称、固定税率 ${supplierPreview.supplier.taxRate}%）、订单、流水、急货清单、产品参数与该供应商独立分色报价及四库归档记录。`,
        '已严格隔离其他供应商的订单与报价数据，绝不泄露第三方工厂单价。',
      ],
      confirmLabel: '确认无误并导出',
      onConfirm: () => {
        triggerJsonDownload(fileName, supplierPreview);
        showFeedback(
          'success',
          `已导出「${supplierPreview.supplier.name}」分系统数据包（${supplierPreview.summary.orderCount} 单 / ${supplierPreview.summary.productMasterCount} 款产品 / ${supplierPreview.summary.colorQuoteCount} 条专属报价）。`
        );
      },
    });
  };

  const handleExportSupplierExcel = () => {
    if (!supplierPreview || supplierExcelSheets.length === 0) return;
    const today = getTodayDateStr();
    const codeTag = supplierPreview.supplier.code ? `${supplierPreview.supplier.code}_` : '';
    const fileName = `供应商综合对账与产品明细_${codeTag}${supplierPreview.supplier.name}_${today}.xlsx`;

    setExportReview({
      title: `导出前审核 · 「${supplierPreview.supplier.name}」多表 Excel 核对包`,
      exportType: `供应商综合明细（Excel · 共 ${supplierExcelSheets.length} 个工作表）`,
      fileName,
      supplierScope: `${supplierPreview.supplier.code ? `[${supplierPreview.supplier.code}] ` : ''}${supplierPreview.supplier.name}（税率 ${supplierPreview.supplier.taxRate}%）`,
      isMultiSupplier: false,
      projectScope: supplierPreview.projects.map((p) => p.code).join('、') || '无',
      versionLabel: formatVersionLabel(data.version),
      stats: [
        { label: '订单 / 明细', value: `${supplierPreview.summary.orderCount} 单 / ${supplierPreview.summary.itemCount} 行`, tone: 'indigo' },
        { label: '产品 / 专属报价', value: `${supplierPreview.summary.productMasterCount} 款 / ${supplierPreview.summary.colorQuoteCount} 价`, tone: 'blue' },
        { label: '急货条目', value: `${supplierPreview.summary.urgentCount} 条`, tone: 'amber' },
        { label: '累计入仓', value: supplierPreview.summary.totalIn, tone: 'blue' },
        { label: '累计装柜', value: supplierPreview.summary.totalOut, tone: 'emerald' },
        { label: '未交欠数', value: supplierPreview.summary.totalUnfulfilled, tone: 'amber' },
      ],
      highlights: [
        `包含工作表：${supplierExcelSheets.map((s) => `「${s.sheetName}」(${s.rows.length}行)`).join('、')}。`,
        `仅包含「${supplierPreview.supplier.name}」的订单、库存、急货及专属分色报价（含外箱/内盒 CM 尺寸与 ${supplierPreview.supplier.taxRate}% 含税开票价），严格隔离其他供应商数据。`,
      ],
      confirmLabel: '确认无误并导出',
      onConfirm: () => {
        exportMultiSheetExcel({
          fileName,
          sheets: supplierExcelSheets,
        });
        showFeedback(
          'success',
          `已导出「${supplierPreview.supplier.name}」多表 Excel（共 ${supplierExcelSheets.length} 个工作表），可直接发给供应商核对排产、产品参数与对账。`
        );
      },
    });
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4" data-testid="data-transfer-view">
      {/* 区域 1：全系统数据备份与迁移 */}
      <div
        className="bg-white border border-indigo-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden flex flex-col"
        data-testid="full-backup-panel"
      >
        <div className="px-5 py-4 bg-gradient-to-r from-indigo-50/90 to-blue-50/60 border-b border-indigo-200/80 flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-indigo-600 text-white inline-flex items-center justify-center shrink-0 shadow-xs">
            <DatabaseBackup className="w-5 h-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                全系统数据备份与迁移
              </h2>
              <span className="px-2 py-0.5 rounded bg-indigo-100 border border-indigo-200 text-indigo-800 text-[11px] font-mono font-bold">
                完整格式 V2
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              一键打包/还原全部业务数据（供应商编码与税率、订单流水、急货、产品库多供应商分色报价与手工合并关系、四库归档、待审批与预审、操作日志与快照、账号与操作密码）及全部原始 Excel / PDF 发票 / 产品图。
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4 flex-1 flex flex-col">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
              <div className="text-[11px] text-slate-500">供应商 / 项目</div>
              <div className="text-lg font-extrabold text-slate-900">
                {data.suppliers.length} / {data.projects.length}
              </div>
            </div>
            <div className="rounded-lg bg-blue-50/70 border border-blue-200 px-3 py-2">
              <div className="text-[11px] text-blue-700">采购单 / 明细</div>
              <div className="text-lg font-extrabold text-blue-900">
                {data.orders.length} / {data.orderItems.length}
              </div>
            </div>
            <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 px-3 py-2">
              <div className="text-[11px] text-emerald-700">库存流水 / 急货</div>
              <div className="text-lg font-extrabold text-emerald-900">
                {data.stockMovements.length} / {data.urgentOrders.length}
              </div>
            </div>
            <div className="rounded-lg bg-indigo-50/70 border border-indigo-200 px-3 py-2">
              <div className="text-[11px] text-indigo-700">产品库(主档/SKU)</div>
              <div className="text-lg font-extrabold text-indigo-900">
                {data.productMasters.length} / {data.productSkus.length}
              </div>
            </div>
            <div className="rounded-lg bg-violet-50/70 border border-violet-200 px-3 py-2">
              <div className="text-[11px] text-violet-700">分色报价 / 手工合并</div>
              <div className="text-lg font-extrabold text-violet-900">
                {catalogHighlights.colorPriceCount} / {catalogHighlights.manualMergedSkuCount}
              </div>
            </div>
            <div className="rounded-lg bg-sky-50/70 border border-sky-200 px-3 py-2">
              <div className="text-[11px] text-sky-700">采购单库 / 箱单库</div>
              <div className="text-lg font-extrabold text-sky-900">
                {data.poArchives.length} / {data.packingListArchives.length}
              </div>
            </div>
            <div className="rounded-lg bg-teal-50/70 border border-teal-200 px-3 py-2">
              <div className="text-[11px] text-teal-700">对账库 / 发票库</div>
              <div className="text-lg font-extrabold text-teal-900">
                {data.reconciliationArchives.length} / {data.invoiceArchives.length}
              </div>
            </div>
            <div className="rounded-lg bg-amber-50/80 border border-amber-300 px-3 py-2">
              <div className="text-[11px] text-amber-800 flex items-center gap-1">
                <HardDrive className="w-3 h-3" />
                原始文件库(含PDF)
              </div>
              <div className="text-base font-extrabold text-amber-950 leading-tight">
                {vaultStats.fileCount} 份
                <span className="block text-[10.5px] font-mono font-semibold text-amber-800">
                  {vaultStats.totalBytes > 0 ? formatFileSize(vaultStats.totalBytes) : '0 B'}
                </span>
              </div>
            </div>
          </div>

          {/* 其余已纳入迁移范围的系统配置与记录 */}
          <div className="rounded-lg bg-slate-50/90 border border-slate-200/90 px-3.5 py-2.5 text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1.5 tabular-nums">
            <span className="font-semibold text-slate-700 inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
              同步包含：
            </span>
            <span>
              待审批排产 <strong className="text-slate-900">{data.pendingImports.length}</strong>
            </span>
            <span>
              产品预审 <strong className="text-slate-900">{data.pendingProductBatches.length}</strong>
            </span>
            <span>
              开票目录 <strong className="text-slate-900">{invoiceCatalogCount}</strong>
            </span>
            <span>
              预警 <strong className="text-slate-900">{data.alerts.length}</strong>
            </span>
            <span>
              操作日志 <strong className="text-slate-900">{data.operationLogs.length}</strong>
            </span>
            <span>
              版本快照 <strong className="text-slate-900">{data.versionSnapshots.length}</strong>
            </span>
            <span>
              账号 <strong className="text-slate-900">{data.accounts.length}</strong>
            </span>
            <span>
              操作密码{' '}
              <strong className={data.adminPassword?.hash ? 'text-emerald-700' : 'text-slate-500'}>
                {data.adminPassword?.hash ? '已包含' : '未设置'}
              </strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={packingBackup}
              onClick={() => void handleExportFullBackup()}
              data-testid="export-full-backup-btn"
              className="h-10 px-5 rounded-lg bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-60 shadow-xs inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {packingBackup ? '正在打包原文件...' : '一键导出全部数据与原文件'}
            </button>

            <label className="h-10 px-5 rounded-lg border border-indigo-300 bg-indigo-50 text-indigo-900 text-sm font-bold hover:bg-indigo-100 inline-flex items-center gap-2 cursor-pointer">
              <Upload className="w-4 h-4" />
              一键导入恢复（兼容 V1/V2）
              <input
                type="file"
                accept=".json,application/json"
                data-testid="import-full-backup-input"
                onChange={(e) => void handlePickBackupFile(e)}
                className="sr-only"
              />
            </label>
          </div>

          {pendingBackup && (
            <div
              className="rounded-xl border-2 border-amber-300 bg-amber-50/80 p-4 space-y-3"
              data-testid="pending-backup-preview"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1 text-sm">
                  <div className="font-bold text-amber-950 flex flex-wrap items-center gap-2">
                    <span>
                      已校验完整迁移包：{backupFileName}（{formatVersionLabel(pendingBackup.version)}）
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-200/80 text-amber-950 text-[11px] font-mono">
                      格式 V{pendingBackup.schemaVersion}
                    </span>
                  </div>
                  <div className="text-amber-900 tabular-nums text-xs sm:text-sm leading-relaxed">
                    业务数据：{pendingBackup.counts.suppliers} 供应商 · {pendingBackup.counts.projects} 项目 ·{' '}
                    {pendingBackup.counts.orders} 订单 / {pendingBackup.counts.orderItems} 明细 ·{' '}
                    {pendingBackup.counts.stockMovements} 流水 · {pendingBackup.counts.urgentOrders} 急货
                  </div>
                  <div className="text-amber-900 tabular-nums text-xs sm:text-sm leading-relaxed">
                    产品与报价：{pendingBackup.counts.productMasters} 产品主档 /{' '}
                    {pendingBackup.counts.productSkus} SKU ·{' '}
                    <strong>{pendingBackup.counts.colorPriceCount} 条分色报价</strong> ·{' '}
                    {pendingBackup.counts.manualMergedSkuCount} 个手工合并型号 ·{' '}
                    {pendingBackup.counts.invoiceCatalog} 条开票目录
                  </div>
                  <div className="text-amber-900 tabular-nums text-xs sm:text-sm leading-relaxed">
                    四库与原件：采购单库 {pendingBackup.counts.poArchives} 份 · 装箱单库{' '}
                    {pendingBackup.counts.packingListArchives} 份 · 对账库{' '}
                    {pendingBackup.counts.reconciliationArchives} 份 · 发票库{' '}
                    {pendingBackup.counts.invoiceArchives} 份 · 内嵌原始文件{' '}
                    <strong>{pendingBackup.counts.vaultFiles} 份</strong>（
                    {formatFileSize(pendingBackup.counts.vaultTotalBytes)}）
                  </div>
                  <div className="text-amber-900 tabular-nums text-xs leading-relaxed">
                    系统记录：待审批 {pendingBackup.counts.pendingImports} · 预审{' '}
                    {pendingBackup.counts.pendingProductBatches} · 预警 {pendingBackup.counts.alerts} ·
                    操作日志 {pendingBackup.counts.operationLogs} · 版本快照{' '}
                    {pendingBackup.counts.versionSnapshots} · 账号 {pendingBackup.counts.accounts} ·
                    操作密码 {pendingBackup.counts.hasAdminPassword ? '含密码配置' : '未设置'}
                  </div>
                  <div className="text-xs text-amber-800">
                    导出时间：{formatIsoDateTime(pendingBackup.exportedAt)} · 覆盖前系统会自动保存当前版本快照，随时可在「预警日志 → 操作日志」回退。
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPasswordOpen(true)}
                  className="h-9 px-4 rounded-lg bg-amber-600 text-white text-sm font-bold hover:bg-amber-700 cursor-pointer"
                >
                  验证密码并完整恢复
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingBackup(null);
                    setBackupFileName('');
                  }}
                  className="h-9 px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-100 cursor-pointer"
                >
                  取消
                </button>
              </div>
            </div>
          )}

          <div className="mt-auto pt-2 text-xs text-slate-500 leading-relaxed">
            当前系统版本：<strong className="font-mono text-indigo-700">{formatVersionLabel(data.version)}</strong> · 迁移到新电脑或全新空白浏览器时，只需导入此单文件即可 100% 还原全部数据、手工合并同款关系、多供应商报价、操作日志、权限密码及历史原始文件。
          </div>
        </div>
      </div>

      {/* 区域 2：供应商分系统数据包导出 */}
      <div
        className="bg-white border border-emerald-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden flex flex-col"
        data-testid="supplier-export-panel"
      >
        <div className="px-5 py-4 bg-gradient-to-r from-emerald-50/90 to-teal-50/60 border-b border-emerald-200/80 flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-emerald-600 text-white inline-flex items-center justify-center shrink-0 shadow-xs">
            <Truck className="w-5 h-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                供应商分系统数据包导出
              </h2>
              <span className="px-2 py-0.5 rounded bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-mono font-bold">
                单厂严格隔离
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              按选定供应商单独打包订单、未交欠数、急货清单、入仓/装柜流水、该厂专属分色报价与产品内外箱参数（CM）及四库归档记录，绝不泄露其他工厂单价。
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4 flex-1 flex flex-col">
          {data.suppliers.length === 0 ? (
            <div className="rounded-xl bg-slate-50 border border-slate-200 py-10 text-center text-sm text-slate-500">
              当前还没有任何供应商。请先在「基础管理」新增供应商或导入订单后再导出。
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-800">选择要导出的供应商</span>
                  {data.suppliers.length > 5 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={supplierQuery}
                        onChange={(e) => setSupplierQuery(e.target.value)}
                        placeholder="搜供应商名或编码..."
                        aria-label="筛选供应商"
                        className="h-8 pl-8 pr-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                      />
                    </div>
                  )}
                </div>
                <select
                  aria-label="选择要导出的供应商"
                  value={effectiveSupplierId}
                  onChange={(e) => setSelectedSupplierId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-emerald-300 bg-emerald-50/40 text-sm sm:text-base font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                >
                  {filteredSuppliers.map((s) => {
                    const cnt = data.orders.filter((o) => o.supplierId === s.id).length;
                    const rate = normalizeTaxRate(s.taxRate ?? DEFAULT_TAX_RATE);
                    const codePrefix = s.code ? `[${s.code}] ` : '';
                    return (
                      <option key={s.id} value={s.id}>
                        {codePrefix}
                        {s.name}（税率 {rate}% · {cnt} 张订单{!s.active ? ' · 已停用' : ''}）
                      </option>
                    );
                  })}
                </select>
              </div>

              {supplierPreview && (
                <>
                  <div className="rounded-lg bg-emerald-50/60 border border-emerald-200/80 px-3.5 py-2 text-xs text-emerald-950 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span>
                      编码：
                      <strong className="font-mono">
                        {supplierPreview.supplier.code || '未填写'}
                      </strong>
                    </span>
                    <span>
                      固定税率：
                      <strong className="font-mono">{supplierPreview.supplier.taxRate}%</strong>
                    </span>
                    {supplierPreview.supplier.fullName && (
                      <span>
                        开票全称：<strong>{supplierPreview.supplier.fullName}</strong>
                      </span>
                    )}
                    {supplierPreview.supplier.contact && (
                      <span>联系人：{supplierPreview.supplier.contact}</span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 tabular-nums">
                    <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                      <div className="text-[11px] text-slate-500">订单数 / 型号明细</div>
                      <div className="text-lg font-extrabold text-slate-900">
                        {supplierPreview.summary.orderCount} / {supplierPreview.summary.itemCount}
                      </div>
                    </div>
                    <div className="rounded-lg bg-blue-50/70 border border-blue-200 px-3 py-2">
                      <div className="text-[11px] text-blue-700">累计入仓 / 在仓</div>
                      <div className="text-lg font-extrabold text-blue-900">
                        {supplierPreview.summary.totalIn} / {supplierPreview.summary.totalStock}
                      </div>
                    </div>
                    <div className="rounded-lg bg-amber-50/80 border border-amber-300 px-3 py-2">
                      <div className="text-[11px] text-amber-800">总未交欠数 / 急货</div>
                      <div className="text-lg font-extrabold text-amber-950">
                        {supplierPreview.summary.totalUnfulfilled} / {supplierPreview.summary.urgentCount}
                      </div>
                    </div>
                    <div className="rounded-lg bg-indigo-50/70 border border-indigo-200 px-3 py-2">
                      <div className="text-[11px] text-indigo-700">关联产品 / 专属报价</div>
                      <div className="text-lg font-extrabold text-indigo-900">
                        {supplierPreview.summary.productMasterCount} 款 /{' '}
                        {supplierPreview.summary.colorQuoteCount} 价
                      </div>
                    </div>
                    <div className="rounded-lg bg-sky-50/70 border border-sky-200 px-3 py-2">
                      <div className="text-[11px] text-sky-700">采购 / 箱单归档</div>
                      <div className="text-lg font-extrabold text-sky-900">
                        {supplierPreview.summary.poArchiveCount} /{' '}
                        {supplierPreview.summary.packingArchiveCount}
                      </div>
                    </div>
                    <div className="rounded-lg bg-teal-50/70 border border-teal-200 px-3 py-2">
                      <div className="text-[11px] text-teal-700">对账 / 发票归档</div>
                      <div className="text-lg font-extrabold text-teal-900">
                        {supplierPreview.summary.reconciliationArchiveCount} /{' '}
                        {supplierPreview.summary.invoiceArchiveCount}
                      </div>
                    </div>
                  </div>
                </>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={!supplierPreview}
                  onClick={handleExportSupplierJson}
                  data-testid="export-supplier-json-btn"
                  className="h-10 px-5 rounded-lg bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 shadow-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <FileJson className="w-4 h-4" />
                  导出供应商数据包（JSON）
                </button>
                <button
                  type="button"
                  disabled={!supplierPreview || supplierExcelSheets.length === 0}
                  onClick={handleExportSupplierExcel}
                  data-testid="export-supplier-excel-btn"
                  className="h-10 px-5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-900 text-sm font-bold hover:bg-emerald-100 inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  导出供应商综合表（Excel · {supplierExcelSheets.length} 表）
                </button>
              </div>
            </>
          )}

          <div className="mt-auto pt-2 text-xs text-slate-500 leading-relaxed">
            Excel 导出自动按工作表拆分「订单与库存明细」「产品参数与分色报价」「急货清单」「对账与发票汇总」，严格隔离其他供应商数据。
          </div>
        </div>
      </div>

      <PasswordModal
        open={passwordOpen}
        mode="verify"
        danger
        title="验证密码并覆盖恢复全部数据"
        subtitle="将使用所选备份文件替换当前系统全部业务数据、产品库、四库归档与配置（替换前会自动生成回退快照）。"
        confirmLabel="确认覆盖恢复"
        onClose={() => setPasswordOpen(false)}
        onVerified={executeRestoreBackup}
      />

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
