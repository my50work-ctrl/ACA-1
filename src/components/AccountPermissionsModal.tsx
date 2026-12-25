import React, { useEffect, useState } from 'react';
import { CheckSquare, RotateCcw, ShieldCheck, Square } from 'lucide-react';
import { Modal } from './Modal';
import { useData } from '../context/DataContext';
import type {
  ModulePermissionMap,
  PermissionAction,
  PermissionModuleKey,
  UserAccount,
} from '../types';
import {
  ALL_PERMISSION_ACTIONS,
  createEmptyPermissions,
  createFullPermissions,
  createReadOnlyPermissions,
  PERMISSION_ACTION_LABELS,
  PERMISSION_MODULES,
} from '../utils/permissions';
import { clearDraft, loadDraft, saveDraft } from '../utils/draftStorage';

interface AccountPermissionsModalProps {
  open: boolean;
  editingAccount: UserAccount | null;
  onClose: () => void;
}

interface AccountDraftForm {
  username: string;
  displayName: string;
  password: string;
  active: boolean;
  note: string;
  permissions: ModulePermissionMap;
}

const NEW_ACCOUNT_DRAFT_KEY = 'account_form_new';

function buildInitialForm(editingAccount: UserAccount | null): AccountDraftForm {
  if (editingAccount) {
    return {
      username: editingAccount.username,
      displayName: editingAccount.displayName,
      password: '',
      active: editingAccount.active,
      note: editingAccount.note || '',
      permissions: editingAccount.isSuperAdmin
        ? createFullPermissions()
        : { ...createEmptyPermissions(), ...editingAccount.permissions },
    };
  }
  return loadDraft<AccountDraftForm>(NEW_ACCOUNT_DRAFT_KEY, {
    username: '',
    displayName: '',
    password: '',
    active: true,
    note: '',
    permissions: createReadOnlyPermissions(['unfulfilled', 'orders', 'products']),
  });
}

export const AccountPermissionsModal: React.FC<AccountPermissionsModalProps> = ({
  open,
  editingAccount,
  onClose,
}) => {
  const { saveAccount, showFeedback } = useData();
  const [form, setForm] = useState<AccountDraftForm>(() => buildInitialForm(editingAccount));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(buildInitialForm(editingAccount));
  }, [open, editingAccount]);

  const updateForm = (updater: (prev: AccountDraftForm) => AccountDraftForm) => {
    setForm((prev) => {
      const next = updater(prev);
      if (!editingAccount) {
        saveDraft(NEW_ACCOUNT_DRAFT_KEY, next);
      }
      return next;
    });
  };

  const toggleAction = (modKey: PermissionModuleKey, action: PermissionAction) => {
    if (editingAccount?.isSuperAdmin) return;
    const modDef = PERMISSION_MODULES.find((m) => m.key === modKey);
    if (!modDef) return;
    updateForm((prev) => {
      const current = new Set(prev.permissions[modKey] || []);
      if (action === 'view') {
        if (current.has('view')) {
          current.clear();
        } else {
          current.add('view');
        }
      } else {
        if (current.has(action)) {
          current.delete(action);
        } else {
          current.add(action);
          current.add('view'); // Any operation requires module visibility
        }
      }
      return {
        ...prev,
        permissions: {
          ...prev.permissions,
          [modKey]: modDef.availableActions.filter((a) => current.has(a)),
        },
      };
    });
  };

  const toggleWholeRow = (modKey: PermissionModuleKey) => {
    if (editingAccount?.isSuperAdmin) return;
    const modDef = PERMISSION_MODULES.find((m) => m.key === modKey);
    if (!modDef) return;
    updateForm((prev) => {
      const current = prev.permissions[modKey] || [];
      const allChecked = modDef.availableActions.every((a) => current.includes(a));
      return {
        ...prev,
        permissions: {
          ...prev.permissions,
          [modKey]: allChecked ? [] : [...modDef.availableActions],
        },
      };
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await saveAccount({
        id: editingAccount?.id,
        username: form.username,
        displayName: form.displayName,
        password: form.password || undefined,
        active: form.active,
        permissions: form.permissions,
        note: form.note,
      });
      if (res.ok) {
        if (!editingAccount) clearDraft(NEW_ACCOUNT_DRAFT_KEY);
        showFeedback('success', res.message);
        onClose();
      } else {
        showFeedback('error', res.message);
      }
    } finally {
      setSaving(false);
    }
  };

  const isSuper = Boolean(editingAccount?.isSuperAdmin);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={
        editingAccount
          ? `配置账号权限：${editingAccount.displayName}（${editingAccount.username}）`
          : '新增分发账号与模块化权限配置'
      }
      subtitle="无需固定角色，直接按每个界面模块逐项勾选该账号允许执行的操作（只读查看 / 上传导入 / 编辑审批 / 删除 / 替换原文件 / 下载导出）。"
      footer={
        <>
          {!editingAccount && (
            <button
              type="button"
              onClick={() => {
                clearDraft(NEW_ACCOUNT_DRAFT_KEY);
                setForm({
                  username: '',
                  displayName: '',
                  password: '',
                  active: true,
                  note: '',
                  permissions: createEmptyPermissions(),
                });
              }}
              className="mr-auto min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-medium hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              清空草稿
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-100 cursor-pointer"
          >
            暂存关闭
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="min-h-[40px] px-5 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            {saving ? '保存中...' : '保存账号与权限'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Account Basic Info */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
          <label className="block">
            <span className="block text-xs font-bold text-slate-700 mb-1">
              登录账号 <span className="text-rose-600">*</span>
            </span>
            <input
              type="text"
              disabled={isSuper}
              value={form.username}
              onChange={(e) => updateForm((p) => ({ ...p, username: e.target.value }))}
              placeholder="如：finance01 / factory_cx"
              className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono disabled:bg-slate-100 disabled:text-slate-500"
            />
          </label>

          <label className="block">
            <span className="block text-xs font-bold text-slate-700 mb-1">
              使用人姓名 / 标签
            </span>
            <input
              type="text"
              value={form.displayName}
              onChange={(e) => updateForm((p) => ({ ...p, displayName: e.target.value }))}
              placeholder="如：财务小陈 / 跟单小王"
              className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm"
            />
          </label>

          <label className="block">
            <span className="block text-xs font-bold text-slate-700 mb-1">
              {editingAccount ? '重置密码（留空则不变）' : '登录密码 *（至少4位）'}
            </span>
            <input
              type="password"
              value={form.password}
              onChange={(e) => updateForm((p) => ({ ...p, password: e.target.value }))}
              placeholder={editingAccount ? '留空保持原密码' : '设置分发密码'}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm"
            />
          </label>

          <label className="block">
            <span className="block text-xs font-bold text-slate-700 mb-1">备注说明</span>
            <input
              type="text"
              value={form.note}
              onChange={(e) => updateForm((p) => ({ ...p, note: e.target.value }))}
              placeholder="如：仅限查看及下载对账单"
              className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm"
            />
          </label>
        </div>

        {/* Modular Checkbox Matrix */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold text-slate-900">
              模块化功能权限勾选表
              {isSuper && (
                <span className="ml-2 text-xs font-semibold text-indigo-700">
                  （系统管理员固定拥有全部模块的完整控制权限）
                </span>
              )}
            </div>
            {!isSuper && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    updateForm((p) => ({ ...p, permissions: createReadOnlyPermissions() }))
                  }
                  className="h-7 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                >
                  全部设为只读
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateForm((p) => ({ ...p, permissions: createFullPermissions() }))
                  }
                  className="h-7 px-2.5 rounded-md border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-800 font-semibold cursor-pointer"
                >
                  全部勾选
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateForm((p) => ({ ...p, permissions: createEmptyPermissions() }))
                  }
                  className="h-7 px-2.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
                >
                  全部清空
                </button>
              </div>
            )}
          </div>

          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="max-h-[46vh] overflow-auto">
              <table className="w-full text-sm border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 text-xs font-bold shadow-[0_1px_0_0_rgb(203,213,225)]">
                  <tr>
                    <th className="py-2.5 px-3 text-left border-b border-slate-200 min-w-[200px]">
                      功能模块 / 界面
                    </th>
                    {ALL_PERMISSION_ACTIONS.map((act) => (
                      <th
                        key={act}
                        className="py-2.5 px-2 text-center border-b border-slate-200 whitespace-nowrap"
                      >
                        {PERMISSION_ACTION_LABELS[act]}
                      </th>
                    ))}
                    <th className="py-2.5 px-2.5 text-center border-b border-slate-200 whitespace-nowrap">
                      整行
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {PERMISSION_MODULES.map((mod) => {
                    const checked = isSuper
                      ? mod.availableActions
                      : form.permissions[mod.key] || [];
                    const allChecked = mod.availableActions.every((a) => checked.includes(a));
                    return (
                      <tr key={mod.key} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">
                              {mod.group}
                            </span>
                            <span className="font-bold text-slate-900">{mod.label}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{mod.description}</div>
                        </td>
                        {ALL_PERMISSION_ACTIONS.map((act) => {
                          const supported = mod.availableActions.includes(act);
                          const isChecked = checked.includes(act);
                          return (
                            <td key={act} className="py-2.5 px-2 text-center">
                              {supported ? (
                                <input
                                  type="checkbox"
                                  aria-label={`${mod.label}-${PERMISSION_ACTION_LABELS[act]}`}
                                  disabled={isSuper}
                                  checked={isChecked}
                                  onChange={() => toggleAction(mod.key, act)}
                                  className="w-4 h-4 accent-blue-600 cursor-pointer disabled:cursor-not-allowed"
                                />
                              ) : (
                                <span className="text-slate-300 select-none">—</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="py-2.5 px-2.5 text-center">
                          <button
                            type="button"
                            disabled={isSuper}
                            onClick={() => toggleWholeRow(mod.key)}
                            className="p-1 rounded hover:bg-slate-100 text-slate-600 disabled:opacity-40 cursor-pointer"
                            title={allChecked ? '取消该模块全部权限' : '勾选该模块全部权限'}
                          >
                            {allChecked ? (
                              <CheckSquare className="w-4 h-4 text-blue-600" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400" />
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {!isSuper && (
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => updateForm((p) => ({ ...p, active: e.target.checked }))}
                className="w-4 h-4 accent-emerald-600"
              />
              <span>允许此账号正常登录系统</span>
            </label>
          )}
        </div>
      </div>
    </Modal>
  );
};
