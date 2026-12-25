import test from 'node:test';
import assert from 'node:assert/strict';
import type { InvoiceArchive, ReconciliationArchive, Supplier } from '../types';
import {
  applyInvoiceMarksToReconciliations,
  computeReconciliationInvoiceStats,
  parseInvoiceTextToDraft,
  parseInvoiceXmlToDraft,
  removeInvoiceMarksFromReconciliations,
} from './invoiceParser';

const SUPPLIERS: Supplier[] = [
  {
    workspaceId: 'main',
    id: 'sup_runde',
    name: '润德',
    fullName: '开平市润德五金有限公司',
    code: 'RD01',
    contact: '',
    phone: '',
    note: '',
    active: true,
    createdBy: 'admin',
    createdAt: '2026-01-01',
  },
  {
    workspaceId: 'main',
    id: 'sup_cx',
    name: '创想',
    fullName: '佛山市创想卫浴有限公司',
    code: '0023A',
    contact: '',
    phone: '',
    note: '',
    active: true,
    createdBy: 'admin',
    createdAt: '2026-01-01',
  },
];

const SAMPLE_ARCHIVES: ReconciliationArchive[] = [
  {
    id: 'rec_1',
    title: '2026年11月份入库-澳享退税',
    yearMonth: '2026-11',
    supplierId: 'sup_cx',
    supplierName: '创想',
    supplierFullName: '佛山市创想卫浴有限公司',
    projectCodes: ['MAC'],
    items: [
      {
        modelCode: 'AC6313',
        productName: '不锈钢毛巾架',
        unit: '套',
        qty: 50,
        unitPriceExclTax: 22,
        taxRate: 13,
        unitPrice: 24.86,
        amount: 1243,
        projectCodes: ['MAC'],
        orderNos: ['MAC-20261101'],
        movementCount: 1,
      },
      {
        modelCode: 'AC6313B',
        productName: '不锈钢毛巾架',
        unit: '套',
        qty: 30,
        unitPriceExclTax: 26,
        taxRate: 13,
        unitPrice: 29.38,
        amount: 881.4,
        projectCodes: ['MAC'],
        orderNos: ['MAC-20261102'],
        movementCount: 1,
      },
    ],
    totalQty: 80,
    totalAmount: 2124.4,
    fileId: 'fv_rec_1',
    fileName: '2026年11月份入库-澳享退税-佛山市创想卫浴有限公司.xlsx',
    fileSize: 12000,
    generatedAt: '2026-12-01T08:00:00Z',
    generatedBy: 'admin',
    triggerMode: 'manual',
  },
];

test('parseInvoiceTextToDraft extracts Chinese VAT PDF text and auto-matches reconciliation lines', () => {
  const samplePdfText = [
    '电子发票（增值税专用发票）',
    '发票号码：26442000000123456789',
    '开票日期：2026年12月05日',
    '名称：佛山市顺德区澳享商贸有限公司   名称：佛山市创想卫浴有限公司',
    '项目名称 规格型号 单位 数量 单价 金额 税率 税额',
    '*金属制品*不锈钢毛巾架 AC6313 套 50 22.00 1100.00 13% 143.00',
    '合 计 ¥1100.00 ¥143.00',
    '价税合计（大写）壹仟贰佰肆拾叁元整 （小写）¥1243.00',
  ].join('\n');

  const draft = parseInvoiceTextToDraft(
    samplePdfText,
    '26442000000123456789.pdf',
    SUPPLIERS,
    SAMPLE_ARCHIVES
  );

  assert.equal(draft.invoiceNo, '26442000000123456789');
  assert.equal(draft.invoiceDate, '2026-12-05');
  assert.equal(draft.supplierId, 'sup_cx');
  assert.equal(draft.supplierFullName, '佛山市创想卫浴有限公司');
  assert.equal(draft.buyerName, '佛山市顺德区澳享商贸有限公司');
  assert.equal(draft.totalAmountExclTax, 1100);
  assert.equal(draft.totalTaxAmount, 143);
  assert.equal(draft.totalAmountInclTax, 1243);
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].specification, 'AC6313');
  assert.equal(draft.items[0].matchStatus, 'matched');
  assert.equal(draft.items[0].matchedReconciliationId, 'rec_1');
  assert.deepEqual(draft.items[0].matchedOrderNos, ['MAC-20261101']);
});

test('parseInvoiceXmlToDraft parses digital VAT XML and matches reconciliation', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <EInvoice>
    <InvoiceNumber>26449999000088887777</InvoiceNumber>
    <IssueTime>2026-12-06</IssueTime>
    <SellerName>佛山市创想卫浴有限公司</SellerName>
    <BuyerName>佛山市顺德区澳享商贸有限公司</BuyerName>
    <TotalAmWithoutTax>780.00</TotalAmWithoutTax>
    <TotalTaxAm>101.40</TotalTaxAm>
    <TotalTax-includedAmount>881.40</TotalTax-includedAmount>
    <IssuItemInformation>
      <ItemName>*金属制品*不锈钢毛巾架</ItemName>
      <SpecMod>AC6313B</SpecMod>
      <MeaUnits>套</MeaUnits>
      <Quantity>30</Quantity>
      <UnPrice>26.00</UnPrice>
      <Amount>780.00</Amount>
      <TaxRate>0.13</TaxRate>
      <ComTaxAm>101.40</ComTaxAm>
    </IssuItemInformation>
  </EInvoice>`;

  const draft = parseInvoiceXmlToDraft(xml, 'inv.xml', SUPPLIERS, SAMPLE_ARCHIVES);
  assert.equal(draft.invoiceNo, '26449999000088887777');
  assert.equal(draft.supplierId, 'sup_cx');
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].taxRate, 13);
  assert.equal(draft.items[0].matchStatus, 'matched');
  assert.equal(draft.items[0].matchedModelCode, 'AC6313B');
});

test('applyInvoiceMarksToReconciliations & removeInvoiceMarksFromReconciliations update invoice status cleanly', () => {
  const inv1: InvoiceArchive = {
    id: 'inv_1',
    invoiceNo: '26442000000123456789',
    invoiceDate: '2026-12-05',
    yearMonth: '2026-12',
    supplierId: 'sup_cx',
    supplierName: '创想',
    supplierFullName: '佛山市创想卫浴有限公司',
    buyerName: '佛山市顺德区澳享商贸有限公司',
    totalAmountExclTax: 1100,
    totalTaxAmount: 143,
    totalAmountInclTax: 1243,
    items: [
      {
        id: 'l1',
        productName: '不锈钢毛巾架',
        specification: 'AC6313',
        unit: '套',
        qty: 50,
        unitPriceExclTax: 22,
        amountExclTax: 1100,
        taxRate: 13,
        taxAmount: 143,
        unitPriceInclTax: 24.86,
        amountInclTax: 1243,
        matchedReconciliationId: 'rec_1',
        matchedModelCode: 'AC6313',
        matchedOrderNos: ['MAC-20261101'],
        matchStatus: 'matched',
      },
    ],
    matchedReconciliationIds: ['rec_1'],
    fileId: 'fv_pdf_1',
    fileName: 'invoice.pdf',
    fileSize: 5000,
    mimeType: 'application/pdf',
    uploadedAt: '2026-12-05T10:00:00Z',
    uploadedBy: 'admin',
  };

  const afterApply = applyInvoiceMarksToReconciliations(SAMPLE_ARCHIVES, inv1);
  const statsPartial = computeReconciliationInvoiceStats(afterApply[0]);
  assert.equal(statsPartial.status, 'partial');
  assert.equal(statsPartial.invoicedLines, 1);
  assert.equal(statsPartial.totalLines, 2);
  assert.deepEqual(statsPartial.invoiceNos, ['26442000000123456789']);
  assert.equal(afterApply[0].items[0].invoiced, true);
  assert.equal(afterApply[0].items[1].invoiced, undefined);

  const afterRemove = removeInvoiceMarksFromReconciliations(afterApply, 'inv_1');
  const statsNone = computeReconciliationInvoiceStats(afterRemove[0]);
  assert.equal(statsNone.status, 'none');
  assert.equal(statsNone.invoicedLines, 0);
});
