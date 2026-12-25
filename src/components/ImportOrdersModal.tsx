import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  PlusCircle,
  Table2,
  Upload,
  X,
} from 'lucide-react';
import { Modal } from './Modal';
import { ExportReviewModal, type ExportReviewDetails } from './ExportReviewModal';
import { useData } from '../context/DataContext';
import {
  exportRowsToExcel,
  formatSheetFilterNotice,
  readSpreadsheetMatrix,
  type SheetFilterMeta,
} from '../utils/excelUtils';
import { addDaysToDate, getTodayDateStr, isValidDateStr, makeSafeId } from '../utils/orderMath';
import {
  buildWorkbookArrayBufferFromMatrix,
  formatFileSize,
  saveBinaryFile,
} from '../utils/fileVault';
import {
  parseOrderMatrix,
  type ParsedPOHeaderMeta,
  type ParsedPORow,
} from '../utils/poExcelParser';
import {
  parseMasterOrderMatrix,
  type ParsedMasterLedgerResult,
} from '../utils/masterOrderExcelParser';

interface ImportOrdersModalProps {
  open: boolean;
  initialMode?: 'po' | 'master';
  onClose: () => void;
  onSubmittedToReview?: () => void;
}

interface QueuedPOFile {
  id: string;
  fileName: string;
  sheetName: string;
  meta: ParsedPOHeaderMeta;
  overrideSupplier: string;
  overrideOrderNo: string;
  overrideProject: string;
  overrideDeliveryDate: string;
  overrideOrderDate: string;
  orderNote: string;
  rawRows: ParsedPORow[];
  filterMeta?: SheetFilterMeta;
  rawBuffer?: ArrayBuffer;
  fileSize?: number;
  mimeType?: string;
}

function buildSamplePOMatrix(): unknown[][] {
  return [
    ['AQ-PO20261020A', '', '', '', '', '', '', ''],
    ['', '订 购 单', '', '', '', '', '', ''],
    ['', 'PURCHASE ORDER', '', '', '', '', '', ''],
    ['Buyer 买方:', 'AQ', '', '', '', '', '', ''],
    ['Delivery交货日期:', '2026. 12. 15', '', '', '', '', '', ''],
    ['Explain说明:', '请按交货日期按时完成生产。', '', '', '', '', '', ''],
    ['1、目的仓：AQ', '', '', '', '', '', '', ''],
    ['2、按SKU型号贴对应的标签、包装(如右图)', '', '', '', '', '', '', ''],
    ['3、交货日期三天前需完成验货、及填写附表的装箱单', '', '', '', '', '', '', ''],
    ['SKU', '数量(套)', '规格及要求', '箱容', '备注', '厂商', '订单号', '箱数'],
    ['CH003.FD', '240', '', '40', '', '创想', 'AQ-PO20261020A', '6'],
    ['OX003.FD', '80', '', '40', '', '创想', 'AQ-PO20261020A', '2'],
    ['GM2147-1.SH', '48', '配GM-R2.HHS手持', '12', '', '创想', 'AQ-PO20261020A', '4'],
    ['GM2149.SH.N', '100', '', '10', '', '创想', 'AQ-PO20261020A', '10'],
    ['BU6201.TR', '60', '60CM', '20', '', '创想', 'AQ-PO20261020A', '3'],
    ['GM8013.TR', '400', '', '10', '', '创想', 'AQ-PO20261020A', '40'],
    ['OX8013.TR', '200', '', '40', '', '创想', 'AQ-PO20261020A', '5'],
    ['CH003.FD', '240', '', '40', '演示重复SKU自动标红', '创想', 'AQ-PO20261020A', '6'],
    ['合计:', '1368', '', '', '', '', '', ''],
    ['注：箱容是贵公司提供，装货时必须按箱容装箱，不能随便改变。', '', '', '', '', '', '', ''],
    ['条款：', '', '', '', '', '', '', ''],
    ['1、供方接此PO订单后，请在2天内签章确认并回传。', '', '', '', '', '', '', ''],
  ];
}

function buildSampleMasterLedgerMatrix(): unknown[][] {
  return [
    [
      '日期',
      '采购单号',
      '产品状态',
      '项目',
      '产品编号',
      '采购总数',
      '入库日期',
      '',
      '装柜日期',
      '',
      '装柜数（实出数）',
      '',
      '装柜总数',
      '',
      '',
      '入仓总数',
      '在仓数',
      '最新欠数',
      '备注',
    ],
    [
      '',
      '',
      '',
      '',
      '',
      '总数量',
      '一次',
      '二次',
      '一次',
      '二次',
      '3月14日',
      '7月22日',
      '',
      '1月14日',
      '6月25日',
      '',
      '2026/12/19在仓数',
      '最新总欠数',
      '',
    ],
    [
      '2025年12月2日',
      'NOR-PO20240514A',
      '已完结出货',
      'NOR',
      'SR47-1-N.06',
      96,
      '2026年1月14日',
      '2026年6月25日',
      '2026年3月14日',
      '2026年7月22日',
      48,
      48,
      96,
      48,
      48,
      96,
      0,
      0,
      '历史总表导入样例',
    ],
    [
      '2025年12月2日',
      'NOR-PO20240514A',
      '有尾数',
      'NOR',
      'SR47-1-N.10',
      120,
      '2026年6月25日',
      '',
      '2026年7月22日',
      '',
      '',
      50,
      50,
      '',
      80,
      80,
      30,
      40,
      '分批出货中',
    ],
    [
      '2025年10月14日',
      'AQ-PO20250814B',
      '取消尾数',
      'AQ',
      'BUCP003.FD',
      50,
      '2026年6月25日',
      '',
      '2026年7月22日',
      '',
      '',
      40,
      40,
      '',
      40,
      40,
      0,
      '取消尾数',
      '尾数10件取消',
    ],
    [
      '2026年2月1日',
      'MAC-PO20260225',
      '已完结在仓',
      'MAC',
      'AC63307B',
      100,
      '2026年6月25日',
      '',
      '',
      '',
      '',
      '',
      0,
      '',
      100,
      100,
      100,
      0,
      '',
    ],
    ['合计', '', '', '', '', 366, '', '', '', '', 48, 138, 186, 48, 268, 316, 130, 40, ''],
  ];
}

export const ImportOrdersModal: React.FC<ImportOrdersModalProps> = ({
  open,
  initialMode = 'po',
  onClose,
  onSubmittedToReview,
}) => {
  const { data, saveSupplier, submitPendingImport, showFeedback } = useData();
  const [importMode, setImportMode] = useState<'po' | 'master'>(initialMode);
  const [fileName, setFileName] = useState('');
  const [sheetName, setSheetName] = useState('');
  const [dragging, setDragging] = useState(false);

  // PO mode multi-file queue state
  const [queuedPOFiles, setQueuedPOFiles] = useState<QueuedPOFile[]>([]);
  const [activePOId, setActivePOId] = useState<string | null>(null);

  // Master Ledger mode state
  const [masterResult, setMasterResult] = useState<ParsedMasterLedgerResult | null>(null);
  const [masterFilterMeta, setMasterFilterMeta] = useState<SheetFilterMeta | null>(null);
  const [masterDefaultSupplierId, setMasterDefaultSupplierId] = useState<string>('');
  const [newSupplierName, setNewSupplierName] = useState('');

  const [importing, setImporting] = useState(false);
  const [exportReview, setExportReview] = useState<ExportReviewDetails | null>(null);

  useEffect(() => {
    if (open) {
      setImportMode(initialMode);
      if (!masterDefaultSupplierId && data.suppliers.length > 0) {
        const active = data.suppliers.find((s) => s.active) || data.suppliers[0];
        setMasterDefaultSupplierId(active.id);
      }
    }
  }, [open, initialMode, data.suppliers, masterDefaultSupplierId]);

  const resetAll = () => {
    setFileName('');
    setSheetName('');
    setDragging(false);
    setQueuedPOFiles([]);
    setActivePOId(null);
    setMasterResult(null);
    setMasterFilterMeta(null);
    setNewSupplierName('');
  };

  const handleClose = () => {
    resetAll();
    onClose();
  };

  const buildPOQueueEntry = (
    name: string,
    targetSheet: string,
    matrix: unknown[][],
    filterMeta?: SheetFilterMeta,
    rawFile?: { buffer: ArrayBuffer; size: number; mimeType: string }
  ): QueuedPOFile => {
    const result = parseOrderMatrix(matrix, name);
    return {
      id: makeSafeId('pofile'),
      fileName: name,
      sheetName: targetSheet,
      meta: result.meta,
      overrideSupplier: result.meta.supplierName,
      overrideOrderNo: result.meta.orderNo,
      overrideProject: result.meta.projectCode,
      overrideDeliveryDate: result.meta.plannedDeliveryDate,
      overrideOrderDate: result.meta.orderDate || getTodayDateStr(),
      orderNote: result.meta.orderNote,
      rawRows: result.rows,
      filterMeta,
      rawBuffer: rawFile?.buffer,
      fileSize: rawFile?.size,
      mimeType: rawFile?.mimeType,
    };
  };

  const applyPOMatrix = (
    name: string,
    targetSheet: string,
    matrix: unknown[][],
    filterMeta?: SheetFilterMeta
  ) => {
    const sampleBuffer = buildWorkbookArrayBufferFromMatrix(matrix, targetSheet);
    const entry = buildPOQueueEntry(name, targetSheet, matrix, filterMeta, {
      buffer: sampleBuffer,
      size: sampleBuffer.byteLength,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    setMasterResult(null);
    setMasterFilterMeta(null);
    setQueuedPOFiles((prev) => [...prev, entry]);
    setActivePOId(entry.id);
    setFileName(name);
    setSheetName(targetSheet);

    if (entry.meta.headerRowIndex === 0) {
      showFeedback('error', `「${name}」没找到订购单表头（需要包含 SKU/型号 和 数量 列），请确认是不是采购单 Excel。`);
    } else if (entry.rawRows.length === 0) {
      showFeedback('warning', `「${name}」已识别表头，但下面没有读到有效商品行，请检查文件。`);
    }
  };

  const updateActivePO = (patch: Partial<QueuedPOFile>) => {
    if (!activePOId) return;
    setQueuedPOFiles((prev) => prev.map((f) => (f.id === activePOId ? { ...f, ...patch } : f)));
  };

  const removePOFile = (id: string) => {
    setQueuedPOFiles((prev) => {
      const next = prev.filter((f) => f.id !== id);
      if (activePOId === id) {
        setActivePOId(next.length > 0 ? next[0].id : null);
      }
      return next;
    });
  };

  const applyMasterMatrix = (
    name: string,
    targetSheet: string,
    matrix: unknown[][],
    filterMeta?: SheetFilterMeta
  ) => {
    const result = parseMasterOrderMatrix(matrix);
    setFileName(name);
    setSheetName(targetSheet);
    setMasterResult(result);
    setMasterFilterMeta(filterMeta ?? null);
    setQueuedPOFiles([]);
    setActivePOId(null);
    if (!masterDefaultSupplierId && data.suppliers.length > 0) {
      const active = data.suppliers.find((s) => s.active) || data.suppliers[0];
      setMasterDefaultSupplierId(active.id);
    }
    if (!result.detected) {
      showFeedback('error', '没有识别到“总订单表”格式，请确认包含 采购单号、产品编号 和 采购总数 列。');
    } else if (result.rows.length === 0) {
      showFeedback('warning', '已识别表头，但没有读到有效订单数据行。');
    }
  };

  const processFiles = async (fileList: File[]) => {
    if (!fileList.length) return;
    if (importMode === 'master') {
      const file = fileList[0];
      try {
        const { sheetName: targetSheet, matrix, filterMeta } = await readSpreadsheetMatrix(file);
        applyMasterMatrix(file.name, targetSheet, matrix, filterMeta);
      } catch {
        showFeedback('error', '读取 Excel 文件失败，请确认文件没有加密且格式为 .xlsx / .xls / .csv。');
      }
      return;
    }

    // PO 模式：支持一次解析多张采购单
    const addedEntries: QueuedPOFile[] = [];
    const failedNames: string[] = [];
    let switchedToMaster = false;

    for (const file of fileList) {
      try {
        const [rawBuffer, parsedSheet] = await Promise.all([
          file.arrayBuffer(),
          readSpreadsheetMatrix(file),
        ]);
        const { sheetName: targetSheet, matrix, filterMeta } = parsedSheet;
        if (fileList.length === 1 && queuedPOFiles.length === 0) {
          const probeMaster = parseMasterOrderMatrix(matrix);
          const hasMasterSignals =
            probeMaster.detected &&
            (probeMaster.outDateColCount > 0 ||
              probeMaster.inDateColCount > 0 ||
              probeMaster.matchedColumns.includes('装柜总数') ||
              probeMaster.matchedColumns.includes('入仓总数') ||
              probeMaster.matchedColumns.includes('产品状态'));
          if (hasMasterSignals && probeMaster.orderCount >= 2) {
            setImportMode('master');
            showFeedback('success', '已自动识别为“手工总订单表”格式，已切换到对应导入模式。');
            applyMasterMatrix(file.name, targetSheet, matrix, filterMeta);
            switchedToMaster = true;
            break;
          }
        }
        addedEntries.push(
          buildPOQueueEntry(file.name, targetSheet, matrix, filterMeta, {
            buffer: rawBuffer,
            size: file.size || rawBuffer.byteLength,
            mimeType:
              file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          })
        );
      } catch {
        failedNames.push(file.name);
      }
    }

    if (switchedToMaster) return;

    if (addedEntries.length > 0) {
      setMasterResult(null);
      setQueuedPOFiles((prev) => [...prev, ...addedEntries]);
      setActivePOId(addedEntries[addedEntries.length - 1].id);
      setFileName(
        addedEntries.length === 1
          ? addedEntries[0].fileName
          : `共 ${addedEntries.length} 个采购单文件`
      );
      setSheetName(addedEntries.length === 1 ? addedEntries[0].sheetName : '');

      const noHeaderFiles = addedEntries.filter((e) => e.meta.headerRowIndex === 0);
      if (noHeaderFiles.length > 0) {
        showFeedback(
          'warning',
          `已加入 ${addedEntries.length} 个文件，其中 ${noHeaderFiles.map((x) => x.fileName).join('、')} 未识别到订购单表头。`
        );
      } else if (addedEntries.length > 1) {
        showFeedback('success', `已批量读取 ${addedEntries.length} 张采购单 Excel，可逐张预览核对后统一提交至待审批排产表。`);
      }
    }

    if (failedNames.length > 0) {
      showFeedback('error', `以下文件读取失败：${failedNames.join('、')}，请确认未加密且为 .xlsx / .xls / .csv。`);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (!files.length) return;
    await processFiles(files);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const files = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (!files.length) return;
    await processFiles(files);
  };

  // === PO mode multi-file preview ===
  const poPreviewByFile = useMemo(() => {
    const existingItemKeys = new Set(
      data.orderItems.map(
        (i) => `${i.supplierName}::${i.orderNo.toUpperCase()}::${i.modelCode.toUpperCase()}`
      )
    );
    const existingOrderKeys = new Set(
      data.orders.map((o) => `${o.supplierName}::${o.orderNo.toUpperCase()}`)
    );
    const pendingItemKeys = new Set<string>();
    for (const p of data.pendingImports) {
      if (p.payload.kind === 'po' || p.payload.kind === 'master') {
        for (const r of p.payload.rows) {
          pendingItemKeys.add(`${r.supplierName}::${r.orderNo.toUpperCase()}::${r.modelCode.toUpperCase()}`);
        }
      }
    }
    const crossFileSeenKeys = new Set<string>();

    return queuedPOFiles.map((file) => {
      const fileSeenKeys = new Set<string>();
      const rows = file.rawRows.map((row) => {
        const supplierName = (file.overrideSupplier || row.supplierName).trim();
        const orderNo = (file.overrideOrderNo || row.orderNo).trim().toUpperCase();
        const projectCode = (file.overrideProject || row.projectCode || 'AQ').trim().toUpperCase();
        const orderDate = row.orderDate || file.overrideOrderDate || getTodayDateStr();
        const plannedDeliveryDate =
          file.overrideDeliveryDate ||
          row.plannedDeliveryDate ||
          (isValidDateStr(orderDate) ? addDaysToDate(orderDate, 90) : '');
        const qty = Number(row.orderQtyRaw);
        const errors: string[] = [];

        const supplier = data.suppliers.find((s) => s.name === supplierName);
        if (!supplierName) errors.push('缺少供应商');
        else if (!supplier) errors.push(`供应商“${supplierName}”不存在`);

        if (!orderNo) errors.push('缺少订单号');
        if (!row.modelCode.trim()) errors.push('缺少 SKU/型号');
        if (!Number.isFinite(qty) || qty <= 0) errors.push('数量不是正数');
        if (!isValidDateStr(orderDate)) errors.push('下单日期格式错');
        if (!isValidDateStr(plannedDeliveryDate)) errors.push('交货日期格式错');

        const itemKey = `${supplierName}::${orderNo}::${row.modelCode.trim().toUpperCase()}`;
        if (row.modelCode.trim() && fileSeenKeys.has(itemKey)) {
          errors.push('表内 SKU/型号重复');
        } else if (row.modelCode.trim() && crossFileSeenKeys.has(itemKey)) {
          errors.push('与其他已选采购单重复');
        }
        fileSeenKeys.add(itemKey);

        if (existingItemKeys.has(itemKey)) {
          errors.push('订单号与型号已存在（跳过）');
        } else if (pendingItemKeys.has(itemKey)) {
          errors.push('待审批排产表中已存在同订单+型号');
        } else if (existingOrderKeys.has(`${supplierName}::${orderNo}`)) {
          errors.push('该订单号已存在，如需加型号请先打开旧订单核对');
        }

        return {
          ...row,
          supplierId: supplier?.id || '',
          supplierName,
          orderNo,
          projectCode,
          orderDate,
          plannedDeliveryDate,
          qty,
          errors,
          missingSupplier: Boolean(supplierName && !supplier),
        };
      });

      for (const r of rows) {
        if (r.modelCode.trim() && r.orderNo) {
          crossFileSeenKeys.add(`${r.supplierName}::${r.orderNo}::${r.modelCode.trim().toUpperCase()}`);
        }
      }

      const validRows = rows.filter((r) => r.errors.length === 0);
      const errorRows = rows.filter((r) => r.errors.length > 0);
      const validQtySum = validRows.reduce((s, r) => s + (Number.isFinite(r.qty) ? r.qty : 0), 0);
      const allParsedQtySum = rows.reduce(
        (s, r) => s + (Number.isFinite(r.qty) && r.qty > 0 ? r.qty : 0),
        0
      );
      return {
        file,
        rows,
        validRows,
        errorRows,
        validQtySum,
        allParsedQtySum,
      };
    });
  }, [queuedPOFiles, data.suppliers, data.orderItems, data.orders, data.pendingImports]);

  const activePOPreview = useMemo(
    () =>
      poPreviewByFile.find((p) => p.file.id === activePOId) || poPreviewByFile[0] || null,
    [poPreviewByFile, activePOId]
  );

  const activePOFile = activePOPreview?.file || null;
  const parseMeta = activePOFile?.meta || null;
  const previewRows = activePOPreview?.rows || [];
  const validRows = activePOPreview?.validRows || [];
  const errorRows = activePOPreview?.errorRows || [];
  const validQtySum = activePOPreview?.validQtySum || 0;
  const allParsedQtySum = activePOPreview?.allParsedQtySum || 0;
  const declaredTotal = parseMeta?.sheetDeclaredTotal ?? null;
  const declaredMatchesAll = declaredTotal !== null && Math.abs(allParsedQtySum - declaredTotal) < 0.001;

  const totalPOValidFiles = poPreviewByFile.filter((p) => p.validRows.length > 0);
  const totalPOValidRows = poPreviewByFile.reduce((s, p) => s + p.validRows.length, 0);
  const totalPOErrorRows = poPreviewByFile.reduce((s, p) => s + p.errorRows.length, 0);
  const totalPOValidQty = poPreviewByFile.reduce((s, p) => s + p.validQtySum, 0);
  const missingSuppliers = Array.from(
    new Set(
      poPreviewByFile.flatMap((p) =>
        p.rows.filter((r) => r.missingSupplier).map((r) => r.supplierName)
      )
    )
  );

  // === Master Ledger mode preview ===
  const masterDefaultSupplier = data.suppliers.find((s) => s.id === masterDefaultSupplierId);

  const masterPreviewRows = useMemo(() => {
    if (!masterResult) return [];
    const existingItemKeys = new Set(
      data.orderItems.map(
        (i) => `${i.supplierId}::${(i.orderNo || '').toUpperCase()}::${(i.modelCode || '').toUpperCase()}`
      )
    );
    const seenKeys = new Set<string>();

    return masterResult.rows.map((row) => {
      const matchedSup = row.supplierName
        ? data.suppliers.find((s) => s.name === row.supplierName)
        : masterDefaultSupplier;
      const supplierId = matchedSup?.id || '';
      const supplierName = matchedSup?.name || row.supplierName || '';
      const errors: string[] = [];

      if (!supplierId) {
        errors.push(row.supplierName ? `找不到供应商“${row.supplierName}”` : '请先选择默认供应商');
      }

      const itemKey = `${supplierId}::${row.orderNo.toUpperCase()}::${row.modelCode.toUpperCase()}`;
      if (supplierId && existingItemKeys.has(itemKey)) {
        errors.push('系统已存在该订单号+型号（自动跳过）');
      } else if (supplierId && seenKeys.has(itemKey)) {
        errors.push('表内同订单号+型号重复（自动跳过）');
      }
      if (supplierId) seenKeys.add(itemKey);

      const inSum = row.movements
        .filter((m) => m.type === '入仓')
        .reduce((s, m) => s + m.qty, 0);
      const outSum = row.movements
        .filter((m) => m.type === '装柜')
        .reduce((s, m) => s + m.qty, 0);
      const stockCalc = inSum - outSum;
      const unfulfilledCalc = Math.max(0, row.orderQty - row.cancelledQty - inSum);

      return {
        ...row,
        supplierId,
        supplierName,
        inSum,
        outSum,
        stockCalc,
        unfulfilledCalc,
        errors,
      };
    });
  }, [masterResult, data.suppliers, data.orderItems, masterDefaultSupplier]);

  const masterValidRows = masterPreviewRows.filter((r) => r.errors.length === 0);
  const masterSkippedRows = masterPreviewRows.filter((r) => r.errors.length > 0);
  const masterValidOrderCount = new Set(masterValidRows.map((r) => r.orderNo)).size;
  const masterValidMoveCount = masterValidRows.reduce((s, r) => s + r.movements.length, 0);
  const masterValidCancelledCount = masterValidRows.filter((r) => r.cancelledQty > 0).length;

  const handleQuickAddSupplier = async (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const res = await saveSupplier({ name: clean, contact: '', phone: '', note: '导入时快速新增', active: true });
    if (res.ok) {
      showFeedback('success', res.message);
      setNewSupplierName('');
    } else {
      showFeedback('error', res.message);
    }
  };

  const handleDownloadErrors = () => {
    const allErrors = poPreviewByFile.flatMap((p) =>
      p.errorRows.map((r) => ({ fileName: p.file.fileName, ...r }))
    );
    if (!allErrors.length) return;
    const exportName = `订单导入错误行_${getTodayDateStr()}.xlsx`;
    const suppliers = Array.from(new Set(allErrors.map((r) => r.supplierName).filter(Boolean)));
    setExportReview({
      title: '导出前审核 · 订单导入错误行',
      exportType: '导入错误行清单（Excel）',
      fileName: exportName,
      supplierScope: suppliers.length ? suppliers.join('、') : '未识别',
      isMultiSupplier: suppliers.length > 1,
      stats: [
        { label: '错误/跳过行数', value: `${allErrors.length} 行`, tone: 'rose' },
        { label: '涉及订单号', value: `${new Set(allErrors.map((r) => r.orderNo).filter(Boolean)).size} 个`, tone: 'default' },
      ],
      highlights: ['包含来源文件、行号、厂商、订单号、SKU、数量及具体错误原因，方便核对修正。'],
      confirmLabel: '确认下载',
      onConfirm: () => {
        exportRowsToExcel({
          fileName: exportName,
          sheetName: '错误行',
          rows: allErrors.map((r) => ({
            来源文件: r.fileName,
            行号: r.rowIndex,
            厂商: r.supplierName,
            订单号: r.orderNo,
            项目: r.projectCode,
            SKU: r.modelCode,
            数量: r.orderQtyRaw,
            规格及要求: r.spec,
            箱容: r.packCapacity,
            箱数: r.boxCount,
            错误原因: r.errors.join('；'),
          })),
        });
      },
    });
  };

  const handleConfirmPOImport = async () => {
    if (!totalPOValidFiles.length) return;
    setImporting(true);
    try {
      let submittedFiles = 0;
      let submittedRows = 0;
      let firstError = '';
      for (const entry of totalPOValidFiles) {
        let sourceFileId: string | undefined;
        let sourceFileSize: number | undefined;
        let sourceFileMimeType: string | undefined;
        if (entry.file.rawBuffer) {
          const newFileId = makeSafeId('pofile');
          const saved = await saveBinaryFile(
            newFileId,
            entry.file.fileName || '采购单导入.xlsx',
            entry.file.rawBuffer,
            entry.file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          );
          sourceFileId = saved.id;
          sourceFileSize = saved.size;
          sourceFileMimeType = saved.mimeType;
        }
        const res = await submitPendingImport({
          importType: '订单导入',
          fileName: entry.file.fileName || '采购单导入.xlsx',
          supplierName: entry.file.overrideSupplier || entry.validRows[0].supplierName,
          orderNo: entry.file.overrideOrderNo || entry.validRows[0].orderNo,
          errorCount: entry.errorRows.length,
          sourceFileId,
          sourceFileSize,
          sourceFileMimeType,
          payload: {
            kind: 'po',
            orderNote: entry.file.orderNote.trim(),
            rows: entry.validRows.map((r) => ({
              rowId: makeSafeId('prow'),
              supplierId: r.supplierId,
              supplierName: r.supplierName,
              orderNo: r.orderNo,
              orderDate: r.orderDate,
              plannedDeliveryDate: r.plannedDeliveryDate,
              projectCode: r.projectCode,
              modelCode: r.modelCode.trim(),
              orderQty: r.qty,
              note: r.note,
            })),
          },
        });
        if (res.ok) {
          submittedFiles += 1;
          submittedRows += entry.validRows.length;
        } else if (!firstError) {
          firstError = res.message;
        }
      }
      if (submittedFiles > 0) {
        showFeedback(
          'success',
          `已批量提交 ${submittedFiles} 张采购单（共 ${submittedRows} 行）及原始 Excel 文件至「报表 → 待审批排产表」，审批通过后将自动归档至「采购订单库」。`
        );
        handleClose();
        if (onSubmittedToReview) onSubmittedToReview();
      } else {
        showFeedback('error', firstError || '提交失败，请重试。');
      }
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmMasterImport = async () => {
    if (!masterValidRows.length) return;
    setImporting(true);
    try {
      const uniqueOrders = new Set(masterValidRows.map((r) => r.orderNo));
      const res = await submitPendingImport({
        importType: '总订单表导入',
        fileName: fileName || '总订单表导入.xlsx',
        supplierName: masterDefaultSupplier?.name || masterValidRows[0].supplierName,
        orderNo: uniqueOrders.size === 1 ? masterValidRows[0].orderNo : `共 ${uniqueOrders.size} 张单`,
        errorCount: masterSkippedRows.length,
        payload: {
          kind: 'master',
          rows: masterValidRows.map((r) => ({
            rowId: makeSafeId('mrow'),
            supplierId: r.supplierId,
            supplierName: r.supplierName,
            orderNo: r.orderNo,
            orderDate: r.orderDate,
            plannedDeliveryDate: r.plannedDeliveryDate,
            projectCode: r.projectCode,
            modelCode: r.modelCode,
            orderQty: r.orderQty,
            cancelledQty: r.cancelledQty,
            note: r.note,
            movements: r.movements,
          })),
        },
      });
      if (res.ok) {
        showFeedback('success', res.message);
        handleClose();
        if (onSubmittedToReview) onSubmittedToReview();
      } else {
        showFeedback('error', res.message);
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <>
    <Modal
      open={open}
      onClose={handleClose}
      size="xl"
      title={importMode === 'master' ? '导入总订单表（手工 Excel 格式）' : '导入订单（支持多张采购单批量导入）'}
      subtitle={
        importMode === 'master'
          ? '直接上传现有的手工对账总表 Excel，先进入「报表 → 待审批排产表」确认后再流入正式表。'
          : '支持一次多选或拖入多张采购单 Excel，自动识别 SKU、数量(套)、厂商、订单号等，审批通过后正式流入未交数表和总订单表。'
      }
      footer={
        <>
          {importMode === 'po' && totalPOErrorRows > 0 && (
            <button
              type="button"
              onClick={handleDownloadErrors}
              className="min-h-[42px] px-4 py-2 rounded-lg border border-red-300 bg-red-50 text-red-900 text-sm font-semibold hover:bg-red-100 inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              下载错误行 Excel（{totalPOErrorRows}）
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[42px] px-5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-100 cursor-pointer"
          >
            关闭
          </button>
          {importMode === 'po' ? (
            <button
              type="button"
              disabled={!totalPOValidFiles.length || importing}
              onClick={handleConfirmPOImport}
              className="min-h-[42px] px-6 py-2 rounded-lg bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
            >
              {importing
                ? '提交中...'
                : totalPOValidFiles.length > 1
                  ? `批量提交至待审批排产表（${totalPOValidFiles.length} 张单 / ${totalPOValidRows} 行）`
                  : `提交至待审批排产表（${totalPOValidRows} 行）`}
            </button>
          ) : (
            <button
              type="button"
              disabled={!masterValidRows.length || importing}
              onClick={handleConfirmMasterImport}
              className="min-h-[42px] px-6 py-2 rounded-lg bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
            >
              {importing
                ? '提交中...'
                : `提交至待审批排产表（${masterValidOrderCount} 张单 / ${masterValidRows.length} 行）`}
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {/* 模式切换 */}
        <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200 gap-1">
          <button
            type="button"
            onClick={() => {
              setImportMode('po');
              resetAll();
            }}
            className={`px-4 py-2 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
              importMode === 'po'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-white'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
            采购订单（支持多张 PO）
          </button>
          <button
            type="button"
            onClick={() => {
              setImportMode('master');
              resetAll();
            }}
            className={`px-4 py-2 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
              importMode === 'master'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-white'
            }`}
          >
            <Table2 className="w-4 h-4" />
            总订单表（手工 Excel 格式）
          </button>
        </div>

        {/* 上传拖放区 */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-wrap items-center gap-3 p-4 rounded-xl border-2 border-dashed transition-colors ${
            dragging
              ? importMode === 'master'
                ? 'border-indigo-600 bg-indigo-50'
                : 'border-blue-600 bg-blue-50'
              : 'border-slate-300 bg-slate-50'
          }`}
        >
          <label
            className={`min-h-[44px] px-5 py-2 rounded-lg text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer ${
              importMode === 'master'
                ? 'bg-indigo-700 hover:bg-indigo-800'
                : 'bg-blue-700 hover:bg-blue-800'
            }`}
          >
            <Upload className="w-4 h-4" />
            {importMode === 'master' ? '选择总订单表 Excel' : '选择采购单 Excel（可多选）'}
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              multiple={importMode === 'po'}
              onChange={handleFileChange}
              className="sr-only"
            />
          </label>

          {importMode === 'po' ? (
            <button
              type="button"
              onClick={() => applyPOMatrix('AQ-PO20261020A -创想.xlsx', 'PO', buildSamplePOMatrix())}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-100 inline-flex items-center gap-2 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              加入订购单样例试算：AQ-PO20261020A
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                applyMasterMatrix('历史总订单对账表_样例.xlsx', 'Sheet1', buildSampleMasterLedgerMatrix())
              }
              className="min-h-[44px] px-4 py-2 rounded-lg border border-indigo-300 bg-white text-indigo-900 text-sm font-medium hover:bg-indigo-50 inline-flex items-center gap-2 cursor-pointer"
            >
              <Table2 className="w-4 h-4 text-indigo-700" />
              用总订单表样例试算（含入仓/装柜/取消尾数）
            </button>
          )}

          <span className="text-xs sm:text-sm text-slate-600">
            {importMode === 'po'
              ? '支持按住 Ctrl/Shift 多选或一次拖入多个 .xlsx / .xls / .csv 文件'
              : '支持直接拖拽 .xlsx / .xls / .csv 到这里'}
          </span>
          {importMode === 'master' && fileName && (
            <span className="text-xs sm:text-sm font-mono text-slate-700 ml-auto">
              当前文件：{fileName}
              {sheetName ? `（${sheetName}）` : ''}
            </span>
          )}
          {importMode === 'po' && poPreviewByFile.length > 0 && (
            <span className="text-xs sm:text-sm font-semibold text-blue-900 ml-auto tabular-nums">
              已选 {poPreviewByFile.length} 张 · 可导入 {totalPOValidRows} 行 / {totalPOValidQty.toLocaleString()} 套
            </span>
          )}
        </div>

        {/* === 模式 1：多张 PO 队列栏 === */}
        {importMode === 'po' && poPreviewByFile.length > 0 && (
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-800">
                已加入待导入队列（{poPreviewByFile.length} 张采购单，点击可切换核对与修改）：
              </span>
              {poPreviewByFile.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setQueuedPOFiles([]);
                    setActivePOId(null);
                  }}
                  className="text-rose-700 font-semibold hover:underline cursor-pointer"
                >
                  清空队列
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {poPreviewByFile.map((entry) => {
                const isSelected = activePOFile?.id === entry.file.id;
                const hasBadHeader = entry.file.meta.headerRowIndex === 0;
                const hasErrors = entry.errorRows.length > 0;
                return (
                  <div
                    key={entry.file.id}
                    className={`inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg border text-xs transition-all max-w-full ${
                      isSelected
                        ? 'bg-blue-600 border-blue-700 text-white shadow-xs'
                        : hasBadHeader
                          ? 'bg-red-50 border-red-300 text-red-900 hover:bg-red-100'
                          : 'bg-white border-slate-300 text-slate-800 hover:bg-blue-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActivePOId(entry.file.id)}
                      className="inline-flex items-center gap-1.5 cursor-pointer min-w-0"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 opacity-85" />
                      <span className="font-semibold truncate max-w-[180px]">
                        {entry.file.overrideOrderNo || entry.file.fileName}
                      </span>
                      <span
                        className={`px-1.5 py-0.2 rounded font-mono tabular-nums text-[10.5px] shrink-0 ${
                          isSelected
                            ? 'bg-white/20 text-white'
                            : entry.validRows.length > 0
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {hasBadHeader
                          ? '表头异常'
                          : `${entry.validRows.length}行${hasErrors ? `/错${entry.errorRows.length}` : ''}`}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`移除 ${entry.file.fileName}`}
                      onClick={() => removePOFile(entry.file.id)}
                      className={`p-0.5 rounded cursor-pointer ${
                        isSelected ? 'hover:bg-white/20 text-white' : 'hover:bg-slate-200 text-slate-500'
                      }`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* === 模式 1：当前选中的 PO 详情 === */}
        {importMode === 'po' && activePOFile && parseMeta && parseMeta.headerRowIndex === 0 && (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 text-sm">
            「{activePOFile.fileName}」没有找到包含“SKU / 型号”和“数量”的表头行。请确认上传的是订购单 Excel，或切换到“总订单表（手工 Excel 格式）”。
          </div>
        )}

        {importMode === 'po' && activePOFile && activePOFile.rawRows.length > 0 && parseMeta && (
          <>
            <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-blue-900">
                <span className="font-semibold">
                  [{activePOFile.fileName}]{' '}
                  {parseMeta.isPurchaseOrderLayout
                    ? `已识别“订购单”格式（表头第 ${parseMeta.headerRowIndex} 行，已跳过合计/条款）`
                    : `已识别普通表格格式（表头第 ${parseMeta.headerRowIndex} 行）`}
                </span>
                <span className="text-blue-800">
                  识别列：{parseMeta.headerMatchedColumns.join('、')}
                  {activePOFile.rawBuffer && (
                    <span className="ml-2 text-emerald-700 font-semibold">
                      · 原 Excel 已暂存（{formatFileSize(activePOFile.fileSize || activePOFile.rawBuffer.byteLength)}，审批后自动归档）
                    </span>
                  )}
                </span>
              </div>

              {formatSheetFilterNotice(activePOFile.filterMeta) && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{formatSheetFilterNotice(activePOFile.filterMeta)}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <label className="block">
                  <span className="block text-xs font-semibold text-slate-800 mb-1">供应商（厂商）</span>
                  <input
                    type="text"
                    value={activePOFile.overrideSupplier}
                    onChange={(e) => updateActivePO({ overrideSupplier: e.target.value })}
                    placeholder="如：创想"
                    className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs font-semibold text-slate-800 mb-1">订单号</span>
                  <input
                    type="text"
                    value={activePOFile.overrideOrderNo}
                    onChange={(e) => updateActivePO({ overrideOrderNo: e.target.value.toUpperCase() })}
                    placeholder="如：AQ-PO20261020A"
                    className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs font-semibold text-slate-800 mb-1">项目（买方）</span>
                  <input
                    type="text"
                    value={activePOFile.overrideProject}
                    onChange={(e) => updateActivePO({ overrideProject: e.target.value.toUpperCase() })}
                    placeholder="如：AQ"
                    className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs font-semibold text-slate-800 mb-1">交货日期</span>
                  <input
                    type="date"
                    value={isValidDateStr(activePOFile.overrideDeliveryDate) ? activePOFile.overrideDeliveryDate : ''}
                    onChange={(e) => updateActivePO({ overrideDeliveryDate: e.target.value })}
                    className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs font-semibold text-slate-800 mb-1">下单日期</span>
                  <input
                    type="date"
                    value={isValidDateStr(activePOFile.overrideOrderDate) ? activePOFile.overrideOrderDate : ''}
                    onChange={(e) => updateActivePO({ overrideOrderDate: e.target.value })}
                    className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </label>
              </div>

              <label className="block">
                <span className="block text-xs font-semibold text-slate-800 mb-1">订单备注（自动读取目的仓/说明，可改）</span>
                <input
                  type="text"
                  value={activePOFile.orderNote}
                  onChange={(e) => updateActivePO({ orderNote: e.target.value })}
                  placeholder="如：目的仓：AQ；请按交货日期按时完成生产。"
                  className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </label>
            </div>

            {missingSuppliers.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm text-amber-900 font-medium">
                  找不到以下供应商，点击右侧按钮可直接新增：
                </span>
                <div className="flex flex-wrap gap-2">
                  {missingSuppliers.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => handleQuickAddSupplier(name)}
                      className="min-h-[36px] px-3 py-1 rounded-lg bg-amber-700 text-white text-sm font-semibold hover:bg-amber-800 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <PlusCircle className="w-4 h-4" />
                      新增供应商：{name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-semibold">
              <span className="text-emerald-800">将导入：{validRows.length} 行</span>
              <span className="text-red-800">错误/跳过：{errorRows.length} 行</span>
              <span className="text-slate-800 font-mono tabular-nums">
                有效导入合计：{validQtySum.toLocaleString()} 套
              </span>
              {declaredTotal !== null && (
                <span
                  className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md border ${
                    declaredMatchesAll
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  {declaredMatchesAll ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  )}
                  Excel 合计：{declaredTotal.toLocaleString()} 套（
                  {declaredMatchesAll
                    ? '与读出明细一致'
                    : `与读出明细 ${allParsedQtySum.toLocaleString()} 套不一致`}
                  ）
                </span>
              )}
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[360px]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-100 text-slate-700 text-xs sm:text-sm sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3 border-b border-slate-200">行</th>
                    <th className="py-2.5 px-3 border-b border-slate-200">SKU / 型号</th>
                    <th className="py-2.5 px-3 border-b border-slate-200 text-right">数量(套)</th>
                    <th className="py-2.5 px-3 border-b border-slate-200">规格 / 箱容 / 箱数</th>
                    <th className="py-2.5 px-3 border-b border-slate-200">厂商</th>
                    <th className="py-2.5 px-3 border-b border-slate-200">订单号</th>
                    <th className="py-2.5 px-3 border-b border-slate-200">检查结果</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {[...errorRows, ...validRows].map((row) => {
                    const hasErr = row.errors.length > 0;
                    const detailParts: string[] = [];
                    if (row.spec) detailParts.push(row.spec);
                    if (row.packCapacity) detailParts.push(`箱容 ${row.packCapacity}`);
                    if (row.boxCount) detailParts.push(`${row.boxCount} 箱`);
                    if (row.rawNote) detailParts.push(row.rawNote);
                    return (
                      <tr key={`${row.rowIndex}-${row.modelCode}`} className={hasErr ? 'bg-red-50' : 'bg-white'}>
                        <td className="py-2 px-3 font-mono text-slate-600">{row.rowIndex}</td>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                          {row.modelCode || '—'}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-right">
                          {row.orderQtyRaw}
                        </td>
                        <td className="py-2 px-3 text-xs text-slate-700">
                          {detailParts.length > 0 ? detailParts.join(' · ') : '—'}
                        </td>
                        <td className="py-2 px-3">{row.supplierName || '—'}</td>
                        <td className="py-2 px-3 font-mono text-xs">{row.orderNo || '—'}</td>
                        <td className="py-2 px-3 text-xs font-semibold">
                          {hasErr ? (
                            <span className="text-red-800">{row.errors.join('；')}</span>
                          ) : (
                            <span className="text-emerald-800">可以导入</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* === 模式 2：手工总订单表 === */}
        {importMode === 'master' && masterResult && !masterResult.detected && (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 text-sm">
            没有识别到总订单表表头（需要同时包含“采购单号”、“产品编号/型号”和“采购总数/总数量”）。
          </div>
        )}

        {importMode === 'master' && masterResult && masterResult.detected && (
          <>
            <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-indigo-950">
                <span className="font-bold">
                  已识别手工总订单表（表头第 {masterResult.headerRowIndex} 行，装柜日期列 {masterResult.outDateColCount} 个，入仓日期列 {masterResult.inDateColCount} 个）
                </span>
                <span className="text-xs text-indigo-800">
                  识别列：{masterResult.matchedColumns.join('、')}
                </span>
              </div>

              {formatSheetFilterNotice(masterFilterMeta) && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{formatSheetFilterNotice(masterFilterMeta)}</span>
                </div>
              )}

              <div className="flex flex-wrap items-end gap-3">
                <label className="block min-w-[220px]">
                  <span className="block text-xs font-semibold text-slate-800 mb-1">
                    默认归属供应商（Excel 未填供应商列时使用）
                  </span>
                  <select
                    value={masterDefaultSupplierId}
                    onChange={(e) => setMasterDefaultSupplierId(e.target.value)}
                    className="w-full h-9 px-3 text-sm font-medium bg-white border border-indigo-300 rounded-lg"
                  >
                    <option value="">请选择默认供应商...</option>
                    {data.suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {!s.active ? '（已停用）' : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex items-end gap-1.5">
                  <label className="block">
                    <span className="block text-xs font-semibold text-slate-700 mb-1">快速新增供应商</span>
                    <input
                      type="text"
                      value={newSupplierName}
                      onChange={(e) => setNewSupplierName(e.target.value)}
                      placeholder="输入新供应商名"
                      className="h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg w-40"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={!newSupplierName.trim()}
                    onClick={() => handleQuickAddSupplier(newSupplierName)}
                    className="h-9 px-3 rounded-lg bg-slate-800 text-white text-sm font-semibold hover:bg-slate-900 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    新增
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm font-semibold">
              <span className="text-indigo-800">将导入：{masterValidOrderCount} 张单 / {masterValidRows.length} 行型号</span>
              <span className="text-emerald-800">含历史流水：{masterValidMoveCount} 笔</span>
              {masterValidCancelledCount > 0 && (
                <span className="text-purple-800">识别取消尾数：{masterValidCancelledCount} 行</span>
              )}
              {masterSkippedRows.length > 0 && (
                <span className="text-amber-800">自动跳过：{masterSkippedRows.length} 行</span>
              )}
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[360px]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-100 text-slate-700 text-xs sticky top-0 z-10">
                  <tr>
                    <th className="py-2 px-2.5 border-b border-slate-200 whitespace-nowrap">行</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 whitespace-nowrap">日期</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 whitespace-nowrap">采购单号</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 whitespace-nowrap">项目</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 whitespace-nowrap">产品编号</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 whitespace-nowrap">供应商</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 text-right whitespace-nowrap">采购数</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 text-right whitespace-nowrap bg-blue-50 text-blue-900">入仓数</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 text-right whitespace-nowrap bg-emerald-50 text-emerald-900">装柜数</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 text-right whitespace-nowrap">在仓</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 text-right whitespace-nowrap bg-amber-50 text-amber-900">欠数/尾数</th>
                    <th className="py-2 px-2.5 border-b border-slate-200 whitespace-nowrap">备注/结果</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {masterPreviewRows.map((row) => {
                    const skipped = row.errors.length > 0;
                    return (
                      <tr
                        key={`${row.rowIndex}-${row.orderNo}-${row.modelCode}`}
                        className={skipped ? 'bg-amber-50/70 text-slate-500' : 'bg-white'}
                      >
                        <td className="py-1.5 px-2.5 font-mono">{row.rowIndex}</td>
                        <td className="py-1.5 px-2.5 font-mono whitespace-nowrap">{row.orderDate}</td>
                        <td className="py-1.5 px-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {row.orderNo}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono whitespace-nowrap">{row.projectCode || '—'}</td>
                        <td className="py-1.5 px-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {row.modelCode}
                        </td>
                        <td className="py-1.5 px-2.5 whitespace-nowrap">{row.supplierName || '未选'}</td>
                        <td className="py-1.5 px-2.5 font-mono tabular-nums text-right font-semibold">{row.orderQty}</td>
                        <td className="py-1.5 px-2.5 font-mono tabular-nums text-right text-blue-800 bg-blue-50/35">
                          {row.inSum}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono tabular-nums text-right text-emerald-800 bg-emerald-50/35">
                          {row.outSum}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono tabular-nums text-right font-bold">
                          {row.stockCalc}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono tabular-nums text-right bg-amber-50/40 whitespace-nowrap">
                          {row.cancelledQty > 0 ? (
                            <span className="px-1.5 py-0.5 rounded bg-purple-600 text-white text-[10px] font-sans font-semibold">
                              取消尾数 {row.cancelledQty}
                            </span>
                          ) : (
                            <span className={row.unfulfilledCalc > 0 ? 'font-bold text-amber-900' : 'text-slate-500'}>
                              {row.unfulfilledCalc}
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 px-2.5 max-w-[200px]">
                          {skipped ? (
                            <span className="text-amber-800 font-semibold">{row.errors.join('；')}</span>
                          ) : (
                            <span className="text-emerald-800">
                              {row.warnings.length > 0 ? row.warnings.join('；') : row.note || '可导入'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>

    <ExportReviewModal review={exportReview} onClose={() => setExportReview(null)} />
  </>
  );
};
