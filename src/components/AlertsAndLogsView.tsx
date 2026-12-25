import React, { useState } from 'react';
import { CheckCircle2, GitBranch, History, RotateCcw } from 'lucide-react';
import { ConfirmModal } from './ConfirmModal';
import { PasswordModal } from './PasswordModal';
import { useData } from '../context/DataContext';
import { ROLE_LABELS, type VersionSnapshot } from '../types';
import { formatVersionLabel } from '../utils/adminSecurity';

function formatLogTime(val: unknown): string {
  if (!val) return '刚刚';
  if (typeof val === 'string') {
    const dt = new Date(val);
    if (Number.isNaN(dt.getTime())) return val;
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
      dt.getDate()
    ).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:${String(
      dt.getMinutes()
    ).padStart(2, '0')}`;
  }
  if (typeof val === 'object' && val && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    const dt = (val as { toDate: () => Date }).toDate();
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
      dt.getDate()
    ).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:${String(
      dt.getMinutes()
    ).padStart(2, '0')}`;
  }
  return '—';
}

export const AlertsAndLogsView: React.FC = () => {
  const { data, can, handleAlert, revertImportBatch, rollbackToSnapshot, showFeedback } = useData();
  const canEditAlerts = can('alertsLogs', 'edit');
  const canDeleteAlerts = can('alertsLogs', 'delete');
  const [tab, setTab] = useState<'alerts' | 'batches' | 'logs'>('alerts');
  const [handleNoteMap, setHandleNoteMap] = useState<Record<string, string>>({});
  const [confirmRevertId, setConfirmRevertId] = useState<string | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<{
    snapshotId: string;
    targetVersion: number;
    label: string;
  } | null>(null);

  const onConfirmRevert = async () => {
    if (!confirmRevertId) return;
    const res = await revertImportBatch(confirmRevertId);
    setConfirmRevertId(null);
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  const executeRollback = async () => {
    if (!rollbackTarget) return;
    const res = await rollbackToSnapshot(rollbackTarget.snapshotId);
    setRollbackTarget(null);
    showFeedback(res.ok ? 'success' : 'error', res.message);
  };

  const availableSnapshotsById = new Map<string, VersionSnapshot>(
    data.versionSnapshots.map((s) => [s.id, s])
  );

  const getActionBadgeClass = (action: string) => {
    if (action.includes('删除') || action.includes('撤销') || action.includes('取消')) {
      return 'bg-rose-50 text-rose-800 border-rose-200';
    }
    if (action.includes('入仓') || action.includes('装柜') || action.includes('库存')) {
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    }
    if (action.includes('新增') || action.includes('导入')) {
      return 'bg-blue-50 text-blue-800 border-blue-200';
    }
    if (action.includes('修改') || action.includes('处理')) {
      return 'bg-amber-50 text-amber-900 border-amber-200';
    }
    return 'bg-slate-100 text-slate-800 border-slate-200';
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 sm:p-3.5 rounded-xl border border-slate-200/90 shadow-[0_1px_3px_0_rgba(15,23,42,0.05)]">
        <div className="inline-flex flex-wrap p-1 rounded-lg bg-slate-100 border border-slate-200 gap-1 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setTab('alerts')}
            className={`flex-1 sm:flex-none min-h-[38px] px-3 sm:px-4 py-1.5 rounded-md text-sm sm:text-base font-bold transition-all cursor-pointer whitespace-nowrap ${
              tab === 'alerts'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'text-rose-800 hover:bg-rose-50'
            }`}
          >
            预警记录（{data.alerts.filter((a) => a.handleStatus === '待处理').length} 待处理）
          </button>
          <button
            type="button"
            onClick={() => setTab('batches')}
            className={`flex-1 sm:flex-none min-h-[38px] px-3 sm:px-4 py-1.5 rounded-md text-sm sm:text-base font-bold transition-all cursor-pointer whitespace-nowrap ${
              tab === 'batches'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-violet-800 hover:bg-violet-50'
            }`}
          >
            导入批次
          </button>
          <button
            type="button"
            onClick={() => setTab('logs')}
            className={`flex-1 sm:flex-none min-h-[38px] px-3 sm:px-4 py-1.5 rounded-md text-sm sm:text-base font-bold transition-all cursor-pointer whitespace-nowrap ${
              tab === 'logs'
                ? 'bg-teal-600 text-white shadow-xs'
                : 'text-teal-800 hover:bg-teal-50'
            }`}
          >
            操作日志
          </button>
        </div>
      </div>

      {tab === 'alerts' && (
        <div className="space-y-3">
          {data.alerts.length === 0 ? (
            <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] py-14 text-center text-slate-500 text-lg">
              目前没有预警记录。
            </div>
          ) : (
            data.alerts.map((al) => {
              const isPending = al.handleStatus === '待处理';
              return (
                <div
                  key={al.id}
                  className={`p-4 sm:p-5 rounded-xl border shadow-[0_1px_3px_0_rgba(15,23,42,0.04)] ${
                    isPending ? 'bg-rose-50/75 border-rose-300/90' : 'bg-white border-slate-200/90'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-md text-sm font-bold border ${
                            isPending
                              ? 'bg-rose-600 text-white border-rose-700'
                              : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                          }`}
                        >
                          {al.handleStatus}
                        </span>
                        <span className="text-lg font-bold text-slate-900">{al.type}</span>
                        <span className="text-sm font-mono text-slate-600">
                          {al.supplierName} · {al.orderNo} · {al.modelCode}
                        </span>
                      </div>
                      <p className="text-base text-slate-800">{al.message}</p>
                      <div className="text-sm text-slate-600">
                        记录时间：{formatLogTime(al.createdAt)}
                        {al.handlerName ? ` · 处理人：${al.handlerName}` : ''}
                        {al.note ? ` · 说明：${al.note}` : ''}
                      </div>
                    </div>

                    {isPending && canEditAlerts && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={handleNoteMap[al.id] || ''}
                          onChange={(e) =>
                            setHandleNoteMap((prev) => ({ ...prev, [al.id]: e.target.value }))
                          }
                          placeholder="填写处理备注"
                          className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-base"
                        />
                        <button
                          type="button"
                          onClick={() => handleAlert(al.id, handleNoteMap[al.id] || '已核对处理')}
                          className="min-h-[40px] px-4 py-1.5 rounded-lg bg-emerald-700 text-white text-base font-semibold hover:bg-emerald-800 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          标记已处理
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'batches' && (
        <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden">
          <div className="max-h-[65vh] overflow-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 text-sm font-semibold shadow-[0_1px_0_0_rgb(203,213,225)]">
                <tr>
                  <th className="py-3 px-4 border-b border-slate-200 bg-violet-50/75 text-violet-950">导入类型</th>
                  <th className="py-3 px-4 border-b border-slate-200">文件名</th>
                  <th className="py-3 px-4 border-b border-slate-200">供应商 / 订单号</th>
                  <th className="py-3 px-4 border-b border-slate-200 text-right">成功 / 错误</th>
                  <th className="py-3 px-4 border-b border-slate-200">导入人 / 时间</th>
                  <th className="py-3 px-4 border-b border-slate-200 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-base">
                {data.importBatches.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-14 text-center text-slate-500 text-lg">
                      还没有 Excel 导入批次记录。
                    </td>
                  </tr>
                ) : (
                  data.importBatches.map((b) => (
                    <tr key={b.id} className={b.reverted ? 'bg-slate-50 text-slate-500' : 'bg-white'}>
                      <td className="py-3.5 px-4 font-semibold">{b.importType}</td>
                      <td className="py-3.5 px-4 font-mono text-sm">{b.fileName}</td>
                      <td className="py-3.5 px-4">
                        {b.supplierName || '—'} / <span className="font-mono">{b.orderNo || '—'}</span>
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-right">
                        {b.successCount} / {b.errorCount}
                      </td>
                      <td className="py-3.5 px-4 text-sm">
                        {b.importerName} · {formatLogTime(b.createdAt)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {b.reverted ? (
                          <span className="text-sm font-semibold text-slate-500">已撤销</span>
                        ) : canDeleteAlerts ? (
                          <button
                            type="button"
                            onClick={() => setConfirmRevertId(b.id)}
                            className="min-h-[36px] px-3 py-1 rounded-lg border border-red-300 bg-red-50 text-red-800 text-sm font-semibold hover:bg-red-100 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <RotateCcw className="w-4 h-4" />
                            整批撤销
                          </button>
                        ) : (
                          <span className="text-sm text-slate-400">无撤销权限</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'logs' && (
        <div className="space-y-3">
          {data.versionSnapshots.length > 0 && (
            <div className="bg-white border border-indigo-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.04)] p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-indigo-950">
                  <History className="w-4 h-4 text-indigo-600" />
                  <span>可回退历史版本快照（当前版本 {formatVersionLabel(data.version)}）</span>
                </div>
                <span className="text-xs text-slate-500">
                  最多保留最近 20 个变更快照，回退需验证操作密码
                </span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {data.versionSnapshots.slice(0, 8).map((snap) => (
                  <button
                    key={snap.id}
                    type="button"
                    onClick={() =>
                      setRollbackTarget({
                        snapshotId: snap.id,
                        targetVersion: snap.version,
                        label: snap.action,
                      })
                    }
                    className="shrink-0 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-900">
                      <RotateCcw className="w-3 h-3" />
                      <span>回退至 v{snap.version}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 whitespace-nowrap mt-0.5">
                      {snap.action}前 · {formatLogTime(snap.timestamp)}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] overflow-hidden">
            <div className="max-h-[65vh] overflow-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 text-sm font-semibold shadow-[0_1px_0_0_rgb(203,213,225)]">
                  <tr>
                    <th className="py-3 px-4 border-b border-slate-200">时间</th>
                    <th className="py-3 px-3 border-b border-slate-200 bg-indigo-50/70 text-indigo-950 whitespace-nowrap">版本</th>
                    <th className="py-3 px-4 border-b border-slate-200">操作人</th>
                    <th className="py-3 px-4 border-b border-slate-200 bg-teal-50/75 text-teal-950">动作</th>
                    <th className="py-3 px-4 border-b border-slate-200">对象</th>
                    <th className="py-3 px-4 border-b border-slate-200">原值</th>
                    <th className="py-3 px-4 border-b border-slate-200">新值</th>
                    <th className="py-3 px-4 border-b border-slate-200 text-right whitespace-nowrap">版本回退</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm sm:text-base">
                  {data.operationLogs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-14 text-center text-slate-500 text-lg">
                        暂无操作日志。
                      </td>
                    </tr>
                  ) : (
                    data.operationLogs.map((log) => {
                      const canRollback =
                        Boolean(log.rollbackSnapshotId) &&
                        availableSnapshotsById.has(log.rollbackSnapshotId!);
                      return (
                        <tr key={log.id} className="hover:bg-teal-50/25 transition-colors">
                          <td className="py-3 px-4 font-mono text-sm whitespace-nowrap text-slate-600">
                            {formatLogTime(log.createdAt)}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {log.version ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs font-mono font-bold">
                                <GitBranch className="w-3 h-3" />
                                v{log.version}
                              </span>
                            ) : (
                              <span className="text-slate-400 text-xs">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap font-medium text-slate-900">
                            {log.operatorName}
                            <span className="text-xs font-normal text-slate-500 ml-1">
                              （{ROLE_LABELS[log.operatorRole]}）
                            </span>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md border text-xs font-bold ${getActionBadgeClass(
                                log.action
                              )}`}
                            >
                              {log.action}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-sm text-slate-800">{log.targetLabel}</td>
                          <td className="py-3 px-4 text-slate-500">{log.oldValue}</td>
                          <td className="py-3 px-4 font-medium text-slate-900">{log.newValue}</td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {canRollback ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setRollbackTarget({
                                    snapshotId: log.rollbackSnapshotId!,
                                    targetVersion: log.rollbackVersion || 1,
                                    label: log.action,
                                  })
                                }
                                className="min-h-[32px] px-2.5 py-1 rounded-md border border-amber-300 bg-amber-50 text-amber-900 text-xs font-bold hover:bg-amber-100 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                回退至 v{log.rollbackVersion || 1}
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmRevertId)}
        title="确认整批撤销"
        message="撤销后会删除该批次导入的所有未发生后续流水的记录，确定撤销吗？"
        danger
        onConfirm={onConfirmRevert}
        onCancel={() => setConfirmRevertId(null)}
      />

      <PasswordModal
        open={Boolean(rollbackTarget)}
        mode="verify"
        danger
        title={
          rollbackTarget
            ? `验证密码并回退至 v${rollbackTarget.targetVersion}`
            : '验证密码并回退版本'
        }
        subtitle={
          rollbackTarget
            ? `将撤销「${rollbackTarget.label}」及之后的变更，未交数表、总订单表与库存表会同步恢复至 v${rollbackTarget.targetVersion}。`
            : undefined
        }
        confirmLabel="验证并回退"
        onClose={() => setRollbackTarget(null)}
        onVerified={executeRollback}
      />
    </div>
  );
};
