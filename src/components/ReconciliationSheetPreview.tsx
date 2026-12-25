import React from 'react';
import type { ReconciliationLineItem } from '../types';
import {
  INVOICE_FOOTER_LINES,
  RECONCILIATION_HEADERS,
  formatRmbDisplay,
  roundCurrency,
} from '../utils/reconciliationBilling';

interface ReconciliationSheetPreviewProps {
  title: string;
  supplierFullName: string;
  lines: ReconciliationLineItem[];
  totalQty: number;
  totalAmount: number;
}

/**
 * Pixel-faithful preview of the locked tax-refund reconciliation Excel layout:
 * - Row 1: 14pt Calibri Bold title (`XXXX年XX月份入库-澳享退税`)
 * - Header & Supplier full name & Footer: 11pt 宋体 (SimSun)
 * - Line items & Total row: 11pt 等线 (DengXian)
 * - Outer thick border around table with vertically merged supplier column spanning data + total row
 */
export const ReconciliationSheetPreview: React.FC<ReconciliationSheetPreviewProps> = ({
  title,
  supplierFullName,
  lines,
  totalQty,
  totalAmount,
}) => {
  const safeRows = lines.length > 0 ? lines : [];

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 overflow-x-auto">
      <div className="min-w-[780px] max-w-[1040px] mx-auto bg-white text-black">
        {/* Title Row: 14pt Calibri Bold */}
        <div
          className="text-center font-bold py-2.5 select-text"
          style={{
            fontFamily: 'Calibri, "Segoe UI", Arial, sans-serif',
            fontSize: '18.67px', // 14pt = 18.67px
            lineHeight: 1.4,
          }}
        >
          {title}
        </div>

        {/* Blank spacer matching Row 2 */}
        <div className="h-3.5" />

        {/* Locked 7-Column Table */}
        <table
          className="w-full border-collapse border-2 border-black"
          style={{ tableLayout: 'fixed' }}
        >
          <colgroup>
            <col style={{ width: '24%' }} />
            <col style={{ width: '19%' }} />
            <col style={{ width: '17%' }} />
            <col style={{ width: '7%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '12%' }} />
            <col style={{ width: '12%' }} />
          </colgroup>
          <thead>
            <tr
              style={{
                fontFamily: 'SimSun, "宋体", "Songti SC", serif',
                fontSize: '14.67px', // 11pt = 14.67px
              }}
            >
              {RECONCILIATION_HEADERS.map((header) => (
                <th
                  key={header}
                  className="border border-black px-2 py-2.5 text-left font-normal align-middle bg-white"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {safeRows.map((line, idx) => {
              const rowAmount = roundCurrency(line.qty * line.unitPrice);
              return (
                <tr
                  key={`${line.modelCode}-${idx}`}
                  style={{
                    fontFamily: 'DengXian, "等线", "Microsoft YaHei", sans-serif',
                    fontSize: '14.67px',
                  }}
                >
                  {idx === 0 && (
                    <td
                      rowSpan={safeRows.length + 1}
                      className="border border-black px-2 py-2 text-left align-middle bg-white break-words"
                      style={{
                        fontFamily: 'SimSun, "宋体", "Songti SC", serif',
                        fontSize: '14.67px',
                      }}
                    >
                      {supplierFullName || '（请填写开票供应商全称）'}
                    </td>
                  )}
                  <td className="border border-black px-2 py-2 text-left align-middle break-words">
                    {line.productName || <span className="text-rose-600">待填品名</span>}
                  </td>
                  <td className="border border-black px-2 py-2 text-center align-middle tabular-nums">
                    {line.modelCode}
                  </td>
                  <td className="border border-black px-2 py-2 text-center align-middle">
                    {line.unit || <span className="text-rose-600">待填</span>}
                  </td>
                  <td className="border border-black px-2 py-2 text-center align-middle tabular-nums">
                    {line.qty}
                  </td>
                  <td className="border border-black px-2 py-2 text-center align-middle tabular-nums">
                    {line.unitPrice > 0 ? (
                      line.unitPrice
                    ) : (
                      <span className="text-rose-600">待填</span>
                    )}
                  </td>
                  <td className="border border-black px-2 py-2 text-center align-middle tabular-nums">
                    {line.unitPrice > 0 ? rowAmount : '—'}
                  </td>
                </tr>
              );
            })}

            {/* Total Row */}
            <tr
              style={{
                fontFamily: 'DengXian, "等线", "Microsoft YaHei", sans-serif',
                fontSize: '14.67px',
              }}
            >
              {safeRows.length === 0 && (
                <td
                  className="border border-black px-2 py-2 text-left align-middle"
                  style={{
                    fontFamily: 'SimSun, "宋体", "Songti SC", serif',
                    fontSize: '14.67px',
                  }}
                >
                  {supplierFullName || '—'}
                </td>
              )}
              <td className="border border-black px-2 py-2" />
              <td className="border border-black px-2 py-2 text-left align-middle">总计</td>
              <td className="border border-black px-2 py-2" />
              <td className="border border-black px-2 py-2 text-center align-middle tabular-nums">
                {totalQty}
              </td>
              <td className="border border-black px-2 py-2" />
              <td className="border border-black px-2 py-2 text-center align-middle tabular-nums">
                {formatRmbDisplay(totalAmount)}
              </td>
            </tr>
          </tbody>
        </table>

        {/* Fixed 5-line Invoice Footer (11pt 宋体, verbatim) */}
        <div
          className="pt-2 space-y-0.5 text-left select-text"
          style={{
            fontFamily: 'SimSun, "宋体", "Songti SC", serif',
            fontSize: '14.67px',
            lineHeight: 1.55,
          }}
        >
          {INVOICE_FOOTER_LINES.map((line) => (
            <div key={line} className="whitespace-pre-wrap">
              {line}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
