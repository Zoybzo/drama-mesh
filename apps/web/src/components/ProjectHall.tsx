import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Clock3,
  Copy,
  Film,
  FolderOpen,
  Layers,
  ListChecks,
  Loader2,
  Pencil,
  Plus,
  Radio,
  Settings2,
  Sparkles,
  Trash2,
  Users,
  Wand2,
  Wifi,
  X,
} from 'lucide-react';
import {
  ASPECT_RATIOS,
  DEFAULT_VISUAL_STYLE,
  VISUAL_STYLES,
  type AspectRatio,
  type CreateProjectInput,
  type ProjectSummary,
  type VisualStylePreset,
} from '@drama-mesh/shared';
import { mediaUrl } from '../lib/api';
import { useStudioStore } from '../store/useStudioStore';
import ProjectEditModal from './ProjectEditModal';
import {
  aspectLabel,
  cn,
  copyToClipboard,
  formatRelativeTime,
  initialsOf,
  roleLabel,
  styleLabel,
} from '../lib/ui';

const GENRE_SUGGESTIONS = ['都市异能', '悬疑罪案', '古装权谋', '甜宠逆袭', '科幻末日', '玄幻修仙'];

const STYLE_GRADIENTS: Record<string, string> = {
  'cyberpunk-neon-noir': 'from-fuchsia-600 via-cyan-500 to-indigo-950',
  'modern-urban-cinematic': 'from-amber-500 via-slate-600 to-slate-950',
  'anime-cel-shaded': 'from-sky-400 via-rose-400 to-indigo-700',
  'chinese-ink-wuxia': 'from-stone-300 via-slate-500 to-stone-900',
  'retro-hongkong-film': 'from-rose-600 via-amber-500 to-emerald-900',
  'dark-fantasy-concept': 'from-violet-700 via-slate-700 to-slate-950',
};

const ASPECT_NOTES: Record<AspectRatio, string> = {
  '9:16': '竖屏短剧 · 抖音 / 快手',
  '16:9': '横屏影院 · B站 / YouTube',
  '3:4': '漫剧画幅 · 小红书',
};

const ROADMAP_STEPS = [
  {
    title: '建项与配引擎',
    desc: '做什么：新建短剧项目，填写剧名/画幅/风格，按需接入 AI 引擎。',
    output: '产出：项目空间与实时协作房间',
  },
  {
    title: '粘贴剧本一键拆解',
    desc: '做什么：在剧本工坊粘贴剧本，AI 自动拆解场次、角色场景与分镜。',
    output: '产出：分集场次表 + 首批分镜镜头',
  },
  {
    title: '角色 / 场景定妆',
    desc: '做什么：为角色、场景、道具生成定妆视觉卡，锁定形象一致性。',
    output: '产出：x/N 定妆资产卡与衣橱造型',
  },
  {
    title: '批量出图 / 视频 / 配音与审片',
    desc: '做什么：在分镜导演台批量补齐首帧、视频、配音，多版本抽卡并审片。',
    output: '产出：可合成的镜头素材与审片结果',
  },
  {
    title: '配 BGM / 字幕一键导出成片',
    desc: '做什么：在时间轴合成预览，上传 BGM，配置分辨率/帧率/字幕并导出。',
    output: '产出：1080p 成片 MP4 与字幕文件',
  },
];

function styleGradient(style: string, index = 0): string {
  return (
    STYLE_GRADIENTS[style] ??
    ['from-fuchsia-600 via-cyan-500 to-indigo-950', 'from-amber-500 via-slate-600 to-slate-950'][
      index % 2
    ]
  );
}

export default function ProjectHall() {
  const projects = useStudioStore((state) => state.projects);
  const projectsLoading = useStudioStore((state) => state.projectsLoading);
  const loadProjects = useStudioStore((state) => state.loadProjects);
  const openProject = useStudioStore((state) => state.openProject);
  const deleteProject = useStudioStore((state) => state.deleteProject);
  const identity = useStudioStore((state) => state.identity);
  const networkInfo = useStudioStore((state) => state.networkInfo);
  const health = useStudioStore((state) => state.health);
  const providers = useStudioStore((state) => state.providers);
  const setSettingsModalOpen = useStudioStore((state) => state.setSettingsModalOpen);

  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);
  const [editTarget, setEditTarget] = useState<ProjectSummary | null>(null);
  const [roadmapOpen, setRoadmapOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('dramamesh.hall.roadmap.collapsed') !== '1';
    } catch {
      return true;
    }
  });
  const [deleting, setDeleting] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const sampleProject = useMemo(() => {
    return projects.find((project) => project.title.includes('霓虹回响')) ?? projects[0] ?? null;
  }, [projects]);

  const totalShots = useMemo(
    () => projects.reduce((sum, project) => sum + project.shotCount, 0),
    [projects],
  );
  const totalEpisodes = useMemo(
    () => projects.reduce((sum, project) => sum + project.episodeCount, 0),
    [projects],
  );

  const handleOpen = async (projectId: string, tab: 'script' | 'storyboard' = 'script') => {
    setOpeningId(projectId);
    await openProject(projectId, tab);
    setOpeningId(null);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const ok = await deleteProject(deleteTarget.id);
    setDeleting(false);
    if (ok) setDeleteTarget(null);
  };

  const enabledEngineCount = providers
    ? [providers.llm, providers.image, providers.video, providers.tts].filter((item) => item.enabled).length
    : 0;
  const hybridReady = Boolean(providers && providers.mode === 'hybrid' && enabledEngineCount > 0);

  const toggleRoadmap = () => {
    setRoadmapOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('dramamesh.hall.roadmap.collapsed', next ? '0' : '1');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const handleCopyLan = async () => {
    const url = networkInfo?.preferredUrl;
    if (!url) return;
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    }
  };

  return (
    <div className="relative h-full overflow-y-auto">
      {/* Ambient cinema backdrop */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/4 h-[420px] w-[620px] rounded-full bg-amber-500/[0.07] blur-[110px]" />
        <div className="absolute top-10 right-0 h-[360px] w-[460px] rounded-full bg-cyan-500/[0.06] blur-[120px]" />
        <div className="absolute inset-0 cinema-grid opacity-[0.35]" />
      </div>

      <main className="relative mx-auto max-w-[1440px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Hero */}
        <section className="panel relative overflow-hidden p-6 sm:p-7">
          <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-1/2 bg-[radial-gradient(ellipse_at_right,rgba(245,158,11,0.14),transparent_62%)] lg:block" />
          <div className="pointer-events-none absolute top-0 right-0 h-px w-1/2 bg-gradient-to-l from-amber-400/60 to-transparent" />
          <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <div className="eyebrow flex items-center gap-2">
                <span className="live-dot" />
                DramaMesh · 局域网协作短剧制作平台
              </div>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-white sm:text-[38px] sm:leading-[1.15]">
                把灵感，拍成
                <span className="bg-gradient-to-r from-amber-300 via-amber-400 to-orange-400 bg-clip-text text-transparent">
                  一部好短剧
                </span>。
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-6 text-slate-400">
                从剧本 AI 拆解、角色定妆、分镜导演台到时间轴预演与成片导出——全剧组在同一局域网内实时协作，零配置即可开机。
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="btn btn-primary btn-sm"
                >
                  <Plus className="h-4 w-4" />
                  新建短剧项目
                </button>
                {sampleProject ? (
                  <button
                    type="button"
                    onClick={() => void handleOpen(sampleProject.id, 'script')}
                    disabled={openingId === sampleProject.id}
                    className="btn btn-secondary btn-sm"
                  >
                    {openingId === sampleProject.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Clapperboard className="h-4 w-4 text-amber-300" />
                    )}
                    进入示例剧集《{sampleProject.title.includes('霓虹回响') ? '霓虹回响' : sampleProject.title}》
                  </button>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 flex-col gap-2.5 lg:items-end">
              <div className="flex items-center gap-2 rounded-xl border border-studio-border bg-black/25 px-3 py-2">
                <div
                  className="flex h-8 w-8 items-center justify-center rounded-full border-2 text-[11px] font-bold"
                  style={{
                    backgroundColor: `${identity.color}22`,
                    borderColor: identity.color,
                    color: identity.color,
                  }}
                >
                  {initialsOf(identity.name)}
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] text-slate-500">本机剧组身份</div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                    <span>{identity.name}</span>
                    <span className="chip !py-0 !text-[9px]" style={{ color: identity.color }}>
                      {roleLabel(identity.role)}
                    </span>
                  </div>
                </div>
              </div>
              {networkInfo?.preferredUrl ? (
                <button
                  type="button"
                  onClick={() => void handleCopyLan()}
                  className="group flex items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.06] px-3 py-2 text-left transition hover:border-emerald-400/50 hover:bg-emerald-400/10"
                  title="复制局域网联机地址"
                >
                  <Wifi className="h-4 w-4 shrink-0 text-emerald-300" />
                  <div className="min-w-0">
                    <div className="text-[10px] text-emerald-300/80">局域网联机地址（点击复制）</div>
                    <div className="timecode truncate text-xs font-semibold text-emerald-100">
                      {networkInfo.preferredUrl}
                    </div>
                  </div>
                  {copiedUrl ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 shrink-0 text-emerald-300/60 group-hover:text-emerald-200" />
                  )}
                </button>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-studio-border bg-black/20 px-3 py-2 text-[11px] text-slate-400">
                  <Radio className="h-3.5 w-3.5 text-amber-300" />
                  等待服务端探测局域网地址…
                </div>
              )}
              <div className="flex items-center gap-2 text-[10px] text-slate-500 lg:justify-end">
                <span className="chip !py-0.5 !text-[10px]">
                  <Film className="h-3 w-3" /> {projects.length} 部短剧
                </span>
                <span className="chip !py-0.5 !text-[10px]">
                  <Layers className="h-3 w-3" /> {totalEpisodes} 集 · {totalShots} 镜
                </span>
                <span
                  className={cn(
                    'chip !py-0.5 !text-[10px]',
                    health?.ffmpegAvailable
                      ? 'border-emerald-400/30 text-emerald-300'
                      : 'text-slate-500',
                  )}
                >
                  {health?.ffmpegAvailable ? 'FFmpeg 就绪' : '本地合成模式'}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* 5-step production roadmap + AI engine status */}
        <section className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="panel relative overflow-hidden p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/10 text-amber-300">
                  <ListChecks className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="eyebrow !text-[9px]">5-Step Production Pipeline</div>
                  <h2 className="mt-0.5 text-sm font-bold text-white">5 步短剧出片路线图</h2>
                </div>
              </div>
              <button
                type="button"
                onClick={toggleRoadmap}
                className="btn btn-ghost btn-xs text-slate-400 hover:!text-slate-100"
              >
                {roadmapOpen ? '收起' : '展开 5 步路线'}
                {roadmapOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            </div>
            {roadmapOpen ? (
              <ol className="mt-4 grid gap-2.5 md:grid-cols-5">
                {ROADMAP_STEPS.map((step, index) => (
                  <li
                    key={step.title}
                    className="relative rounded-xl border border-studio-border-soft bg-black/25 p-3"
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-amber-400/45 bg-amber-400/15 text-[11px] font-black text-amber-200">
                        {index + 1}
                      </span>
                      <span className="text-xs font-bold text-slate-100">{step.title}</span>
                    </div>
                    <p className="mt-2 text-[10px] leading-4 text-slate-400">{step.desc}</p>
                    <p className="mt-1.5 text-[10px] leading-4 text-amber-200/80">{step.output}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-3 text-[11px] text-slate-400">
                ① 建项配引擎 → ② 剧本一键拆解 → ③ 角色场景定妆 → ④ 批量出片与审片 → ⑤ 配 BGM/字幕导出成片
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => setSettingsModalOpen(true)}
            className={cn(
              'panel group relative overflow-hidden p-4 text-left transition hover:shadow-[0_20px_50px_-30px_rgba(56,189,248,0.45)]',
              hybridReady
                ? 'border-emerald-400/30 hover:border-emerald-400/55'
                : 'border-sky-400/25 hover:border-sky-400/50',
            )}
            title="点击打开 AI 引擎设置"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="eyebrow !text-[9px]">AI Engine Status</div>
              <Settings2 className="h-4 w-4 text-slate-500 transition group-hover:text-amber-300" />
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span
                className={cn(
                  'flex h-8 w-8 items-center justify-center rounded-lg border',
                  hybridReady
                    ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-sky-400/40 bg-sky-500/10 text-sky-300',
                )}
              >
                <Sparkles className="h-4 w-4" />
              </span>
              <div>
                <div className="text-sm font-bold text-white">
                  {hybridReady ? '混合真实出片模式' : '离线预演模式（免 Key）'}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-400">
                  {hybridReady
                    ? `已启用 LLM/生图/生视频/TTS ${enabledEngineCount}/4`
                    : providers
                      ? `已启用 LLM/生图/生视频/TTS ${enabledEngineCount}/4 · 生成占位图与本地运镜`
                      : '正在读取 AI 引擎配置…'}
                </div>
              </div>
            </div>
            <p className="mt-3 text-[11px] leading-5 text-slate-400">
              {hybridReady
                ? '外部模型已接入，点击可调整密钥、模型与视频异步轮询策略。'
                : '离线模式也可以完整走通 5 步流程；点击此处可随时接入真实大模型出片。'}
            </p>
            <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300">
              打开 AI 设置
              <ArrowRight className="h-3 w-3" />
            </span>
          </button>
        </section>

        {/* Sample episode quick-entry banner */}
        {sampleProject && !projectsLoading ? (
          <section className="relative overflow-hidden rounded-2xl border border-amber-400/25 bg-gradient-to-r from-amber-500/[0.10] via-studio-panel/80 to-studio-panel/40 p-4 sm:p-5">
            <div className="pointer-events-none absolute -top-16 right-10 h-40 w-64 rounded-full bg-amber-400/10 blur-3xl" />
            <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-400/15 text-amber-300">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div>
                  <div className="eyebrow !text-amber-300/90">示例剧组已就位 · 一键体验全链路</div>
                  <h2 className="mt-1 text-base font-bold text-white">
                    《{sampleProject.title.includes('霓虹回响') ? '霓虹回响' : sampleProject.title}》
                    <span className="ml-2 text-xs font-normal text-slate-400">
                      {sampleProject.logline || '雨夜霓虹下的身份反转与追凶迷局'}
                    </span>
                  </h2>
                  <p className="mt-1 text-[11px] text-slate-400">
                    已预置 {sampleProject.episodeCount} 集剧本、{sampleProject.assetCount} 个定妆资产与{' '}
                    {sampleProject.shotCount} 个分镜镜头，可直接进入剧本工坊、分镜导演台与时间轴剪辑体验。
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleOpen(sampleProject.id, 'script')}
                disabled={openingId === sampleProject.id}
                className="btn btn-primary btn-sm shrink-0"
              >
                {openingId === sampleProject.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Clapperboard className="h-4 w-4" />
                )}
                进入示例剧集《{sampleProject.title.includes('霓虹回响') ? '霓虹回响' : sampleProject.title}》
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </section>
        ) : null}

        {/* Projects header */}
        <section>
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <div className="eyebrow">My Productions</div>
              <h2 className="mt-0.5 flex items-center gap-2 text-lg font-bold text-white">
                <FolderOpen className="h-4.5 w-4.5 text-amber-300" />
                我的短剧项目
                <span className="timecode rounded-md border border-studio-border bg-black/30 px-1.5 py-0.5 text-[10px] font-normal text-slate-400">
                  {projects.length}
                </span>
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="btn btn-secondary btn-sm"
            >
              <Plus className="h-4 w-4" />
              新建项目
            </button>
          </div>

          {projectsLoading && projects.length === 0 ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2].map((index) => (
                <div key={index} className="studio-skeleton h-[330px] rounded-2xl" />
              ))}
            </div>
          ) : projects.length === 0 ? (
            <div className="panel flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
                <Clapperboard className="h-7 w-7" />
              </div>
              <h3 className="text-base font-bold text-white">片场还没开灯</h3>
              <p className="max-w-sm text-xs leading-5 text-slate-400">
                创建第一部短剧项目，或重启服务端加载预置示例剧集《霓虹回响》，马上开始局域网多人协作。
              </p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="btn btn-primary btn-sm"
                >
                  <Plus className="h-4 w-4" />
                  新建第一部短剧
                </button>
                <button
                  type="button"
                  onClick={() => void loadProjects()}
                  className="btn btn-secondary btn-sm"
                >
                  刷新项目列表
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {projects.map((project, index) => {
                const progress =
                  project.shotCount > 0
                    ? Math.round((project.approvedShotCount / project.shotCount) * 100)
                    : 0;
                const isOpening = openingId === project.id;
                return (
                  <article
                    key={project.id}
                    className="panel group flex flex-col overflow-hidden transition duration-200 hover:border-amber-400/35 hover:shadow-[0_20px_50px_-28px_rgba(245,158,11,0.35)]"
                  >
                    {/* Cover */}
                    <button
                      type="button"
                      onClick={() => void handleOpen(project.id, 'script')}
                      className="relative block h-44 w-full overflow-hidden text-left"
                      aria-label={`进入项目 ${project.title}`}
                    >
                      {project.coverImageUrl ? (
                        <img
                          src={mediaUrl(project.coverImageUrl)}
                          alt={project.title}
                          className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
                        />
                      ) : (
                        <div
                          className={cn(
                            'relative flex h-full w-full items-center justify-center bg-gradient-to-br transition duration-500 group-hover:scale-[1.03]',
                            styleGradient(project.visualStyle, index),
                          )}
                        >
                          <div className="absolute inset-0 film-strip opacity-30" />
                          <div className="absolute inset-0 bg-gradient-to-t from-[#090B10] via-transparent to-black/25" />
                          <div
                            className={cn(
                              'relative flex flex-col items-center justify-center gap-1.5 rounded-xl border border-white/25 bg-black/35 text-white/90 shadow-2xl backdrop-blur-sm',
                              project.aspectRatio === '9:16'
                                ? 'h-32 w-[72px]'
                                : project.aspectRatio === '16:9'
                                  ? 'h-[84px] w-[150px]'
                                  : 'h-28 w-[84px]',
                            )}
                          >
                            <Film className="h-4 w-4 opacity-80" />
                            <span className="timecode text-[10px] font-bold opacity-90">
                              {project.aspectRatio}
                            </span>
                          </div>
                        </div>
                      )}
                      <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#111520] to-transparent" />
                      <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                        <span className="timecode rounded-md border border-amber-400/40 bg-black/65 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 backdrop-blur">
                          {aspectLabel(project.aspectRatio)}
                        </span>
                        <span className="rounded-md border border-white/15 bg-black/55 px-1.5 py-0.5 text-[10px] text-slate-200 backdrop-blur">
                          {styleLabel(project.visualStyle)}
                        </span>
                      </div>
                      {isOpening ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
                          <Loader2 className="h-6 w-6 animate-spin text-amber-300" />
                        </div>
                      ) : null}
                    </button>

                    {/* Body */}
                    <div className="flex flex-1 flex-col p-4">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void handleOpen(project.id, 'script')}
                          className="min-w-0 text-left"
                        >
                          <h3 className="truncate text-[15px] font-bold text-white transition group-hover:text-amber-200">
                            {project.title}
                          </h3>
                        </button>
                        <span className="chip shrink-0 !py-0.5 !text-[10px]">{project.genre || '短剧'}</span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 min-h-[34px] text-xs leading-[17px] text-slate-400">
                        {project.logline || '尚未填写一句话梗概 Logline。'}
                      </p>

                      <div className="mt-3 grid grid-cols-3 gap-2">
                        <div className="rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">分集</div>
                          <div className="timecode mt-0.5 text-sm font-bold text-slate-100">
                            {project.episodeCount}
                            <span className="ml-0.5 text-[10px] font-normal text-slate-500">集</span>
                          </div>
                        </div>
                        <div className="rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">分镜</div>
                          <div className="timecode mt-0.5 text-sm font-bold text-slate-100">
                            {project.shotCount}
                            <span className="ml-0.5 text-[10px] font-normal text-slate-500">镜</span>
                          </div>
                        </div>
                        <div className="rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">资产</div>
                          <div className="timecode mt-0.5 text-sm font-bold text-slate-100">
                            {project.assetCount}
                            <span className="ml-0.5 text-[10px] font-normal text-slate-500">项</span>
                          </div>
                        </div>
                      </div>

                      {/* Approval progress */}
                      <div className="mt-3">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="flex items-center gap-1 text-slate-400">
                            <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                            审片通过 {project.approvedShotCount}/{project.shotCount}
                          </span>
                          <span
                            className={cn(
                              'timecode font-bold',
                              progress >= 100
                                ? 'text-emerald-300'
                                : progress > 0
                                  ? 'text-amber-300'
                                  : 'text-slate-500',
                            )}
                          >
                            {progress}%
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/50 ring-1 ring-studio-border-soft">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all duration-500',
                              progress >= 100
                                ? 'bg-gradient-to-r from-emerald-500 to-emerald-300'
                                : 'bg-gradient-to-r from-amber-500 to-amber-300',
                            )}
                            style={{ width: `${Math.max(progress, project.shotCount > 0 ? 3 : 0)}%` }}
                          />
                        </div>
                      </div>

                      <div className="mt-3.5 flex items-center justify-between border-t border-studio-border-soft pt-3">
                        <span className="flex items-center gap-1 text-[10px] text-slate-500">
                          <Clock3 className="h-3 w-3" />
                          更新于 {formatRelativeTime(project.updatedAt)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditTarget(project)}
                            className="btn btn-ghost btn-xs !px-2 text-slate-500 hover:!text-amber-300"
                            aria-label={`编辑项目 ${project.title}`}
                            title="编辑项目"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(project)}
                            className="btn btn-ghost btn-xs !px-2 text-slate-500 hover:!text-rose-300"
                            aria-label={`删除项目 ${project.title}`}
                            title="删除项目"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleOpen(project.id, 'script')}
                            disabled={isOpening}
                            className="btn btn-primary btn-xs"
                          >
                            进入工作台
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-studio-border-soft pt-4 pb-2 text-[10px] text-slate-600">
          <span className="flex items-center gap-1.5">
            <Users className="h-3 w-3" />
            DramaMesh · 局域网多人实时协作短剧工作台
          </span>
          <span>
            {networkInfo
              ? `在线设备 ${networkInfo.connectedClients} · 端口 ${networkInfo.port}`
              : '正在连接本地服务…'}
          </span>
        </footer>
      </main>

      {createOpen ? <CreateProjectDialog onClose={() => setCreateOpen(false)} /> : null}
      <ProjectEditModal project={editTarget} onClose={() => setEditTarget(null)} />

      {/* Delete confirmation modal */}
      {deleteTarget ? (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !deleting) setDeleteTarget(null);
          }}
        >
          <div className="modal-card max-w-md" role="alertdialog" aria-modal="true">
            <div className="flex items-start gap-3 p-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-400/35 bg-rose-500/10 text-rose-300">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white">删除短剧项目？</h3>
                <p className="mt-1.5 text-xs leading-5 text-slate-400">
                  即将永久删除
                  <span className="mx-1 font-semibold text-rose-200">《{deleteTarget.title}》</span>
                  及其全部 {deleteTarget.episodeCount} 集剧本、{deleteTarget.assetCount} 个资产与{' '}
                  {deleteTarget.shotCount} 个分镜镜头。该操作无法撤销。
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-studio-border/80 bg-black/20 px-5 py-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="btn btn-secondary btn-sm"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={deleting}
                className="btn btn-danger btn-sm"
              >
                {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                {deleting ? '删除中…' : '确认永久删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Create Project Dialog                                                       */
/* -------------------------------------------------------------------------- */

function CreateProjectDialog({ onClose }: { onClose: () => void }) {
  const createProject = useStudioStore((state) => state.createProject);
  const [title, setTitle] = useState('');
  const [logline, setLogline] = useState('');
  const [genre, setGenre] = useState('都市异能');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [visualStyle, setVisualStyle] = useState<string>(
    VISUAL_STYLES.find((item) => item.value === DEFAULT_VISUAL_STYLE)?.value ??
      VISUAL_STYLES[0].value,
  );
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, submitting]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('请先填写短剧剧名');
      return;
    }
    setFormError('');
    setSubmitting(true);
    const input: CreateProjectInput = {
      title: trimmedTitle,
      logline: logline.trim(),
      genre: genre.trim() || '短剧',
      aspectRatio,
      visualStyle,
    };
    const project = await createProject(input);
    setSubmitting(false);
    if (!project) return;
    onClose();
  };

  const selectedStyle: VisualStylePreset =
    VISUAL_STYLES.find((item) => item.value === visualStyle) ?? VISUAL_STYLES[0];

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="modal-card max-w-3xl"
        role="dialog"
        aria-modal="true"
        aria-label="新建短剧项目"
      >
        <div className="flex items-center justify-between gap-3 border-b border-studio-border/80 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/10 text-amber-300">
              <Clapperboard className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">新建短剧项目</h2>
              <p className="text-[11px] text-slate-400">
                确定题材、画幅与电影视觉风格，稍后可在项目内继续微调。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-2 text-slate-400 transition hover:text-white"
            aria-label="关闭新建项目弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto px-6 py-5" style={{ maxHeight: 'calc(88vh - 142px)' }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="studio-label">
                短剧剧名 <span className="text-rose-400">*</span>
              </span>
              <input
                type="text"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="例如：《霓虹回响》《逆光而行》"
                maxLength={60}
                autoFocus
                className={cn('studio-input text-sm', formError && '!border-rose-500/60')}
              />
              {formError ? <p className="mt-1 text-[11px] text-rose-300">{formError}</p> : null}
            </label>

            <label className="block sm:col-span-2">
              <span className="studio-label">一句话梗概 Logline</span>
              <textarea
                value={logline}
                onChange={(event) => setLogline(event.target.value)}
                rows={2}
                maxLength={220}
                placeholder="用一句话说清主角、冲突与钩子：例如「失忆女侦探在雨夜霓虹城追查连环失踪案，却发现凶手竟是自己的另一重人格。」"
                className="studio-input resize-none text-xs leading-5"
              />
              <div className="mt-1 flex justify-end text-[10px] text-slate-600">
                {logline.length}/220
              </div>
            </label>

            <div className="sm:col-span-2">
              <span className="studio-label">题材类型</span>
              <div className="flex flex-wrap gap-1.5">
                {GENRE_SUGGESTIONS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setGenre(item)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-[11px] font-medium transition',
                      genre === item
                        ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                        : 'border-studio-border bg-studio-panel/60 text-slate-400 hover:border-studio-border-strong hover:text-slate-200',
                    )}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={genre}
                onChange={(event) => setGenre(event.target.value)}
                placeholder="或自定义题材标签"
                maxLength={20}
                className="studio-input mt-2 !py-1.5 text-xs"
              />
            </div>
          </div>

          <div>
            <span className="studio-label">成片画幅</span>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {ASPECT_RATIOS.map((item) => {
                const selected = aspectRatio === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setAspectRatio(item.value)}
                    className={cn(
                      'flex items-center gap-3 rounded-xl border p-3 text-left transition',
                      selected
                        ? 'border-amber-400/60 bg-amber-400/[0.08] shadow-[0_0_0_1px_rgba(245,158,11,0.2)]'
                        : 'border-studio-border bg-studio-panel/55 hover:border-studio-border-strong hover:bg-studio-raised/50',
                    )}
                  >
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-studio-border bg-black/30">
                      <div
                        className={cn(
                          'rounded-[3px] border-2',
                          selected
                            ? 'border-amber-300 bg-amber-400/20'
                            : 'border-slate-500 bg-slate-600/20',
                          item.value === '9:16'
                            ? 'h-8 w-[18px]'
                            : item.value === '16:9'
                              ? 'h-[18px] w-8'
                              : 'h-7 w-[21px]',
                        )}
                      />
                    </div>
                    <div className="min-w-0">
                      <div
                        className={cn(
                          'text-xs font-bold',
                          selected ? 'text-amber-100' : 'text-slate-200',
                        )}
                      >
                        {item.label}
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-500">
                        {ASPECT_NOTES[item.value]}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="studio-label !mb-0">视觉风格预设（6 套）</span>
              <span className="text-[10px] text-slate-500">
                已选：{selectedStyle.label} · {selectedStyle.labelEn}
              </span>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {VISUAL_STYLES.map((style, index) => {
                const selected = visualStyle === style.value;
                return (
                  <button
                    key={style.value}
                    type="button"
                    onClick={() => setVisualStyle(style.value)}
                    className={cn(
                      'group overflow-hidden rounded-xl border text-left transition',
                      selected
                        ? 'border-amber-400/65 bg-amber-400/[0.06] shadow-[0_0_0_1px_rgba(245,158,11,0.2)]'
                        : 'border-studio-border bg-studio-panel/50 hover:border-studio-border-strong',
                    )}
                  >
                    <div
                      className={cn(
                        'relative h-14 w-full bg-gradient-to-br',
                        styleGradient(style.value, index),
                      )}
                    >
                      <div className="absolute inset-0 film-strip opacity-30" />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0d1017] via-transparent to-transparent" />
                      <span className="absolute top-1.5 left-2 text-[9px] font-semibold tracking-[0.14em] text-white/80 uppercase">
                        {style.labelEn}
                      </span>
                      {selected ? (
                        <span className="absolute top-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-[#090B10]">
                          <CheckCircle2 className="h-3 w-3" />
                        </span>
                      ) : null}
                    </div>
                    <div className="p-2.5">
                      <div
                        className={cn(
                          'text-xs font-bold',
                          selected ? 'text-amber-100' : 'text-slate-200',
                        )}
                      >
                        {style.label}
                      </div>
                      <p className="mt-1 line-clamp-2 text-[10px] leading-4 text-slate-500">
                        {style.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-studio-border-soft bg-black/20 px-3 py-2 text-[10px] text-slate-500">
            <Wand2 className="h-3.5 w-3.5 shrink-0 text-amber-300/80" />
            创建后将自动预置第 1 集；进入剧本工坊后可用「AI 一键拆解」从小说或大纲生成场次、资产与分镜。
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-studio-border/80 bg-black/20 px-6 py-3.5">
          <span className="hidden text-[10px] text-slate-600 sm:block">
            画幅 {aspectRatio} · {genre || '短剧'} · {selectedStyle.label}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="btn btn-secondary btn-sm"
            >
              取消
            </button>
            <button type="submit" disabled={submitting} className="btn btn-primary btn-sm">
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {submitting ? '开机中…' : '创建并进入剧本工坊'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
