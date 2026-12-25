import React, { useState } from 'react';
import {
  Eraser,
  KeyRound,
  LogIn,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCog,
} from 'lucide-react';
import { Modal } from './Modal';
import { ConfirmModal } from './ConfirmModal';
import { PasswordModal, type PasswordModalMode } from './PasswordModal';
import { AccountPermissionsModal } from './AccountPermissionsModal';
import { useData } from '../context/DataContext';
import type { ProjectTeam, Supplier, UserAccount } from '../types';
import { summarizeAccountPermissions } from '../utils/permissions';
import { clearDraft, loadDraft, saveDraft } from '../utils/draftStorage';
import { DEFAULT_TAX_RATE, normalizeTaxRate } from '../utils/productPricing';

const SUP_DRAFT_KEY = 'master_supplier_new';
const PRJ_DRAFT_KEY = 'master_project_new';

export const MasterDataView: React.FC = () => {
  const {
    data,
    activeAccount,
    can,
    hasAdminPassword,
    clearAllOrders,
    clearAllInventory,
    saveSupplier,
    deleteSupplier,
    saveProject,
    deleteAccount,
    switchAccountDirect,
    showFeedback,
  } = useData();
  const canEdit = can('masterData', 'edit');
  const canDelete = can('masterData', 'delete');
  const [tab, setTab] = useState<'suppliers' | 'projects' | 'accounts'>('suppliers');
  const [confirmDeleteSupplier, setConfirmDeleteSupplier] = useState<Supplier | null>(null);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState<UserAccount | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<UserAccount | null>(null);
  const [pwdModal, setPwdModal] = useState<{
    open: boolean;
    mode: PasswordModalMode;
    action?: 'clearOrders' | 'clearInventory';
  }>({ open: false, mode: 'setup' });

  const [supModalOpen, setSupModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [supCode, setSupCode] = useState('');
  const [supName, setSupName] = useState('');
  const [supFullName, setSupFullName] = useState('');
  const [supTaxRate, setSupTaxRate] = useState(String(DEFAULT_TAX_RATE));
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supNote, setSupNote] = useState('');
  const [supActive, setSupActive] = useState(true);

  const [prjModalOpen, setPrjModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectTeam | null>(null);
  const [prjCode, setPrjCode] = useState('');
  const [prjName, setPrjName] = useState('');
  const [prjNote, setPrjNote] = useState('');

  const openSupplierForm = (s?: Supplier) => {
    setEditingSupplier(s || null);
    if (s) {
      setSupCode(s.code || '');
      setSupName(s.name || '');
      setSupFullName(s.fullName || '');
      setSupTaxRate(String(normalizeTaxRate(s.taxRate)));
      setSupContact(s.contact || '');
      setSupPhone(s.phone || '');
      setSupNote(s.note || '');
      setSupActive(s.active);
    } else {
      const draft = loadDraft(SUP_DRAFT_KEY, {
        code: '',
        name: '',
        fullName: '',
        taxRate: String(DEFAULT_TAX_RATE),
        contact: '',
        phone: '',
        note: '',
        active: true,
      });
      setSupCode(draft.code);
      setSupName(draft.name);
      setSupFullName(draft.fullName);
      setSupTaxRate(draft.taxRate ?? String(DEFAULT_TAX_RATE));
      setSupContact(draft.contact);
      setSupPhone(draft.phone);
      setSupNote(draft.note);
      setSupActive(draft.active);
    }
    setSupModalOpen(true);
  };

  const persistSupDraft = (patch: Partial<{ code: string; name: string; fullName: string; taxRate: string; contact: string; phone: string; note: string; active: boolean }>) => {
    if (editingSupplier) return;
    saveDraft(SUP_DRAFT_KEY, {
      code: patch.code ?? supCode,
      name: patch.name ?? supName,
      fullName: patch.fullName ?? supFullName,
      taxRate: patch.taxRate ?? supTaxRate,
      contact: patch.contact ?? supContact,
      phone: patch.phone ?? supPhone,
      note: patch.note ?? supNote,
      active: patch.active ?? supActive,
    });
  };

  const submitSupplier = async () => {
    const res = await saveSupplier({
      id: editingSupplier?.id,
      code: supCode,
      name: supName,
      fullName: supFullName,
      taxRate: normalizeTaxRate(supTaxRate),
      contact: supContact,
      phone: supPhone,
      note: supNote,
      active: supActive,
    });
    if (res.ok) {
      if (!editingSupplier) clearDraft(SUP_DRAFT_KEY);
      showFeedback('success', res.message);
      setSupModalOpen(false);
    } else {
      showFeedback('error', res.message);
    }
  };

  const toggleSupplierActive = async (s: Supplier) => {
    const res = await saveSupplier({
      id: s.id,
      code: s.code || '',
      name: s.name,
      fullName: s.fullName || '',
      taxRate: normalizeTaxRate(s.taxRate),
      contact: s.contact,
      phone: s.phone,
      note: s.note,
      active: !s.active,
    });
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  const requestDeleteSupplier = (s: Supplier) => {
    setConfirmDeleteSupplier(s);
  };

  const handleConfirmDeleteSupplier = async () => {
    if (!confirmDeleteSupplier) return;
    const res = await deleteSupplier(confirmDeleteSupplier.id, { cascade: true });
    setConfirmDeleteSupplier(null);
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  const openProjectForm = (p?: ProjectTeam) => {
    setEditingProject(p || null);
    if (p) {
      setPrjCode(p.code || '');
      setPrjName(p.name || '');
      setPrjNote(p.note || '');
    } else {
      const draft = loadDraft(PRJ_DRAFT_KEY, { code: '', name: '', note: '' });
      setPrjCode(draft.code);
      setPrjName(draft.name);
      setPrjNote(draft.note);
    }
    setPrjModalOpen(true);
  };

  const persistPrjDraft = (patch: Partial<{ code: string; name: string; note: string }>) => {
    if (editingProject) return;
    saveDraft(PRJ_DRAFT_KEY, {
      code: patch.code ?? prjCode,
      name: patch.name ?? prjName,
      note: patch.note ?? prjNote,
    });
  };

  const submitProject = async () => {
    const res = await saveProject({
      id: editingProject?.id,
      code: prjCode,
      name: prjName,
      note: prjNote,
    });
    if (res.ok) {
      if (!editingProject) clearDraft(PRJ_DRAFT_KEY);
      showFeedback('success', res.message);
      setPrjModalOpen(false);
    } else {
      showFeedback('error', res.message);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 sm:p-3.5 rounded-xl border border-slate-200/90 shadow-[0_1px_3px_0_rgba(15,23,42,0.05)]">
        <div className="inline-flex flex-wrap p-1 rounded-lg bg-slate-100 border border-slate-200 gap-1 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setTab('suppliers')}
            className={`flex-1 sm:flex-none min-h-[38px] px-4 sm:px-5 py-1.5 rounded-md text-sm sm:text-base font-bold transition-all cursor-pointer whitespace-nowrap ${
              tab === 'suppliers'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-blue-800 hover:bg-blue-50'
            }`}
          >
            供应商管理
          </button>
          <button
            type="button"
            onClick={() => setTab('projects')}
            className={`flex-1 sm:flex-none min-h-[38px] px-4 sm:px-5 py-1.5 rounded-md text-sm sm:text-base font-bold transition-all cursor-pointer whitespace-nowrap ${
              tab === 'projects'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-indigo-800 hover:bg-indigo-50'
            }`}
          >
            项目团队
          </button>
          <button
            type="button"
            onClick={() => setTab('accounts')}
            className={`flex-1 sm:flex-none min-h-[38px] px-4 sm:px-5 py-1.5 rounded-md text-sm sm:text-base font-bold transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              tab === 'accounts'
                ? 'bg-teal-600 text-white shadow-xs'
                : 'text-teal-800 hover:bg-teal-50'
            }`}
          >
            <UserCog className="w-4 h-4" />
            账号管理（{data.accounts.length}）
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                if (tab === 'suppliers') openSupplierForm();
                else if (tab === 'projects') openProjectForm();
                else {
                  setEditingAccount(null);
                  setAccountModalOpen(true);
                }
              }}
              className="flex-1 sm:flex-none min-h-[40px] px-5 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-sm sm:text-base font-semibold hover:from-blue-700 hover:to-indigo-700 shadow-xs inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-5 h-5" />
              {tab === 'suppliers'
                ? '新增供应商'
                : tab === 'projects'
                  ? '新增项目'
                  : '新增分发账号'}
            </button>
          )}
        </div>
      </div>

      {/* 安全密码与一键清空（仅具备删除/管理员权限可见） */}
      {canDelete && (
        <div className="bg-white border border-rose-200/80 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.04)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-sm">
            <span className="inline-flex items-center gap-1.5 font-bold text-slate-800">
              <ShieldAlert className="w-4 h-4 text-rose-600" />
              安全与数据清理
            </span>
            <span
              className={`px-2 py-0.5 rounded-md border text-xs font-bold ${
                hasAdminPassword
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-amber-50 border-amber-300 text-amber-800'
              }`}
            >
              {hasAdminPassword ? '操作密码已设置' : '尚未设置操作密码'}
            </span>
            <button
              type="button"
              onClick={() =>
                setPwdModal({
                  open: true,
                  mode: hasAdminPassword ? 'change' : 'setup',
                })
              }
              className="h-8 px-3 rounded-lg border border-slate-300 bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5 text-indigo-600" />
              {hasAdminPassword ? '修改密码' : '设置密码'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setPwdModal({ open: true, mode: 'verify', action: 'clearOrders' })
              }
              className="h-9 px-3.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-xs sm:text-sm font-bold hover:bg-rose-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Eraser className="w-4 h-4" />
              一键清空订单（{data.orders.length}）
            </button>
            <button
              type="button"
              onClick={() =>
                setPwdModal({ open: true, mode: 'verify', action: 'clearInventory' })
              }
              className="h-9 px-3.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs sm:text-sm font-bold hover:bg-amber-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Eraser className="w-4 h-4" />
              一键清空库存（{data.stockMovements.length}）
            </button>
          </div>
        </div>
      )}

      {tab === 'suppliers' ? (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden">
          <div className="max-h-[65vh] overflow-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 text-sm font-semibold shadow-[0_1px_0_0_rgb(203,213,225)]">
                <tr>
                  <th className="py-3 px-4 border-b border-slate-200 bg-sky-50/80 text-sky-950 whitespace-nowrap">供应商编码</th>
                  <th className="py-3 px-4 border-b border-slate-200 bg-blue-50/75 text-blue-950 whitespace-nowrap">供应商名称</th>
                  <th className="py-3 px-4 border-b border-slate-200 bg-teal-50/75 text-teal-950 whitespace-nowrap">供应商全称（开票对账）</th>
                  <th className="py-3 px-4 border-b border-slate-200 bg-amber-50/80 text-amber-950 text-center whitespace-nowrap">固定税率</th>
                  <th className="py-3 px-4 border-b border-slate-200 whitespace-nowrap">联系人</th>
                  <th className="py-3 px-4 border-b border-slate-200 whitespace-nowrap">电话</th>
                  <th className="py-3 px-4 border-b border-slate-200 bg-indigo-50/70 text-indigo-950 text-right whitespace-nowrap">订单数</th>
                  <th className="py-3 px-4 border-b border-slate-200 whitespace-nowrap">状态</th>
                  <th className="py-3 px-4 border-b border-slate-200 whitespace-nowrap">备注</th>
                  <th className="py-3 px-4 border-b border-slate-200 text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm sm:text-base">
                {data.suppliers.map((s) => {
                  const orderCount = data.orders.filter((o) => o.supplierId === s.id).length;
                  return (
                    <tr key={s.id} className={s.active ? 'bg-white hover:bg-blue-50/30 transition-colors' : 'bg-slate-50 text-slate-500'}>
                      <td className="py-3.5 px-4 font-mono font-bold text-sky-900 whitespace-nowrap">
                        {s.code || '—'}
                      </td>
                      <td className="py-3.5 px-4 font-bold text-slate-900 whitespace-nowrap">
                        {s.name}
                      </td>
                      <td className="py-3.5 px-4">
                        {s.fullName ? (
                          <span className="font-medium text-teal-950">{s.fullName}</span>
                        ) : (
                          <span className="text-xs px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                            未填（影响开票对账匹配）
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center bg-amber-50/35 whitespace-nowrap">
                        <span
                          data-testid={`supplier-tax-rate-${s.code || s.name}`}
                          className="inline-flex items-center px-2 py-0.5 rounded-md border border-amber-300 bg-amber-50 text-amber-900 font-mono text-sm font-bold"
                        >
                          {normalizeTaxRate(s.taxRate)}%
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">{s.contact || '—'}</td>
                      <td className="py-3.5 px-4 font-mono whitespace-nowrap">{s.phone || '—'}</td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-right bg-indigo-50/35 whitespace-nowrap">
                        <span className={`font-bold ${orderCount > 0 ? 'text-indigo-700' : 'text-slate-400'}`}>
                          {orderCount}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-md text-sm font-semibold border ${
                            s.active
                              ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                              : 'bg-slate-200 text-slate-700 border-slate-300'
                          }`}
                        >
                          {s.active ? '启用' : '已停用'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-sm text-slate-600">{s.note || '—'}</td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex gap-2">
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                onClick={() => openSupplierForm(s)}
                                className="min-h-[34px] px-3 py-1 rounded-md border border-blue-200 bg-blue-50 text-blue-800 font-medium text-sm hover:bg-blue-100 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                修改
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleSupplierActive(s)}
                                className={`min-h-[34px] px-3 py-1 rounded-md border text-sm font-medium cursor-pointer ${
                                  s.active
                                    ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                    : 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                }`}
                              >
                                {s.active ? '停用' : '启用'}
                              </button>
                            </>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => requestDeleteSupplier(s)}
                              title={
                                orderCount > 0
                                  ? `删除供应商（将一并清除关联的 ${orderCount} 张订单及流水）`
                                  : '删除供应商'
                              }
                              className="min-h-[34px] px-3 py-1 rounded-md border border-rose-200 bg-rose-50 text-rose-700 font-medium text-sm hover:bg-rose-100 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              删除
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'projects' ? (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden">
          <div className="max-h-[65vh] overflow-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 text-sm font-semibold shadow-[0_1px_0_0_rgb(203,213,225)]">
                <tr>
                  <th className="py-3 px-4 border-b border-slate-200 bg-indigo-50/75 text-indigo-950">项目编码</th>
                  <th className="py-3 px-4 border-b border-slate-200">项目名称</th>
                  <th className="py-3 px-4 border-b border-slate-200">备注</th>
                  <th className="py-3 px-4 border-b border-slate-200 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-base">
                {data.projects.map((p) => (
                  <tr key={p.id} className="hover:bg-indigo-50/30 transition-colors">
                    <td className="py-3.5 px-4 font-mono font-bold text-indigo-900">{p.code}</td>
                    <td className="py-3.5 px-4 font-medium text-slate-900">{p.name}</td>
                    <td className="py-3.5 px-4 text-slate-600">{p.note || '—'}</td>
                    <td className="py-3.5 px-4 text-right">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openProjectForm(p)}
                          className="min-h-[34px] px-3 py-1 rounded-md border border-indigo-200 bg-indigo-50 text-indigo-800 font-medium text-sm hover:bg-indigo-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          修改
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden">
          <div className="px-4 py-3 bg-teal-50/60 border-b border-slate-200 text-xs sm:text-sm text-teal-950 flex flex-wrap items-center justify-between gap-2">
            <span>
              支持管理员自由创建并分发多个账号，按<strong>每个功能模块</strong>勾选「查看 / 上传 / 编辑 / 删除 / 替换 / 下载」权限，无需预设固定角色。
            </span>
            <span className="font-mono text-xs text-teal-800">
              当前登录：{activeAccount.displayName} ({activeAccount.username})
            </span>
          </div>
          <div className="max-h-[65vh] overflow-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 text-sm font-semibold shadow-[0_1px_0_0_rgb(203,213,225)]">
                <tr>
                  <th className="py-3 px-4 border-b border-slate-200 whitespace-nowrap">登录账号</th>
                  <th className="py-3 px-4 border-b border-slate-200 whitespace-nowrap">使用人 / 标签</th>
                  <th className="py-3 px-4 border-b border-slate-200 whitespace-nowrap">状态</th>
                  <th className="py-3 px-4 border-b border-slate-200">已勾选模块权限摘要</th>
                  <th className="py-3 px-4 border-b border-slate-200 text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {data.accounts.map((acct) => {
                  const isCurrent = acct.id === activeAccount.id;
                  return (
                    <tr
                      key={acct.id}
                      className={acct.active ? 'bg-white hover:bg-teal-50/25' : 'bg-slate-50 text-slate-500'}
                    >
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{acct.username}</span>
                          {acct.isSuperAdmin && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                              内置管理员
                            </span>
                          )}
                          {isCurrent && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                              当前登录
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-slate-800 whitespace-nowrap">
                        <div>{acct.displayName}</div>
                        {acct.note && (
                          <div className="text-xs font-normal text-slate-500 mt-0.5">{acct.note}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-md text-xs font-bold border ${
                            acct.active
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-slate-200 text-slate-600 border-slate-300'
                          }`}
                        >
                          {acct.active ? '启用中' : '已停用'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700 max-w-[420px]">
                        <div className="leading-relaxed">
                          {summarizeAccountPermissions(acct)}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {activeAccount.isSuperAdmin && !isCurrent && acct.active && (
                            <button
                              type="button"
                              onClick={() => {
                                switchAccountDirect(acct.id);
                                showFeedback(
                                  'success',
                                  `已切换登录为「${acct.displayName}（${acct.username}）」，界面与按钮已按其授权范围即时生效。`
                                );
                              }}
                              className="h-8 px-2.5 rounded-md border border-teal-300 bg-teal-50 text-teal-900 font-semibold text-xs hover:bg-teal-100 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <LogIn className="w-3.5 h-3.5" />
                              切换体验
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAccount(acct);
                                setAccountModalOpen(true);
                              }}
                              className="h-8 px-2.5 rounded-md border border-blue-200 bg-blue-50 text-blue-800 font-semibold text-xs hover:bg-blue-100 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              配置权限
                            </button>
                          )}
                          {canDelete && !acct.isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAccount(acct)}
                              className="h-8 px-2.5 rounded-md border border-rose-200 bg-rose-50 text-rose-700 font-semibold text-xs hover:bg-rose-100 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              删除
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 供应商弹窗 */}
      <Modal
        open={supModalOpen}
        onClose={() => setSupModalOpen(false)}
        size="md"
        title={editingSupplier ? '修改供应商' : '新增供应商'}
        subtitle="没有关联订单的供应商可以直接删除；已有订单的请先停用。"
        footer={
          <>
            <button
              type="button"
              onClick={() => setSupModalOpen(false)}
              className="min-h-[44px] px-5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-base cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={submitSupplier}
              className="min-h-[44px] px-6 py-2 rounded-lg bg-blue-700 text-white text-base font-semibold cursor-pointer"
            >
              保存
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="block text-base font-semibold mb-1">供应商编码</span>
              <input
                type="text"
                value={supCode}
                onChange={(e) => {
                  setSupCode(e.target.value);
                  persistSupDraft({ code: e.target.value });
                }}
                placeholder="例如 0023A（用于装箱号前缀）"
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-lg text-base font-mono"
              />
            </label>
            <label className="block">
              <span className="block text-base font-semibold mb-1">供应商名称（简称）</span>
              <input
                type="text"
                value={supName}
                onChange={(e) => {
                  setSupName(e.target.value);
                  persistSupDraft({ name: e.target.value });
                }}
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-lg text-base"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px] gap-4">
            <label className="block">
              <span className="block text-base font-semibold mb-1">供应商全称（自动匹配开票对账单「开票工厂」与装箱单抬头）</span>
              <input
                type="text"
                value={supFullName}
                onChange={(e) => {
                  setSupFullName(e.target.value);
                  persistSupDraft({ fullName: e.target.value });
                }}
                placeholder="例如：开平市润德五金有限公司"
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-lg text-base"
              />
            </label>
            <label className="block">
              <span className="block text-base font-semibold mb-1">固定税率 (%)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="100"
                data-testid="supplier-tax-rate-input"
                value={supTaxRate}
                onChange={(e) => {
                  setSupTaxRate(e.target.value);
                  persistSupDraft({ taxRate: e.target.value });
                }}
                placeholder="13"
                className="w-full min-h-[44px] px-3 border border-amber-300 bg-amber-50/40 rounded-lg text-base font-mono font-bold text-center text-amber-950"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="block text-base font-semibold mb-1">联系人</span>
              <input
                type="text"
                value={supContact}
                onChange={(e) => {
                  setSupContact(e.target.value);
                  persistSupDraft({ contact: e.target.value });
                }}
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-lg text-base"
              />
            </label>
            <label className="block">
              <span className="block text-base font-semibold mb-1">电话</span>
              <input
                type="text"
                value={supPhone}
                onChange={(e) => {
                  setSupPhone(e.target.value);
                  persistSupDraft({ phone: e.target.value });
                }}
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-lg text-base font-mono"
              />
            </label>
          </div>
          <label className="block">
            <span className="block text-base font-semibold mb-1">备注</span>
            <input
              type="text"
              value={supNote}
              onChange={(e) => {
                setSupNote(e.target.value);
                persistSupDraft({ note: e.target.value });
              }}
              className="w-full min-h-[44px] px-3 border border-slate-300 rounded-lg text-base"
            />
          </label>
        </div>
      </Modal>

      {/* 项目弹窗 */}
      <Modal
        open={prjModalOpen}
        onClose={() => setPrjModalOpen(false)}
        size="md"
        title={editingProject ? '修改项目' : '新增项目'}
        footer={
          <>
            <button
              type="button"
              onClick={() => setPrjModalOpen(false)}
              className="min-h-[44px] px-5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-base cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={submitProject}
              className="min-h-[44px] px-6 py-2 rounded-lg bg-blue-700 text-white text-base font-semibold cursor-pointer"
            >
              保存
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="block">
            <span className="block text-base font-semibold mb-1">项目编码</span>
            <input
              type="text"
              value={prjCode}
              onChange={(e) => {
                setPrjCode(e.target.value);
                persistPrjDraft({ code: e.target.value });
              }}
              placeholder="例如 MHW"
              className="w-full min-h-[44px] px-3 border border-slate-300 rounded-lg text-base font-mono"
            />
          </label>
          <label className="block">
            <span className="block text-base font-semibold mb-1">项目名称</span>
            <input
              type="text"
              value={prjName}
              onChange={(e) => {
                setPrjName(e.target.value);
                persistPrjDraft({ name: e.target.value });
              }}
              placeholder="例如 MHW 项目组"
              className="w-full min-h-[44px] px-3 border border-slate-300 rounded-lg text-base"
            />
          </label>
          <label className="block">
            <span className="block text-base font-semibold mb-1">备注</span>
            <input
              type="text"
              value={prjNote}
              onChange={(e) => {
                setPrjNote(e.target.value);
                persistPrjDraft({ note: e.target.value });
              }}
              className="w-full min-h-[44px] px-3 border border-slate-300 rounded-lg text-base"
            />
          </label>
        </div>
      </Modal>

      <ConfirmModal
        open={Boolean(confirmDeleteSupplier)}
        title="确认删除供应商"
        message={(() => {
          if (!confirmDeleteSupplier) return '';
          const linkedOrders = data.orders.filter((o) => o.supplierId === confirmDeleteSupplier.id);
          const linkedOrderIds = new Set(linkedOrders.map((o) => o.id));
          const linkedItems = data.orderItems.filter(
            (i) => i.supplierId === confirmDeleteSupplier.id || linkedOrderIds.has(i.orderId)
          );
          const linkedItemIds = new Set(linkedItems.map((i) => i.id));
          const linkedMoves = data.stockMovements.filter(
            (m) =>
              m.supplierId === confirmDeleteSupplier.id ||
              linkedOrderIds.has(m.orderId) ||
              linkedItemIds.has(m.orderItemId)
          );
          if (linkedOrders.length > 0 || linkedItems.length > 0 || linkedMoves.length > 0) {
            return `供应商“${confirmDeleteSupplier.name}”关联 ${linkedOrders.length} 张订单（${linkedItems.length} 行型号、${linkedMoves.length} 条入仓/装柜流水），删除后将一并清除且无法恢复，确定删除吗？`;
          }
          return `确定要删除供应商“${confirmDeleteSupplier.name}”吗？删除后无法恢复。`;
        })()}
        danger
        onConfirm={handleConfirmDeleteSupplier}
        onCancel={() => setConfirmDeleteSupplier(null)}
      />

      <PasswordModal
        open={pwdModal.open}
        mode={pwdModal.mode}
        danger={pwdModal.mode === 'verify'}
        title={
          pwdModal.action === 'clearOrders'
            ? '验证密码并一键清空订单'
            : pwdModal.action === 'clearInventory'
              ? '验证密码并一键清空库存'
              : undefined
        }
        subtitle={
          pwdModal.action === 'clearOrders'
            ? `将清空全部 ${data.orders.length} 张订单、${data.orderItems.length} 行型号及 ${data.stockMovements.length} 条关联库存流水（保留供应商与项目），操作前自动生成快照可在日志回退。`
            : pwdModal.action === 'clearInventory'
              ? `将清空全部 ${data.stockMovements.length} 条入仓/装柜流水（保留全部订单并重算为未交状态），操作前自动生成快照可在日志回退。`
              : undefined
        }
        confirmLabel={
          pwdModal.action === 'clearOrders'
            ? '验证并清空订单'
            : pwdModal.action === 'clearInventory'
              ? '验证并清空库存'
              : undefined
        }
        onClose={() => setPwdModal((prev) => ({ ...prev, open: false }))}
        onVerified={async () => {
          if (pwdModal.action === 'clearOrders') {
            const res = await clearAllOrders();
            showFeedback(res.ok ? 'success' : 'error', res.message);
          } else if (pwdModal.action === 'clearInventory') {
            const res = await clearAllInventory();
            showFeedback(res.ok ? 'success' : 'error', res.message);
          }
        }}
      />
      <AccountPermissionsModal
        open={accountModalOpen}
        editingAccount={editingAccount}
        onClose={() => {
          setAccountModalOpen(false);
          setEditingAccount(null);
        }}
      />

      <ConfirmModal
        open={Boolean(confirmDeleteAccount)}
        title="确认删除分发账号"
        message={
          confirmDeleteAccount
            ? `确定要删除账号「${confirmDeleteAccount.displayName}（${confirmDeleteAccount.username}）」吗？删除后该账号将无法继续登录系统。`
            : ''
        }
        danger
        onConfirm={async () => {
          if (!confirmDeleteAccount) return;
          const res = await deleteAccount(confirmDeleteAccount.id);
          setConfirmDeleteAccount(null);
          showFeedback(res.ok ? 'success' : 'error', res.message);
        }}
        onCancel={() => setConfirmDeleteAccount(null)}
      />
    </div>
  );
};
