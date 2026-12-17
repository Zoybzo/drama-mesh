import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpenText,
  CheckCircle2,
  Clapperboard,
  FileText,
  Flame,
  Layers,
  Loader2,
  Package,
  RefreshCw,
  Sparkles,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type { AssetType, Episode, ProjectOutline } from '@drama-mesh/shared';
import { generateEpisodeScript, generateOutline } from '../lib/api-preprod';
import { assetTypeLabel, cn, formatRelativeTime, messageOf } from '../lib/ui';
import { useStudioStore } from '../store/useStudioStore';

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

function typeBadgeClass(type: AssetType): string {
  if (type === 'character') return 'border-amber-400/40 bg-amber-400/12 text-amber-200';
  if (type === 'scene') return 'border-cyan-400/40 bg-cyan-400/12 text-cyan-200';
  return 'border-violet-400/40 bg-violet-400/12 text-violet-200';
}

export interface OutlineWorkshopModalProps {
  open: boolean;
  onClose: () => void;
}

export default function OutlineWorkshopModal({ open, onClose }: OutlineWorkshopModalProps) {
  const bundle = useStudioStore((state) => state.bundle);
  const project = bundle?.project ?? null;
  const pushToast = useStudioStore((state) => state.pushToast);
  const refreshBundle = useStudioStore((state) => state.refreshBundle);
  const setActiveTab = useStudioStore((state) => state.setActiveTab);
  const setActiveEpisodeId = useStudioStore((state) => state.setActiveEpisodeId);
  const createEpisode = useStudioStore((state) => state.createEpisode);
  const updateEpisode = useStudioStore((state) => state.updateEpisode);

  const [tab, setTab] = useState<'input' | 'outline'>('input');
  const [outline, setOutline] = useState<ProjectOutline | null>(null);
  const [sourceText, setSourceText] = useState('');
  const [targetEpisodes, setTargetEpisodes] = useState(10);
  const [genre, setGenre] = useState('');
  const [visualStyle, setVisualStyle] = useState('');
  const [engine, setEngine] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [episodeBusy, setEpisodeBusy] = useState<{
    episodeNumber: number;
    mode: 'script' | 'breakdown';
  } | null>(null);

  const busy = generating || episodeBusy !== null;

  // Sync from saved project outline whenever the modal opens (or project changes).
  useEffect(() => {
    if (!open || !project) return;
    const existing = project.outline ?? null;
    setOutline(existing);
    setTargetEpisodes(existing?.targetEpisodeCount ?? 10);
    setGenre(project.genre ?? '');
    setVisualStyle(project.visualStyle ?? '');
    setTab(existing ? 'outline' : 'input');
    setError('');
    setActionError('');
    setEpisodeBusy(null);
    setGenerating(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id, project?.outline?.updatedAt]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  const sortedEpisodes = useMemo(() => {
    if (!outline) return [];
    return [...outline.episodes].sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [outline]);

  const sortedHooks = useMemo(() => {
    if (!outline) return [];
    return [...outline.hookTable].sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [outline]);

  const groupedAssets = useMemo(() => {
    if (!outline) return [] as Array<{ type: AssetType; items: ProjectOutline['assetHints'] }>;
    return ASSET_TYPE_ORDER.map((type) => ({
      type,
      items: outline.assetHints.filter((hint) => hint.type === type),
    })).filter((group) => group.items.length > 0);
  }, [outline]);

  if (!open) return null;

  const handleGenerate = async () => {
    if (!project) return;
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
      setTab('outline');
      await refreshBundle();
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

  const handleGenerateEpisode = async (
    episodeNumber: number,
    autoBreakdown: boolean,
  ) => {
    if (!project || episodeBusy) return;
    setActionError('');
    setEpisodeBusy({ episodeNumber, mode: autoBreakdown ? 'breakdown' : 'script' });
    try {
      const result = await generateEpisodeScript(project.id, {
        episodeNumber,
        autoBreakdown,
      });
      await refreshBundle();
      const refreshed = useStudioStore.getState().bundle;
      let matchedEpisode: Episode | null =
        refreshed?.episodes.find(
          (item) => item.episodeNumber === result.episodeNumber,
        ) ?? null;
      if (!autoBreakdown) {
        const scriptTextOf = (episode: Episode | null): string => {
          const value = (episode as (Episode & { scriptText?: unknown }) | null)?.scriptText;
          return typeof value === 'string' ? value.trim() : '';
        };
        if (!matchedEpisode) {
          const created = await createEpisode({
            title: result.title || `第 ${result.episodeNumber} 集`,
            episodeNumber: result.episodeNumber,
            synopsis: '',
            scriptText: result.scriptText,
          } as Parameters<typeof createEpisode>[0] & { scriptText: string });
          if (created) {
            const updated = await updateEpisode(
              created.id,
              {
                title: created.title || result.title || `第 ${result.episodeNumber} 集`,
                scriptText: result.scriptText,
              } as Parameters<typeof updateEpisode>[1] & { scriptText: string },
              { silent: true },
            );
            matchedEpisode = updated ?? created;
          }
        } else if (!scriptTextOf(matchedEpisode)) {
          const updated = await updateEpisode(
            matchedEpisode.id,
            {
              title: matchedEpisode.title || result.title || `第 ${result.episodeNumber} 集`,
              scriptText: result.scriptText,
            } as Parameters<typeof updateEpisode>[1] & { scriptText: string },
            { silent: true },
          );
          if (updated) matchedEpisode = updated;
        }
      }
      if (!matchedEpisode) {
        setActionError('剧本已生成，但未能写入对应分集，请检查网络后重试');
        return;
      }
      setActiveEpisodeId(matchedEpisode.id);
      setActiveTab('script');
      pushToast({
        tone: 'success',
        title: `第 ${result.episodeNumber} 集剧本已生成`,
        message: `${result.title || '未命名分集'} · ${result.scriptText.length} 字${result.engine ? ` · ${result.engine}` : ''}${autoBreakdown ? ' · 已自动拆解分镜' : ''}`,
      });
      onClose();
    } catch (err) {
      setActionError(messageOf(err, '生成分集剧本失败，请稍后重试'));
    } finally {
      setEpisodeBusy(null);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="modal-card max-w-5xl"
        role="dialog"
        aria-modal="true"
        aria-label="小说/脑洞写大纲工坊"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-studio-border/80 px-6 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/10 text-amber-300">
              <BookOpenText className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-white">
                  小说 / 脑洞 → 短剧大纲五件套
                </h2>
                {outline ? (
                  <span className="chip !py-0.5 !text-[10px]">
                    <Layers className="h-3 w-3 text-amber-300" />
                    {outline.episodes.length} 集大纲
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-slate-400">
                输入一句话脑洞或长篇小说原文，一键拆出「改编说明 + 核心矛盾 + 人物小传 + 爽点表 + 分集梗概 + 资产提示」，再逐集生成剧本与分镜。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-2 text-slate-400 hover:text-white disabled:opacity-40"
            aria-label="关闭大纲工坊"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-studio-border/70 bg-black/20 px-6 py-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab('input')}
              disabled={busy}
              className={cn(
                'btn btn-xs',
                tab === 'input' ? 'btn-primary' : 'btn-ghost',
              )}
            >
              <Sparkles className="h-3 w-3" />
              输入脑洞 / 粘贴小说
            </button>
            <button
              type="button"
              onClick={() => setTab('outline')}
              disabled={busy || !outline}
              className={cn(
                'btn btn-xs',
                tab === 'outline' ? 'btn-primary' : 'btn-ghost',
                !outline && 'opacity-40',
              )}
              title={outline ? '查看大纲五件套' : '还没有大纲，请先生成'}
            >
              <FileText className="h-3 w-3" />
              大纲五件套视图
              {outline ? (
                <span className="timecode rounded bg-black/30 px-1 text-[10px] font-normal">
                  {outline.episodes.length}
                </span>
              ) : null}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
            {outline?.updatedAt ? (
              <span>更新于 {formatRelativeTime(outline.updatedAt)}</span>
            ) : null}
            {engine ? (
              <span className="rounded border border-cyan-400/25 bg-cyan-400/10 px-1.5 py-0.5 text-cyan-200">
                {engine}
              </span>
            ) : null}
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {tab === 'input' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-400">快速试写：</span>
                {INSPIRATION_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setSourceText(preset.text);
                      if (error) setError('');
                    }}
                    disabled={generating}
                    className="rounded-full border border-studio-border bg-studio-panel/60 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-amber-400/45 hover:text-amber-200 disabled:opacity-40"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="studio-label !mb-0 flex items-center gap-1.5">
                    <BookOpenText className="h-3.5 w-3.5 text-amber-300" />
                    一句话灵感 / 小说原文 / 剧本片段
                  </span>
                  <span className="timecode text-[10px] text-slate-600">
                    {sourceText.length} 字
                  </span>
                </div>
                <textarea
                  value={sourceText}
                  onChange={(event) => {
                    setSourceText(event.target.value);
                    if (error) setError('');
                  }}
                  rows={11}
                  disabled={generating}
                  placeholder={'例：被家族抛弃的私生女重回豪门宴会，当众撕开继母伪善面具；或直接粘贴整章小说原文…\n\nAI 会提炼核心冲突、人物动机、每集爽点钩子与结尾卡点。'}
                  className="studio-input min-h-[220px] resize-y font-serif text-[13px] leading-7"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="studio-label !text-[10px]">目标集数（1–120）</span>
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
                    className="studio-input timecode text-xs"
                  />
                </label>
                <label className="block">
                  <span className="studio-label !text-[10px]">题材类型（可选）</span>
                  <input
                    type="text"
                    value={genre}
                    onChange={(event) => setGenre(event.target.value)}
                    disabled={generating}
                    placeholder={project?.genre || '逆袭 / 悬疑 / 甜宠'}
                    className="studio-input text-xs"
                  />
                </label>
                <label className="block">
                  <span className="studio-label !text-[10px]">视觉风格（可选）</span>
                  <input
                    type="text"
                    value={visualStyle}
                    onChange={(event) => setVisualStyle(event.target.value)}
                    disabled={generating}
                    placeholder={project?.visualStyle || '电影质感 / 赛博霓虹'}
                    className="studio-input text-xs"
                  />
                </label>
              </div>

              {error ? (
                <div className="flex items-center gap-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {error}
                </div>
              ) : null}

              {outline ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-cyan-400/25 bg-cyan-400/[0.05] px-3 py-2 text-[11px] text-cyan-100/90">
                  <span>
                    项目已有大纲（{outline.episodes.length} 集）。重新生成会覆盖现有大纲，但不会删除已写好的场次与分镜。
                  </span>
                  <button
                    type="button"
                    onClick={() => setTab('outline')}
                    disabled={generating}
                    className="btn btn-secondary btn-xs shrink-0"
                  >
                    先看现有大纲
                  </button>
                </div>
              ) : null}
            </div>
          ) : outline ? (
            <div className="space-y-5">
              {actionError ? (
                <div className="flex items-center gap-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {actionError}
                </div>
              ) : null}

              {/* 1. Core conflict & adaptation */}
              <section className="panel-inset space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="section-heading">
                    <Flame className="h-3.5 w-3.5 text-amber-300" />
                    核心冲突与改编说明
                  </h3>
                  <span className="chip !py-0.5 !text-[10px]">
                    目标 {outline.targetEpisodeCount} 集 · 已出 {outline.episodes.length} 集
                  </span>
                </div>
                <div className="rounded-xl border border-amber-400/30 bg-amber-400/[0.07] px-3 py-2.5">
                  <div className="text-[10px] font-semibold tracking-wide text-amber-300/90">
                    核心矛盾 CORE CONFLICT
                  </div>
                  <p className="mt-1 text-[13px] leading-6 font-medium text-amber-50">
                    {outline.coreConflict || '（未提供核心矛盾）'}
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-studio-border-soft bg-black/20 p-3">
                    <div className="text-[10px] font-semibold tracking-wide text-slate-500">
                      原著 / 灵感提炼 SOURCE SUMMARY
                    </div>
                    <p className="mt-1 text-xs leading-5 text-slate-300 whitespace-pre-wrap">
                      {outline.sourceSummary || '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-studio-border-soft bg-black/20 p-3">
                    <div className="text-[10px] font-semibold tracking-wide text-slate-500">
                      短剧化改编说明 ADAPTATION NOTES
                    </div>
                    <p className="mt-1 text-xs leading-5 text-slate-300 whitespace-pre-wrap">
                      {outline.adaptationNotes || '—'}
                    </p>
                  </div>
                </div>
              </section>

              {/* 2. Characters */}
              <section className="panel-inset space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="section-heading">
                    <Users className="h-3.5 w-3.5 text-cyan-300" />
                    人物小传
                    <span className="timecode rounded bg-black/30 px-1.5 text-[10px] font-normal text-slate-400">
                      {outline.characters.length}
                    </span>
                  </h3>
                </div>
                {outline.characters.length === 0 ? (
                  <p className="text-[11px] text-slate-500">暂无人物设定。</p>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {outline.characters.map((character, index) => (
                      <div
                        key={`${character.name}-${index}`}
                        className="rounded-xl border border-studio-border-soft bg-black/20 p-3"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-bold text-white">
                            {character.name}
                          </span>
                          {character.role ? (
                            <span className="rounded-full border border-cyan-400/35 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                              {character.role}
                            </span>
                          ) : null}
                        </div>
                        <dl className="mt-2 space-y-1.5 text-[11px] leading-5">
                          {character.motivation ? (
                            <div className="flex gap-1.5">
                              <dt className="shrink-0 font-semibold text-amber-300/90">动机</dt>
                              <dd className="text-slate-300">{character.motivation}</dd>
                            </div>
                          ) : null}
                          {character.arc ? (
                            <div className="flex gap-1.5">
                              <dt className="shrink-0 font-semibold text-emerald-300/90">弧光</dt>
                              <dd className="text-slate-300">{character.arc}</dd>
                            </div>
                          ) : null}
                          {character.appearanceHint ? (
                            <div className="flex gap-1.5">
                              <dt className="shrink-0 font-semibold text-slate-500">造型</dt>
                              <dd className="text-slate-400">{character.appearanceHint}</dd>
                            </div>
                          ) : null}
                          {character.voiceHint ? (
                            <div className="flex gap-1.5">
                              <dt className="shrink-0 font-semibold text-slate-500">声线</dt>
                              <dd className="text-slate-400">{character.voiceHint}</dd>
                            </div>
                          ) : null}
                        </dl>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* 3. Hook table */}
              <section className="panel-inset space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="section-heading">
                    <Flame className="h-3.5 w-3.5 text-rose-300" />
                    爽点 / 钩子表
                    <span className="timecode rounded bg-black/30 px-1.5 text-[10px] font-normal text-slate-400">
                      {sortedHooks.length}
                    </span>
                  </h3>
                </div>
                {sortedHooks.length === 0 ? (
                  <p className="text-[11px] text-slate-500">暂无爽点钩子设计。</p>
                ) : (
                  <div className="space-y-1.5">
                    {sortedHooks.map((hook, index) => (
                      <div
                        key={`${hook.episodeNumber}-${index}`}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-studio-border-soft bg-black/20 px-3 py-2"
                      >
                        <span className="timecode shrink-0 rounded border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                          EP {String(hook.episodeNumber).padStart(2, '0')}
                        </span>
                        {hook.timestampHint ? (
                          <span className="timecode shrink-0 text-[10px] text-cyan-300/90">
                            {hook.timestampHint}
                          </span>
                        ) : null}
                        {hook.hookType ? (
                          <span className="shrink-0 rounded-full border border-rose-400/35 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                            {hook.hookType}
                          </span>
                        ) : null}
                        <span className="min-w-0 flex-1 text-[11px] leading-5 text-slate-300">
                          {hook.summary}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* 4. Episode synopses */}
              <section className="panel-inset space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="section-heading">
                    <Clapperboard className="h-3.5 w-3.5 text-amber-300" />
                    分集梗概
                    <span className="timecode rounded bg-black/30 px-1.5 text-[10px] font-normal text-slate-400">
                      {sortedEpisodes.length}
                    </span>
                  </h3>
                  <span className="text-[10px] text-slate-500">
                    点击单集可直接生成剧本，或生成剧本并一键拆解分镜
                  </span>
                </div>
                {sortedEpisodes.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    大纲里还没有分集梗概，可返回重新生成。
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {sortedEpisodes.map((episode) => {
                      const busyHere = episodeBusy?.episodeNumber === episode.episodeNumber;
                      const scriptMode = busyHere && episodeBusy?.mode === 'script';
                      const breakdownMode = busyHere && episodeBusy?.mode === 'breakdown';
                      return (
                        <div
                          key={episode.episodeNumber}
                          className={cn(
                            'rounded-xl border bg-black/20 p-3 transition',
                            busyHere
                              ? 'border-amber-400/55'
                              : 'border-studio-border-soft hover:border-studio-border',
                          )}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="timecode rounded border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                                  EP {String(episode.episodeNumber).padStart(2, '0')}
                                </span>
                                <h4 className="text-[13px] font-bold text-white">
                                  {episode.title || `第 ${episode.episodeNumber} 集`}
                                </h4>
                              </div>
                              {episode.summary ? (
                                <p className="mt-1.5 text-xs leading-5 text-slate-300 whitespace-pre-wrap">
                                  {episode.summary}
                                </p>
                              ) : null}
                              {episode.cliffhanger ? (
                                <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-rose-400/25 bg-rose-500/[0.07] px-2.5 py-1.5">
                                  <Flame className="mt-0.5 h-3 w-3 shrink-0 text-rose-300" />
                                  <div>
                                    <span className="text-[10px] font-semibold text-rose-300">
                                      结尾卡点：
                                    </span>
                                    <span className="text-[11px] leading-5 text-rose-100/90">
                                      {episode.cliffhanger}
                                    </span>
                                  </div>
                                </div>
                              ) : null}
                              {(episode.keyCharacters.length > 0 ||
                                episode.keyLocations.length > 0) && (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {episode.keyCharacters.map((name) => (
                                    <span
                                      key={`c-${name}`}
                                      className="rounded-full border border-amber-400/25 bg-amber-400/[0.06] px-1.5 py-0.5 text-[10px] text-amber-100/90"
                                    >
                                      {name}
                                    </span>
                                  ))}
                                  {episode.keyLocations.map((location) => (
                                    <span
                                      key={`l-${location}`}
                                      className="rounded-full border border-cyan-400/25 bg-cyan-400/[0.06] px-1.5 py-0.5 text-[10px] text-cyan-100/90"
                                    >
                                      📍 {location}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                            <div className="flex shrink-0 flex-col items-stretch gap-1.5 sm:items-end">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleGenerateEpisode(episode.episodeNumber, false)
                                }
                                disabled={busy}
                                className="btn btn-secondary btn-xs !border-amber-400/40 !text-amber-100"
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
                                className="btn btn-primary btn-xs"
                                title={`根据第 ${episode.episodeNumber} 集梗概生成剧本并自动拆解分镜`}
                              >
                                {breakdownMode ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Wand2 className="h-3 w-3" />
                                )}
                                {breakdownMode ? '拆解分镜中…' : '生成剧本并一键拆解分镜'}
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
              <section className="panel-inset space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="section-heading">
                    <Package className="h-3.5 w-3.5 text-violet-300" />
                    叙事资产清单
                    <span className="timecode rounded bg-black/30 px-1.5 text-[10px] font-normal text-slate-400">
                      {outline.assetHints.length}
                    </span>
                  </h3>
                </div>
                {groupedAssets.length === 0 ? (
                  <p className="text-[11px] text-slate-500">暂无资产提示。</p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-3">
                    {groupedAssets.map((group) => (
                      <div key={group.type} className="space-y-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold',
                              typeBadgeClass(group.type),
                            )}
                          >
                            {assetTypeLabel(group.type)}
                          </span>
                          <span className="text-[10px] text-slate-600">
                            {group.items.length} 项
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {group.items.map((hint, index) => (
                            <div
                              key={`${hint.name}-${index}`}
                              className="rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-semibold text-slate-200">
                                  {hint.name}
                                </span>
                                {hint.isNarrativeProp ? (
                                  <span className="rounded-full border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                                    叙事关键道具
                                  </span>
                                ) : null}
                              </div>
                              {hint.note ? (
                                <p className="mt-0.5 text-[10px] leading-4 text-slate-500">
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
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
                <BookOpenText className="h-7 w-7" />
              </div>
              <h3 className="text-base font-bold text-white">还没有生成大纲五件套</h3>
              <p className="max-w-md text-xs leading-5 text-slate-400">
                先在「输入脑洞 / 粘贴小说」页签输入灵感或原文，AI 会产出完整的短剧大纲与分集梗概。
              </p>
              <button
                type="button"
                onClick={() => setTab('input')}
                className="btn btn-primary btn-sm"
              >
                <Sparkles className="h-3.5 w-3.5" />
                去输入灵感
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-studio-border/80 bg-black/25 px-6 py-3.5">
          <div className="flex items-center gap-2 text-[10px] text-slate-600">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400/70" />
            {project ? `项目：《${project.title}》` : '尚未打开项目'}
          </div>
          <div className="ml-auto flex items-center gap-2">
            {tab === 'outline' ? (
              <button
                type="button"
                onClick={() => setTab('input')}
                disabled={busy}
                className="btn btn-secondary btn-sm"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新生成大纲
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                disabled={generating}
                className="btn btn-secondary btn-sm"
              >
                取消
              </button>
            )}
            {tab === 'input' ? (
              <button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={generating || !project}
                className="btn btn-primary btn-sm"
              >
                {generating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" />
                )}
                {generating ? 'AI 正在构思大纲…' : '一键生成大纲五件套'}
                {!generating ? <ArrowRight className="h-3.5 w-3.5" /> : null}
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="btn btn-secondary btn-sm"
              >
                关闭
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
