import React, { useEffect, useState } from 'react';
import { AlertCircle, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { Modal } from './Modal';
import { useData } from '../context/DataContext';

export type PasswordModalMode = 'verify' | 'setup' | 'change';

interface PasswordModalProps {
  open: boolean;
  mode: PasswordModalMode;
  title?: string;
  subtitle?: string;
  confirmLabel?: string;
  danger?: boolean;
  onClose: () => void;
  onVerified?: () => void | Promise<void>;
  onSaved?: () => void;
}

export const PasswordModal: React.FC<PasswordModalProps> = ({
  open,
  mode,
  title,
  subtitle,
  confirmLabel,
  danger = false,
  onClose,
  onVerified,
  onSaved,
}) => {
  const { hasAdminPassword, setAdminPassword, checkAdminPassword, showFeedback } = useData();
  const [oldPassword, setOldPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // If user tries to verify a sensitive action before setting any password,
  // smoothly prompt them to set a password first and then continue the action.
  const effectiveMode: PasswordModalMode =
    mode === 'verify' && !hasAdminPassword ? 'setup' : mode;

  useEffect(() => {
    if (open) {
      setOldPassword('');
      setPassword('');
      setConfirmPassword('');
      setError('');
      setSubmitting(false);
    }
  }, [open, mode]);

  const resolvedTitle =
    title ||
    (effectiveMode === 'verify'
      ? '输入操作密码确认'
      : effectiveMode === 'change'
        ? '修改操作密码'
        : '设置操作密码');

  const resolvedSubtitle =
    subtitle ||
    (effectiveMode === 'verify'
      ? '此操作会影响正式业务数据，请输入管理后台操作密码以继续。'
      : mode === 'verify' && !hasAdminPassword
        ? '您尚未设置操作密码。请先设置一个至少 4 位的操作密码，设置后即可继续执行本次操作。'
        : effectiveMode === 'change'
          ? '请先输入原密码，再设置新的操作密码（至少 4 位）。'
          : '设置后，执行版本回退、一键清空订单/库存等敏感操作均需验证此密码。');

  const resolvedConfirmLabel =
    confirmLabel ||
    (effectiveMode === 'verify'
      ? '验证并执行'
      : effectiveMode === 'change'
        ? '确认修改'
        : mode === 'verify' && !hasAdminPassword
          ? '设置密码并继续'
          : '保存密码');

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError('');

    if (effectiveMode === 'verify') {
      if (!password.trim()) {
        setError('请输入操作密码。');
        return;
      }
      setSubmitting(true);
      try {
        const ok = await checkAdminPassword(password);
        if (!ok) {
          setError('密码不正确，请重新输入。');
          return;
        }
        onClose();
        if (onVerified) await onVerified();
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (effectiveMode === 'change') {
      if (!oldPassword.trim()) {
        setError('请输入原密码。');
        return;
      }
      setSubmitting(true);
      try {
        const oldOk = await checkAdminPassword(oldPassword);
        if (!oldOk) {
          setError('原密码不正确，请核对后再试。');
          return;
        }
      } finally {
        setSubmitting(false);
      }
    }

    if (password.trim().length < 4) {
      setError('新密码至少需要 4 位字符。');
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致，请重新确认。');
      return;
    }

    setSubmitting(true);
    try {
      const res = await setAdminPassword(password);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      showFeedback('success', res.message);
      onClose();
      if (mode === 'verify' && !hasAdminPassword && onVerified) {
        await onVerified();
      } else if (onSaved) {
        onSaved();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={resolvedTitle}
      subtitle={resolvedSubtitle}
      footer={
        <>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[40px] px-4 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-100 cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmit()}
            className={`min-h-[40px] px-5 py-1.5 rounded-lg text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
              danger && effectiveMode === 'verify'
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-blue-700 hover:bg-blue-800'
            }`}
          >
            {effectiveMode === 'verify' ? (
              <Lock className="w-4 h-4" />
            ) : (
              <ShieldCheck className="w-4 h-4" />
            )}
            {submitting ? '处理中...' : resolvedConfirmLabel}
          </button>
        </>
      }
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        {effectiveMode === 'verify' && (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2.5 text-sm text-slate-700">
            <KeyRound className="w-4 h-4 text-slate-500 shrink-0" />
            <span>操作密码仅加密保存于本地浏览器，用于防止误操作。</span>
          </div>
        )}

        {effectiveMode === 'change' && (
          <label className="block">
            <span className="block text-sm font-semibold text-slate-800 mb-1">原操作密码</span>
            <input
              type="password"
              autoFocus
              value={oldPassword}
              onChange={(e) => {
                setOldPassword(e.target.value);
                setError('');
              }}
              placeholder="请输入当前密码"
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-base focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </label>
        )}

        <label className="block">
          <span className="block text-sm font-semibold text-slate-800 mb-1">
            {effectiveMode === 'verify' ? '操作密码' : '新操作密码'}
          </span>
          <input
            type="password"
            autoFocus={effectiveMode !== 'change'}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError('');
            }}
            placeholder={effectiveMode === 'verify' ? '请输入密码' : '至少 4 位字符'}
            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-base focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
          />
        </label>

        {effectiveMode !== 'verify' && (
          <label className="block">
            <span className="block text-sm font-semibold text-slate-800 mb-1">确认新密码</span>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setError('');
              }}
              placeholder="请再次输入新密码"
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-base focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </label>
        )}

        {error && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </form>
    </Modal>
  );
};
