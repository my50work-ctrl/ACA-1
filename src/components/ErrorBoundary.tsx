import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || '页面遇到了一点问题，请刷新重试。',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('界面异常:', error, info);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      let friendlyText = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed?.error) {
          friendlyText = `数据读写失败（${parsed.operationType || '操作'}）：${parsed.error}`;
        }
      } catch {
        // Keep raw message
      }
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8 text-center">
            <h1 className="text-2xl font-bold text-slate-900 mb-3">系统出现异常</h1>
            <p className="text-base text-slate-600 mb-6 break-words">{friendlyText}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-6 py-3 rounded-lg bg-blue-700 text-white text-base font-medium hover:bg-blue-800 transition-colors cursor-pointer"
            >
              重新加载页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
