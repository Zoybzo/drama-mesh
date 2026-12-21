import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import type {
  QualityCheckReport,
  QualityIssue,
  QualitySeverity,
  QualityStage,
} from '@drama-mesh/shared';
import { autoFixEpisodeQuality, getEpisodeQualityCheck } from '../lib/api-preprod';
import { cn, formatRelativeTime, messageOf } from '../lib/ui';
import type { WorkflowStage } from '../lib/workflow';
import { useStudioStore } from '../store/useStudioStore';

const STAGE_LABEL: Record<QualityStage, string> = {
  outline: '大纲',
  script: '剧本',
  assets: '资产',
  storyboard: '分镜',
  timeline: '导出',
};

const STAGE_FILTERS: Array<{ key: QualityStage | 'all'; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'outline', label: '大纲' },
  { key: 'script', label: '剧本' },
  { key: 'assets', label: '资产' },
  { key: 'storyboard', label: '分镜' },
  { key: 'timeline', label: '导出' },
];

function workflowStageForQuality(stage: QualityStage): WorkflowStage {
  switch (stage) {
    case 'outline':
      return 'outline';
    case 'script':
      return 'script';
    case 'assets':
      return 'assets';
    case 'storyboard':
      return 'storyboard_design';
    case 'timeline':
      return 'timeline';
  }
}

const SEVERITY_META: Record<
  QualitySeverity,
  { label: string; badge: string; border: string; icon: typeof AlertTriangle }
> = {
  error: {
    label: '阻断 ERROR',
    badge: 'border-rose-400/45 bg-rose-500/15 text-rose-200',
    border: 'border-rose-400/35',
    icon: AlertTriangle,
  },
  warning: {
    label: '建议 WARNING',
    badge: 'border-amber-400/45 bg-amber-400/12 text-amber-200',
    border: 'border-amber-400/30',
    icon: AlertTriangle,
  },
  info: {
    label: '提示 INFO',
    badge: 'border-cyan-400/40 bg-cyan-400/10 text-cyan-200',
    border: 'border-cyan-400/25',
    icon: Info,
  },
};

function scoreColor(score: number): { stroke: string; text: string; ring: string } {
  if (score >= 85) {
    return { stroke: '#34d399', text: 'text-emerald-300', ring: 'border-emerald-400/35' };
  }
  if (score >= 60) {
    return { stroke: '#fbbf24', text: 'text-amber-300', ring: 'border-amber-400/35' };
  }
  return { stroke: '#fb7185', text: 'text-rose-300', ring: 'border-rose-400/35' };
}

function ScoreRing({ score }: { score: number }) {
  const clamped = Math.min(100, Math.max(0, Math.round(score)));
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);
  const colors = scoreColor(clamped);
  return (
    <div className={cn('relative flex h-28 w-28 shrink-0 items-center justify-center rounded-full border bg-black/25', colors.ring)}>
      <svg viewBox="0 0 100 100" className="h-28 w-28 -rotate-90">
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          stroke="rgba(148,163,184,0.16)"
          strokeWidth="8"
        />
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          stroke={colors.stroke}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 0.5s cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={cn('timecode text-2xl font-black leading-none', colors.text)}>
          {clamped}
        </span>
        <span className="mt-1 text-[9px] tracking-widest text-slate-500 uppercase">Health</span>
      </div>
    </div>
  );
}

export interface QualityGateDrawerProps {
  open: boolean;
  episodeId: string | null;
  onClose: () => void;
  /** Optional stage filter applied whenever the drawer opens. */
  initialStage?: QualityStage | 'all';
}

export default function QualityGateDrawer({
  open,
  episodeId,
  onClose,
  initialStage = 'all',
}: QualityGateDrawerProps) {
  const bundle = useStudioStore((state) => state.bundle);
  const pushToast = useStudioStore((state) => state.pushToast);
  const refreshBundle = useStudioStore((state) => state.refreshBundle);
  const setActiveStage = useStudioStore((state) => state.setActiveStage);
  const setActiveEpisodeId = useStudioStore((state) => state.setActiveEpisodeId);
  const setActiveEntity = useStudioStore((state) => state.setActiveEntity);
  const jumpToShot = useStudioStore((state) => state.jumpToShot);

  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const effectiveEpisodeId = episodeId ?? activeEpisodeId;
  const episode = bundle?.episodes.find((item) => item.id === effectiveEpisodeId) ?? null;

  const [report, setReport] = useState<QualityCheckReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [error, setError] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'all' | QualitySeverity>('all');
  const [stageFilter, setStageFilter] = useState<QualityStage | 'all'>(initialStage);
  const requestSeqRef = useRef(0);

  const fetchReport = async () => {
    if (!effectiveEpisodeId) return;
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setLoading(true);
    setError('');
    try {
      const result = await getEpisodeQualityCheck(effectiveEpisodeId);
      if (requestSeqRef.current !== seq) return;
      setReport(result.report);
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      setReport(null);
      setError(messageOf(err, '获取质量门体检报告失败'));
    } finally {
      if (requestSeqRef.current === seq) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setReport(null);
    setError('');
    setSeverityFilter('all');
    if (effectiveEpisodeId) {
      void fetchReport();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, effectiveEpisodeId]);

  useEffect(() => {
    if (!open) return;
    setStageFilter(initialStage);
  }, [open, initialStage]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !fixing) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, fixing, onClose]);

  const issues = report?.issues ?? [];
  const severityFilteredIssues =
    severityFilter === 'all'
      ? issues
      : issues.filter((issue) => issue.severity === severityFilter);
  const filteredIssues =
    stageFilter === 'all'
      ? severityFilteredIssues
      : severityFilteredIssues.filter((issue) => issue.stage === stageFilter);
  const stageIssueCount = (stage: QualityStage | 'all') =>
    stage === 'all' ? issues.length : issues.filter((issue) => issue.stage === stage).length;
  const autoFixableIssues = issues.filter((issue) => issue.autoFixable);
  const errorCount = report?.errorCount ?? issues.filter((i) => i.severity === 'error').length;
  const warningCount =
    report?.warningCount ?? issues.filter((i) => i.severity === 'warning').length;
  const infoCount = report?.infoCount ?? issues.filter((i) => i.severity === 'info').length;

  const handleAutoFix = async () => {
    if (!effectiveEpisodeId || fixing) return;
    setFixing(true);
    setError('');
    try {
      const ruleCodes = Array.from(
        new Set(autoFixableIssues.map((issue) => issue.ruleCode).filter(Boolean)),
      );
      const result = await autoFixEpisodeQuality(
        effectiveEpisodeId,
        ruleCodes.length > 0 ? { ruleCodes } : undefined,
      );
      setReport(result.report);
      await refreshBundle();
      pushToast({
        tone: result.fixedCount > 0 ? 'success' : 'info',
        title: result.fixedCount > 0 ? `已自动修复 ${result.fixedCount} 项问题` : '没有可自动修复的问题',
        message:
          result.fixedNotes.length > 0
            ? result.fixedNotes.slice(0, 3).join('；')
            : `最新健康分 ${result.report.score} 分`,
      });
    } catch (err) {
      const message = messageOf(err, '一键自动修复失败，请稍后重试');
      setError(message);
      pushToast({ tone: 'error', title: '自动修复失败', message });
    } finally {
      setFixing(false);
    }
  };

  const handleLocate = (issue: QualityIssue) => {
    const entityType = issue.entityType;
    const entityId = issue.entityId;
    if (entityType === 'shot' && entityId) {
      setActiveStage(
        issue.stage === 'storyboard' ? 'storyboard_design' : 'keyframes',
      );
      jumpToShot(entityId);
      onClose();
      return;
    }
    if (entityType === 'asset' && entityId) {
      setActiveStage('assets');
      setActiveEntity('asset', entityId);
      onClose();
      return;
    }
    if (entityType === 'scene' && entityId) {
      const scene = bundle?.scenes.find((item) => item.id === entityId);
      if (scene) setActiveEpisodeId(scene.episodeId);
      setActiveStage('script');
      setActiveEntity('scene', entityId);
      onClose();
      return;
    }
    if (entityType === 'episode' && entityId) {
      setActiveEpisodeId(entityId);
      setActiveStage(workflowStageForQuality(issue.stage));
      onClose();
      return;
    }
    setActiveStage(workflowStageForQuality(issue.stage));
    onClose();
  };

  if (!open) return null;

  const colors = report ? scoreColor(report.score) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-[3px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !fixing) onClose();
      }}
    >
      <aside
        className="drawer-panel flex h-full w-[min(600px,100vw)] flex-col"
        role="dialog"
        aria-modal="true"
        aria-label="15 道短剧质量门体检"
      >
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-studio-border/80 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-400/35 bg-emerald-400/10 text-emerald-300">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="eyebrow flex items-center gap-2">
                <span>15-Rule Quality Gate</span>
                {episode ? (
                  <span className="timecode text-[9px] text-slate-500">
                    EP {String(episode.episodeNumber).padStart(2, '0')}
                  </span>
                ) : null}
              </div>
              <h2 className="truncate text-base font-bold text-white">
                短剧质量门体检
                {episode ? ` · 《${episode.title}》` : ''}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={fixing}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-1.5 text-slate-400 hover:text-white disabled:opacity-40"
            aria-label="关闭质量门体检抽屉"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {!effectiveEpisodeId || !episode ? (
            <div className="panel-inset flex flex-col items-center gap-2 px-4 py-10 text-center">
              <ShieldCheck className="h-8 w-8 text-slate-600" />
              <p className="text-xs font-semibold text-slate-300">尚未选中分集</p>
              <p className="text-[11px] text-slate-500">
                请先在剧本工坊创建或选择一集，再运行 15 道质量门体检。
              </p>
            </div>
          ) : (
            <>
              {/* Summary */}
              <section className="panel-inset p-4">
                <div className="flex flex-wrap items-center gap-4">
                  {loading && !report ? (
                    <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-full border border-studio-border bg-black/25">
                      <Loader2 className="h-6 w-6 animate-spin text-emerald-300" />
                    </div>
                  ) : report ? (
                    <ScoreRing score={report.score} />
                  ) : (
                    <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-full border border-studio-border bg-black/25">
                      <span className="timecode text-lg text-slate-600">--</span>
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {report ? (
                        report.passed ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/45 bg-emerald-400/12 px-2.5 py-1 text-[11px] font-bold text-emerald-200">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            通过质量门
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/45 bg-rose-500/12 px-2.5 py-1 text-[11px] font-bold text-rose-200">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            存在 {errorCount} 项阻断问题
                          </span>
                        )
                      ) : null}
                      {report?.checkedAt ? (
                        <span className="text-[10px] text-slate-500">
                          体检于 {formatRelativeTime(report.checkedAt)}
                        </span>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-lg border border-rose-400/30 bg-rose-500/[0.07] px-2.5 py-2">
                        <div className="text-[10px] text-rose-300/80">阻断 ERROR</div>
                        <div className="timecode mt-0.5 text-lg font-black text-rose-200">
                          {errorCount}
                        </div>
                      </div>
                      <div className="rounded-lg border border-amber-400/30 bg-amber-400/[0.07] px-2.5 py-2">
                        <div className="text-[10px] text-amber-300/80">建议 WARNING</div>
                        <div className="timecode mt-0.5 text-lg font-black text-amber-200">
                          {warningCount}
                        </div>
                      </div>
                      <div className="rounded-lg border border-cyan-400/25 bg-cyan-400/[0.06] px-2.5 py-2">
                        <div className="text-[10px] text-cyan-300/80">提示 INFO</div>
                        <div className="timecode mt-0.5 text-lg font-black text-cyan-200">
                          {infoCount}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void fetchReport()}
                        disabled={loading || fixing}
                        className="btn btn-secondary btn-xs"
                        title="重新运行 15 道质量门体检"
                      >
                        {loading ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        {loading ? '体检中…' : '重新体检'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAutoFix()}
                        disabled={fixing || loading || !report || autoFixableIssues.length === 0}
                        className="btn btn-primary btn-xs"
                        title={
                          autoFixableIssues.length > 0
                            ? `一键修复 ${autoFixableIssues.length} 项可自动修复问题`
                            : '当前没有可自动修复的问题'
                        }
                      >
                        {fixing ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Wand2 className="h-3 w-3" />
                        )}
                        {fixing
                          ? '自动修复中…'
                          : `一键自动修复${autoFixableIssues.length > 0 ? ` (${autoFixableIssues.length})` : ''}`}
                      </button>
                    </div>
                    {colors && report && report.score < 60 ? (
                      <p className="text-[10px] leading-4 text-rose-200/80">
                        健康分偏低：建议优先处理阻断项，再使用「一键自动修复」补齐缺失字段。
                      </p>
                    ) : null}
                  </div>
                </div>
              </section>

              {error ? (
                <div className="flex items-center gap-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {error}
                </div>
              ) : null}

              {/* Stage + severity filters */}
              {report ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {STAGE_FILTERS.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setStageFilter(item.key)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                          stageFilter === item.key
                            ? 'border-[#D99B38]/50 bg-[#D99B38]/10 text-[#D99B38]'
                            : 'border-white/[0.07] bg-[#161618] text-[#A1A1AA] hover:border-white/[0.12] hover:text-[#EAEAE6]',
                        )}
                      >
                        {item.label}
                        <span className="font-mono text-[10px] tabular-nums opacity-70">
                          {stageIssueCount(item.key)}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { key: 'all', label: `全部级别 ${issues.length}` },
                        { key: 'error', label: `阻断 ${errorCount}` },
                        { key: 'warning', label: `建议 ${warningCount}` },
                        { key: 'info', label: `提示 ${infoCount}` },
                      ] as Array<{ key: 'all' | QualitySeverity; label: string }>
                    ).map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setSeverityFilter(item.key)}
                        className={cn(
                          'rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                          severityFilter === item.key
                            ? 'border-emerald-400/45 bg-emerald-400/10 text-emerald-200'
                            : 'border-studio-border bg-studio-panel/50 text-slate-400 hover:text-slate-200',
                        )}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Issues list */}
              {loading && !report ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-slate-500">
                  <Loader2 className="h-6 w-6 animate-spin text-emerald-300" />
                  <span className="text-[11px]">正在逐条检查 15 道短剧质量门…</span>
                </div>
              ) : report && filteredIssues.length === 0 ? (
                <div className="panel-inset flex flex-col items-center gap-2 px-4 py-10 text-center">
                  <CheckCircle2 className="h-8 w-8 text-emerald-400" />
                  <p className="text-xs font-semibold text-emerald-200">
                    {issues.length === 0
                      ? '恭喜，全部 15 道质量门均已通过！'
                      : '当前筛选条件下没有问题'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {issues.length === 0
                      ? '可继续前往分镜导演台生成镜头与视频。'
                      : '切换阶段或级别筛选查看其他体检问题。'}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredIssues.map((issue) => {
                    const meta = SEVERITY_META[issue.severity];
                    const IssueIcon = meta.icon;
                    const targetLabel =
                      issue.entityTitle ||
                      (issue.entityType === 'shot'
                        ? '镜头'
                        : issue.entityType === 'asset'
                          ? '资产'
                          : issue.entityType === 'scene'
                            ? '场次'
                            : issue.entityType === 'episode'
                              ? '分集'
                              : STAGE_LABEL[issue.stage] ?? '工作区');
                    return (
                      <div
                        key={issue.id}
                        className={cn(
                          'rounded-xl border bg-black/20 p-3 transition hover:bg-black/30',
                          meta.border,
                        )}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold',
                              meta.badge,
                            )}
                          >
                            <IssueIcon className="h-3 w-3" />
                            {meta.label}
                          </span>
                          <span className="timecode rounded bg-black/35 px-1.5 py-0.5 text-[10px] text-slate-400">
                            {issue.ruleCode}
                          </span>
                          <span className="rounded-full border border-studio-border bg-studio-panel/60 px-1.5 py-0.5 text-[10px] text-slate-400">
                            {STAGE_LABEL[issue.stage] ?? issue.stage}
                          </span>
                          {issue.entityType ? (
                            <span className="max-w-[200px] truncate rounded-full border border-studio-border-soft px-1.5 py-0.5 text-[10px] text-slate-500">
                              {targetLabel}
                            </span>
                          ) : null}
                          {issue.autoFixable ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/35 bg-cyan-400/10 px-1.5 py-0.5 text-[9px] font-bold text-cyan-200">
                              <Sparkles className="h-2.5 w-2.5" />
                              可自动修复
                            </span>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => handleLocate(issue)}
                            className="btn btn-secondary btn-xs ml-auto !py-0.5"
                            title={`跳转到对应的${targetLabel}`}
                          >
                            <Crosshair className="h-3 w-3" />
                            定位
                          </button>
                        </div>
                        <p className="mt-2 text-xs leading-5 font-medium text-slate-200">
                          {issue.message}
                        </p>
                        {issue.suggestion ? (
                          <div className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-studio-border-soft bg-studio-panel/40 px-2.5 py-1.5">
                            <Wand2 className="mt-0.5 h-3 w-3 shrink-0 text-amber-300/90" />
                            <div className="text-[11px] leading-5 text-slate-400">
                              <span className="mr-1 font-semibold text-amber-200/90">
                                修复建议：
                              </span>
                              {issue.suggestion}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-studio-border/80 bg-black/25 px-5 py-3">
          <span className="text-[10px] text-slate-600">
            质量门覆盖剧情钩子、对白、连续性、资产定妆与分镜完整性等 15 条规则。
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={fixing}
            className="btn btn-secondary btn-sm"
          >
            关闭
          </button>
        </footer>
      </aside>
    </div>
  );
}
