import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { cn } from '../lib/ui';

const TONE_STYLES = {
  info: {
    icon: Info,
    ring: 'border-sky-400/40',
    iconColor: 'text-sky-300',
    glow: 'shadow-[0_20px_50px_-24px_rgba(56,189,248,0.55)]',
  },
  success: {
    icon: CheckCircle2,
    ring: 'border-emerald-400/40',
    iconColor: 'text-emerald-300',
    glow: 'shadow-[0_20px_50px_-24px_rgba(16,185,129,0.6)]',
  },
  warning: {
    icon: AlertTriangle,
    ring: 'border-amber-400/45',
    iconColor: 'text-amber-300',
    glow: 'shadow-[0_20px_50px_-24px_rgba(245,158,11,0.6)]',
  },
  error: {
    icon: XCircle,
    ring: 'border-rose-400/45',
    iconColor: 'text-rose-300',
    glow: 'shadow-[0_20px_50px_-24px_rgba(244,63,94,0.6)]',
  },
} as const;

export default function ToastContainer() {
  const toasts = useStudioStore((state) => state.toasts);
  const dismissToast = useStudioStore((state) => state.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-[100] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
      {toasts.map((toast) => {
        const tone = TONE_STYLES[toast.tone];
        const Icon = tone.icon;
        return (
          <div
            key={toast.id}
            role="status"
            className={cn(
              'pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-[#121724]/95 px-3.5 py-3 backdrop-blur-xl animate-slide-up',
              tone.ring,
              tone.glow,
            )}
          >
            <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', tone.iconColor)} />
            <div className="min-w-0 flex-1">
              {toast.title ? (
                <p className="text-[13px] font-semibold text-slate-100">{toast.title}</p>
              ) : null}
              <p
                className={cn(
                  'max-h-40 overflow-y-auto whitespace-pre-wrap break-all text-xs leading-5 text-slate-300 select-text',
                  toast.title && 'mt-0.5',
                )}
              >
                {toast.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="rounded-md p-1 text-slate-500 transition hover:bg-white/5 hover:text-slate-200"
              aria-label="关闭提示"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
