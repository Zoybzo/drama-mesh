import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpenText,
  ChevronsLeft,
  ChevronsRight,
  Clapperboard,
  FileText,
  Flame,
  Loader2,
  Package,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  Wand2,
} from 'lucide-react';
import type { AssetType, ProjectOutline } from '@drama-mesh/shared';
import { generateEpisodeScript, generateOutline } from '../lib/api-preprod';
import { assetTypeLabel, cn, formatRelativeTime, messageOf } from '../lib/ui';
import { useStudioStore } from '../store/useStudioStore';
import { StageHeader } from './StageHeader';

const INSPIRATION_PRESETS: Array<{ label: string; text: string }> = [
  {
    label: '赘婿逆袭',
    text: '入赘三年的废物女婿在家族寿宴上被当众羞辱，妻子也被逼签离婚协议。没人知道他是隐姓埋名的商业帝国继承人，一通电话后，全城大佬连夜赶到寿宴门口……',
  },
  {
    label: '重生复仇',
    text: '女主被闺蜜和未婚夫联手陷害，在婚礼当天坠楼身亡，却重生回三年前订婚宴的前一小时。她带着前世记忆，决定一步步撕开两人的伪善面具，夺回属于自己的一切。',
  },
  {
    label: '悬疑反转',
    text: '深夜的旧书店里，女刑警收到一条匿名短信：「凶手就在你身后。」她追查三年前的悬案，却发现所有证据都指向自己丢失的那段记忆，而书店老板似乎一直在等她到来。',
  },
  {
    label: '闪婚甜宠',
    text: '被催婚的实习医生在民政局门口随手拉了一个陌生男人闪婚，婚后才发现对方是医院新来的冷面院长。两人约定隐婚一年，却在一次次危机中假戏真做。',
  },
];

const ASSET_TYPE_ORDER: AssetType[] = ['character', 'scene', 'prop'];

const inputClass =
  'h-9 w-full rounded-lg border border-white/[0.07] bg-[#161618] px-2.5 text-[12px] text-[#EAEAE6] placeholder:text-[#5E5E66] outline-none transition focus:border-[#D99B38]/45';

/**
 * First-class full-screen outline workspace.
 * Left: input / regeneration panel (collapsible 360px). Right: five-part outline canvas.
 */
export default function OutlineStudio() {
  const project = useStudioStore((state) => state.bundle?.project ?? null);
  const pushToast = useStudioStore((state) => state.pushToast);
  const refreshBundle = useStudioStore((state) => state.refreshBundle);
  const setActiveEpisodeId = useStudioStore((state) => state.setActiveEpisodeId);
  const setActiveStage = useStudioStore((state) => state.setActiveStage);

  const [outline, setOutline] = useState<ProjectOutline | null>(project?.outline ?? null);
  const [leftOpen, setLeftOpen] = useState(() => !project?.outline);
  const [sourceText, setSourceText] = useState('');
  const [targetEpisodes, setTargetEpisodes] = useState(project?.outline?.targetEpisodeCount ?? 10);
  const [genre, setGenre] = useState(project?.genre ?? '');
  const [visualStyle, setVisualStyle] = useState(project?.visualStyle ?? '');
  const [engine, setEngine] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [episodeBusy, setEpisodeBusy] = useState<{
    episodeNumber: number;
    mode: 'script' | 'breakdown';
  } | null>(null);

  const projectId = project?.id ?? null;

  // Keep the canvas in sync with the saved project outline (including collaborator updates).
  useEffect(() => {
    if (!project) return;
    const existing = project.outline ?? null;
    setOutline(existing);
    setTargetEpisodes(existing?.targetEpisodeCount ?? 10);
    setGenre(project.genre ?? '');
    setVisualStyle(project.visualStyle ?? '');
  }, [project]);

  // Reset transient editing state when switching projects.
  useEffect(() => {
    setSourceText('');
    setEngine('');
    setLeftOpen(!(useStudioStore.getState().bundle?.project.outline ?? null));
    setError('');
    setActionError('');
    setEpisodeBusy(null);
    setGenerating(false);
  }, [projectId]);

  const busy = generating || episodeBusy !== null;

  const sortedEpisodes = useMemo(() => {
    if (!outline) return [];
    return [...outline.episodes].sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [outline]);

  const sortedHooks = useMemo(() => {
    if (!outline) return [];
    return [...outline.hookTable].sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [outline]);

  const groupedAssets = useMemo(() => {
    if (!outline) {
      return [] as Array<{ type: AssetType; items: ProjectOutline['assetHints'] }>;
    }
    return ASSET_TYPE_ORDER.map((type) => ({
      type,
      items: outline.assetHints.filter((hint) => hint.type === type),
    })).filter((group) => group.items.length > 0);
  }, [outline]);

  const openQualityGate = () => {
    window.dispatchEvent(
      new CustomEvent('drama:open-quality-gate', { detail: { stage: 'outline' } }),
    );
  };

  const handleGenerate = async () => {
    if (!project || busy) return;
    const trimmed = sourceText.trim();
    if (!trimmed) {
      setError('请先输入一句话灵感，或粘贴小说 / 剧本原文，再生成大纲。');
      return;
    }
    const episodeCount = Math.min(120, Math.max(1, Math.round(targetEpisodes) || 1));
    setError('');
    setActionError('');
    setGenerating(true);
    try {
      const result = await generateOutline(project.id, {
        sourceText: trimmed,
        targetEpisodes: episodeCount,
        genre: genre.trim() || undefined,
        visualStyle: visualStyle.trim() || undefined,
      });
      setOutline(result.outline);
      setEngine(result.engine || '');
      setTargetEpisodes(result.outline.targetEpisodeCount);
      await refreshBundle();
      setLeftOpen(false);
      pushToast({
        tone: 'success',
        title: '大纲五件套已生成',
        message: `《${result.project.title}》已生成 ${result.outline.episodes.length} 集分集梗概${result.engine ? ` · ${result.engine}` : ''}`,
      });
    } catch (err) {
      setError(messageOf(err, '生成大纲失败，请稍后重试'));
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerateEpisode = async (episodeNumber: number, autoBreakdown: boolean) => {
    if (!project || busy) return;
    setActionError('');
    setEpisodeBusy({ episodeNumber, mode: autoBreakdown ? 'breakdown' : 'script' });
    try {
      const result = await generateEpisodeScript(project.id, {
        episodeNumber,
        autoBreakdown,
      });
      await refreshBundle();
      const refreshed = useStudioStore.getState().bundle;
      const matchedEpisode = refreshed?.episodes.find(
        (item) => item.episodeNumber === result.episodeNumber,
      );
      if (matchedEpisode) {
        setActiveEpisodeId(matchedEpisode.id);
      }
      setActiveStage('script');
      pushToast({
        tone: 'success',
        title: `第 ${result.episodeNumber} 集剧本已生成`,
        message: `${result.title || '未命名分集'} · ${result.scriptText.length} 字${result.engine ? ` · ${result.engine}` : ''}${autoBreakdown ? ' · 已自动拆解分镜' : ''}`,
      });
    } catch (err) {
      setActionError(messageOf(err, '生成分集剧本失败，请稍后重试'));
    } finally {
      setEpisodeBusy(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#111113]">
      <StageHeader
        step={1}
        title="故事大纲"
        subtitle={
          outline
            ? `项目设定 · 全剧共用 · 已生成 ${outline.episodes.length} 集 · 左栏可随时展开重新生成`
            : '项目设定 · 全剧共用 · 输入灵感 / 小说 / 题材风格 → 生成大纲五件套与分集梗概'
        }
        badge={
          <span
            className={cn(
              'rounded-full border px-2 py-0.5 font-mono text-[10px] tabular-nums',
              outline
                ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300'
                : 'border-[#D99B38]/25 bg-[#D99B38]/10 text-[#D99B38]',
            )}
          >
            {outline ? `${outline.episodes.length} 集` : '待生成'}
          </span>
        }
        secondaryActions={
          <button
            type="button"
            onClick={openQualityGate}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-white/[0.07] bg-[#1C1C1F] px-2.5 text-[11px] font-medium text-[#A1A1AA] transition hover:border-white/[0.12] hover:bg-[#242428] hover:text-[#EAEAE6]"
            title="打开 15 道质量门并定位到「大纲」阶段"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            质量门
          </button>
        }
        primaryAction={
          <button
            type="button"
            onClick={() => setLeftOpen((value) => !value)}
            disabled={busy}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-[7px] border px-2.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40',
              leftOpen
                ? 'border-white/[0.07] bg-[#1C1C1F] text-[#A1A1AA] hover:bg-[#242428] hover:text-[#EAEAE6]'
                : 'border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38] hover:bg-[#D99B38]/15',
            )}
            title={leftOpen ? '收起左侧输入栏' : outline ? '展开左侧原文 / 重生成面板' : '展开左侧输入栏'}
          >
            {leftOpen ? (
              <ChevronsLeft className="h-3.5 w-3.5" />
            ) : (
              <ChevronsRight className="h-3.5 w-3.5" />
            )}
            {leftOpen ? '收起输入栏' : outline ? '展开输入 / 重生成' : '展开输入栏'}
          </button>
        }
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: input & regeneration panel */}
        {leftOpen ? (
          <aside className="flex w-full shrink-0 flex-col border-r border-white/[0.07] bg-[#111113] md:w-[360px]">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#A1A1AA]">快速试写</span>
                  <span className="font-mono text-[10px] tabular-nums text-[#6E6E76]">
                    {sourceText.length} 字
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {INSPIRATION_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setSourceText(preset.text);
                        if (error) setError('');
                      }}
                      disabled={generating}
                      className="rounded-full border border-white/[0.07] bg-[#161618] px-2.5 py-1 text-[11px] text-[#A1A1AA] transition hover:border-[#D99B38]/40 hover:text-[#D99B38] disabled:opacity-40"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
                  <BookOpenText className="h-3.5 w-3.5 text-[#D99B38]" />
                  一句话灵感 / 小说原文 / 剧本片段
                </div>
                <textarea
                  value={sourceText}
                  onChange={(event) => {
                    setSourceText(event.target.value);
                    if (error) setError('');
                  }}
                  rows={10}
                  disabled={generating}
                  placeholder={
                    '例：被家族抛弃的私生女重回豪门宴会，当众撕开继母伪善面具；或直接粘贴整章小说原文…\n\nAI 会提炼核心冲突、人物动机、每集爽点钩子与结尾卡点。'
                  }
                  className="min-h-[220px] w-full resize-y rounded-lg border border-white/[0.07] bg-[#161618] px-3 py-2.5 font-serif text-[12px] leading-6 text-[#EAEAE6] placeholder:text-[#5E5E66] outline-none transition focus:border-[#D99B38]/45"
                />
              </div>

              <div className="space-y-2.5">
                <label className="block">
                  <span className="mb-1 block text-[10px] text-[#6E6E76]">目标集数（1–120）</span>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={targetEpisodes}
                    onChange={(event) =>
                      setTargetEpisodes(
                        Math.min(120, Math.max(1, Number(event.target.value) || 1)),
                      )
                    }
                    disabled={generating}
                    className={cn(inputClass, 'font-mono tabular-nums')}
                  />
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block">
                    <span className="mb-1 block text-[10px] text-[#6E6E76]">题材类型（可选）</span>
                    <input
                      type="text"
                      value={genre}
                      onChange={(event) => setGenre(event.target.value)}
                      disabled={generating}
                      placeholder={project?.genre || '逆袭 / 悬疑'}
                      className={inputClass}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] text-[#6E6E76]">视觉风格（可选）</span>
                    <input
                      type="text"
                      value={visualStyle}
                      onChange={(event) => setVisualStyle(event.target.value)}
                      disabled={generating}
                      placeholder={project?.visualStyle || '电影质感'}
                      className={inputClass}
                    />
                  </label>
                </div>
              </div>

              {outline ? (
                <div className="rounded-lg border border-[#D99B38]/20 bg-[#D99B38]/[0.05] px-3 py-2 text-[10px] leading-4 text-[#A1A1AA]">
                  项目已有大纲（{outline.episodes.length} 集）。重新生成会覆盖现有大纲，但不会删除已写好的场次与分镜。
                </div>
              ) : null}

              {error ? (
                <div className="flex items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-500/[0.08] px-3 py-2 text-[11px] leading-4 text-rose-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {error}
                </div>
              ) : null}
            </div>

            <div className="shrink-0 border-t border-white/[0.06] bg-[#111113] p-3">
              <div className="mb-2 flex items-center justify-between gap-2 text-[10px] text-[#6E6E76]">
                <span>
                  {outline?.updatedAt
                    ? `更新于 ${formatRelativeTime(outline.updatedAt)}`
                    : '尚未生成大纲'}
                </span>
                {engine ? (
                  <span className="truncate font-mono text-[10px] text-[#A1A1AA]">{engine}</span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={generating || !project}
                className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-[#D99B38] px-3 text-[12px] font-medium text-[#111113] transition hover:bg-[#E5AA4A] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {generating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : outline ? (
                  <RefreshCw className="h-3.5 w-3.5" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" />
                )}
                {generating
                  ? 'AI 正在构思大纲…'
                  : outline
                    ? '重新生成大纲五件套'
                    : '生成大纲五件套'}
              </button>
            </div>
          </aside>
        ) : null}

        {/* Right: five-part outline canvas */}
        <section
          className={cn(
            'min-w-0 flex-1 overflow-y-auto',
            leftOpen && 'hidden md:block',
          )}
        >
          {!outline ? (
            <div className="flex h-full min-h-[420px] flex-col items-center justify-center px-6 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/[0.08] bg-[#161618] text-[#D99B38]">
                <BookOpenText className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-[15px] font-medium text-[#EAEAE6]">还没有故事大纲</h2>
              <p className="mt-1.5 max-w-md text-[12px] leading-5 text-[#6E6E76]">
                先在左侧输入一句话灵感或粘贴小说原文，AI 会生成核心冲突、人物小传、黄金钩子表、分集梗概与叙事资产清单。
              </p>
              <button
                type="button"
                onClick={() => setLeftOpen(true)}
                className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[#D99B38]/30 bg-[#D99B38]/10 px-3 text-[11px] font-medium text-[#D99B38] transition hover:bg-[#D99B38]/15"
              >
                <Sparkles className="h-3.5 w-3.5" />
                展开输入栏开始生成
              </button>
            </div>
          ) : (
            <div className="mx-auto max-w-[1120px] space-y-4 px-4 py-4 sm:px-6">
              {actionError ? (
                <div className="flex items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-500/[0.08] px-3 py-2 text-[11px] leading-4 text-rose-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {actionError}
                </div>
              ) : null}

              {/* 1. Core conflict & adaptation */}
              <section className="rounded-xl border border-white/[0.07] bg-[#161618] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-[12px] font-medium text-[#EAEAE6]">
                    <Flame className="h-3.5 w-3.5 text-[#D99B38]" />
                    核心冲突与改编说明
                  </h3>
                  <span className="font-mono text-[10px] tabular-nums text-[#6E6E76]">
                    目标 {outline.targetEpisodeCount} 集 · 已出 {outline.episodes.length} 集
                  </span>
                </div>
                <div className="mt-3 rounded-lg border border-[#D99B38]/20 bg-[#D99B38]/[0.05] px-3.5 py-3">
                  <div className="text-[10px] font-medium tracking-wide text-[#D99B38]">
                    核心矛盾 CORE CONFLICT
                  </div>
                  <p className="mt-1 text-[13px] leading-6 font-medium text-[#EAEAE6]">
                    {outline.coreConflict || '（未提供核心矛盾）'}
                  </p>
                </div>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-white/[0.05] bg-[#111113] p-3">
                    <div className="text-[10px] font-medium tracking-wide text-[#6E6E76]">
                      原著 / 灵感提炼 SOURCE SUMMARY
                    </div>
                    <p className="mt-1 text-[11px] leading-5 text-[#A1A1AA] whitespace-pre-wrap">
                      {outline.sourceSummary || '—'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-white/[0.05] bg-[#111113] p-3">
                    <div className="text-[10px] font-medium tracking-wide text-[#6E6E76]">
                      短剧化改编说明 ADAPTATION NOTES
                    </div>
                    <p className="mt-1 text-[11px] leading-5 text-[#A1A1AA] whitespace-pre-wrap">
                      {outline.adaptationNotes || '—'}
                    </p>
                  </div>
                </div>
              </section>

              {/* 2. Characters */}
              <section className="rounded-xl border border-white/[0.07] bg-[#161618] p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-[12px] font-medium text-[#EAEAE6]">
                    <Users className="h-3.5 w-3.5 text-[#A1A1AA]" />
                    人物小传
                    <span className="rounded border border-white/[0.07] px-1.5 font-mono text-[10px] font-normal tabular-nums text-[#6E6E76]">
                      {outline.characters.length}
                    </span>
                  </h3>
                </div>
                {outline.characters.length === 0 ? (
                  <p className="mt-3 text-[11px] text-[#6E6E76]">暂无人物设定。</p>
                ) : (
                  <div className="mt-3 grid gap-2.5 md:grid-cols-2">
                    {outline.characters.map((character, index) => (
                      <div
                        key={`${character.name}-${index}`}
                        className="rounded-lg border border-white/[0.05] bg-[#111113] p-3"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[12px] font-medium text-[#EAEAE6]">
                            {character.name}
                          </span>
                          {character.role ? (
                            <span className="rounded-full border border-[#D99B38]/25 bg-[#D99B38]/10 px-2 py-0.5 text-[10px] text-[#D99B38]">
                              {character.role}
                            </span>
                          ) : null}
                        </div>
                        <dl className="mt-2 space-y-1.5 text-[11px] leading-5">
                          {character.motivation ? (
                            <div className="flex gap-2">
                              <dt className="w-7 shrink-0 text-[#6E6E76]">动机</dt>
                              <dd className="text-[#A1A1AA]">{character.motivation}</dd>
                            </div>
                          ) : null}
                          {character.arc ? (
                            <div className="flex gap-2">
                              <dt className="w-7 shrink-0 text-[#6E6E76]">弧光</dt>
                              <dd className="text-[#A1A1AA]">{character.arc}</dd>
                            </div>
                          ) : null}
                          {character.appearanceHint ? (
                            <div className="flex gap-2">
                              <dt className="w-7 shrink-0 text-[#6E6E76]">造型</dt>
                              <dd className="text-[#6E6E76]">{character.appearanceHint}</dd>
                            </div>
                          ) : null}
                          {character.voiceHint ? (
                            <div className="flex gap-2">
                              <dt className="w-7 shrink-0 text-[#6E6E76]">声线</dt>
                              <dd className="text-[#6E6E76]">{character.voiceHint}</dd>
                            </div>
                          ) : null}
                        </dl>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* 3. Hook table */}
              <section className="rounded-xl border border-white/[0.07] bg-[#161618] p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-[12px] font-medium text-[#EAEAE6]">
                    <Flame className="h-3.5 w-3.5 text-[#A1A1AA]" />
                    黄金钩子表
                    <span className="rounded border border-white/[0.07] px-1.5 font-mono text-[10px] font-normal tabular-nums text-[#6E6E76]">
                      {sortedHooks.length}
                    </span>
                  </h3>
                </div>
                {sortedHooks.length === 0 ? (
                  <p className="mt-3 text-[11px] text-[#6E6E76]">暂无爽点钩子设计。</p>
                ) : (
                  <div className="mt-3 space-y-1.5">
                    {sortedHooks.map((hook, index) => (
                      <div
                        key={`${hook.episodeNumber}-${index}`}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.05] bg-[#111113] px-3 py-2"
                      >
                        <span className="shrink-0 rounded border border-[#D99B38]/25 bg-[#D99B38]/10 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#D99B38]">
                          EP {String(hook.episodeNumber).padStart(2, '0')}
                        </span>
                        {hook.timestampHint ? (
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#6E6E76]">
                            {hook.timestampHint}
                          </span>
                        ) : null}
                        {hook.hookType ? (
                          <span className="shrink-0 rounded-full border border-white/[0.08] px-2 py-0.5 text-[10px] text-[#A1A1AA]">
                            {hook.hookType}
                          </span>
                        ) : null}
                        <span className="min-w-0 flex-1 text-[11px] leading-5 text-[#A1A1AA]">
                          {hook.summary}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* 4. Episode synopses */}
              <section className="rounded-xl border border-white/[0.07] bg-[#161618] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-[12px] font-medium text-[#EAEAE6]">
                    <Clapperboard className="h-3.5 w-3.5 text-[#A1A1AA]" />
                    分集梗概
                    <span className="rounded border border-white/[0.07] px-1.5 font-mono text-[10px] font-normal tabular-nums text-[#6E6E76]">
                      {sortedEpisodes.length}
                    </span>
                  </h3>
                  <span className="text-[10px] text-[#6E6E76]">
                    单集可直接生成剧本，或生成剧本并一键拆解分镜
                  </span>
                </div>
                {sortedEpisodes.length === 0 ? (
                  <p className="mt-3 text-[11px] text-[#6E6E76]">
                    大纲里还没有分集梗概，可在左侧重新生成。
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {sortedEpisodes.map((episode) => {
                      const busyHere = episodeBusy?.episodeNumber === episode.episodeNumber;
                      const scriptMode = busyHere && episodeBusy?.mode === 'script';
                      const breakdownMode = busyHere && episodeBusy?.mode === 'breakdown';
                      return (
                        <div
                          key={episode.episodeNumber}
                          className={cn(
                            'rounded-xl border bg-[#111113] p-3.5 transition',
                            busyHere
                              ? 'border-[#D99B38]/45'
                              : 'border-white/[0.06] hover:border-white/[0.11]',
                          )}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded border border-[#D99B38]/25 bg-[#D99B38]/10 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#D99B38]">
                                  EP {String(episode.episodeNumber).padStart(2, '0')}
                                </span>
                                <h4 className="text-[12px] font-medium text-[#EAEAE6]">
                                  {episode.title || `第 ${episode.episodeNumber} 集`}
                                </h4>
                              </div>
                              {episode.summary ? (
                                <p className="mt-1.5 text-[11px] leading-5 text-[#A1A1AA] whitespace-pre-wrap">
                                  {episode.summary}
                                </p>
                              ) : null}
                              {episode.cliffhanger ? (
                                <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-[#D99B38]/15 bg-[#D99B38]/[0.04] px-2.5 py-1.5">
                                  <Flame className="mt-0.5 h-3 w-3 shrink-0 text-[#D99B38]" />
                                  <div className="text-[10px] leading-4">
                                    <span className="font-medium text-[#D99B38]">结尾卡点：</span>
                                    <span className="text-[#A1A1AA]">{episode.cliffhanger}</span>
                                  </div>
                                </div>
                              ) : null}
                              {episode.keyCharacters.length > 0 ||
                              episode.keyLocations.length > 0 ? (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {episode.keyCharacters.map((name) => (
                                    <span
                                      key={`c-${name}`}
                                      className="rounded-full border border-white/[0.07] bg-white/[0.02] px-1.5 py-0.5 text-[10px] text-[#A1A1AA]"
                                    >
                                      {name}
                                    </span>
                                  ))}
                                  {episode.keyLocations.map((location) => (
                                    <span
                                      key={`l-${location}`}
                                      className="rounded-full border border-white/[0.07] bg-white/[0.02] px-1.5 py-0.5 text-[10px] text-[#6E6E76]"
                                    >
                                      {location}
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                            <div className="flex w-full shrink-0 flex-row flex-wrap gap-1.5 sm:w-auto sm:flex-col sm:items-stretch">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleGenerateEpisode(episode.episodeNumber, false)
                                }
                                disabled={busy}
                                className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-white/[0.08] bg-[#1C1C1F] px-2.5 text-[10px] font-medium text-[#EAEAE6] transition hover:border-white/[0.14] hover:bg-[#242428] disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
                                title={`根据第 ${episode.episodeNumber} 集梗概生成剧本`}
                              >
                                {scriptMode ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <FileText className="h-3 w-3" />
                                )}
                                {scriptMode ? '写剧本中…' : '生成本集剧本'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleGenerateEpisode(episode.episodeNumber, true)
                                }
                                disabled={busy}
                                className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-[#D99B38]/30 bg-[#D99B38]/10 px-2.5 text-[10px] font-medium text-[#D99B38] transition hover:border-[#D99B38]/45 hover:bg-[#D99B38]/15 disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
                                title={`根据第 ${episode.episodeNumber} 集梗概生成剧本并自动拆解分镜`}
                              >
                                {breakdownMode ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Wand2 className="h-3 w-3" />
                                )}
                                {breakdownMode ? '拆解分镜中…' : '生成并拆解分镜'}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* 5. Narrative asset hints */}
              <section className="rounded-xl border border-white/[0.07] bg-[#161618] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-[12px] font-medium text-[#EAEAE6]">
                    <Package className="h-3.5 w-3.5 text-[#A1A1AA]" />
                    叙事资产清单
                    <span className="rounded border border-white/[0.07] px-1.5 font-mono text-[10px] font-normal tabular-nums text-[#6E6E76]">
                      {outline.assetHints.length}
                    </span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveStage('assets')}
                    className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[#D99B38]/30 bg-[#D99B38]/10 px-2.5 text-[10px] font-medium text-[#D99B38] transition hover:border-[#D99B38]/45 hover:bg-[#D99B38]/15"
                    title="进入 2. 资产定妆，从叙事资产清单建立定妆资产"
                  >
                    去资产定妆
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
                {groupedAssets.length === 0 ? (
                  <p className="mt-3 text-[11px] text-[#6E6E76]">暂无资产提示。</p>
                ) : (
                  <div className="mt-3 grid gap-3 md:grid-cols-3">
                    {groupedAssets.map((group) => (
                      <div key={group.type} className="space-y-2">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center rounded-full border border-white/[0.08] bg-white/[0.02] px-2 py-0.5 text-[10px] text-[#A1A1AA]">
                            {assetTypeLabel(group.type)}
                          </span>
                          <span className="font-mono text-[10px] tabular-nums text-[#6E6E76]">
                            {group.items.length} 项
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {group.items.map((hint, index) => (
                            <div
                              key={`${hint.name}-${index}`}
                              className="rounded-lg border border-white/[0.05] bg-[#111113] px-2.5 py-2"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-medium text-[#EAEAE6]">
                                  {hint.name}
                                </span>
                                {hint.isNarrativeProp ? (
                                  <span className="rounded-full border border-[#D99B38]/25 bg-[#D99B38]/10 px-1.5 py-0.5 text-[9px] font-medium text-[#D99B38]">
                                    叙事关键道具
                                  </span>
                                ) : null}
                              </div>
                              {hint.note ? (
                                <p className="mt-0.5 text-[10px] leading-4 text-[#6E6E76]">
                                  {hint.note}
                                </p>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
