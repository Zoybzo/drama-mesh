import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronsLeft,
  ChevronsRight,
  FileText,
  Film,
  Image,
  LayoutGrid,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import type { QualityStage } from '@drama-mesh/shared';
import {
  computeWorkflowSummary,
  STORYBOARD_STAGE_IDS,
  WORKFLOW_STAGES,
  type StageStatus,
  type WorkflowStage,
} from '../lib/workflow';
import { cn } from '../lib/ui';
import { useStudioStore } from '../store/useStudioStore';

const RAIL_COLLAPSED_KEY = 'dramamesh.rail.collapsed';

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(RAIL_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function StageIcon({ stage, className }: { stage: WorkflowStage; className?: string }) {
  switch (stage) {
    case 'outline':
      return <BookOpen className={className} />;
    case 'assets':
      return <Users className={className} />;
    case 'script':
      return <FileText className={className} />;
    case 'storyboard_design':
      return <LayoutGrid className={className} />;
    case 'keyframes':
      return <Image className={className} />;
    case 'video':
      return <Video className={className} />;
    case 'timeline':
      return <Film className={className} />;
  }
}

function StatusDot({ status, compact = false }: { status: StageStatus; compact?: boolean }) {
  if (compact) {
    return (
      <span
        className={cn(
          'inline-flex h-2.5 w-2.5 shrink-0 items-center justify-center rounded-full border',
          status === 'done' && 'border-emerald-400/60 bg-emerald-400',
          status === 'active' && 'border-[#D99B38] bg-[#D99B38]',
          status === 'attention' && 'border-[#D99B38]/60 bg-[#D99B38]/30',
          status === 'idle' && 'border-[#484852] bg-transparent',
        )}
      />
    );
  }
  if (status === 'done') {
    return (
      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-400/10 text-emerald-400">
        <Check className="h-2.5 w-2.5" strokeWidth={2.6} />
      </span>
    );
  }
  if (status === 'active') {
    return (
      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[#D99B38]/50 bg-[#D99B38]/15">
        <span className="h-1.5 w-1.5 rounded-full bg-[#D99B38]" />
      </span>
    );
  }
  if (status === 'attention') {
    return (
      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[#D99B38]/30">
        <span className="h-1.5 w-1.5 rounded-full bg-[#D99B38]" />
      </span>
    );
  }
  return <span className="inline-flex h-4 w-4 shrink-0 rounded-full border border-[#3A3A42]" />;
}

function qualityStageFor(stage: WorkflowStage): QualityStage {
  switch (stage) {
    case 'outline':
      return 'outline';
    case 'assets':
      return 'assets';
    case 'script':
      return 'script';
    case 'storyboard_design':
    case 'keyframes':
    case 'video':
      return 'storyboard';
    case 'timeline':
      return 'timeline';
  }
}

/**
 * 2-scope / 7-stage soft-guidance rail.
 * Desktop: 228px collapsible left rail. Mobile: compact horizontal stage strip.
 */
export default function WorkflowRail() {
  const bundle = useStudioStore((state) => state.bundle);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const activeStage = useStudioStore((state) => state.activeStage);
  const setActiveStage = useStudioStore((state) => state.setActiveStage);
  const renderJobs = useStudioStore((state) => state.renderJobs);

  const [collapsed, setCollapsed] = useState(readCollapsed);

  useEffect(() => {
    try {
      window.localStorage.setItem(RAIL_COLLAPSED_KEY, collapsed ? '1' : '0');
    } catch {
      // localStorage may be unavailable in private mode; collapse remains local state.
    }
  }, [collapsed]);

  const summary = useMemo(
    () =>
      bundle
        ? computeWorkflowSummary({ bundle, activeEpisodeId, renderJobs })
        : null,
    [bundle, activeEpisodeId, renderJobs],
  );

  if (!bundle || !summary) return null;

  const projectStages = WORKFLOW_STAGES.filter((meta) => meta.scope === 'project');
  const episodeStages = WORKFLOW_STAGES.filter((meta) => meta.scope === 'episode');
  const recommended = summary.recommendedNext;
  const isStoryboardActive = STORYBOARD_STAGE_IDS.includes(activeStage);

  const handleRecommended = () => {
    setActiveStage(recommended.stage);
    if (recommended.action === 'quality_gate') {
      window.dispatchEvent(
        new CustomEvent('drama:open-quality-gate', {
          detail: { stage: qualityStageFor(recommended.stage) },
        }),
      );
    } else if (recommended.action === 'breakdown') {
      const episodeId = summary.activeEpisodeId;
      window.setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('drama:open-episode-breakdown', {
            detail: { episodeId },
          }),
        );
      }, 0);
    }
  };

  const openQualityGate = () => {
    window.dispatchEvent(
      new CustomEvent('drama:open-quality-gate', {
        detail: { stage: qualityStageFor(activeStage) },
      }),
    );
  };

  const renderDesktopItem = (stageId: WorkflowStage) => {
    const meta = WORKFLOW_STAGES.find((item) => item.id === stageId);
    const snapshot = summary.byStage[stageId];
    if (!meta || !snapshot) return null;
    const isActive = activeStage === stageId;
    const dotStatus: StageStatus = isActive ? 'active' : snapshot.status;

    if (collapsed) {
      return (
        <button
          key={stageId}
          type="button"
          onClick={() => setActiveStage(stageId)}
          aria-current={isActive ? 'step' : undefined}
          title={`${meta.step}. ${meta.label} · ${snapshot.metric} · ${snapshot.detail}`}
          className={cn(
            'relative mx-auto flex h-9 w-9 items-center justify-center rounded-[7px] border transition',
            isActive
              ? 'border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]'
              : 'border-transparent text-[#A1A1AA] hover:bg-white/[0.05] hover:text-[#EAEAE6]',
          )}
        >
          <StageIcon stage={stageId} className="h-4 w-4" />
          <span className="absolute -top-0.5 -right-0.5">
            <StatusDot status={dotStatus} compact />
          </span>
        </button>
      );
    }

    return (
      <button
        key={stageId}
        type="button"
        onClick={() => setActiveStage(stageId)}
        aria-current={isActive ? 'step' : undefined}
        title={`${meta.label} · ${snapshot.detail}`}
        className={cn(
          'group flex w-full items-center gap-2 rounded-[7px] border px-2 py-1.5 text-left transition',
          isActive
            ? 'border-[#D99B38]/25 bg-[#D99B38]/[0.08]'
            : 'border-transparent hover:bg-white/[0.04]',
        )}
      >
        <StatusDot status={dotStatus} />
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-[12px]',
            isActive
              ? 'font-medium text-[#EAEAE6]'
              : snapshot.status === 'attention'
                ? 'text-[#D6D6D2]'
                : 'text-[#A1A1AA] group-hover:text-[#EAEAE6]',
          )}
        >
          <span
            className={cn(
              'mr-1 font-mono text-[10px] tabular-nums',
              isActive ? 'text-[#D99B38]' : 'text-[#5E5E66]',
            )}
          >
            {meta.step}
          </span>
          {meta.label}
        </span>
        <span
          className={cn(
            'shrink-0 font-mono text-[10px] tabular-nums',
            isActive
              ? 'text-[#D99B38]'
              : snapshot.status === 'attention'
                ? 'text-[#D99B38]'
                : 'text-[#6E6E76]',
          )}
        >
          {snapshot.metric}
        </span>
      </button>
    );
  };

  return (
    <>
      {/* Desktop collapsible rail */}
      <aside
        className={cn(
          'hidden h-full shrink-0 flex-col border-r border-white/[0.07] bg-[#111113] md:flex',
          collapsed ? 'w-14' : 'w-[228px]',
        )}
        aria-label="短剧制作流程"
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/[0.05] px-2">
          {!collapsed ? (
            <span className="px-1 text-[10px] font-medium tracking-[0.14em] text-[#6E6E76]">
              制作流程
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-[6px] text-[#6E6E76] transition hover:bg-white/[0.05] hover:text-[#EAEAE6]',
              collapsed && 'mx-auto',
            )}
            title={collapsed ? '展开流程轨道' : '折叠流程轨道'}
            aria-label={collapsed ? '展开流程轨道' : '折叠流程轨道'}
          >
            {collapsed ? (
              <ChevronsRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronsLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {/* Scope 1: project setup */}
          <div>
            {collapsed ? (
              <div className="mx-auto mb-2 h-px w-7 bg-white/[0.06]" />
            ) : (
              <div className="mb-1 flex items-center justify-between px-2">
                <span className="text-[10px] font-medium tracking-[0.08em] text-[#6E6E76]">
                  项目设定
                </span>
                <span className="text-[9px] text-[#54545C]">全剧共用</span>
              </div>
            )}
            <div className="space-y-0.5">{projectStages.map((meta) => renderDesktopItem(meta.id))}</div>
          </div>

          {/* Scope 2: episode production */}
          <div className="mt-3">
            {collapsed ? (
              <div className="mx-auto mb-2 h-px w-7 bg-white/[0.06]" />
            ) : (
              <>
                <div className="mb-1 flex items-center justify-between px-2">
                  <span className="text-[10px] font-medium tracking-[0.08em] text-[#6E6E76]">
                    单集制作
                  </span>
                  {isStoryboardActive ? (
                    <span className="h-1 w-1 rounded-full bg-[#D99B38]" />
                  ) : null}
                </div>
                <div
                  className="mb-1.5 flex items-center gap-1.5 rounded-md border border-white/[0.05] bg-[#161618] px-2 py-1"
                  title={summary.activeEpisodeLabel ?? '尚未选择分集'}
                >
                  <span className="h-1 w-1 shrink-0 rounded-full bg-[#D99B38]" />
                  <span className="truncate text-[10px] text-[#A1A1AA]">
                    {summary.activeEpisodeLabel ?? '尚未选择分集'}
                  </span>
                </div>
              </>
            )}
            <div className="space-y-0.5">{episodeStages.map((meta) => renderDesktopItem(meta.id))}</div>
          </div>
        </nav>

        {/* Soft guidance + quality gate */}
        <div className="shrink-0 border-t border-white/[0.06] p-2">
          {collapsed ? (
            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={handleRecommended}
                title={`建议下一步：${recommended.headline} · ${recommended.cta}`}
                aria-label={`建议下一步：${recommended.headline}`}
                className="relative flex h-9 w-9 items-center justify-center rounded-[7px] border border-[#D99B38]/25 bg-[#D99B38]/10 text-[#D99B38] transition hover:bg-[#D99B38]/15"
              >
                <Sparkles className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={openQualityGate}
                title="15 道质量门"
                aria-label="15 道质量门"
                className="flex h-9 w-9 items-center justify-center rounded-[7px] text-[#6E6E76] transition hover:bg-white/[0.05] hover:text-[#EAEAE6]"
              >
                <ShieldCheck className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <>
              <div className="rounded-lg border border-[#D99B38]/20 bg-[#161618] p-2.5">
                <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-wide text-[#D99B38]">
                  <Sparkles className="h-3 w-3" />
                  建议下一步
                </div>
                <p className="mt-1.5 text-[12px] leading-snug font-medium text-[#EAEAE6]">
                  {recommended.headline}
                </p>
                <p className="mt-1 line-clamp-2 text-[10px] leading-4 text-[#6E6E76]">
                  {recommended.detail}
                </p>
                <button
                  type="button"
                  onClick={handleRecommended}
                  className="mt-2 flex h-7 w-full items-center justify-between gap-1 rounded-md border border-[#D99B38]/30 bg-[#D99B38]/10 px-2 text-[11px] font-medium text-[#D99B38] transition hover:border-[#D99B38]/45 hover:bg-[#D99B38]/15"
                  title={`${recommended.cta} · ${recommended.headline}`}
                >
                  <span className="truncate">{recommended.cta}</span>
                  <ArrowRight className="h-3 w-3 shrink-0" />
                </button>
              </div>
              <button
                type="button"
                onClick={openQualityGate}
                className="mt-2 flex h-8 w-full items-center justify-between rounded-[7px] px-2 text-[11px] text-[#A1A1AA] transition hover:bg-white/[0.05] hover:text-[#EAEAE6]"
                title="打开 15 道质量门（按当前阶段过滤）"
              >
                <span className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#6E6E76]" />
                  15 道质量门
                </span>
                <span className="font-mono text-[9px] tabular-nums text-[#5E5E66]">质检</span>
              </button>
            </>
          )}
        </div>
      </aside>

      {/* Mobile horizontal stage strip */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[#26262B] bg-[#111113] px-2 py-1.5 md:hidden">
        {WORKFLOW_STAGES.map((meta, index) => {
          const snapshot = summary.byStage[meta.id];
          if (!snapshot) return null;
          const isActive = activeStage === meta.id;
          const dotStatus: StageStatus = isActive ? 'active' : snapshot.status;
          return (
            <div key={meta.id} className="flex shrink-0 items-center gap-1">
              {index === 2 ? <span className="mx-0.5 h-4 w-px bg-white/[0.08]" /> : null}
              <button
                type="button"
                onClick={() => setActiveStage(meta.id)}
                aria-current={isActive ? 'step' : undefined}
                className={cn(
                  'flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] transition',
                  isActive
                    ? 'border-[#D99B38]/35 bg-[#D99B38]/10 font-medium text-[#EAEAE6]'
                    : 'border-white/[0.06] bg-[#161618] text-[#A1A1AA]',
                )}
              >
                <StatusDot status={dotStatus} compact />
                <span>
                  {meta.step}. {meta.label}
                </span>
                <span
                  className={cn(
                    'font-mono text-[9px] tabular-nums',
                    snapshot.status === 'attention' || isActive
                      ? 'text-[#D99B38]'
                      : 'text-[#6E6E76]',
                  )}
                >
                  {snapshot.metric}
                </span>
              </button>
            </div>
          );
        })}
        <span className="mx-0.5 h-4 w-px shrink-0 bg-white/[0.08]" />
        <button
          type="button"
          onClick={handleRecommended}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-[#D99B38]/30 bg-[#D99B38]/10 px-2 text-[11px] font-medium text-[#D99B38]"
          title={`${recommended.headline} · ${recommended.cta}`}
        >
          <Sparkles className="h-3 w-3" />
          建议：{recommended.cta}
        </button>
        <button
          type="button"
          onClick={openQualityGate}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-white/[0.06] bg-[#161618] px-2 text-[11px] text-[#A1A1AA]"
          title="15 道质量门"
        >
          <ShieldCheck className="h-3 w-3 text-[#6E6E76]" />
          质检
        </button>
      </div>
    </>
  );
}
