import React from 'react';
import { AlertTriangle, DatabaseBackup, Settings2 } from 'lucide-react';
import { MasterDataView } from './MasterDataView';
import { AlertsAndLogsView } from './AlertsAndLogsView';
import { DataTransferView } from './DataTransferView';
import { useData } from '../context/DataContext';

export type AdminSubTab = 'master' | 'alerts' | 'transfer';

interface AdminAndAlertsViewProps {
  activeSubTab: AdminSubTab;
  onSubTabChange: (tab: AdminSubTab) => void;
}

export const AdminAndAlertsView: React.FC<AdminAndAlertsViewProps> = ({
  activeSubTab,
  onSubTabChange,
}) => {
  const { pendingAlertCount } = useData();

  return (
    <div className="space-y-3">
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_3px_0_rgba(15,23,42,0.05)] p-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onSubTabChange('master')}
          className={`flex-1 sm:flex-none h-11 px-5 rounded-lg text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap border ${
            activeSubTab === 'master'
              ? 'bg-gradient-to-r from-blue-600 to-indigo-600 border-blue-700 text-white shadow-sm'
              : 'bg-blue-50/60 border-blue-200/80 text-blue-900 hover:bg-blue-100/80'
          }`}
        >
          <Settings2 className="w-4 h-4" />
          基础管理
        </button>

        <button
          type="button"
          onClick={() => onSubTabChange('alerts')}
          className={`flex-1 sm:flex-none h-11 px-5 rounded-lg text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap border ${
            activeSubTab === 'alerts'
              ? 'bg-gradient-to-r from-rose-600 to-red-600 border-rose-700 text-white shadow-sm'
              : 'bg-rose-50/60 border-rose-200/80 text-rose-900 hover:bg-rose-100/80'
          }`}
        >
          <AlertTriangle className="w-4 h-4" />
          预警日志
          {pendingAlertCount > 0 && (
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-bold tabular-nums ${
                activeSubTab === 'alerts'
                  ? 'bg-white text-rose-700'
                  : 'bg-rose-600 text-white'
              }`}
            >
              {pendingAlertCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onSubTabChange('transfer')}
          className={`flex-1 sm:flex-none h-11 px-5 rounded-lg text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap border ${
            activeSubTab === 'transfer'
              ? 'bg-gradient-to-r from-emerald-600 to-teal-600 border-emerald-700 text-white shadow-sm'
              : 'bg-emerald-50/60 border-emerald-200/80 text-emerald-900 hover:bg-emerald-100/80'
          }`}
        >
          <DatabaseBackup className="w-4 h-4" />
          数据转移
        </button>
      </div>

      {activeSubTab === 'master' ? (
        <MasterDataView />
      ) : activeSubTab === 'alerts' ? (
        <AlertsAndLogsView />
      ) : (
        <DataTransferView />
      )}
    </div>
  );
};
