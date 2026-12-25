import type {
  ModulePermissionMap,
  PermissionAction,
  PermissionModuleKey,
  UserAccount,
} from '../types';
import { generateSalt, hashPasswordWithSalt } from './adminSecurity';

export interface PermissionModuleDefinition {
  key: PermissionModuleKey;
  label: string;
  group: '报表' | '产品与资料' | '对账与档案' | '管理后台';
  description: string;
  availableActions: PermissionAction[];
}

export const PERMISSION_ACTION_LABELS: Record<PermissionAction, string> = {
  view: '查看',
  upload: '上传/导入',
  edit: '编辑/审批',
  delete: '删除',
  replace: '替换原文件',
  download: '下载/导出',
};

export const ALL_PERMISSION_ACTIONS: PermissionAction[] = [
  'view',
  'upload',
  'edit',
  'delete',
  'replace',
  'download',
];

export const PERMISSION_MODULES: PermissionModuleDefinition[] = [
  {
    key: 'pending',
    label: '待审批排产表',
    group: '报表',
    description: '线下确认排产、查看导入原文件、审批流入正式表或驳回',
    availableActions: ['view', 'edit', 'delete', 'download'],
  },
  {
    key: 'unfulfilled',
    label: '未交数表 & 装箱单生成',
    group: '报表',
    description: '查看未交欠货、导出未交表、勾选型号一键生成装箱单',
    availableActions: ['view', 'edit', 'download'],
  },
  {
    key: 'urgent',
    label: '急货表（优先排产）',
    group: '报表',
    description: '勾选未交订单或导入急货清单自动匹配项目与欠数，导出工厂优先生产单',
    availableActions: ['view', 'upload', 'edit', 'delete', 'download'],
  },
  {
    key: 'orders',
    label: '总订单表',
    group: '报表',
    description: '新增/导入订单、编辑订单、取消尾数、删除订单、导出与原单下载',
    availableActions: ['view', 'upload', 'edit', 'delete', 'download'],
  },
  {
    key: 'inventory',
    label: '库存表',
    group: '报表',
    description: '查看库存流水、导入更新库存表、导出库存统计表',
    availableActions: ['view', 'upload', 'edit', 'delete', 'download'],
  },
  {
    key: 'products',
    label: '产品库（含预审表）',
    group: '产品与资料',
    description: '维护跨项目同款产品固定参数、导入旧箱单预审与差异审核',
    availableActions: ['view', 'upload', 'edit', 'delete', 'download'],
  },
  {
    key: 'packingArchive',
    label: '装箱单库',
    group: '对账与档案',
    description: '查看历史装箱单、上传/替换原文件、删除与下载 Excel',
    availableActions: ['view', 'upload', 'edit', 'delete', 'replace', 'download'],
  },
  {
    key: 'poArchive',
    label: '采购订单库',
    group: '对账与档案',
    description: '采购单原始 Excel 归档管理：上传、编辑、删除、替换、下载',
    availableActions: ['view', 'upload', 'edit', 'delete', 'replace', 'download'],
  },
  {
    key: 'reconcile',
    label: '月度对账（财务对账表）',
    group: '对账与档案',
    description: '按入仓自动拉取月度开票明细、编辑单价、生成与下载退税对账单',
    availableActions: ['view', 'upload', 'edit', 'delete', 'replace', 'download'],
  },
  {
    key: 'reconcileArchive',
    label: '对账资料库',
    group: '对账与档案',
    description: '财务对账原始 Excel 归档管理：上传、编辑、删除、替换、下载',
    availableActions: ['view', 'upload', 'edit', 'delete', 'replace', 'download'],
  },
  {
    key: 'invoices',
    label: '发票库',
    group: '对账与档案',
    description: '上传原始 PDF 发票自动识别、匹配对账资料并标记已开票，归档与下载原件',
    availableActions: ['view', 'upload', 'edit', 'delete', 'replace', 'download'],
  },
  {
    key: 'masterData',
    label: '基础管理（供应商/项目/账号）',
    group: '管理后台',
    description: '维护供应商编码/全称、项目团队、账号与权限分发',
    availableActions: ['view', 'edit', 'delete'],
  },
  {
    key: 'alertsLogs',
    label: '预警日志',
    group: '管理后台',
    description: '查看超送/异常预警、处理状态及版本回退日志',
    availableActions: ['view', 'edit'],
  },
  {
    key: 'dataTransfer',
    label: '数据转移',
    group: '管理后台',
    description: '整库备份导入导出与分供应商数据包分发',
    availableActions: ['view', 'upload', 'download'],
  },
];

export const BUILTIN_ADMIN_ACCOUNT_ID = 'acct_admin_root';

export function createEmptyPermissions(): ModulePermissionMap {
  const map = {} as ModulePermissionMap;
  for (const mod of PERMISSION_MODULES) {
    map[mod.key] = [];
  }
  return map;
}

export function createFullPermissions(): ModulePermissionMap {
  const map = {} as ModulePermissionMap;
  for (const mod of PERMISSION_MODULES) {
    map[mod.key] = [...mod.availableActions];
  }
  return map;
}

export function createReadOnlyPermissions(
  modules?: PermissionModuleKey[]
): ModulePermissionMap {
  const map = createEmptyPermissions();
  const list = modules || PERMISSION_MODULES.map((m) => m.key);
  for (const key of list) {
    map[key] = ['view'];
  }
  return map;
}

export function normalizePermissions(
  raw?: Partial<Record<PermissionModuleKey, PermissionAction[]>> | null
): ModulePermissionMap {
  const normalized = createEmptyPermissions();
  if (!raw) return normalized;
  for (const mod of PERMISSION_MODULES) {
    const incoming = Array.isArray(raw[mod.key]) ? raw[mod.key]! : [];
    const allowed = new Set<PermissionAction>();
    for (const act of incoming) {
      if (mod.availableActions.includes(act)) {
        allowed.add(act);
      }
    }
    // Any non-view action implies 'view' so the user can actually open the screen
    if (allowed.size > 0) {
      allowed.add('view');
    }
    normalized[mod.key] = mod.availableActions.filter((a) => allowed.has(a));
  }
  return normalized;
}

export function createDefaultAdminAccount(nowIso = new Date().toISOString()): UserAccount {
  return {
    id: BUILTIN_ADMIN_ACCOUNT_ID,
    username: 'admin',
    displayName: '系统管理员',
    isSuperAdmin: true,
    active: true,
    passwordSalt: '',
    passwordHash: '',
    permissions: createFullPermissions(),
    note: '内置最高管理员，默认拥有全部模块的上传、编辑、删除、替换与下载权限。',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function ensureAccountsList(rawAccounts?: UserAccount[] | null): UserAccount[] {
  const list = Array.isArray(rawAccounts) ? rawAccounts.filter(Boolean) : [];
  const hasRoot = list.some((a) => a.id === BUILTIN_ADMIN_ACCOUNT_ID || a.isSuperAdmin);
  const normalized = list.map((acct) => ({
    ...acct,
    permissions: acct.isSuperAdmin
      ? createFullPermissions()
      : normalizePermissions(acct.permissions),
  }));
  if (!hasRoot) {
    return [createDefaultAdminAccount(), ...normalized];
  }
  return normalized;
}

export function hasModulePermission(
  account: UserAccount | null | undefined,
  module: PermissionModuleKey,
  action: PermissionAction
): boolean {
  if (!account || !account.active) return false;
  if (account.isSuperAdmin) return true;
  const list = account.permissions?.[module];
  if (!Array.isArray(list)) return false;
  return list.includes(action);
}

export function getAccessibleModules(
  account: UserAccount | null | undefined
): PermissionModuleKey[] {
  if (!account || !account.active) return [];
  if (account.isSuperAdmin) return PERMISSION_MODULES.map((m) => m.key);
  return PERMISSION_MODULES.filter((m) =>
    hasModulePermission(account, m.key, 'view')
  ).map((m) => m.key);
}

export function summarizeAccountPermissions(account: UserAccount): string {
  if (account.isSuperAdmin) return '全部模块 · 完全控制';
  const entries: string[] = [];
  for (const mod of PERMISSION_MODULES) {
    const acts = account.permissions?.[mod.key] || [];
    if (acts.length === 0) continue;
    if (acts.length === 1 && acts[0] === 'view') {
      entries.push(`${mod.label}(只读)`);
    } else if (acts.length === mod.availableActions.length) {
      entries.push(`${mod.label}(全权)`);
    } else {
      const nonView = acts.filter((a) => a !== 'view').map((a) => PERMISSION_ACTION_LABELS[a]);
      entries.push(`${mod.label}(${nonView.join('/')})`);
    }
  }
  return entries.length > 0 ? entries.join('；') : '未勾选任何模块权限';
}

export async function createAccountPasswordCredentials(
  password: string
): Promise<{ passwordSalt: string; passwordHash: string }> {
  const clean = password.trim();
  if (clean.length < 4) {
    throw new Error('账号密码至少需要 4 位字符。');
  }
  const passwordSalt = generateSalt();
  const passwordHash = await hashPasswordWithSalt(clean, passwordSalt);
  return { passwordSalt, passwordHash };
}

export async function verifyAccountPassword(
  account: UserAccount,
  password: string
): Promise<boolean> {
  // Built-in admin without a custom password yet accepts default 'admin123' or empty when switching back
  if (account.isSuperAdmin && !account.passwordHash) {
    const clean = password.trim();
    return clean === 'admin123' || clean === 'admin' || clean === '';
  }
  if (!account.passwordSalt || !account.passwordHash) return false;
  const computed = await hashPasswordWithSalt(password.trim(), account.passwordSalt);
  return computed === account.passwordHash;
}
