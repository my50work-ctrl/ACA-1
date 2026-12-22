import React from 'react';
import { Modal } from './Modal';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  message,
  danger = false,
  onConfirm,
  onCancel,
}) => (
  <Modal
    open={open}
    onClose={onCancel}
    size="md"
    title={title}
    footer={
      <>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] px-5 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-base font-medium hover:bg-slate-100 cursor-pointer"
        >
          取消
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={`min-h-[44px] px-6 py-2.5 rounded-lg text-white text-base font-semibold cursor-pointer ${
            danger ? 'bg-red-700 hover:bg-red-800' : 'bg-blue-700 hover:bg-blue-800'
          }`}
        >
          确定
        </button>
      </>
    }
  >
    <p className="text-lg text-slate-800 leading-relaxed">{message}</p>
  </Modal>
);
