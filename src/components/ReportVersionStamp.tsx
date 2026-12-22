import React, { useEffect, useState } from 'react';
import { Clock, GitBranch } from 'lucide-react';
import { useData } from '../context/DataContext';
import { formatDateTimeFull, formatIsoDateTime, formatVersionLabel } from '../utils/adminSecurity';

interface ReportVersionStampProps {
  compact?: boolean;
}

export const ReportVersionStamp: React.FC<ReportVersionStampProps> = ({ compact = false }) => {
  const { data } = useData();
  const [nowText, setNowText] = useState(() => formatDateTimeFull(new Date()));

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowText(formatDateTimeFull(new Date()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const versionText = formatVersionLabel(data.version);
  const updatedText = formatIsoDateTime(data.lastUpdatedAt);
  const compactTime = nowText.slice(11, 19); // HH:mm:ss

  return (
    <div
      title={`当前系统时间：${nowText}\n数据版本号：${versionText}\n最近变更时间：${updatedText}`}
      className={`${
        compact ? 'h-7 px-2 gap-1.5' : 'h-8 px-2.5 gap-2'
      } rounded-lg bg-slate-100 border border-slate-200/90 text-xs font-mono tabular-nums text-slate-700 inline-flex items-center whitespace-nowrap shrink-0`}
    >
      <span className="inline-flex items-center gap-1 text-slate-600">
        <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        {compact ? (
          <span>{compactTime}</span>
        ) : (
          <>
            <span className="hidden xl:inline">{nowText}</span>
            <span className="xl:hidden">{nowText.slice(5, 16)}</span>
          </>
        )}
      </span>
      <span className="h-3.5 w-px bg-slate-300" aria-hidden="true" />
      <span className="inline-flex items-center gap-0.5 font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
        <GitBranch className="w-3 h-3 shrink-0" />
        {versionText}
      </span>
    </div>
  );
};
