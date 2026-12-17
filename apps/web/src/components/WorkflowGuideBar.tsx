import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  FileText,
  Lightbulb,
  Palette,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { cn } from '../lib/ui';

const STORAGE_KEY = 'dramamesh.guidebar.collapsed';

type GuideStep = 1 | 2 | 3 | 4;

interface GuideState {
  step: GuideStep;
  headline: string;
  detail: string;
  cta: string;
  tab: 'script' | 'assets' | 'storyboard' | 'timeline';
  action: 'navigate' | 'breakdown';
}

export default function WorkflowGuideBar() {
  const bundle = useStudioStore((state) => state.bundle);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const activeTab = useStudioStore((state) => state.activeTab);
  const providers = useStudioStore((state) => state.providers);
  const episodes = useStudioStore((state) => state.bundle?.episodes ?? []);
  const setActiveTab = useStudioStore((state) => state.setActiveTab);
  const setActiveEpisodeId = useStudioStore((state) => state.setActiveEpisodeId);
  const setSettingsModalOpen = useStudioStore((state) => state.setSettingsModalOpen);

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const guide = useMemo<GuideState | null>(() => {
    if (!bundle) return null;
    const currentEpisode =
      bundle.episodes.find((episode) => episode.id === activeEpisodeId) ?? bundle.episodes[0] ?? null;
    if (!currentEpisode) {
      return {
        step: 1,
        headline: '先新建第一集，再粘贴剧本开始拆解',
        detail: '第 1 步：在剧本工坊创建分集 → 粘贴剧本 → 一键 AI 拆解场次与分镜。',
        cta: '去剧本工坊',
        tab: 'script',
        action: 'navigate',
      };
    }
    const episodeScenes = bundle.scenes.filter((scene) => scene.episodeId === currentEpisode.id);
    const episodeShots = bundle.shots.filter((shot) => shot.episodeId === currentEpisode.id);
    const assets = bundle.assets;
    const unDressedAssets = assets.filter((asset) => !asset.referenceImageUrl.trim());

    if (episodeScenes.length === 0 && episodeShots.length === 0) {
      const hasRawScript = Boolean(currentEpisode.synopsis?.trim());
      return {
        step: 1,
        headline: hasRawScript
          ? '剧本已就绪，下一步用 AI 拆解成场次与分镜'
          : '第 1 步：粘贴剧本并更新简介，然后一键 AI 拆解',
        detail: hasRawScript
          ? `《${currentEpisode.title}》已有剧本内容，拆解后将自动生成场次、角色场景资产与首批分镜。`
          : `《${currentEpisode.title}》还没有场次和镜头，先到剧本工坊粘贴剧本或直接让 AI 规划。`,
        cta: hasRawScript ? 'AI 一键拆解剧本' : '去剧本工坊写剧本',
        tab: 'script',
        action: hasRawScript ? 'breakdown' : 'navigate',
      };
    }

    if (assets.length > 0 && unDressedAssets.length > 0) {
      return {
        step: 2,
        headline: `第 2 步：还有 ${unDressedAssets.length} 个资产待定妆`,
        detail: `共 ${assets.length} 个角色/场景/道具资产，已定妆 ${assets.length - unDressedAssets.length} 个。生成定妆卡可锁定形象一致性。`,
        cta: `去资产定妆 (${assets.length - unDressedAssets.length}/${assets.length})`,
        tab: 'assets',
        action: 'navigate',
      };
    }

    if (episodeShots.length === 0) {
      return {
        step: 1,
        headline: '场次已拆解，下一步生成分镜镜头',
        detail: `《${currentEpisode.title}》已有 ${episodeScenes.length} 个场次，回到剧本工坊执行 AI 拆解即可生成分镜镜头。`,
        cta: 'AI 一键拆解生成分镜',
        tab: 'script',
        action: 'breakdown',
      };
    }

    const missingFrames = episodeShots.filter((shot) => !shot.startFrameUrl).length;
    const missingVideos = episodeShots.filter((shot) => !shot.videoUrl).length;
    const missingAudios = episodeShots.filter(
      (shot) => Boolean(shot.dialogue?.trim()) && !shot.audioUrl,
    ).length;
    const approvedCount = episodeShots.filter((shot) => shot.status === 'approved').length;

    if (missingFrames > 0 || missingVideos > 0 || missingAudios > 0) {
      const parts: string[] = [];
      if (missingFrames > 0) parts.push(`首帧缺 ${missingFrames}`);
      if (missingVideos > 0) parts.push(`视频缺 ${missingVideos}`);
      if (missingAudios > 0) parts.push(`配音缺 ${missingAudios}`);
      return {
        step: 3,
        headline: `第 3 步：本集还有镜头待出片（${parts.join(' · ')}）`,
        detail: `共 ${episodeShots.length} 个镜头，已通过审片 ${approvedCount} 个。可进入分镜导演台逐镜精修或一键批量补齐。`,
        cta: '去分镜导演台出片',
        tab: 'storyboard',
        action: 'navigate',
      };
    }

    if (approvedCount < episodeShots.length) {
      return {
        step: 3,
        headline: `第 3 步：素材已齐，还有 ${episodeShots.length - approvedCount} 个镜头待审片通过`,
        detail: `本集 ${episodeShots.length} 个镜头均已生成首帧/视频，进入分镜导演台审片通过后即可合成成片。`,
        cta: '去审片',
        tab: 'storyboard',
        action: 'navigate',
      };
    }

    return {
      step: 4,
      headline: '第 4 步：全部镜头已就绪，可以合成导出成片',
      detail: `《${currentEpisode.title}》${episodeShots.length} 个镜头已完成审片，前往时间轴配置 BGM、字幕与导出参数。`,
      cta: '去时间轴合成导出',
      tab: 'timeline',
      action: 'navigate',
    };
  }, [bundle, activeEpisodeId]);

  if (!bundle || !guide) return null;

  const enabledEndpoints = providers
    ? [providers.llm, providers.image, providers.video, providers.tts].filter((item) => item.enabled)
        .length
    : 0;
  const hybridReady = Boolean(providers && providers.mode === 'hybrid' && enabledEndpoints > 0);
  const StepIcon =
    guide.step === 1
      ? FileText
      : guide.step === 2
        ? Palette
        : guide.step === 3
          ? Clapperboard
          : Sparkles;

  const handleAction = () => {
    if (guide.step === 4) {
      const currentEpisode =
        bundle.episodes.find((episode) => episode.id === activeEpisodeId) ?? bundle.episodes[0] ?? null;
      if (currentEpisode && currentEpisode.id !== activeEpisodeId) {
        setActiveEpisodeId(currentEpisode.id);
      }
    }
    setActiveTab(guide.tab);
    if (guide.action === 'breakdown') {
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('drama:open-breakdown'));
      }, 60);
    }
  };

  if (collapsed) {
    return (
      <div className="pointer-events-none absolute top-3 right-3 z-30">
        <button
          type="button"
          onClick={toggleCollapsed}
          className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-[#0d111b]/95 px-3 py-1.5 text-[11px] font-semibold text-amber-200 shadow-xl backdrop-blur transition hover:border-amber-400/60 hover:bg-[#131826]"
          title="展开下一步操作指南"
        >
          <Lightbulb className="h-3.5 w-3.5" />
          下一步指南
          <ChevronDown className="h-3 w-3" />
        </button>
      </div>
    );
  }

  return (
    <div className="shrink-0 border-b border-studio-border-soft bg-[#0c0f17]/95 px-4 py-2 backdrop-blur sm:px-6">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/40 bg-amber-400/15 text-amber-300">
            <StepIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow !text-[9px] !text-amber-300/90">下一步指南 · STEP {guide.step}/5</span>
              <span className="truncate text-xs font-semibold text-slate-100">{guide.headline}</span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-slate-400">{guide.detail}</p>
          </div>
        </div>

        {!hybridReady ? (
          <button
            type="button"
            onClick={() => setSettingsModalOpen(true)}
            className={cn(
              'hidden items-center gap-1.5 rounded-lg border border-sky-400/25 bg-sky-500/[0.07] px-2.5 py-1.5 text-[11px] text-sky-200 transition hover:border-sky-400/45 hover:bg-sky-500/[0.12] md:flex',
            )}
            title="当前为离线预演模式，点击打开 AI 设置接入真实模型"
          >
            <Wand2 className="h-3.5 w-3.5" />
            离线预演模式 · 可随时接入真实 AI 模型出片
          </button>
        ) : (
          <span className="hidden items-center gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-500/[0.07] px-2.5 py-1.5 text-[11px] text-emerald-200 md:flex">
            <Sparkles className="h-3.5 w-3.5" />
            混合真实出片 · {enabledEndpoints}/4 引擎已启用
          </span>
        )}

        <button type="button" onClick={handleAction} className="btn btn-primary btn-sm shrink-0">
          {guide.action === 'breakdown' ? <Wand2 className="h-3.5 w-3.5" /> : null}
          {guide.cta}
          <ArrowRight className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={toggleCollapsed}
          className="btn btn-ghost !p-1.5 text-slate-500 hover:!text-slate-200"
          title="收起指南条"
          aria-label="收起下一步指南"
        >
          <ChevronUp className="h-4 w-4" />
        </button>
      </div>
      <span className="sr-only">当前步骤 {activeTab}</span>
    </div>
  );
}
