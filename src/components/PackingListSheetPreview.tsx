import React from 'react';
import type { PackingListLineItem } from '../types';
import { formatSlashDate } from '../utils/packingListBuilder';

export interface PackingListPreviewData {
  title: string;
  projectCode: string;
  supplierName: string;
  supplierFullName?: string;
  loadingDate: string;
  items: PackingListLineItem[];
  totalBoxes: number;
  totalQty: number;
  totalVolumeCbm: number;
  totalNetWeight: number;
  totalGrossWeight: number;
}

interface PackingListSheetPreviewProps {
  doc: PackingListPreviewData;
}

export const PackingListSheetPreview: React.FC<PackingListSheetPreviewProps> = ({ doc }) => {
  return (
    <div className="bg-white border border-slate-300 rounded-lg p-2.5 sm:p-3.5 overflow-x-auto shadow-xs">
      <div className="min-w-[1040px]">
        {/* Row 1: Title */}
        <div className="text-center text-xl font-extrabold text-black tracking-wide py-1">
          {doc.title || `${doc.projectCode}装箱单`}
        </div>

        {/* Row 2: Supplier & Loading Date */}
        <div className="flex items-center justify-between text-sm font-bold text-black px-1 pb-2 pt-0.5">
          <div>供应商：{doc.supplierFullName || doc.supplierName}</div>
          <div className="flex items-center gap-1.5 pr-2">
            <span>装柜日期：</span>
            <span className="text-[#FF0000] font-mono font-extrabold">
              {formatSlashDate(doc.loadingDate)}
            </span>
          </div>
        </div>

        {/* Row 3-4 + Data + Footer */}
        <table className="w-full border-collapse text-center text-[11px] text-black tabular-nums">
          <thead>
            <tr className="bg-[#B4C6E7] font-bold">
              <th rowSpan={2} className="border border-black px-1 py-1.5 whitespace-nowrap">
                材质
              </th>
              <th rowSpan={2} className="border border-black px-1.5 py-1.5 whitespace-nowrap">
                产品名称
              </th>
              <th rowSpan={2} className="border border-black px-1.5 py-1.5 whitespace-nowrap">
                SKU型号
              </th>
              <th rowSpan={2} className="border border-black px-1.5 py-1.5 whitespace-nowrap">
                装箱号
              </th>
              <th rowSpan={2} className="border border-black px-1 py-1.5 whitespace-nowrap">
                箱数
              </th>
              <th rowSpan={2} className="border border-black px-1 py-1.5 whitespace-nowrap">
                套/箱
              </th>
              <th rowSpan={2} className="border border-black px-1 py-1.5 whitespace-nowrap">
                发货数量
              </th>
              <th rowSpan={2} className="border border-black px-1 py-1.5 whitespace-nowrap">
                体积
              </th>
              <th rowSpan={2} className="border border-black px-1 py-1.5 whitespace-nowrap">
                净重/箱
              </th>
              <th rowSpan={2} className="border border-black px-1 py-1.5 leading-tight">
                总净重
                <br />
                (KG)
              </th>
              <th rowSpan={2} className="border border-black px-1 py-1.5 leading-tight">
                毛重/
                <br />
                箱
              </th>
              <th rowSpan={2} className="border border-black px-1 py-1.5 leading-tight">
                总毛重
                <br />
                (KG)
              </th>
              <th rowSpan={2} className="border border-black px-1.5 py-1.5 whitespace-nowrap">
                包装/颜色/备注
              </th>
              <th rowSpan={2} className="border border-black px-1 py-1.5 whitespace-nowrap">
                目的仓库
              </th>
              <th
                rowSpan={2}
                className="border border-black px-1.5 py-1.5 whitespace-nowrap bg-[#FFFF00] text-black"
              >
                对应PO单号
              </th>
              <th colSpan={3} className="border border-black px-1 py-1 whitespace-nowrap">
                外箱尺寸(CM)
              </th>
              <th colSpan={3} className="border border-black px-1 py-1 whitespace-nowrap">
                内盒尺寸(CM)
              </th>
              <th rowSpan={2} className="border border-black px-1 py-1.5 leading-tight">
                毛重/
                <br />
                套
              </th>
            </tr>
            <tr className="bg-[#B4C6E7] font-bold">
              <th className="border border-black px-1 py-1">长</th>
              <th className="border border-black px-1 py-1">宽</th>
              <th className="border border-black px-1 py-1">高</th>
              <th className="border border-black px-1 py-1">长</th>
              <th className="border border-black px-1 py-1">宽</th>
              <th className="border border-black px-1 py-1">高</th>
            </tr>
          </thead>
          <tbody>
            {doc.items.map((line, idx) => (
              <tr key={`${line.orderItemId}-${idx}`} className="bg-white hover:bg-blue-50/40">
                <td className="border border-black px-1.5 py-1.5">{line.material || '304'}</td>
                <td className="border border-black px-2 py-1.5 whitespace-nowrap">
                  {line.productName || '—'}
                </td>
                <td className="border border-black px-2 py-1.5 font-mono font-bold whitespace-nowrap">
                  {line.modelCode}
                </td>
                <td className="border border-black px-2 py-1.5 font-mono font-semibold whitespace-nowrap">
                  {line.cartonNoLabel}
                </td>
                <td className="border border-black px-1.5 py-1.5 font-mono">{line.boxCount}</td>
                <td className="border border-black px-1.5 py-1.5 font-mono">{line.packQty}</td>
                <td className="border border-black px-1.5 py-1.5 font-mono font-bold">
                  {line.shipQty}
                </td>
                <td className="border border-black px-1.5 py-1.5 font-mono">
                  {line.volumeCbm.toFixed(2)}
                </td>
                <td className="border border-black px-1.5 py-1.5 font-mono">
                  {line.netWeightPerBox || ''}
                </td>
                <td className="border border-black px-1.5 py-1.5 font-mono">
                  {line.totalNetWeight.toFixed(2)}
                </td>
                <td className="border border-black px-1.5 py-1.5 font-mono">
                  {line.grossWeightPerBox || ''}
                </td>
                <td className="border border-black px-1.5 py-1.5 font-mono">
                  {line.totalGrossWeight.toFixed(2)}
                </td>
                <td className="border border-black px-2 py-1.5 whitespace-nowrap">
                  {line.packagingNote || ''}
                </td>
                <td className="border border-black px-1.5 py-1.5 font-bold">{line.projectCode}</td>
                <td className="border border-black px-2 py-1.5 font-mono whitespace-nowrap">
                  {line.orderNo}
                </td>
                <td className="border border-black px-1 py-1.5 font-mono">
                  {line.outerLengthCm || ''}
                </td>
                <td className="border border-black px-1 py-1.5 font-mono">
                  {line.outerWidthCm || ''}
                </td>
                <td className="border border-black px-1 py-1.5 font-mono">
                  {line.outerHeightCm || ''}
                </td>
                <td className="border border-black px-1 py-1.5 font-mono">
                  {line.innerLengthMm || ''}
                </td>
                <td className="border border-black px-1 py-1.5 font-mono">
                  {line.innerWidthMm || ''}
                </td>
                <td className="border border-black px-1 py-1.5 font-mono">
                  {line.innerHeightMm || ''}
                </td>
                <td className="border border-black px-1.5 py-1.5 font-mono">
                  {line.grossWeightPerUnit.toFixed(2)}
                </td>
              </tr>
            ))}

            {/* Blank buffer row matching the attached Excel screenshot */}
            <tr className="h-6 bg-white">
              {Array.from({ length: 22 }).map((_, i) => (
                <td key={i} className="border border-black" />
              ))}
            </tr>

            {/* Footer Total Row ("合 计") */}
            <tr className="bg-white font-bold">
              <td colSpan={4} className="border border-black py-2 text-base tracking-[0.4em]">
                合 计
              </td>
              <td className="border border-black px-1.5 py-2 font-mono">{doc.totalBoxes}</td>
              <td className="border border-black" />
              <td className="border border-black px-1.5 py-2 font-mono">{doc.totalQty}</td>
              <td className="border border-black px-1.5 py-2 font-mono bg-[#FFFF00] font-extrabold">
                {doc.totalVolumeCbm.toFixed(2)}
              </td>
              <td className="border border-black" />
              <td className="border border-black px-1.5 py-2 font-mono">
                {doc.totalNetWeight.toFixed(2)}
              </td>
              <td className="border border-black" />
              <td className="border border-black px-1.5 py-2 font-mono">
                {doc.totalGrossWeight.toFixed(2)}
              </td>
              <td colSpan={10} className="border border-black" />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};
