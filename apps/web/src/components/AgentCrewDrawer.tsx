import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpenText,
  CheckCircle2,
  Clapperboard,
  Clock3,
  Film,
  ListChecks,
  Loader2,
  Palette,
  PenLine,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UsersRound,
  WandSparkles,
  X,
} from 'lucide-react';
import type {
  AgentCrewOperationKind,
  AgentCrewPlan,
  AgentCrewStepStatus,
  AgentRoleKey,
} from '@drama-mesh/shared';
import {
  applyAgentCrew,
  runAgentCrew,
} from '../lib/api-crew';
import { cn, formatRelativeTime, messageOf } from '../lib/ui';
import { useStudioStore } from '../store/useStudioStore';

const MAX_INSTRUCTION_LENGTH = 4000;

interface AgentMeta {
  label: string;
  duty: string;
  color: string;
  icon: typeof Sparkles;
}

const AGENT_META: Record<AgentRoleKey, AgentMeta> = {
  outline_architect: {
    label: '大纲架构师',
    duty: '梳理全剧主线与分集钩子，保证反转与伏笔前后呼应',
    color: '#a78bfa',
    icon: BookOpenText,
  },
  script_writer: {
    label: '编剧',
    duty: '拆解剧情节拍，补写/强化场次、冲突与结尾反转钩子',
    color: '#fbbf24',
    icon: PenLine,
  },
  art_director: {
    label: '美术总监',
    duty: '锁定角色连戏锁定词、造型与场景一致性，避免跨镜跳变',
    color: '#22d3ee',
    icon: Palette,
  },
  storyboard_director: {
    label: '分镜导演',
    duty: '重构镜头时长与运镜，补齐视频动态提示词并按场次编组',
    color: '#34d399',
    icon: Clapperboard,
  },
  quality_reviewer: {
    label: '质检审核',
    duty: '校验节奏、开场钩子与连戏风险，输出质检结论与回退建议',
    color: '#fb7185',
    icon: ShieldCheck,
  },
};

const CREW_ROSTER: AgentRoleKey[] = [
  'script_writer',
  'art_director',
  'storyboard_director',
  'quality_reviewer',
];

interface StepStatusMeta {
  label: string;
  text: string;
  border: string;
  bg: string;
  icon: typeof Clock3;
}

const STEP_STATUS_META: Record<AgentCrewStepStatus, StepStatusMeta> = {
  pending: {
    label: '待执行',
    text: 'text-slate-400',
    border: 'border-studio-border-soft',
    bg: 'bg-black/20',
    icon: Clock3,
  },
  running: {
    label: '协同中',
    text: 'text-cyan-300',
    border: 'border-cyan-400/35',
    bg: 'bg-cyan-400/[0.05]',
    icon: Loader2,
  },
  completed: {
    label: '已完成',
    text: 'text-emerald-300',
    border: 'border-emerald-400/30',
    bg: 'bg-emerald-400/[0.04]',
    icon: CheckCircle2,
  },
  failed: {
    label: '失败',
    text: 'text-rose-300',
    border: 'border-rose-400/35',
    bg: 'bg-rose-500/[0.05]',
    icon: AlertTriangle,
  },
};

const OPERATION_META: Record<AgentCrewOperationKind, { label: string; color: string }> = {
  create_scene: { label: '新建场次', color: '#fbbf24' },
  update_scene: { label: '更新场次', color: '#f59e0b' },
  create_asset: { label: '新建资产', color: '#22d3ee' },
  update_asset: { label: '更新资产', color: '#38bdf8' },
  create_shot: { label: '新建镜头', color: '#a78bfa' },
  update_shot: { label: '更新镜头', color: '#c084fc' },
  reorder_shots: { label: '镜头重排', color: '#34d399' },
  update_outline: { label: '更新大纲', color: '#f472b6' },
};

const QUICK_INSTRUCTIONS: Array<{ label: string; prompt: string; hint: string }> = [
  {
    label: '加快本集节奏到 2–4 秒',
    prompt: '加快本集整体节奏，把单镜时长压缩到 2–4 秒，强化切镜密度与冲突推进感。',
    hint: '节奏',
  },
  {
    label: '强化开场 3 秒钩子',
    prompt: '强化本集开场 3 秒钩子：用强冲突画面/悬念台词抓住观众，并提升前 3 秒切镜密度。',
    hint: '钩子',
  },
  {
    label: '补全所有角色连戏锁定词',
    prompt: '检查并补全本集所有出场角色的连戏锁定词（服装、发型、面部特征、道具与光色），保证跨镜一致性。',
    hint: '连戏',
  },
  {
    label: '补齐视频动态提示词并按场次编组 GROUP',
    prompt:
      '为本集所有镜头补齐视频动态提示词（动作、运镜、光影与时长），并按照场次自动编组 GROUP，方便批量出片。',
    hint: '分镜',
  },
  {
    label: '在结尾加一个反转镜头',
    prompt: '在本集结尾加入一个高冲击反转镜头：补充必要场次内容并新增分镜，强化结尾悬念钩子。',
    hint: '反转',
  },
  {
    label: '质检全片钩子与连戏风险',
    prompt: '对当前分集做一次完整质检：排查节奏拖沓、钩子不足与角色连戏风险，并给出可直接应用的修正操作。',
    hint: '质检',
  },
];

interface AppliedSnapshot {
  appliedCount: number;
  revision: number;
  notes: string[];
  instruction: string;
  requestedCount: number;
}

interface ToastPayload {
  tone: 'info' | 'success' | 'warning' | 'error';
  title?: string;
  message: string;
}

export default function AgentCrewDrawer() {
  const bundle = useStudioStore((state) => state.bundle);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const refreshBundle = useStudioStore((state) => state.refreshBundle);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [presetApplied, setPresetApplied] = useState(false);
  const [plan, setPlan] = useState<AgentCrewPlan | null>(null);
  const [selectedOps, setSelectedOps] = useState<boolean[]>([]);
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState<AppliedSnapshot | null>(null);

  const runSeqRef = useRef(0);
  const applySeqRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const projectId = bundle?.project.id ?? null;

  const handleClose = useCallback(() => {
    if (applying) return;
    runSeqRef.current += 1;
    applySeqRef.current += 1;
    setRunning(false);
    setApplying(false);
    setOpen(false);
  }, [applying]);

  /* Listen for external open requests (TopBar / BenchmarkModal handoff). */
  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ presetInstruction?: unknown } | null>).detail;
      const preset =
        typeof detail?.presetInstruction === 'string'
          ? detail.presetInstruction.trim().slice(0, MAX_INSTRUCTION_LENGTH)
          : '';
      if (preset) {
        runSeqRef.current += 1;
        applySeqRef.current += 1;
        setRunning(false);
        setApplying(false);
        setPlan(null);
        setSelectedOps([]);
        setApplied(null);
        setError(null);
        setInstruction(preset);
        setPresetApplied(true);
      }
      setOpen(true);
    };
    window.addEventListener('drama:open-agent-crew', onOpen);
    return () => window.removeEventListener('drama:open-agent-crew', onOpen);
  }, []);

  /* Reset workspace-bound state when switching / closing projects. */
  useEffect(() => {
    runSeqRef.current += 1;
    applySeqRef.current += 1;
    setPlan(null);
    setSelectedOps([]);
    setApplied(null);
    setRunning(false);
    setApplying(false);
    setError(null);
    setInstruction('');
    setPresetApplied(false);
    if (!projectId) setOpen(false);
  }, [projectId]);

  /* Escape to close + lock page scroll while open. */
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (applying) return;
        handleClose();
      }
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, handleClose, applying]);

  /* Focus the instruction box once the drawer is visible. */
  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const currentEpisode = useMemo(() => {
    if (!bundle) return null;
    return (
      bundle.episodes.find((episode) => episode.id === activeEpisodeId) ??
      bundle.episodes[0] ??
      null
    );
  }, [bundle, activeEpisodeId]);

  const busy = running || applying;

  const selectedCount = plan
    ? plan.operations.filter((_, index) => selectedOps[index]).length
    : 0;
  const allSelected =
    plan !== null &&
    plan.operations.length > 0 &&
    plan.operations.every((_, index) => selectedOps[index]);

  const toggleOp = (index: number) => {
    if (busy) return;
    setSelectedOps((prev) => prev.map((value, i) => (i === index ? !value : value)));
  };

  const toggleAll = () => {
    if (!plan || busy) return;
    const next = !allSelected;
    setSelectedOps(plan.operations.map(() => next));
  };

  const applyQuickInstruction = (prompt: string) => {
    if (busy) return;
    setInstruction(prompt);
    setPresetApplied(false);
    setError(null);
    textareaRef.current?.focus();
  };

  const handleRun = async () => {
    if (!projectId || busy) return;
    const trimmed = instruction.trim();
    if (!trimmed) {
      setError('请先输入导演指令，或点击上方快捷指令芯片快速填入。');
      textareaRef.current?.focus();
      return;
    }
    const seq = ++runSeqRef.current;
    setRunning(true);
    setError(null);
    setApplied(null);
    setPlan(null);
    setSelectedOps([]);
    try {
      const response = await runAgentCrew(projectId, {
        instruction: trimmed,
        episodeId: activeEpisodeId ?? null,
        applyImmediately: false,
      });
      if (seq !== runSeqRef.current) return;
      setPlan(response.plan);
      setSelectedOps(response.plan.operations.map(() => true));
      pushToast({
        tone: 'info',
        title: '剧组协同规划完成',
        message: `生成 ${response.plan.operations.length} 项待执行操作，请勾选确认后应用。`,
      } as ToastPayload);
    } catch (err) {
      if (seq !== runSeqRef.current) return;
      const msg = messageOf(err, '剧组协同规划失败，请检查服务状态后重试。');
      setError(msg);
      pushToast({
        tone: 'error',
        title: '剧组协同规划失败',
        message: msg,
      } as ToastPayload);
    } finally {
      if (seq === runSeqRef.current) setRunning(false);
    }
  };

  const handleApply = async () => {
    if (!projectId || !plan || busy) return;
    const keptOperations = plan.operations
      .filter((_, index) => selectedOps[index])
      .map((operation) => ({
        op: operation.op,
        ...(operation.targetId ? { targetId: operation.targetId } : {}),
        summary: operation.summary,
        payload: operation.payload,
      }));
    if (keptOperations.length === 0) {
      setError('请至少保留一项待执行操作，再确认应用。');
      return;
    }
    const seq = ++applySeqRef.current;
    setApplying(true);
    setError(null);
    try {
      const result = await applyAgentCrew(projectId, {
        operations: keptOperations,
        episodeId: plan.episodeId ?? activeEpisodeId ?? null,
      });
      if (seq !== applySeqRef.current) {
        void refreshBundle();
        return;
      }
      const requestSnapshot: AppliedSnapshot = {
        appliedCount: result.appliedCount,
        revision: result.revision,
        notes: result.notes,
        instruction: plan.instruction,
        requestedCount: keptOperations.length,
      };
      setApplied(requestSnapshot);
      setPlan(null);
      setSelectedOps([]);
      await refreshBundle();
      if (seq !== applySeqRef.current) return;
      pushToast({
        tone: 'success',
        title: 'AI 剧组方案已应用',
        message: `已应用 ${result.appliedCount} 项操作（revision ${result.revision}），当前工作区已刷新。${
          result.notes.length > 0 ? ` ${result.notes[0]}` : ''
        }`,
      } as ToastPayload);
    } catch (err) {
      if (seq !== applySeqRef.current) return;
      const msg = messageOf(err, '应用 AI 剧组方案失败，请稍后重试。');
      setError(msg);
      pushToast({
        tone: 'error',
        title: '应用 AI 剧组方案失败',
        message: msg,
      } as ToastPayload);
    } finally {
      if (seq === applySeqRef.current) setApplying(false);
    }
  };

  const openBenchmark = () => {
    if (applying) return;
    handleClose();
    window.dispatchEvent(new CustomEvent('drama:open-benchmark'));
  };

  if (!open || !bundle) return null;

  const episodeTag = currentEpisode
    ? `EP ${String(currentEpisode.episodeNumber).padStart(2, '0')} · 《${currentEpisode.title}》`
    : '未选中分集';
  const stepsToRender = plan?.steps ?? [];
  const hasSteps = stepsToRender.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-[3px] animate-fade-in"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !applying) handleClose();
      }}
    >
      <aside
        className="drawer-panel flex h-full w-[min(660px,100vw)] flex-col"
        role="dialog"
        aria-modal="true"
        aria-label="AI 剧组指挥台"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-studio-border px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/45 bg-gradient-to-br from-amber-400/25 to-amber-500/5 text-amber-300 shadow-[0_0_28px_-10px_rgba(245,158,11,0.9)]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="eyebrow text-[9px] text-amber-300/80">AI CREW COMMAND DECK</div>
              <h2 className="mt-0.5 flex flex-wrap items-center gap-2 text-base font-extrabold tracking-tight text-white">
                AI 剧组指挥台
                <span className="chip !border-amber-400/35 !text-amber-200">
                  <UsersRound className="h-3 w-3" />4 岗协同
                </span>
              </h2>
              <p className="mt-1 truncate text-[11px] text-slate-400">
                《{bundle.project.title}》 · {episodeTag}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={openBenchmark}
              className="btn btn-ghost btn-xs"
              title="打开对标爆款拉片拆解"
            >
              <Clapperboard className="h-3.5 w-3.5 text-cyan-300" />
              <span className="hidden sm:inline">拉片对标</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              disabled={applying}
              className="btn btn-ghost !p-2"
              aria-label="关闭 AI 剧组指挥台"
              title="关闭 (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Director instruction */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="agent-crew-instruction" className="studio-label !mb-0">
                导演指令
              </label>
              <span className="text-[10px] text-slate-500">
                先规划 · 可逐项勾选 · 不直接写入项目
              </span>
            </div>

            {presetApplied ? (
              <div className="flex items-start gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/[0.07] px-2.5 py-2 text-[11px] leading-5 text-cyan-100">
                <Clapperboard className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" />
                <span>已从「对标爆款拉片拆解」带入节奏差距诊断指令，点击「剧组协同规划」即可生成改片方案。</span>
              </div>
            ) : null}

            <div className="relative">
              <textarea
                id="agent-crew-instruction"
                ref={textareaRef}
                value={instruction}
                onChange={(event) => {
                  setInstruction(event.target.value);
                  setPresetApplied(false);
                  if (error) setError(null);
                }}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    void handleRun();
                  }
                }}
                maxLength={MAX_INSTRUCTION_LENGTH}
                disabled={busy}
                rows={4}
                placeholder="用自然语言告诉 AI 剧组你想怎么改这一集，例如：把开场 3 秒改成强冲突特写，整体节奏压到 2–4 秒一镜，并补全角色连戏锁定词…"
                className="studio-input min-h-[104px] resize-y !pb-5 leading-5"
              />
              <span className="timecode pointer-events-none absolute right-2.5 bottom-2 text-[9px] text-slate-500">
                {instruction.length}/{MAX_INSTRUCTION_LENGTH}
              </span>
            </div>

            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
                <p className="text-[10px] font-semibold tracking-wide text-slate-500">
                  高频短剧指令 · 点击填入
                </p>
                <span className="text-[10px] text-slate-600">
                  {`⌘ / Ctrl + Enter 快速规划`}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_INSTRUCTIONS.map((item) => {
                  const active = instruction.trim() === item.prompt;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      disabled={busy}
                      onClick={() => applyQuickInstruction(item.prompt)}
                      className={cn(
                        'group inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
                        active
                          ? 'border-amber-400/55 bg-amber-400/15 text-amber-100 shadow-[inset_0_0_0_1px_rgba(245,158,11,0.18)]'
                          : 'border-studio-border bg-black/25 text-slate-300 hover:border-amber-400/40 hover:bg-amber-400/[0.07] hover:text-amber-100',
                      )}
                      title={item.prompt}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 shrink-0 rounded-full',
                          active ? 'bg-amber-300' : 'bg-slate-600 group-hover:bg-amber-300',
                        )}
                      />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRun()}
                disabled={busy || !projectId}
                className="btn btn-primary btn-sm"
              >
                {running ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <WandSparkles className="h-3.5 w-3.5" />
                )}
                {running ? '四位 Agent 协同规划中…' : '剧组协同规划'}
              </button>
              <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
                <ShieldCheck className="h-3 w-3 text-emerald-300" />
                规划阶段只读，确认后才写入项目
              </span>
            </div>

            {error ? (
              <div className="flex items-start gap-2 rounded-xl border border-rose-400/35 bg-rose-500/[0.08] px-3 py-2.5 text-xs leading-5 text-rose-100 animate-fade-in">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
                <span className="min-w-0 break-words">{error}</span>
              </div>
            ) : null}
          </section>

          {/* Applied result */}
          {applied ? (
            <section className="rounded-2xl border border-emerald-400/35 bg-gradient-to-br from-emerald-400/[0.1] via-[#121a22] to-[#10141f] p-4 animate-fade-in">
              <div className="flex items-start gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-400/40 bg-emerald-400/10 text-emerald-300">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold text-white">
                    已应用到项目 · revision {applied.revision}
                  </h3>
                  <p className="mt-1 text-[11px] leading-5 text-slate-300">
                    计划 {applied.requestedCount} 项操作，服务端实际应用 {applied.appliedCount} 项，当前工作区已自动刷新。
                  </p>
                  {applied.notes.length > 0 ? (
                    <ul className="mt-2 space-y-1">
                      {applied.notes.map((note, index) => (
                        <li
                          key={`${index}-${note}`}
                          className="flex items-start gap-1.5 text-[11px] leading-5 text-emerald-100/90"
                        >
                          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-emerald-300" />
                          <span className="min-w-0 break-words">{note}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="mt-2 rounded-lg border border-emerald-400/15 bg-black/25 px-2.5 py-2 text-[10px] leading-4 break-words text-slate-400">
                    已执行指令：{applied.instruction}
                  </p>
                </div>
              </div>
            </section>
          ) : null}

          {/* Planning skeleton */}
          {running ? (
            <section className="panel-inset space-y-3 p-4 animate-fade-in">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                <Loader2 className="h-4 w-4 animate-spin" />
                四位 Agent 正在协同拆解导演指令…
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {CREW_ROSTER.map((agent) => {
                  const meta = AGENT_META[agent];
                  return (
                    <div
                      key={agent}
                      className="animate-pulse rounded-xl border border-studio-border-soft bg-black/25 px-3 py-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: meta.color }}
                        />
                        <span className="text-[11px] font-semibold text-slate-300">
                          {meta.label}
                        </span>
                        <span className="ml-auto text-[10px] text-slate-600">排队协同…</span>
                      </div>
                      <div className="mt-2 h-1.5 w-4/5 rounded bg-white/[0.06]" />
                      <div className="mt-1.5 h-1.5 w-3/5 rounded bg-white/[0.04]" />
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] leading-5 text-slate-500">
                编剧 → 美术总监 → 分镜导演 → 质检审核 依次接力，完成后生成可勾选的待执行操作清单。
              </p>
            </section>
          ) : null}

          {/* Empty state roster preview */}
          {!running && !plan && !applied ? (
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="eyebrow text-[9px] text-slate-500">四岗 Agent 协同编队</p>
                <span className="chip">
                  <ListChecks className="h-3 w-3" />
                  编剧 → 美术 → 分镜 → 质检
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {CREW_ROSTER.map((agent) => {
                  const meta = AGENT_META[agent];
                  const Icon = meta.icon;
                  return (
                    <div
                      key={agent}
                      className="panel-inset flex items-start gap-2.5 px-3 py-2.5"
                    >
                      <div
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                        style={{
                          color: meta.color,
                          borderColor: `${meta.color}55`,
                          backgroundColor: `${meta.color}14`,
                        }}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-100">{meta.label}</div>
                        <div className="mt-0.5 text-[10px] leading-4 text-slate-500">
                          {meta.duty}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="rounded-xl border border-dashed border-studio-border bg-black/20 px-3.5 py-3 text-[11px] leading-5 text-slate-400">
                <span className="font-semibold text-amber-200">使用方式：</span>
                输入导演指令或点选快捷芯片 → 点击「剧组协同规划」→ 勾选要保留的操作 → 点击「确认应用到项目」，完成后会自动刷新当前工作区。
              </div>
            </section>
          ) : null}

          {/* Plan result */}
          {!running && plan ? (
            <>
              <section className="panel-inset space-y-2 p-3.5 animate-fade-in">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="chip !border-amber-400/40 !text-amber-200">
                    <Sparkles className="h-3 w-3" />
                    {plan.engine === 'llm' ? 'LLM 协同引擎' : '本地剧组引擎'}
                  </span>
                  <span className="chip timecode">Run {plan.runId.slice(0, 12)}</span>
                  <span className="chip">生成于 {formatRelativeTime(plan.createdAt)}</span>
                  <span className="chip">
                    <Film className="h-3 w-3" />
                    {plan.episodeId ? `EP ${plan.episodeId.slice(0, 8)}` : episodeTag}
                  </span>
                </div>
                <p className="text-xs leading-5 break-words text-slate-200">
                  {plan.summary || '已完成四岗协同规划，请查看下方步骤与待执行操作。'}
                </p>
                <p className="rounded-lg border border-studio-border-soft bg-black/25 px-2.5 py-1.5 text-[10px] leading-4 break-words text-slate-500">
                  导演指令：{plan.instruction}
                </p>
              </section>

              <section className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="eyebrow text-[9px] text-slate-500">协同工作步骤</p>
                  <span className="chip">
                    {hasSteps ? `${stepsToRender.length} 个协同步骤` : '未返回步骤详情'}
                  </span>
                </div>
                {hasSteps ? (
                  <ol className="space-y-2">
                    {stepsToRender.map((step, index) => {
                      const agentMeta = AGENT_META[step.agent] ?? AGENT_META.script_writer;
                      const statusMeta = STEP_STATUS_META[step.status] ?? STEP_STATUS_META.pending;
                      const AgentIcon = agentMeta.icon;
                      const StatusIcon = statusMeta.icon;
                      return (
                        <li
                          key={`${index}-${step.agent}`}
                          className={cn(
                            'rounded-xl border px-3 py-2.5 transition',
                            statusMeta.border,
                            statusMeta.bg,
                          )}
                        >
                          <div className="flex items-start gap-2.5">
                            <div
                              className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                              style={{
                                color: agentMeta.color,
                                borderColor: `${agentMeta.color}66`,
                                backgroundColor: `${agentMeta.color}1f`,
                              }}
                            >
                              <AgentIcon className="h-4 w-4" />
                              <span
                                className="timecode absolute -top-1.5 -left-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-studio-border bg-[#0d111b] text-[8px] font-bold text-slate-300"
                              >
                                {index + 1}
                              </span>
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-bold text-slate-100">
                                  {step.label || agentMeta.label}
                                </span>
                                <span
                                  className="chip !py-0 !text-[9px]"
                                  style={{
                                    color: agentMeta.color,
                                    borderColor: `${agentMeta.color}55`,
                                    backgroundColor: `${agentMeta.color}14`,
                                  }}
                                >
                                  {agentMeta.label}
                                </span>
                                <span
                                  className={cn(
                                    'ml-auto inline-flex items-center gap-1 text-[10px] font-semibold',
                                    statusMeta.text,
                                  )}
                                >
                                  <StatusIcon
                                    className={cn(
                                      'h-3 w-3',
                                      step.status === 'running' && 'animate-spin',
                                    )}
                                  />
                                  {statusMeta.label}
                                </span>
                              </div>
                              {step.summary ? (
                                <p className="mt-1.5 text-[11px] leading-5 break-words text-slate-300">
                                  {step.summary}
                                </p>
                              ) : null}
                              {step.changesPreview && step.changesPreview.length > 0 ? (
                                <ul className="mt-1.5 space-y-1">
                                  {step.changesPreview.map((line, lineIndex) => (
                                    <li
                                      key={`${lineIndex}-${line}`}
                                      className="flex items-start gap-1.5 text-[10px] leading-4 text-slate-400"
                                    >
                                      <span
                                        className="mt-1.5 h-1 w-1 shrink-0 rounded-full"
                                        style={{ backgroundColor: agentMeta.color }}
                                      />
                                      <span className="min-w-0 break-words">{line}</span>
                                    </li>
                                  ))}
                                </ul>
                              ) : null}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <div className="rounded-xl border border-studio-border-soft bg-black/20 px-3 py-2.5 text-[11px] text-slate-500">
                    服务端未返回逐步摘要，可直接查看下方待执行操作清单。
                  </div>
                )}
              </section>

              <section className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <p className="eyebrow text-[9px] text-slate-500">待执行操作清单</p>
                    <span className="chip !border-amber-400/40 !text-amber-200">
                      已保留 <span className="timecode">{selectedCount}</span> /{' '}
                      {plan.operations.length}
                    </span>
                  </div>
                  {plan.operations.length > 0 ? (
                    <button
                      type="button"
                      onClick={toggleAll}
                      disabled={busy}
                      className="btn btn-ghost btn-xs"
                    >
                      {allSelected ? '全部取消' : '全选'}
                    </button>
                  ) : null}
                </div>

                {plan.operations.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-studio-border bg-black/20 px-3 py-4 text-center text-[11px] leading-5 text-slate-400">
                    当前指令未产生需要写入项目的操作，可调整指令后重新规划。
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {plan.operations.map((operation, index) => {
                      const opMeta = OPERATION_META[operation.op] ?? {
                        label: operation.op,
                        color: '#94a3b8',
                      };
                      const selected = Boolean(selectedOps[index]);
                      const payloadKeys = Object.keys(operation.payload ?? {});
                      return (
                        <li
                          key={`${operation.op}-${operation.targetId ?? 'new'}-${index}`}
                          className={cn(
                            'rounded-xl border p-2.5 transition',
                            selected
                              ? 'border-amber-400/25 bg-amber-400/[0.04]'
                              : 'border-studio-border-soft bg-black/20 opacity-60',
                          )}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={selected}
                              disabled={busy}
                              onChange={() => toggleOp(index)}
                              className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-amber-400 disabled:cursor-not-allowed"
                              aria-label={`保留操作 ${index + 1}：${operation.summary || opMeta.label}`}
                            />
                            <div className="min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() => toggleOp(index)}
                                disabled={busy}
                                className="flex w-full flex-wrap items-center gap-1.5 text-left disabled:cursor-not-allowed"
                              >
                                <span
                                  className="chip !py-0"
                                  style={{
                                    color: opMeta.color,
                                    borderColor: `${opMeta.color}55`,
                                    backgroundColor: `${opMeta.color}12`,
                                  }}
                                >
                                  {opMeta.label}
                                </span>
                                <span
                                  className={cn(
                                    'text-xs font-semibold break-words',
                                    selected
                                      ? 'text-slate-100'
                                      : 'text-slate-400 line-through decoration-slate-600',
                                  )}
                                >
                                  {operation.summary || opMeta.label}
                                </span>
                              </button>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                                <span className="timecode">#{index + 1}</span>
                                {operation.targetId ? (
                                  <span className="timecode rounded border border-studio-border-soft bg-black/30 px-1.5 py-0.5">
                                    目标 {operation.targetId}
                                  </span>
                                ) : (
                                  <span>新建目标</span>
                                )}
                                <span>· 载荷 {payloadKeys.length} 字段</span>
                              </div>
                              <details className="mt-1.5">
                                <summary className="cursor-pointer text-[10px] text-slate-500 transition select-none hover:text-amber-200">
                                  查看写入载荷
                                </summary>
                                <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg border border-studio-border-soft bg-black/40 p-2 text-[10px] leading-4 break-words whitespace-pre-wrap text-slate-400">
                                  {JSON.stringify(operation.payload ?? {}, null, 2)}
                                </pre>
                              </details>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </div>

        {/* Footer action bar */}
        <div className="border-t border-studio-border bg-[#0d111b]/80 px-5 py-3">
          {plan ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-[11px] text-slate-400">
                已保留 <span className="timecode font-bold text-amber-200">{selectedCount}</span>{' '}
                / {plan.operations.length} 项操作
                {selectedCount === 0 ? (
                  <span className="text-rose-300"> · 至少保留 1 项</span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void handleApply()}
                disabled={busy || selectedCount === 0}
                className="btn btn-primary btn-sm"
              >
                {applying ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                {applying
                  ? '正在应用并刷新工作区…'
                  : `确认应用到项目（${selectedCount} 项）`}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>先「剧组协同规划」→ 勾选要保留的操作 → 「确认应用到项目」</span>
              <span className="inline-flex items-center gap-1">
                {running ? (
                  <>
                    <RefreshCw className="h-3 w-3 animate-spin text-amber-300" />
                    Agent 协同中
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                    预览不直接写入项目
                  </>
                )}
              </span>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
