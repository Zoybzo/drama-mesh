import type { ReactNode } from 'react';
import { cn } from '../lib/ui';

export interface StageHeaderProps {
  /** 1-based workflow step number rendered in a small keycap. */
  step?: number | string;
  title: string;
  /** One restrained line describing input → output for this stage. */
  subtitle?: ReactNode;
  /** Optional compact status summary tag. */
  badge?: ReactNode;
  /** At most one primary action slot. */
  primaryAction?: ReactNode;
  /** Secondary tool slots (quality gate, next step, etc.). */
  secondaryActions?: ReactNode;
  className?: string;
}

/**
 * Compact 56px stage header shared by full-page workflow stages.
 * Neutral graphite surface with a single amber accent, no glow or glass.
 */
export function StageHeader({
  step,
  title,
  subtitle,
  badge,
  primaryAction,
  secondaryActions,
  className,
}: StageHeaderProps) {
  return (
    <header
      className={cn(
        'flex min-h-[56px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#26262B] bg-[#141416] px-4 py-2',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {step !== undefined && step !== null ? (
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border border-[#D99B38]/25 bg-[#D99B38]/10 font-mono text-[11px] font-medium tabular-nums text-[#D99B38]">
            {step}
          </span>
        ) : null}
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-[14px] font-medium tracking-[-0.01em] text-[#EAEAE6]">
              {title}
            </h1>
            {badge ? <div className="shrink-0">{badge}</div> : null}
          </div>
          {subtitle ? (
            <p className="mt-0.5 truncate text-[11px] leading-4 text-[#6E6E76]">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {primaryAction || secondaryActions ? (
        <div className="flex shrink-0 items-center gap-1.5">
          {secondaryActions}
          {primaryAction}
        </div>
      ) : null}
    </header>
  );
}

/** Small reusable amber keycap for stage numbers. */
export function StageStepBadge({ step }: { step: number | string }) {
  return (
    <span className="flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-[#D99B38]/25 bg-[#D99B38]/10 px-1 font-mono text-[10px] font-medium tabular-nums text-[#D99B38]">
      {step}
    </span>
  );
}
