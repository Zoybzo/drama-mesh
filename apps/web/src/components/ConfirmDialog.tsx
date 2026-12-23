import { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { cn } from '../lib/ui';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'warning' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Darkroom-styled replacement for native browser `window.confirm`.
 * Supports ESC to cancel, Enter to confirm, and backdrop click to dismiss.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认放弃',
  cancelLabel = '继续编辑',
  tone = 'warning',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        onConfirm();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open, onCancel, onConfirm]);

  if (!open) return null;

  const isDanger = tone === 'danger';

  return (
    <div
      className="modal-backdrop z-[90]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-desc"
        className="w-full max-w-sm rounded-2xl border border-white/[0.09] bg-[#161618] p-5 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border',
              isDanger
                ? 'border-rose-400/35 bg-rose-500/10 text-rose-300'
                : 'border-[#D99B38]/35 bg-[#D99B38]/10 text-[#D99B38]',
            )}
          >
            <AlertTriangle className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 id="confirm-dialog-title" className="text-sm font-semibold text-[#EAEAE6]">
              {title}
            </h3>
            <p
              id="confirm-dialog-desc"
              className="mt-1.5 text-xs leading-5 text-[#A1A1AA]"
            >
              {description}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="关闭确认框"
            className="shrink-0 rounded-lg border border-white/[0.08] bg-[#1C1C1F] p-1 text-[#8E8E96] transition hover:text-[#EAEAE6]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="btn btn-secondary btn-sm"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={cn(
              'btn btn-sm',
              isDanger
                ? 'border border-rose-400/40 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                : 'btn-primary',
            )}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
