import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  Package,
} from 'lucide-react';
import { useData } from '../context/DataContext';
import {
  buildPackingListExcelBuffer,
  buildProjectPackingListDrafts,
  type PackingListSelectionInput,
} from '../utils/packingListBuilder';
import { getTodayDateStr, makeSafeId } from '../utils/orderMath';
import { saveBinaryFile, triggerBinaryDownload } from '../utils/fileVault';
import { Modal } from './Modal';
import { PackingListSheetPreview } from './PackingListSheetPreview';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';

interface PackingListBuilderModalProps {
  open: boolean;
  onClose: () => void;
  selections: PackingListSelectionInput[];
  onGenerated?: () => void;
}

export const PackingListBuilderModal: React.FC<PackingListBuilderModalProps> = ({
  open,
  onClose,
  selections,
  onGenerated,
}) => {
  const { data, computedItems, savePackingListArchive, showFeedback } = useData();

  const [loadingDate, setLoadingDate] = useState<string>(() => getTodayDateStr());
  const [customSupplierCodes, setCustomSupplierCodes] = useState<Record<string, string>>({});
  const [activeGroupKey, setActiveGroupKey] = useState<string>('');
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);
  const [generating, setGenerating] = useState(false);

  const drafts = useMemo(
    () =>
      buildProjectPackingListDrafts({
        selections,
        computedItems,
        suppliers: data.suppliers,
        productSkus: data.productSkus,
        productMasters: data.productMasters,
        loadingDate,
        customSupplierCodes,
      }),
    [
      selections,
      computedItems,
      data.suppliers,
      data.productSkus,
      data.productMasters,
      loadingDate,
      customSupplierCodes,
    ]
  );

  useEffect(() => {
    if (drafts.length > 0 && !drafts.some((d) => d.groupKey === activeGroupKey)) {
      setActiveGroupKey(drafts[0].groupKey);
    }
  }, [drafts, activeGroupKey]);

  const activeDoc = drafts.find((d) => d.groupKey === activeGroupKey) || drafts[0] || null;

  const totalSummary = useMemo(
    () =>
      drafts.reduce(
        (acc, d) => ({
          boxes: acc.boxes + d.totalBoxes,
          qty: acc.qty + d.totalQty,
          cbm: Math.round((acc.cbm + d.totalVolumeCbm) * 100) / 100,
          missingCount: acc.missingCount + d.missingSpecsModels.length,
        }),
        { boxes: 0, qty: 0, cbm: 0, missingCount: 0 }
      ),
    [drafts]
  );

  const handleOpenConfirm = () => {
    if (drafts.length === 0) {
      showFeedback('error', '请至少填写 1 个有效发货数量后再生成装箱单');
      return;
    }

    const dateTag = loadingDate.replace(/-/g, '');
    const fileNames = drafts.map(
      (d) => `${d.supplierName}-${d.projectCode}装箱单${dateTag}.xlsx`
    );
    const uniqueSuppliers = Array.from(new Set(drafts.map((d) => d.supplierName)));
    const uniqueProjects = Array.from(new Set(drafts.map((d) => d.projectCode)));
    const missingWarnings = drafts
      .filter((d) => d.missingSpecsModels.length > 0)
      .map(
        (d) =>
          `${d.projectCode}装箱单中有 ${d.missingSpecsModels.length} 个型号在产品库尚未补全箱规/重量（${d.missingSpecsModels.slice(0, 4).join('、')}），将保留空白待补充。`
      );

    setExportReview({
      title: `导出前审核 · 一键生成 ${drafts.length} 张装箱单`,
      exportType:
        drafts.length > 1
          ? `按项目自动拆分生成 ${drafts.length} 张装箱单 Excel 并归档`
          : '固定格式装箱单 Excel 并自动归档至装箱单库',
      fileName: fileNames.join('；'),
      supplierScope: uniqueSuppliers.join('、'),
      isMultiSupplier: uniqueSuppliers.length > 1,
      projectScope: uniqueProjects.join('、'),
      stats: [
        { label: '生成装箱单张数', value: `${drafts.length} 张`, tone: 'indigo' },
        { label: '合计箱数', value: `${totalSummary.boxes} 箱`, tone: 'blue' },
        { label: '合计发货数量', value: totalSummary.qty, tone: 'emerald' },
        { label: '合计体积(CBM)', value: totalSummary.cbm.toFixed(2), tone: 'amber' },
      ],
      warnings: missingWarnings.length > 0 ? missingWarnings : undefined,
      highlights: [
        ...drafts.map(
          (d) =>
            `${d.title}（${d.supplierName}）：${d.items.length} 行型号 · 共 ${d.totalBoxes} 箱 · 发货 ${d.totalQty} 件 · 装箱号 ${d.items[0]?.cartonNoLabel || ''} 起`
        ),
        '生成装箱单仅方便工厂按单装箱，不会扣减或改动任何订单数量与仓库库存！',
      ],
      confirmLabel:
        drafts.length > 1 ? `确认并生成全部 ${drafts.length} 张装箱单` : '确认并生成装箱单 Excel',
      onConfirm: async () => {
        setGenerating(true);
        try {
          for (let i = 0; i < drafts.length; i += 1) {
            const doc = drafts[i];
            const fileName = `${doc.supplierName}-${doc.projectCode}装箱单${dateTag}.xlsx`;
            const buffer = await buildPackingListExcelBuffer(doc);
            const fileId = makeSafeId('pack_file');
            await saveBinaryFile(fileId, fileName, buffer);
            await savePackingListArchive({
              title: doc.title,
              projectCode: doc.projectCode,
              supplierId: doc.supplierId,
              supplierName: doc.supplierName,
              supplierFullName: doc.supplierFullName,
              supplierCode: doc.supplierCode,
              loadingDate: doc.loadingDate,
              yearMonth: doc.loadingDate.slice(0, 7),
              items: doc.items,
              totalBoxes: doc.totalBoxes,
              totalQty: doc.totalQty,
              totalVolumeCbm: doc.totalVolumeCbm,
              totalNetWeight: doc.totalNetWeight,
              totalGrossWeight: doc.totalGrossWeight,
              fileId,
              fileName,
              fileSize: buffer.byteLength,
            });
            triggerBinaryDownload(buffer, fileName);
            // Small stagger when downloading multiple files so browser accepts all downloads
            if (drafts.length > 1 && i < drafts.length - 1) {
              await new Promise((resolve) => window.setTimeout(resolve, 250));
            }
          }
          showFeedback(
            'success',
            `已成功生成并归档 ${drafts.length} 张装箱单（共 ${totalSummary.boxes} 箱 / ${totalSummary.qty} 件），可在左侧「装箱单库」随时查看或重新下载。未对库存与订单数据做任何改动。`
          );
          onGenerated?.();
          onClose();
        } catch (err) {
          showFeedback(
            'error',
            `生成装箱单失败：${err instanceof Error ? err.message : '未知错误'}`
          );
        } finally {
          setGenerating(false);
        }
      },
    });
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="full"
        title={`一键生成装箱单预览（自动拆分 ${drafts.length} 张项目箱单）`}
        subtitle="严格按项目独立成单、按「项目-供应商代码-起止箱号」顺延编号；仅用于工厂装箱参考，绝不修改库存和订单数。"
        footer={
          <>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold cursor-pointer"
            >
              返回修改数量
            </button>
            <button
              type="button"
              disabled={generating || drafts.length === 0}
              onClick={handleOpenConfirm}
              className="min-h-[40px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Download className="w-4 h-4" />
              {generating
                ? '正在生成并归档...'
                : drafts.length > 1
                  ? `一键生成全部 ${drafts.length} 张装箱单并归档`
                  : '一键生成装箱单 Excel 并归档'}
            </button>
          </>
        }
      >
        <div className="space-y-3.5">
          {/* 顶部参数控制栏 + 绝不改库存提示 */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-emerald-950">
              <Info className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                本工具仅用于生成固定格式装箱单并归档至「装箱单库」，<strong>不会扣减库存或更改订单数据</strong>。
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <CalendarDays className="w-4 h-4 text-rose-600" />
                <span>装柜日期：</span>
                <input
                  type="date"
                  value={loadingDate}
                  onChange={(e) => setLoadingDate(e.target.value)}
                  className="h-8 px-2 rounded-md border border-slate-300 bg-white font-mono text-xs text-slate-900"
                />
              </label>

              {activeDoc && (() => {
                const currentSupCode =
                  customSupplierCodes[activeDoc.supplierId] ?? activeDoc.supplierCode;
                const missingCode = !currentSupCode.trim();
                return (
                  <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <span>供应商代码(箱号前缀)：</span>
                    <input
                      type="text"
                      value={currentSupCode}
                      onChange={(e) =>
                        setCustomSupplierCodes((prev) => ({
                          ...prev,
                          [activeDoc.supplierId]: e.target.value.toUpperCase(),
                        }))
                      }
                      placeholder="如 0023A"
                      title={
                        missingCode
                          ? '该供应商尚未在基础管理中设置供应商编码，可在此直接填写用于装箱号前缀'
                          : '装箱号前缀中的供应商编码'
                      }
                      className={`w-24 h-8 px-2 rounded-md border font-mono text-xs font-bold uppercase text-slate-900 ${
                        missingCode
                          ? 'border-amber-400 bg-amber-50 ring-1 ring-amber-300'
                          : 'border-slate-300 bg-white'
                      }`}
                    />
                  </label>
                );
              })()}
            </div>
          </div>

          {/* 多项目自动拆分切换标签 */}
          {drafts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {drafts.map((doc) => {
                const active = activeDoc?.groupKey === doc.groupKey;
                return (
                  <button
                    key={doc.groupKey}
                    type="button"
                    onClick={() => setActiveGroupKey(doc.groupKey)}
                    className={`px-3.5 py-2 rounded-lg border text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-700 border-blue-700 text-white shadow-xs'
                        : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-white'
                    }`}
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>{doc.title}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[11px] font-mono ${
                        active ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {doc.supplierName} · {doc.totalBoxes}箱 / {doc.totalQty}件
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 缺产品参数提示 */}
          {activeDoc && activeDoc.missingSpecsModels.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                以下型号在「产品库」尚未补全完整箱规/重量（{activeDoc.missingSpecsModels.join('、')}），箱单中对应体积/重量将以现有参数计算，建议先到「产品库」导入旧箱单补全。
              </span>
            </div>
          )}

          {/* 预览正文 */}
          {activeDoc ? (
            <PackingListSheetPreview doc={activeDoc} />
          ) : (
            <div className="py-12 text-center text-slate-500">
              <Package className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              暂无可生成的装箱单，请先在未交数表勾选型号并填写发货数量。
            </div>
          )}

          {/* 汇总条 */}
          {drafts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-1">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                本次共将生成 {drafts.length} 张项目独立装箱单，合计 {totalSummary.boxes} 箱、
                {totalSummary.qty} 件、体积 {totalSummary.cbm.toFixed(2)} CBM
              </span>
              <span>装箱号自动按「项目-供应商代码-起始箱号-结束箱号」连续编码</span>
            </div>
          )}
        </div>
      </Modal>

      <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
    </>
  );
};
