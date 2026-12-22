import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  DatabaseBackup,
  Download,
  FileJson,
  FileSpreadsheet,
  Truck,
  Upload,
} from 'lucide-react';
import { PasswordModal } from './PasswordModal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { useData } from '../context/DataContext';
import {
  buildFullBackupPackage,
  buildSupplierSubSystemPackage,
  parseFullBackupPackage,
  triggerJsonDownload,
  type FullBackupPackage,
} from '../utils/dataTransfer';
import { exportRowsToExcel } from '../utils/excelUtils';
import { getTodayDateStr } from '../utils/orderMath';
import { formatIsoDateTime, formatVersionLabel } from '../utils/adminSecurity';

export const DataTransferView: React.FC = () => {
  const { data, computedItems, importFullBackup, showFeedback } = useData();
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    () => data.suppliers[0]?.id || ''
  );
  const [pendingBackup, setPendingBackup] = useState<FullBackupPackage | null>(null);
  const [backupFileName, setBackupFileName] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);

  const effectiveSupplierId = data.suppliers.some((s) => s.id === selectedSupplierId)
    ? selectedSupplierId
    : data.suppliers[0]?.id || '';

  const supplierPreview = useMemo(() => {
    if (!effectiveSupplierId) return null;
    return buildSupplierSubSystemPackage(data, computedItems, effectiveSupplierId);
  }, [data, computedItems, effectiveSupplierId]);

  const handleExportFullBackup = () => {
    const pkg = buildFullBackupPackage(data);
    const today = getTodayDateStr();
    const fileName = `订单管理系统_全量备份_${formatVersionLabel(data.version)}_${today}.json`;

    setExportReview({
      title: '导出前审核 · 全系统数据备份包',
      exportType: '全量系统备份（JSON）',
      fileName,
      supplierScope: `全部供应商（共 ${pkg.counts.suppliers} 家）`,
      isMultiSupplier: pkg.counts.suppliers > 1,
      projectScope: `全部项目（共 ${pkg.counts.projects} 个）`,
      versionLabel: formatVersionLabel(data.version),
      stats: [
        { label: '供应商', value: `${pkg.counts.suppliers} 家`, tone: 'default' },
        { label: '采购订单', value: `${pkg.counts.orders} 单`, tone: 'blue' },
        { label: '型号明细', value: `${pkg.counts.orderItems} 行`, tone: 'indigo' },
        { label: '库存流水', value: `${pkg.counts.stockMovements} 条`, tone: 'emerald' },
        { label: '待审批批次', value: `${pkg.counts.pendingImports} 批`, tone: 'amber' },
        { label: '预警记录', value: `${pkg.counts.alerts} 条`, tone: pkg.counts.alerts > 0 ? 'rose' : 'default' },
      ],
      warnings: ['此文件包含系统内全部供应商与内部记录，仅供系统迁移备份使用，切勿直接发给供应商！'],
      highlights: ['包含供应商、项目、订单、库存流水、取消尾数、预警及待审批排产表。'],
      confirmLabel: '确认并下载全量备份',
      onConfirm: () => {
        triggerJsonDownload(fileName, pkg);
        showFeedback(
          'success',
          `已导出全量备份包（${pkg.counts.suppliers} 家供应商、${pkg.counts.orders} 张订单、${pkg.counts.stockMovements} 条流水）。`
        );
      },
    });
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
    const fileName = `供应商分系统数据包_${supplierPreview.supplier.name}_${today}.json`;

    setExportReview({
      title: `导出前审核 · 「${supplierPreview.supplier.name}」分系统数据包`,
      exportType: '供应商分系统数据包（JSON）',
      fileName,
      supplierScope: supplierPreview.supplier.name,
      isMultiSupplier: false,
      projectScope: supplierPreview.projects.map((p) => p.code).join('、') || '无',
      versionLabel: formatVersionLabel(data.version),
      stats: [
        { label: '订单数', value: `${supplierPreview.summary.orderCount} 单`, tone: 'indigo' },
        { label: '型号明细', value: `${supplierPreview.summary.itemCount} 行`, tone: 'default' },
        { label: '流水笔数', value: `${supplierPreview.summary.movementCount} 条`, tone: 'default' },
        { label: '累计入仓', value: supplierPreview.summary.totalIn, tone: 'blue' },
        { label: '在仓结余', value: supplierPreview.summary.totalStock, tone: 'emerald' },
        { label: '未交欠数', value: supplierPreview.summary.totalUnfulfilled, tone: 'amber' },
      ],
      highlights: [
        `仅包含供应商「${supplierPreview.supplier.name}」的订单与库存流水，不含其他供应商数据。`,
        '可直接导入供应商分系统用于查看排产、做箱单和核对发票。',
      ],
      confirmLabel: '确认无误并导出',
      onConfirm: () => {
        triggerJsonDownload(fileName, supplierPreview);
        showFeedback(
          'success',
          `已导出「${supplierPreview.supplier.name}」分系统数据包（${supplierPreview.summary.orderCount} 张订单 / ${supplierPreview.summary.itemCount} 行型号 / ${supplierPreview.summary.movementCount} 条流水）。`
        );
      },
    });
  };

  const handleExportSupplierExcel = () => {
    if (!supplierPreview) return;
    const today = getTodayDateStr();
    const fileName = `供应商订单与库存明细_${supplierPreview.supplier.name}_${today}.xlsx`;

    setExportReview({
      title: `导出前审核 · 「${supplierPreview.supplier.name}」Excel 对账表`,
      exportType: '供应商订单与库存明细（Excel）',
      fileName,
      supplierScope: supplierPreview.supplier.name,
      isMultiSupplier: false,
      projectScope: supplierPreview.projects.map((p) => p.code).join('、') || '无',
      versionLabel: formatVersionLabel(data.version),
      stats: [
        { label: '订单数', value: `${supplierPreview.summary.orderCount} 单`, tone: 'indigo' },
        { label: '型号明细', value: `${supplierPreview.summary.itemCount} 行`, tone: 'default' },
        { label: '订单总量', value: supplierPreview.summary.totalOrderQty, tone: 'default' },
        { label: '累计入仓', value: supplierPreview.summary.totalIn, tone: 'blue' },
        { label: '累计装柜', value: supplierPreview.summary.totalOut, tone: 'emerald' },
        { label: '未交欠数', value: supplierPreview.summary.totalUnfulfilled, tone: 'amber' },
      ],
      highlights: [
        `仅包含供应商「${supplierPreview.supplier.name}」的数据，不会泄露其他供应商订单信息。`,
        '包含采购单号、项目、型号、交期、入仓/装柜/在仓/欠数、逾期天数及备注。',
      ],
      confirmLabel: '确认无误并导出',
      onConfirm: () => {
        exportRowsToExcel({
          fileName,
          sheetName: '订单与库存明细',
          rows: supplierPreview.items.map((it) => ({
            供应商: supplierPreview.supplier.name,
            采购单号: it.orderNo,
            项目: it.projectCode,
            产品型号: it.modelCode,
            下单日期: it.orderDate,
            计划交货日期: it.plannedDeliveryDate,
            订单数量: it.orderQty,
            取消尾数: it.cancelledQty,
            有效订单: it.effectiveQty,
            累计入仓: it.totalIn,
            累计装柜: it.totalOut,
            当前在仓: it.currentStock,
            未交欠数: it.unfulfilledQty,
            逾期天数: it.overdueDays,
            状态: it.status,
            最近入仓: it.lastInDate,
            最近装柜: it.lastOutDate,
            备注: it.note,
          })),
        });
        showFeedback(
          'success',
          `已导出「${supplierPreview.supplier.name}」Excel 对账明细，方便供应商核对排产、做箱单与发票。`
        );
      },
    });
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {/* 区域 1：全系统数据备份与迁移 */}
      <div className="bg-white border border-indigo-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden flex flex-col">
        <div className="px-5 py-4 bg-gradient-to-r from-indigo-50/90 to-blue-50/60 border-b border-indigo-200/80 flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-indigo-600 text-white inline-flex items-center justify-center shrink-0 shadow-xs">
            <DatabaseBackup className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              全系统数据备份与迁移
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              一键导出/导入包含供应商、项目、订单、库存流水、取消尾数、预警及待审批排产表在内的全部数据。
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4 flex-1 flex flex-col">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
              <div className="text-[11px] text-slate-500">供应商</div>
              <div className="text-xl font-extrabold text-slate-900">{data.suppliers.length}</div>
            </div>
            <div className="rounded-lg bg-blue-50/70 border border-blue-200 px-3 py-2">
              <div className="text-[11px] text-blue-700">采购订单</div>
              <div className="text-xl font-extrabold text-blue-900">{data.orders.length}</div>
            </div>
            <div className="rounded-lg bg-indigo-50/70 border border-indigo-200 px-3 py-2">
              <div className="text-[11px] text-indigo-700">型号明细</div>
              <div className="text-xl font-extrabold text-indigo-900">{data.orderItems.length}</div>
            </div>
            <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 px-3 py-2">
              <div className="text-[11px] text-emerald-700">库存流水</div>
              <div className="text-xl font-extrabold text-emerald-900">{data.stockMovements.length}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleExportFullBackup}
              className="h-10 px-5 rounded-lg bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 shadow-xs inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              一键导出全部数据（JSON）
            </button>

            <label className="h-10 px-5 rounded-lg border border-indigo-300 bg-indigo-50 text-indigo-900 text-sm font-bold hover:bg-indigo-100 inline-flex items-center gap-2 cursor-pointer">
              <Upload className="w-4 h-4" />
              一键导入全部数据（JSON）
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handlePickBackupFile(e)}
                className="sr-only"
              />
            </label>
          </div>

          {pendingBackup && (
            <div className="rounded-xl border-2 border-amber-300 bg-amber-50/80 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1 text-sm">
                  <div className="font-bold text-amber-950">
                    已校验备份文件：{backupFileName}（{formatVersionLabel(pendingBackup.version)}）
                  </div>
                  <div className="text-amber-900 tabular-nums">
                    包含：{pendingBackup.counts.suppliers} 家供应商、
                    {pendingBackup.counts.orders} 张订单、
                    {pendingBackup.counts.orderItems} 行型号、
                    {pendingBackup.counts.stockMovements} 条库存流水、
                    {pendingBackup.counts.pendingImports} 批待审批排产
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
                  验证密码并覆盖恢复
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
            当前系统版本：<strong className="font-mono text-indigo-700">{formatVersionLabel(data.version)}</strong> · 迁移到新电脑或新浏览器时，只需导入导出的全量 JSON 文件即可完整还原。
          </div>
        </div>
      </div>

      {/* 区域 2：供应商分系统数据包导出 */}
      <div className="bg-white border border-emerald-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden flex flex-col">
        <div className="px-5 py-4 bg-gradient-to-r from-emerald-50/90 to-teal-50/60 border-b border-emerald-200/80 flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-emerald-600 text-white inline-flex items-center justify-center shrink-0 shadow-xs">
            <Truck className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              供应商分系统数据包导出
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              按选定供应商单独打包订单、未交欠数、入仓/装柜流水，供供应商分系统读取排产、制作箱单及核对发票。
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
              <label className="block">
                <span className="block text-sm font-bold text-slate-800 mb-1.5">选择要导出的供应商</span>
                <select
                  value={effectiveSupplierId}
                  onChange={(e) => setSelectedSupplierId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-emerald-300 bg-emerald-50/40 text-sm sm:text-base font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                >
                  {data.suppliers.map((s) => {
                    const cnt = data.orders.filter((o) => o.supplierId === s.id).length;
                    return (
                      <option key={s.id} value={s.id}>
                        {s.name}（{cnt} 张订单{!s.active ? ' · 已停用' : ''}）
                      </option>
                    );
                  })}
                </select>
              </label>

              {supplierPreview && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 tabular-nums">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                    <div className="text-[11px] text-slate-500">订单数 / 型号数</div>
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
                    <div className="text-[11px] text-amber-800">总未交欠数</div>
                    <div className="text-lg font-extrabold text-amber-950">
                      {supplierPreview.summary.totalUnfulfilled}
                    </div>
                  </div>
                  <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 px-3 py-2">
                    <div className="text-[11px] text-emerald-700">累计已装柜</div>
                    <div className="text-lg font-extrabold text-emerald-900">
                      {supplierPreview.summary.totalOut}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                    <div className="text-[11px] text-slate-500">订单总量</div>
                    <div className="text-lg font-extrabold text-slate-900">
                      {supplierPreview.summary.totalOrderQty}
                    </div>
                  </div>
                  <div className="rounded-lg bg-violet-50/70 border border-violet-200 px-3 py-2">
                    <div className="text-[11px] text-violet-700">库存流水笔数</div>
                    <div className="text-lg font-extrabold text-violet-900">
                      {supplierPreview.summary.movementCount}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={!supplierPreview}
                  onClick={handleExportSupplierJson}
                  className="h-10 px-5 rounded-lg bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 shadow-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <FileJson className="w-4 h-4" />
                  导出供应商数据包（JSON）
                </button>
                <button
                  type="button"
                  disabled={!supplierPreview || supplierPreview.items.length === 0}
                  onClick={handleExportSupplierExcel}
                  className="h-10 px-5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-900 text-sm font-bold hover:bg-emerald-100 inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  导出供应商对账表（Excel）
                </button>
              </div>
            </>
          )}

          <div className="mt-auto pt-2 text-xs text-slate-500 leading-relaxed">
            仅包含所选供应商的数据，不会泄露其他供应商的订单与库存明细。
          </div>
        </div>
      </div>

      <PasswordModal
        open={passwordOpen}
        mode="verify"
        danger
        title="验证密码并覆盖恢复全部数据"
        subtitle="将使用所选备份文件替换当前的供应商、订单与库存数据（替换前会自动生成回退快照）。"
        confirmLabel="确认覆盖恢复"
        onClose={() => setPasswordOpen(false)}
        onVerified={executeRestoreBackup}
      />

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </div>
  );
};
