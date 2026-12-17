import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  Clock3,
  FileVideo,
  Film,
  Flame,
  Gauge,
  Loader2,
  MonitorPlay,
  MousePointer2,
  RefreshCw,
  ScanSearch,
  Sparkles,
  Target,
  Timer,
  TrendingUp,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import {
  formatTimecode,
  type BenchmarkAnalysisReport,
  type BenchmarkPacingTag,
} from '@drama-mesh/shared';
import { analyzeBenchmarkVideo } from '../lib/api-crew';
import { cn, formatRelativeTime, messageOf } from '../lib/ui';
import { useStudioStore } from '../store/useStudioStore';

const ACCEPT_INPUT = '.mp4,.mov,.webm,video/mp4,video/quicktime,video/webm';
const ACCEPTED_EXTENSIONS = ['.mp4', '.mov', '.webm'];
const ACCEPTED_MIME_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm']);
const PACING_ORDER: BenchmarkPacingTag[] = ['fast', 'medium', 'slow'];

const LOADING_STAGES = [
  '上传对标视频并校验封装格式',
  '检测镜头切点与逐镜时长分布',
  '统计快 / 中 / 慢节奏占比与黄金前 3 秒切镜密度',
  '对比当前分集节奏并生成差距诊断',
];

interface PacingMeta {
  label: string;
  descriptor: string;
  color: string;
  icon: typeof Zap;
}

const PACING_META: Record<BenchmarkPacingTag, PacingMeta> = {
  fast: { label: '快', descriptor: '高频切镜', color: '#fb7185', icon: Zap },
  medium: { label: '中', descriptor: '匀速推进', color: '#fbbf24', icon: Activity },
  slow: { label: '慢', descriptor: '长镜蓄势', color: '#38bdf8', icon: Clock3 },
};

function isAcceptedVideoFile(file: File): boolean {
  const name = file.name.toLowerCase();
  if (ACCEPTED_EXTENSIONS.some((extension) => name.endsWith(extension))) return true;
  return ACCEPTED_MIME_TYPES.has(file.type.toLowerCase());
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function pacingPercent(count: number, total: number): number {
  if (!Number.isFinite(count) || total <= 0) return 0;
  return Math.round((count / total) * 100);
}

function buildCrewInstruction(report: BenchmarkAnalysisReport): string {
  const { fast, medium, slow } = report.pacingDistribution;
  const totalPacing = fast + medium + slow;
  const share = (count: number) => pacingPercent(count, totalPacing);
  const lines: string[] = [
    `请按对标爆款视频《${report.filename}》的拉片诊断结果优化当前分集节奏：`,
    `【对标数据】总时长 ${report.durationSec.toFixed(2)} 秒（${formatTimecode(report.durationSec)}），分辨率 ${report.width}×${report.height}@${report.fps.toFixed(2)}fps，总切镜 ${report.shotCount} 镜，平均镜长 ${report.avgShotDurationSec.toFixed(2)} 秒，黄金前 3 秒切镜 ${report.opening3sCuts} 次，快/中/慢节奏占比 ${share(fast)}%/${share(medium)}%/${share(slow)}%（${fast}/${medium}/${slow} 镜）。`,
  ];
  if (report.comparison) {
    lines.push(
      `【本集现状】当前分集共 ${report.comparison.currentShotCount} 镜，平均镜长 ${report.comparison.currentAvgShotDurationSec.toFixed(2)} 秒。`,
    );
    if (report.comparison.gapNotes.length > 0) {
      lines.push(`【差距诊断】\n- ${report.comparison.gapNotes.join('\n- ')}`);
    }
  }
  lines.push(
    '请在不改变核心剧情走向的前提下：参考对标视频的镜头时长与切镜密度重构本集分镜节奏，强化开场 3 秒钩子，并保证角色连戏锁定词一致；所有改动先以可勾选的待执行操作清单给我确认，不要直接写入项目。',
  );
  return lines.join('\n').slice(0, 4000);
}

export default function BenchmarkModal() {
  const bundle = useStudioStore((state) => state.bundle);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [open, setOpen] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [pendingFileName, setPendingFileName] = useState<string | null>(null);
  const [pendingFileSize, setPendingFileSize] = useState<number>(0);
  const [loadingStage, setLoadingStage] = useState(0);
  const [report, setReport] = useState<BenchmarkAnalysisReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [pinnedIndex, setPinnedIndex] = useState<number | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const analyzeSeqRef = useRef(0);
  const dragDepthRef = useRef(0);

  const projectId = bundle?.project.id ?? null;

  const handleClose = useCallback(() => {
    analyzeSeqRef.current += 1;
    dragDepthRef.current = 0;
    setAnalyzing(false);
    setPendingFileName(null);
    setPendingFileSize(0);
    setLoadingStage(0);
    setDragActive(false);
    setError(null);
    setOpen(false);
  }, []);

  /* Listen for open requests from TopBar / AgentCrewDrawer. */
  useEffect(() => {
    const onOpen = () => {
      setError(null);
      setOpen(true);
    };
    window.addEventListener('drama:open-benchmark', onOpen);
    return () => window.removeEventListener('drama:open-benchmark', onOpen);
  }, []);

  /* Reset workspace-bound state when switching / closing projects. */
  useEffect(() => {
    analyzeSeqRef.current += 1;
    dragDepthRef.current = 0;
    setReport(null);
    setAnalyzing(false);
    setPendingFileName(null);
    setPendingFileSize(0);
    setLoadingStage(0);
    setError(null);
    setDragActive(false);
    setHoveredIndex(null);
    setPinnedIndex(null);
    if (!projectId) setOpen(false);
  }, [projectId]);

  /* Escape to close + lock page scroll while open. */
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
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
  }, [open, handleClose]);

  const currentEpisode = bundle
    ? (bundle.episodes.find((episode) => episode.id === activeEpisodeId) ??
      bundle.episodes[0] ??
      null)
    : null;
  const currentEpisodeShotCount =
    bundle && currentEpisode
      ? bundle.shots.filter((shot) => shot.episodeId === currentEpisode.id).length
      : 0;

  const runAnalysis = async (file: File) => {
    if (!projectId || analyzing) return;
    if (!isAcceptedVideoFile(file)) {
      setError('仅支持 .mp4 / .mov / .webm 格式的对标短剧视频，请重新选择文件。');
      return;
    }
    if (file.size === 0) {
      setError('所选视频文件为空，请重新选择或拖拽有效的视频文件。');
      return;
    }

    const seq = ++analyzeSeqRef.current;
    setAnalyzing(true);
    setPendingFileName(file.name);
    setPendingFileSize(file.size);
    setLoadingStage(0);
    setReport(null);
    setHoveredIndex(null);
    setPinnedIndex(null);
    setError(null);
    dragDepthRef.current = 0;
    setDragActive(false);

    const timers = [
      window.setTimeout(() => {
        if (seq === analyzeSeqRef.current) setLoadingStage((stage) => Math.max(stage, 1));
      }, 700),
      window.setTimeout(() => {
        if (seq === analyzeSeqRef.current) setLoadingStage((stage) => Math.max(stage, 2));
      }, 1700),
      window.setTimeout(() => {
        if (seq === analyzeSeqRef.current) setLoadingStage((stage) => Math.max(stage, 3));
      }, 2800),
    ];

    try {
      const response = await analyzeBenchmarkVideo(projectId, file, activeEpisodeId ?? null);
      if (seq !== analyzeSeqRef.current) return;
      setReport(response.report);
      pushToast({
        tone: 'success',
        title: '对标拉片拆解完成',
        message: `《${response.report.filename}》识别 ${response.report.shotCount} 镜，平均镜长 ${response.report.avgShotDurationSec.toFixed(2)}s。`,
      });
    } catch (err) {
      if (seq !== analyzeSeqRef.current) return;
      const msg = messageOf(err, '拉片分析失败，请检查服务状态或更换视频后重试。');
      setError(msg);
      pushToast({
        tone: 'error',
        title: '对标拉片分析失败',
        message: msg,
      });
    } finally {
      timers.forEach((timer) => window.clearTimeout(timer));
      if (seq === analyzeSeqRef.current) {
        setAnalyzing(false);
        setPendingFileName(null);
        setPendingFileSize(0);
        setLoadingStage(0);
      }
    }
  };

  const openFilePicker = () => {
    if (analyzing) return;
    inputRef.current?.click();
  };

  const onFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void runAnalysis(file);
  };

  const onDragEnter = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (analyzing) return;
    dragDepthRef.current += 1;
    if (event.dataTransfer?.types?.includes('Files')) setDragActive(true);
  };

  const onDragOver = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = analyzing ? 'none' : 'copy';
    }
  };

  const onDragLeave = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const onDrop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (analyzing) return;
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void runAnalysis(file);
    } else {
      setError('未检测到拖入的视频文件，请拖拽 .mp4 / .mov / .webm 视频或点击选择文件。');
    }
  };

  const resetAnalysis = () => {
    analyzeSeqRef.current += 1;
    setAnalyzing(false);
    setPendingFileName(null);
    setPendingFileSize(0);
    setLoadingStage(0);
    setReport(null);
    setError(null);
    setHoveredIndex(null);
    setPinnedIndex(null);
    setDragActive(false);
    dragDepthRef.current = 0;
  };

  const handleHandOff = () => {
    if (!report) return;
    const presetInstruction = buildCrewInstruction(report);
    handleClose();
    window.dispatchEvent(
      new CustomEvent('drama:open-agent-crew', { detail: { presetInstruction } }),
    );
  };

  if (!open || !bundle) return null;

  const episodeLabel = currentEpisode
    ? `EP ${String(currentEpisode.episodeNumber).padStart(2, '0')} · 《${currentEpisode.title}》`
    : '未选中分集';

  /* ---------------------------- Report derivations --------------------------- */
  const pacingTotal = report
    ? report.pacingDistribution.fast +
      report.pacingDistribution.medium +
      report.pacingDistribution.slow
    : 0;
  const timelineTotal = report
    ? report.segments.reduce(
        (max, segment) => Math.max(max, segment.startSec, segment.endSec),
        Math.max(report.durationSec, 0.01),
      )
    : 1;
  const goldenWidthPct = report
    ? Math.min(100, Math.max(0, (Math.min(3, timelineTotal) / timelineTotal) * 100))
    : 0;
  const showGoldenMarker = report ? timelineTotal > 3.01 : false;
  const activeIndex = report
    ? hoveredIndex !== null && hoveredIndex < report.segments.length
      ? hoveredIndex
      : pinnedIndex !== null && pinnedIndex < report.segments.length
        ? pinnedIndex
        : null
    : null;
  const activeShot = report && activeIndex !== null ? (report.segments[activeIndex] ?? null) : null;
  const activeShotMeta = activeShot
    ? (PACING_META[activeShot.pacingTag] ?? PACING_META.medium)
    : null;
  const comparison = report?.comparison ?? null;
  const densityRatio =
    report && comparison && comparison.currentAvgShotDurationSec > 0
      ? report.avgShotDurationSec / comparison.currentAvgShotDurationSec
      : null;

  const metricCards = report
    ? [
        {
          label: '总时长',
          value: formatTimecode(report.durationSec),
          hint: `${report.durationSec.toFixed(2)}s · ${report.shotCount} 个镜头`,
          icon: Timer,
          color: '#fbbf24',
          highlight: false,
        },
        {
          label: '分辨率 / FPS',
          value: `${report.width}×${report.height}`,
          hint: `${report.fps.toFixed(2)} FPS`,
          icon: MonitorPlay,
          color: '#22d3ee',
          highlight: false,
        },
        {
          label: '总切镜数',
          value: `${report.shotCount}`,
          hint: `切点色带 ${report.segments.length} 段`,
          icon: Film,
          color: '#a78bfa',
          highlight: false,
        },
        {
          label: '平均镜长',
          value: `${report.avgShotDurationSec.toFixed(2)}s`,
          hint: '决定整体观感密度',
          icon: Gauge,
          color: '#34d399',
          highlight: false,
        },
        {
          label: '黄金前 3 秒切镜数',
          value: `${report.opening3sCuts}`,
          hint: '开场钩子密度',
          icon: Flame,
          color: '#fb7185',
          highlight: true,
        },
      ]
    : [];

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <aside
        className="modal-card relative max-w-4xl overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="对标爆款拉片拆解"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-studio-border px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-400/45 bg-gradient-to-br from-cyan-400/25 to-cyan-500/5 text-cyan-300 shadow-[0_0_28px_-10px_rgba(34,211,238,0.9)]">
              <ScanSearch className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="eyebrow text-[9px] text-cyan-300/80">BENCHMARK VIDEO BREAKDOWN</div>
              <h2 className="mt-0.5 flex flex-wrap items-center gap-2 text-base font-extrabold tracking-tight text-white">
                对标爆款拉片拆解
                <span className="chip !border-cyan-400/35 !text-cyan-200">
                  <Clapperboard className="h-3 w-3" />
                  逐镜节奏分析
                </span>
              </h2>
              {currentEpisode ? (
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                  <span className="chip !border-amber-400/35 !py-0 !text-[10px] !text-amber-200">
                    对比基准 · EP {String(currentEpisode.episodeNumber).padStart(2, '0')}
                  </span>
                  <span className="min-w-0 truncate">《{currentEpisode.title}》</span>
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  未选中分集 · 仅做单视频拉片，不生成节奏差距诊断
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="btn btn-ghost !p-2"
            aria-label="关闭拉片拆解弹窗"
            title="关闭 (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error ? (
            <div className="flex items-start gap-2 rounded-xl border border-rose-400/35 bg-rose-500/[0.08] px-3 py-2.5 text-xs leading-5 text-rose-100 animate-fade-in">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
              <div className="min-w-0 flex-1 break-words">{error}</div>
            </div>
          ) : null}

          {/* ------------------------------ Dropzone ------------------------------ */}
          {!analyzing && !report ? (
            <div className="space-y-3">
              <div
                role="button"
                tabIndex={0}
                onClick={openFilePicker}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openFilePicker();
                  }
                }}
                className={cn(
                  'group relative flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-5 py-10 text-center transition focus:outline-none',
                  dragActive
                    ? 'border-cyan-300/80 bg-cyan-400/[0.12] shadow-[0_0_40px_-12px_rgba(34,211,238,0.55)]'
                    : 'border-studio-border hover:border-cyan-400/50 hover:bg-cyan-400/[0.04] focus-visible:border-cyan-400/60',
                )}
              >
                <input
                  ref={inputRef}
                  type="file"
                  accept={ACCEPT_INPUT}
                  className="hidden"
                  onChange={onFileChange}
                  tabIndex={-1}
                />
                <div
                  className={cn(
                    'flex h-14 w-14 items-center justify-center rounded-2xl border transition',
                    dragActive
                      ? 'border-cyan-300/70 bg-cyan-400/20 text-cyan-100'
                      : 'border-cyan-400/30 bg-cyan-400/10 text-cyan-300 group-hover:scale-105',
                  )}
                >
                  <UploadCloud className="h-7 w-7" />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-100">
                    拖拽对标短剧视频到弹窗任意位置，或点击选择文件
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    支持本地 .mp4 / .mov / .webm；上传后自动拆解切镜节奏，并与当前分集对比
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <span className="chip">黄金前 3 秒切镜数</span>
                  <span className="chip">快 / 中 / 慢节奏占比</span>
                  <span className="chip">逐镜色带时间轴</span>
                  <span className="chip">本集节奏差距诊断</span>
                </div>
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.04] px-3 py-2.5 text-[11px] leading-5 text-slate-300">
                <Target className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span className="min-w-0">
                  {currentEpisode ? (
                    <>
                      上传后将自动携带当前分集{' '}
                      <span className="font-semibold text-amber-200">
                        EP {String(currentEpisode.episodeNumber).padStart(2, '0')}《
                        {currentEpisode.title}》
                      </span>
                      （当前 {currentEpisodeShotCount} 镜）进行节奏对比，并在报告中生成「与本集节奏差距诊断」。
                    </>
                  ) : (
                    '当前未选中分集，本次仅输出对标视频的拉片报告；请在项目工作区选中一集后再拉片，即可获得节奏差距诊断。'
                  )}
                </span>
              </div>
            </div>
          ) : null}

          {/* ------------------------------ Analyzing ----------------------------- */}
          {analyzing ? (
            <div className="rounded-2xl border border-cyan-400/30 bg-cyan-400/[0.05] px-5 py-8 animate-fade-in">
              <div className="flex flex-col items-center gap-3 text-center">
                <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-400/40 bg-cyan-400/10 text-cyan-300">
                  <ScanSearch className="h-7 w-7 animate-pulse" />
                  <Loader2 className="absolute -right-1.5 -bottom-1.5 h-5 w-5 animate-spin rounded-full bg-[#10141f] p-0.5 text-cyan-200" />
                </div>
                <div className="min-w-0 max-w-full">
                  <p className="truncate text-sm font-bold text-slate-100">
                    正在拉片拆解{pendingFileName ? `《${pendingFileName}》` : '对标视频'}…
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {pendingFileSize > 0 ? `${formatFileSize(pendingFileSize)} · ` : ''}
                    文件上传与服务端切镜分析可能需要数秒，请稍候
                  </p>
                </div>
                <div className="h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-black/40">
                  <div className="h-full w-full animate-pulse rounded-full bg-gradient-to-r from-cyan-500/10 via-cyan-300/80 to-cyan-500/10" />
                </div>
                <ul className="mt-1 w-full max-w-md space-y-1.5 text-left">
                  {LOADING_STAGES.map((stage, index) => {
                    const done = index < loadingStage;
                    const active = index === loadingStage;
                    return (
                      <li
                        key={stage}
                        className={cn(
                          'flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] transition',
                          active
                            ? 'border-cyan-400/40 bg-cyan-400/[0.08] text-cyan-100'
                            : done
                              ? 'border-emerald-400/25 bg-emerald-400/[0.04] text-emerald-200/80'
                              : 'border-studio-border-soft bg-black/20 text-slate-500',
                        )}
                      >
                        {done ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : active ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                        ) : (
                          <Clock3 className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="min-w-0">{stage}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          ) : null}

          {/* ------------------------------- Report ------------------------------- */}
          {!analyzing && report ? (
            <div className="space-y-4">
              {/* File summary bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/25 bg-cyan-400/[0.05] px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <FileVideo className="h-4 w-4 shrink-0 text-cyan-300" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-100">
                      {report.filename}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      拉片于 {formatRelativeTime(report.analyzedAt) || report.analyzedAt}
                      {report.comparison ? ' · 已对比当前分集节奏' : ' · 未生成分集对比'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={openFilePicker}
                    className="btn btn-secondary btn-xs"
                    title="重新选择对标视频并拉片"
                  >
                    <RefreshCw className="h-3 w-3" />
                    更换对标视频
                  </button>
                  <button
                    type="button"
                    onClick={resetAnalysis}
                    className="btn btn-ghost btn-xs"
                    title="清空当前报告，返回上传区"
                  >
                    重新拉片
                  </button>
                </div>
              </div>

              {/* Metric cards */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
                {metricCards.map((card) => {
                  const Icon = card.icon;
                  return (
                    <div
                      key={card.label}
                      className={cn(
                        'panel-inset relative overflow-hidden px-3 py-2.5',
                        card.highlight &&
                          '!border-rose-400/35 bg-gradient-to-br from-rose-500/[0.12] to-amber-400/[0.04]',
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-[10px] text-slate-500">{card.label}</span>
                        <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: card.color }} />
                      </div>
                      <div
                        className="timecode mt-1.5 text-base leading-none font-black break-all text-white sm:text-lg"
                        style={card.highlight ? { color: '#fda4af' } : undefined}
                      >
                        {card.value}
                      </div>
                      <div className="mt-1 text-[10px] text-slate-500">{card.hint}</div>
                      {card.highlight ? (
                        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-black/35">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-rose-400 to-amber-300"
                            style={{
                              width: `${Math.min(
                                100,
                                report.durationSec > 0
                                  ? (Math.min(3, report.durationSec) / report.durationSec) * 100
                                  : 0,
                              )}%`,
                            }}
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {/* Color-band timeline */}
              <section className="rounded-2xl border border-studio-border bg-gradient-to-b from-[#121826] to-[#0d111b] p-3.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="eyebrow text-[9px] text-slate-500">
                      镜头切点色带时间轴
                    </span>
                    <span className="chip">
                      {report.segments.length} 段切点 · {report.shotCount} 镜
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
                    {PACING_ORDER.map((tag) => {
                      const meta = PACING_META[tag];
                      const count = report.pacingDistribution[tag];
                      return (
                        <span key={tag} className="inline-flex items-center gap-1">
                          <span
                            className="h-2 w-2 rounded-sm"
                            style={{ backgroundColor: meta.color }}
                          />
                          {meta.label}
                          <span className="timecode text-slate-500">
                            {count} 镜 · {pacingPercent(count, pacingTotal)}%
                          </span>
                        </span>
                      );
                    })}
                    <span className="inline-flex items-center gap-1 text-amber-200/90">
                      <Flame className="h-3 w-3" />
                      黄金前 3 秒
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-studio-border-soft bg-black/40 p-2">
                  <div className="relative h-14 overflow-hidden rounded-lg bg-[#070a10]">
                    {report.segments.length === 0 ? (
                      <div className="flex h-full items-center justify-center text-[11px] text-slate-500">
                        未检测到可展示的镜头切点
                      </div>
                    ) : (
                      report.segments.map((segment, index) => {
                        const meta = PACING_META[segment.pacingTag] ?? PACING_META.medium;
                        const start = Math.max(0, segment.startSec);
                        const end = Math.max(start, segment.endSec);
                        const leftPct = Math.min(100, (start / timelineTotal) * 100);
                        const rawWidthPct = ((end - start) / timelineTotal) * 100;
                        const widthPct = Math.max(0.6, Math.min(100 - leftPct, rawWidthPct));
                        const isActive = activeIndex === index;
                        return (
                          <button
                            key={`${segment.index}-${index}`}
                            type="button"
                            onMouseEnter={() => setHoveredIndex(index)}
                            onMouseLeave={() =>
                              setHoveredIndex((current) => (current === index ? null : current))
                            }
                            onFocus={() => setHoveredIndex(index)}
                            onBlur={() =>
                              setHoveredIndex((current) => (current === index ? null : current))
                            }
                            onClick={() =>
                              setPinnedIndex((current) => (current === index ? null : index))
                            }
                            className={cn(
                              'absolute top-0 bottom-0 border-r border-black/60 p-0 transition-[filter] hover:brightness-125 focus:outline-none',
                              isActive && 'brightness-125',
                            )}
                            style={{
                              left: `${leftPct}%`,
                              width: `${widthPct}%`,
                              backgroundColor: meta.color,
                              zIndex: isActive ? 20 : undefined,
                              boxShadow: isActive
                                ? '0 0 0 2px rgba(255,255,255,0.85), 0 0 18px rgba(255,255,255,0.3)'
                                : undefined,
                            }}
                            title={`镜头 #${index + 1}｜起 ${segment.startSec.toFixed(2)}s → 止 ${segment.endSec.toFixed(2)}s｜时长 ${segment.durationSec.toFixed(2)}s｜${meta.label}节奏`}
                            aria-label={`镜头 ${index + 1}，开始 ${segment.startSec.toFixed(2)} 秒，结束 ${segment.endSec.toFixed(2)} 秒，时长 ${segment.durationSec.toFixed(2)} 秒，${meta.label}节奏`}
                          />
                        );
                      })
                    )}

                    {/* Golden first-3-seconds window tint + marker */}
                    <div
                      className="pointer-events-none absolute inset-y-0 left-0 z-10 bg-gradient-to-r from-amber-200/25 via-amber-200/10 to-transparent"
                      style={{ width: `${goldenWidthPct}%` }}
                    />
                    {showGoldenMarker ? (
                      <div
                        className="pointer-events-none absolute inset-y-0 z-30 w-px bg-amber-200/90"
                        style={{ left: `${goldenWidthPct}%` }}
                      >
                        <span className="absolute top-0.5 left-1.5 rounded border border-amber-300/50 bg-[#0d111b]/85 px-1 py-0.5 text-[8px] leading-none font-bold text-amber-200">
                          3s
                        </span>
                      </div>
                    ) : null}
                  </div>

                  <div className="relative mt-1.5 h-4">
                    {[0, 0.25, 0.5, 0.75, 1].map((ratio) => (
                      <span
                        key={ratio}
                        className={cn(
                          'timecode absolute top-0 -translate-x-1/2 text-[9px] text-slate-500 first:translate-x-0 last:-translate-x-full',
                          (ratio === 0.25 || ratio === 0.75) && 'hidden sm:inline',
                        )}
                        style={{ left: `${ratio * 100}%` }}
                      >
                        {formatTimecode(timelineTotal * ratio)}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-2.5 flex min-h-[52px] flex-col justify-center gap-1 rounded-xl border border-studio-border-soft bg-black/30 px-3 py-2">
                  {activeShot && activeShotMeta ? (
                    <>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                        <span className="timecode font-bold text-white">
                          镜头 #{activeIndex !== null ? activeIndex + 1 : '-'}
                        </span>
                        <span
                          className="chip !py-0"
                          style={{
                            color: activeShotMeta.color,
                            borderColor: `${activeShotMeta.color}55`,
                            backgroundColor: `${activeShotMeta.color}12`,
                          }}
                        >
                          {activeShotMeta.label}节奏 · {activeShotMeta.descriptor}
                        </span>
                        <span className="timecode text-slate-300">
                          起 {activeShot.startSec.toFixed(2)}s
                        </span>
                        <span className="text-slate-600">→</span>
                        <span className="timecode text-slate-300">
                          止 {activeShot.endSec.toFixed(2)}s
                        </span>
                        <span className="text-slate-600">·</span>
                        <span className="timecode font-semibold text-amber-200">
                          时长 {activeShot.durationSec.toFixed(2)}s
                        </span>
                        {activeShot.brightnessHint ? (
                          <span className="text-slate-500">
                            亮度参考：{activeShot.brightnessHint}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {pinnedIndex === activeIndex
                          ? '已点击锁定该镜头（再次点击可取消）· 悬停其他色块可临时预览'
                          : '悬停或点击时间轴色带上的任意镜头查看起止时间与时长'}
                      </div>
                    </>
                  ) : (
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                      <MousePointer2 className="h-3.5 w-3.5 shrink-0" />
                      将鼠标悬停或点击时间轴上的任意镜头色块，查看每镜起止时间与时长。
                    </div>
                  )}
                </div>
              </section>

              {/* Pacing distribution */}
              <section className="rounded-2xl border border-studio-border bg-[#10141f]/80 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Gauge className="h-3.5 w-3.5 text-amber-300" />
                    <span className="eyebrow text-[9px] text-slate-500">
                      快 / 中 / 慢节奏占比
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500">
                    按镜头数统计 · 共 {pacingTotal} 镜
                  </span>
                </div>

                <div className="mt-2.5 flex h-3.5 w-full overflow-hidden rounded-full border border-studio-border-soft bg-black/40">
                  {pacingTotal > 0 ? (
                    PACING_ORDER.map((tag) => {
                      const count = report.pacingDistribution[tag];
                      if (count <= 0) return null;
                      const meta = PACING_META[tag];
                      return (
                        <div
                          key={tag}
                          className="h-full transition-all"
                          style={{
                            width: `${(count / pacingTotal) * 100}%`,
                            backgroundColor: meta.color,
                          }}
                          title={`${meta.label}节奏 ${count} 镜（${pacingPercent(count, pacingTotal)}%）`}
                        />
                      );
                    })
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[9px] text-slate-500">
                      暂无节奏分布数据
                    </div>
                  )}
                </div>

                <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                  {PACING_ORDER.map((tag) => {
                    const meta = PACING_META[tag];
                    const Icon = meta.icon;
                    const count = report.pacingDistribution[tag];
                    const percentage = pacingPercent(count, pacingTotal);
                    return (
                      <div
                        key={tag}
                        className="panel-inset flex items-center gap-2.5 px-2.5 py-2"
                      >
                        <span
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                          style={{
                            color: meta.color,
                            borderColor: `${meta.color}55`,
                            backgroundColor: `${meta.color}14`,
                          }}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-[10px] text-slate-500">
                            {meta.label}节奏 · {meta.descriptor}
                          </div>
                          <div className="mt-0.5 flex items-baseline gap-1.5">
                            <span className="timecode text-sm font-black text-white">
                              {count}
                            </span>
                            <span className="text-[10px] text-slate-400">镜</span>
                            <span
                              className="timecode ml-auto text-[11px] font-bold"
                              style={{ color: meta.color }}
                            >
                              {percentage}%
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Comparison / gap diagnosis */}
              <section className="rounded-2xl border border-amber-400/35 bg-gradient-to-br from-amber-400/[0.09] via-[#141a28] to-[#10141f] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/40 bg-amber-400/10 text-amber-300">
                      <Target className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-white">与本集节奏差距诊断</h3>
                      <p className="mt-0.5 text-[11px] break-words text-slate-400">
                        对标《{report.filename}》 × 当前分集 {episodeLabel}
                      </p>
                    </div>
                  </div>
                  <span className="chip !border-amber-400/40 !text-amber-200">
                    <TrendingUp className="h-3 w-3" />
                    节奏校准
                  </span>
                </div>

                {comparison ? (
                  <>
                    <div className="mt-4 grid gap-2 sm:grid-cols-3">
                      <div className="panel-inset px-3 py-2.5">
                        <div className="text-[10px] text-slate-500">本集切镜数</div>
                        <div className="mt-1 flex flex-wrap items-baseline gap-2">
                          <span className="timecode text-lg font-black text-white">
                            {comparison.currentShotCount}
                          </span>
                          <span className="text-[10px] text-slate-400">镜</span>
                          <span
                            className={cn(
                              'timecode ml-auto text-[10px] font-semibold',
                              comparison.currentShotCount < report.shotCount
                                ? 'text-rose-300'
                                : 'text-emerald-300',
                            )}
                          >
                            对标 {report.shotCount} 镜
                          </span>
                        </div>
                      </div>
                      <div className="panel-inset px-3 py-2.5">
                        <div className="text-[10px] text-slate-500">本集平均镜长</div>
                        <div className="mt-1 flex flex-wrap items-baseline gap-2">
                          <span className="timecode text-lg font-black text-white">
                            {comparison.currentAvgShotDurationSec.toFixed(2)}s
                          </span>
                          <span
                            className={cn(
                              'timecode ml-auto text-[10px] font-semibold',
                              comparison.currentAvgShotDurationSec > report.avgShotDurationSec
                                ? 'text-rose-300'
                                : 'text-emerald-300',
                            )}
                          >
                            对标 {report.avgShotDurationSec.toFixed(2)}s
                          </span>
                        </div>
                      </div>
                      <div className="panel-inset px-3 py-2.5">
                        <div className="text-[10px] text-slate-500">节奏密度差（对标 ÷ 本集）</div>
                        <div className="mt-1 flex flex-wrap items-baseline gap-2">
                          <span className="timecode text-lg font-black text-amber-200">
                            {densityRatio !== null ? `${densityRatio.toFixed(2)}×` : '--'}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {densityRatio !== null && densityRatio > 1
                              ? '对标切镜更密'
                              : densityRatio !== null && densityRatio < 1
                                ? '本集切镜更密'
                                : '节奏接近'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 space-y-1.5">
                      <div className="text-[11px] font-semibold tracking-wide text-amber-200/90">
                        差距诊断建议（{comparison.gapNotes.length}）
                      </div>
                      {comparison.gapNotes.length > 0 ? (
                        <ul className="space-y-1.5">
                          {comparison.gapNotes.map((note, index) => (
                            <li
                              key={`${index}-${note}`}
                              className="flex items-start gap-2 rounded-lg border border-amber-400/20 bg-black/25 px-2.5 py-2 text-[11px] leading-5 text-slate-200"
                            >
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                              <span className="min-w-0 break-words">{note}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="flex items-start gap-2 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.05] px-2.5 py-2 text-[11px] leading-5 text-emerald-200">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          当前分集与对标视频的节奏基本一致，可继续保持。
                        </p>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="mt-3 rounded-lg border border-studio-border-soft bg-black/25 px-3 py-2.5 text-[11px] leading-5 text-slate-400">
                    本次拉片未携带当前分集，暂无节奏差距诊断。请在项目工作区选中一集后点击「重新拉片」并再次上传，即可得到逐项差距建议。
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-amber-400/15 pt-3">
                  <p className="text-[11px] leading-5 text-slate-400">
                    把对标节奏与差距建议打包成导演指令，交给 AI 剧组四岗协同生成可确认的改片方案。
                  </p>
                  <button type="button" onClick={handleHandOff} className="btn btn-primary btn-sm">
                    <Sparkles className="h-3.5 w-3.5" />
                    一键交给 AI 剧组调优节奏
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </section>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-600">
                <span className="timecode">报告 ID · {report.id}</span>
                <span>
                  分析时间：
                  {new Date(report.analyzedAt).toLocaleString('zh-CN', { hour12: false })}
                </span>
              </div>
            </div>
          ) : null}
        </div>

        {/* Drag overlay covering the entire modal while dragging a file */}
        {dragActive && !analyzing ? (
          <div className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 rounded-[1.1rem] border-2 border-dashed border-cyan-300/80 bg-[#090d16]/90 px-6 text-center backdrop-blur-sm animate-fade-in">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-cyan-300/60 bg-cyan-400/15 text-cyan-200">
              <UploadCloud className="h-8 w-8" />
            </div>
            <div>
              <p className="text-sm font-bold text-cyan-100">松开鼠标，开始对标拉片拆解</p>
              <p className="mt-1 text-[11px] text-slate-400">
                支持 .mp4 / .mov / .webm · 将自动携带当前分集
                {currentEpisode
                  ? ` EP ${String(currentEpisode.episodeNumber).padStart(2, '0')} 进行节奏对比`
                  : '（未选中分集）'}
              </p>
            </div>
          </div>
        ) : null}
      </aside>
    </div>
  );
}
