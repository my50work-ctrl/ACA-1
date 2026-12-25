import React, { useState } from 'react';
import { KeyRound, LogIn, ShieldCheck, UserCheck } from 'lucide-react';
import { Modal } from './Modal';
import { useData } from '../context/DataContext';

interface AccountLoginModalProps {
  open: boolean;
  onClose: () => void;
}

export const AccountLoginModal: React.FC<AccountLoginModalProps> = ({ open, onClose }) => {
  const { data, activeAccount, loginAccount, switchAccountDirect, showFeedback } = useData();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!username.trim()) {
      setError('请输入登录账号。');
      return;
    }
    setSubmitting(true);
    try {
      const res = await loginAccount(username, password);
      if (res.ok) {
        showFeedback('success', res.message);
        setUsername('');
        setPassword('');
        onClose();
      } else {
        setError(res.message);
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
      title="账号切换 / 分发账号登录"
      subtitle="输入管理员分发的账号与密码登录对应权限界面；未授权的菜单与操作按钮会自动隐藏或锁定。"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-100 cursor-pointer"
          >
            取消
          </button>
          <button
            type="submit"
            form="account-login-form"
            disabled={submitting}
            className="min-h-[40px] px-5 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            {submitting ? '验证中...' : '登录切换'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-sm">
          <span className="inline-flex items-center gap-2 text-slate-700">
            <UserCheck className="w-4 h-4 text-blue-600" />
            当前登录：
            <strong className="text-slate-900">
              {activeAccount.displayName}（{activeAccount.username}）
            </strong>
          </span>
          <span
            className={`px-2 py-0.5 rounded text-xs font-bold border ${
              activeAccount.isSuperAdmin
                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {activeAccount.isSuperAdmin ? '系统管理员' : '按模块授权'}
          </span>
        </div>

        <form id="account-login-form" onSubmit={handleSubmit} className="space-y-3.5">
          <label className="block">
            <span className="block text-sm font-semibold text-slate-800 mb-1">登录账号</span>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="例如：admin 或管理员分发的账号名"
              autoComplete="username"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </label>
          <label className="block">
            <span className="block text-sm font-semibold text-slate-800 mb-1">登录密码</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                activeAccount.isSuperAdmin
                  ? '输入目标账号密码'
                  : '切回 admin 管理员默认密码为 admin123（或已修改的新密码）'
              }
              autoComplete="current-password"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </label>
          {error && (
            <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
              {error}
            </div>
          )}
        </form>

        {/* Quick switcher ONLY visible when currently logged in as Super Admin to preview accounts */}
        {activeAccount.isSuperAdmin && data.accounts.length > 1 && (
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
              管理员快速切换体验已配置账号（仅管理员可见）：
            </div>
            <div className="flex flex-wrap gap-1.5">
              {data.accounts
                .filter((a) => !a.isSuperAdmin && a.active)
                .map((acct) => (
                  <button
                    key={acct.id}
                    type="button"
                    onClick={() => {
                      switchAccountDirect(acct.id);
                      showFeedback(
                        'success',
                        `已切换至账号「${acct.displayName}（${acct.username}）」的授权视角。`
                      );
                      onClose();
                    }}
                    className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-blue-50 hover:border-blue-300 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <KeyRound className="w-3 h-3 text-blue-600" />
                    {acct.displayName} ({acct.username})
                  </button>
                ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
