import React from 'react';
import { STATUS_COLORS, type OrderItemStatus } from '../types';

export const StatusBlock: React.FC<{
  status: OrderItemStatus;
  overDeliveryQty?: number;
  currentStock?: number;
  compact?: boolean;
}> = ({ status, overDeliveryQty = 0, currentStock, compact = false }) => {
  const showCancelWithStock =
    status === '取消尾数' && typeof currentStock === 'number' && currentStock > 0;

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center font-semibold border rounded-md whitespace-nowrap ${
          compact ? 'px-2 py-0.5 text-sm' : 'px-2.5 py-1 text-sm'
        } ${STATUS_COLORS[status]}`}
      >
        {showCancelWithStock ? '取消尾数 + 待装柜' : status}
      </span>
      {overDeliveryQty > 0 && (
        <span className="inline-flex items-center px-2 py-0.5 text-sm font-semibold rounded-md bg-red-100 text-red-900 border border-red-300 whitespace-nowrap">
          超送 {overDeliveryQty} 待退
        </span>
      )}
    </span>
  );
};
