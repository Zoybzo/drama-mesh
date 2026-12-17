import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { cn } from '../lib/ui';

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Extra classes applied to the fallback container (e.g. full-screen vs. workspace fill). */
  className?: string;
  title?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  resetKey: number;
}

/**
 * App-level error boundary for the studio shell.
 *
 * Keeps the dark studio chrome intact when a lazy workspace/modal throws during
 * render, offers an in-place retry (remounting children) and a hard reload.
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    resetKey: 0,
  };

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('[ErrorBoundary] 捕获到未处理的渲染错误:', error, errorInfo.componentStack);
  }

  private handleRetry = (): void => {
    this.setState((state) => ({
      hasError: false,
      error: null,
      resetKey: state.resetKey + 1,
    }));
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  override render(): ReactNode {
    const { children, className, title = '页面渲染出了点问题' } = this.props;
    const { hasError, error, resetKey } = this.state;

    if (!hasError) {
      return <Fragment key={resetKey}>{children}</Fragment>;
    }

    const summary = error?.message?.trim() || '未知渲染错误';
    const errorName = error?.name && error.name !== 'Error' ? error.name : null;

    return (
      <div
        role="alert"
        aria-live="assertive"
        className={cn(
          'flex w-full flex-1 flex-col items-center justify-center bg-studio-bg px-6 py-10 text-slate-100',
          className,
        )}
      >
        <div className="panel relative w-full max-w-lg overflow-hidden p-6 text-center">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/70 to-transparent" />
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="eyebrow mt-4 !text-[9px]">Studio Recovery</div>
          <h2 className="mt-1 text-base font-bold text-white">{title}</h2>
          <p className="mt-2 text-xs leading-5 text-slate-400">
            当前界面遇到未捕获的渲染异常，工作数据仍保存在本地或服务端。可以先尝试重试恢复；若仍无法恢复，请刷新页面。
          </p>
          <div className="mt-4 rounded-lg border border-studio-border-soft bg-black/30 px-3 py-2.5 text-left">
            <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
              错误摘要{errorName ? ` · ${errorName}` : ''}
            </div>
            <p className="mt-1 max-h-24 overflow-y-auto break-words font-mono text-[11px] leading-4 text-amber-200/90">
              {summary}
            </p>
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <button type="button" onClick={this.handleRetry} className="btn btn-primary btn-sm">
              <RotateCcw className="h-3.5 w-3.5" />
              重试恢复
            </button>
            <button type="button" onClick={this.handleReload} className="btn btn-secondary btn-sm">
              <RefreshCw className="h-3.5 w-3.5" />
              刷新页面
            </button>
          </div>
        </div>
      </div>
    );
  }
}
