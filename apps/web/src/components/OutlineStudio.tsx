import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookOpenText,
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  FileText,
  Flame,
  ListTree,
  Loader2,
  MessageSquareText,
  Package,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Undo2,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import {
  ASPECT_RATIOS,
  VISUAL_STYLES,
  type ActionCardSubmission,
  type AspectRatio,
  type AssetType,
  type OutlineChatMessage,
  type ProjectOutline,
} from '@drama-mesh/shared';
import {
  generateEpisodeScript,
  generateOutline,
  getOutlineChat,
  sendOutlineChatMessage,
  undoOutlineChat,
} from '../lib/api-preprod';
import { assetTypeLabel, cn, formatRelativeTime, messageOf } from '../lib/ui';
import { useStudioStore } from '../store/useStudioStore';
import { ActionCardView } from './ActionCard';
import { PanelResizeHandle, useResizableRightPaneWidth } from './PanelResizeHandle';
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

const editFieldClass =
  'w-full rounded-lg border border-white/[0.07] bg-[#161618] px-2.5 py-2 text-[11px] leading-5 text-[#EAEAE6] placeholder:text-[#5E5E66] outline-none transition focus:border-[#D99B38]/45 disabled:cursor-not-allowed disabled:opacity-55';

const editButtonClass =
  'inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] border border-white/[0.07] bg-[#1C1C1F] px-2 text-[10px] font-medium text-[#A1A1AA] transition hover:border-[#D99B38]/35 hover:text-[#D99B38] disabled:cursor-not-allowed disabled:opacity-40';

const cancelButtonClass =
  'inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] border border-white/[0.07] bg-[#1C1C1F] px-2 text-[10px] font-medium text-[#A1A1AA] transition hover:border-white/[0.14] hover:bg-[#242428] hover:text-[#EAEAE6] disabled:cursor-not-allowed disabled:opacity-40';

const saveButtonClass =
  'inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] bg-[#D99B38] px-2.5 text-[10px] font-semibold text-[#111113] transition hover:bg-[#E5AA4A] disabled:cursor-not-allowed disabled:opacity-40';

const inlineErrorClass =
  'flex items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-500/[0.08] px-3 py-2 text-[11px] leading-4 text-rose-200';

interface CoreDraft {
  coreConflict: string;
  sourceSummary: string;
  adaptationNotes: string;
}

interface CharacterDraft {
  role: string;
  motivation: string;
  arc: string;
  appearanceHint: string;
  voiceHint: string;
}

interface EpisodeDraft {
  title: string;
  summary: string;
  cliffhanger: string;
}

type CopilotTab = 'chat' | 'generate';

const EMPTY_CORE_DRAFT: CoreDraft = {
  coreConflict: '',
  sourceSummary: '',
  adaptationNotes: '',
};

const EMPTY_CHARACTER_DRAFT: CharacterDraft = {
  role: '',
  motivation: '',
  arc: '',
  appearanceHint: '',
  voiceHint: '',
};

const EMPTY_EPISODE_DRAFT: EpisodeDraft = {
  title: '',
  summary: '',
  cliffhanger: '',
};

/**
 * First-class full-screen outline workspace (Jimeng-style three-column desk).
 * Left: outline directory tree (216px desktop / drawer on small screens).
 * Middle: five-part outline canvas with direct block-level editing.
 * Right: persistent AI copilot chat (396px, full width on narrow screens).
 */
export default function OutlineStudio() {
  const project = useStudioStore((state) => state.bundle?.project ?? null);
  const pushToast = useStudioStore((state) => state.pushToast);
  const refreshBundle = useStudioStore((state) => state.refreshBundle);
  const setActiveEpisodeId = useStudioStore((state) => state.setActiveEpisodeId);
  const setActiveStage = useStudioStore((state) => state.setActiveStage);

  const [outline, setOutline] = useState<ProjectOutline | null>(project?.outline ?? null);
  const [copilotOpen, setCopilotOpen] = useState(true);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [episodesExpanded, setEpisodesExpanded] = useState(true);
  const [sourceText, setSourceText] = useState('');
  const [targetEpisodes, setTargetEpisodes] = useState(project?.outline?.targetEpisodeCount ?? 10);
  const [genre, setGenre] = useState(project?.genre ?? '');
  const [visualStyle, setVisualStyle] = useState(project?.visualStyle ?? '');
  const [visualPanelOpen, setVisualPanelOpen] = useState(false);
  const [visualStyleDraft, setVisualStyleDraft] = useState(project?.visualStyle ?? '');
  const [aspectRatioDraft, setAspectRatioDraft] = useState<AspectRatio>(
    project?.aspectRatio ?? ASPECT_RATIOS[0]!.value,
  );
  const [genreDraft, setGenreDraft] = useState(project?.genre ?? '');
  const [visualSettingsSaving, setVisualSettingsSaving] = useState(false);
  const [visualSettingsError, setVisualSettingsError] = useState('');
  const [engine, setEngine] = useState('');
  const [generating, setGenerating] = useState(false);
  const [fallbackWarning, setFallbackWarning] = useState('');
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [episodeBusy, setEpisodeBusy] = useState<{
    episodeNumber: number;
    mode: 'script' | 'breakdown';
  } | null>(null);

  // Direct block-level editing state.
  const [editingCore, setEditingCore] = useState(false);
  const [coreDraft, setCoreDraft] = useState<CoreDraft>(EMPTY_CORE_DRAFT);
  const [coreSaving, setCoreSaving] = useState(false);
  const [coreError, setCoreError] = useState('');
  const [editingCharacter, setEditingCharacter] = useState<number | null>(null);
  const [characterDraft, setCharacterDraft] = useState<CharacterDraft>(EMPTY_CHARACTER_DRAFT);
  const [characterSaving, setCharacterSaving] = useState(false);
  const [characterError, setCharacterError] = useState('');
  const [editingEpisode, setEditingEpisode] = useState<number | null>(null);
  const [episodeDraft, setEpisodeDraft] = useState<EpisodeDraft>(EMPTY_EPISODE_DRAFT);
  const [episodeSaving, setEpisodeSaving] = useState(false);
  const [episodeError, setEpisodeError] = useState('');

  // Persistent outline chat (brainstorm hand-off + incremental outline edits).
  const [copilotTab, setCopilotTab] = useState<CopilotTab>(() =>
    project?.outline ? 'chat' : 'generate',
  );
  const [chatMessages, setChatMessages] = useState<OutlineChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatUndoBusy, setChatUndoBusy] = useState(false);
  const [chatCanUndo, setChatCanUndo] = useState(false);
  const [latestUndoMessageId, setLatestUndoMessageId] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const sourceInputRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingSourceFocusRef = useRef(false);
  const chatRequestSeqRef = useRef(0);
  const tabTouchedRef = useRef(false);
  const optimisticSeqRef = useRef(0);

  const {
    width: copilotWidth,
    isDragging: copilotDragging,
    startResize: startCopilotResize,
    resetWidth: resetCopilotWidth,
    stepWidth: stepCopilotWidth,
  } = useResizableRightPaneWidth({
    storageKey: 'dramamesh.copilot_width.outline',
    defaultWidth: 396,
  });

  const projectId = project?.id ?? null;
  const projectIdRef = useRef<string | null>(projectId);
  projectIdRef.current = projectId;

  const latestAssistantId = useMemo(() => {
    for (let index = chatMessages.length - 1; index >= 0; index -= 1) {
      if (chatMessages[index].role === 'assistant') return chatMessages[index].id;
    }
    return null;
  }, [chatMessages]);

  const hasPendingActionCard = useMemo(
    () => chatMessages.some((message) => Boolean(message.actionCard) && !message.actionCardSubmission),
    [chatMessages],
  );

  // Keep the canvas in sync with the saved project outline (including collaborator updates).
  useEffect(() => {
    if (!project) return;
    const existing = project.outline ?? null;
    setOutline(existing);
    setTargetEpisodes(existing?.targetEpisodeCount ?? 10);
    setGenre(project.genre ?? '');
    setVisualStyle(project.visualStyle ?? '');
  }, [project]);

  const loadOutlineChat = useCallback(async (targetProjectId: string) => {
    const seq = ++chatRequestSeqRef.current;
    setChatLoading(true);
    setChatError('');
    try {
      const result = await getOutlineChat(targetProjectId);
      if (chatRequestSeqRef.current !== seq) return;
      setChatMessages(result.messages);
      setChatCanUndo(result.canUndo);
      setLatestUndoMessageId(result.latestUndoMessageId);
      if (!tabTouchedRef.current) {
        const hasOutline = Boolean(useStudioStore.getState().bundle?.project?.outline);
        setCopilotTab(hasOutline || result.messages.length > 0 ? 'chat' : 'generate');
      }
    } catch (err) {
      if (chatRequestSeqRef.current !== seq) return;
      setChatMessages([]);
      setChatCanUndo(false);
      setLatestUndoMessageId(null);
      setChatError(messageOf(err, '加载对话记录失败，请稍后重试'));
    } finally {
      if (chatRequestSeqRef.current === seq) setChatLoading(false);
    }
  }, []);

  // Reset transient editing + chat state when switching projects, then load that
  // project's persisted chat (request sequence guards against fast switch races).
  useEffect(() => {
    chatRequestSeqRef.current += 1;
    tabTouchedRef.current = false;
    setSourceText('');
    setEngine('');
    setDirectoryOpen(false);
    setEpisodesExpanded(true);
    setCopilotOpen(true);
    setFallbackWarning('');
    setError('');
    setActionError('');
    setEpisodeBusy(null);
    setGenerating(false);
    setVisualPanelOpen(false);
    setVisualStyleDraft(project?.visualStyle ?? '');
    setAspectRatioDraft(project?.aspectRatio ?? ASPECT_RATIOS[0]!.value);
    setGenreDraft(project?.genre ?? '');
    setVisualSettingsSaving(false);
    setVisualSettingsError('');
    setEditingCore(false);
    setCoreDraft(EMPTY_CORE_DRAFT);
    setCoreSaving(false);
    setCoreError('');
    setEditingCharacter(null);
    setCharacterDraft(EMPTY_CHARACTER_DRAFT);
    setCharacterSaving(false);
    setCharacterError('');
    setEditingEpisode(null);
    setEpisodeDraft(EMPTY_EPISODE_DRAFT);
    setEpisodeSaving(false);
    setEpisodeError('');
    setChatMessages([]);
    setChatError('');
    setChatInput('');
    setChatSending(false);
    setChatUndoBusy(false);
    setChatCanUndo(false);
    setLatestUndoMessageId(null);
    setCopilotTab(project?.outline ? 'chat' : 'generate');
    if (!projectId) {
      setChatLoading(false);
      return;
    }
    void loadOutlineChat(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, loadOutlineChat]);

  // Modal dispatches this after seeding brainstorm history into a fresh project.
  useEffect(() => {
    const handleChatUpdated = (event: Event) => {
      if (!projectId) return;
      const detail = (event as CustomEvent<{ projectId?: string }>).detail;
      if (detail?.projectId && detail.projectId !== projectId) return;
      void loadOutlineChat(projectId);
    };
    window.addEventListener('drama:outline-chat-updated', handleChatUpdated);
    return () => window.removeEventListener('drama:outline-chat-updated', handleChatUpdated);
  }, [projectId, loadOutlineChat]);

  useEffect(() => {
    if (copilotTab !== 'chat' || !copilotOpen) return;
    chatEndRef.current?.scrollIntoView({ block: 'end' });
  }, [chatMessages, chatLoading, chatSending, copilotTab, copilotOpen]);

  // Focus the inspiration textarea once the generate panel is rendered and visible.
  useEffect(() => {
    if (!pendingSourceFocusRef.current || !copilotOpen || copilotTab !== 'generate') return;
    pendingSourceFocusRef.current = false;
    const frame = window.requestAnimationFrame(() => {
      sourceInputRef.current?.focus();
      sourceInputRef.current?.scrollIntoView({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [copilotOpen, copilotTab]);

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

  const scrollToSection = (elementId: string) => {
    setDirectoryOpen(false);
    // On narrow screens the AI copilot replaces the canvas; close it so the
    // selected section is actually visible before scrolling it into view.
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 767px)').matches
    ) {
      setCopilotOpen(false);
    }
    const scroll = () => {
      document.getElementById(elementId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => window.requestAnimationFrame(scroll));
    } else {
      scroll();
    }
  };

  const openQualityGate = () => {
    window.dispatchEvent(
      new CustomEvent('drama:open-quality-gate', { detail: { stage: 'outline' } }),
    );
  };

  const persistOutline = async (nextOutline: ProjectOutline): Promise<ProjectOutline | null> => {
    if (!project) return null;
    const targetProjectId = project.id;
    const updated = await useStudioStore
      .getState()
      .updateProject(targetProjectId, { outline: nextOutline });
    if (!updated || projectIdRef.current !== targetProjectId) return null;
    const saved = updated.outline ?? nextOutline;
    setOutline(saved);
    await refreshBundle();
    return saved;
  };

  const startEditCore = () => {
    if (!outline) return;
    setCoreDraft({
      coreConflict: outline.coreConflict ?? '',
      sourceSummary: outline.sourceSummary ?? '',
      adaptationNotes: outline.adaptationNotes ?? '',
    });
    setCoreError('');
    setEditingCore(true);
  };

  const cancelEditCore = () => {
    if (coreSaving) return;
    setEditingCore(false);
    setCoreError('');
    setCoreDraft(EMPTY_CORE_DRAFT);
  };

  const handleSaveCore = async () => {
    if (!project || !outline || coreSaving) return;
    setCoreSaving(true);
    setCoreError('');
    try {
      const nextOutline: ProjectOutline = {
        ...outline,
        coreConflict: coreDraft.coreConflict.trim(),
        sourceSummary: coreDraft.sourceSummary.trim(),
        adaptationNotes: coreDraft.adaptationNotes.trim(),
        updatedAt: new Date().toISOString(),
      };
      const saved = await persistOutline(nextOutline);
      if (!saved) {
        setCoreError('保存失败，修改仍保留在编辑态，请稍后重试。');
        return;
      }
      setEditingCore(false);
      pushToast({
        tone: 'success',
        title: '核心冲突与说明已保存',
        message: '大纲区块修改已写入项目并同步到画布。',
      });
    } catch (err) {
      setCoreError(messageOf(err, '保存失败，请稍后重试'));
    } finally {
      setCoreSaving(false);
    }
  };

  const startEditCharacter = (index: number) => {
    const character = outline?.characters[index];
    if (!character) return;
    setCharacterDraft({
      role: character.role ?? '',
      motivation: character.motivation ?? '',
      arc: character.arc ?? '',
      appearanceHint: character.appearanceHint ?? '',
      voiceHint: character.voiceHint ?? '',
    });
    setCharacterError('');
    setEditingCharacter(index);
  };

  const cancelEditCharacter = () => {
    if (characterSaving) return;
    setEditingCharacter(null);
    setCharacterError('');
    setCharacterDraft(EMPTY_CHARACTER_DRAFT);
  };

  const handleSaveCharacter = async (index: number) => {
    if (!project || !outline || characterSaving) return;
    if (!outline.characters[index]) {
      setEditingCharacter(null);
      return;
    }
    setCharacterSaving(true);
    setCharacterError('');
    try {
      const nextCharacters = outline.characters.map((character, characterIndex) =>
        characterIndex === index
          ? {
              ...character,
              role: characterDraft.role.trim(),
              motivation: characterDraft.motivation.trim(),
              arc: characterDraft.arc.trim(),
              appearanceHint: characterDraft.appearanceHint.trim(),
              voiceHint: characterDraft.voiceHint.trim(),
            }
          : character,
      );
      const nextOutline: ProjectOutline = {
        ...outline,
        characters: nextCharacters,
        updatedAt: new Date().toISOString(),
      };
      const saved = await persistOutline(nextOutline);
      if (!saved) {
        setCharacterError('保存失败，修改仍保留在编辑态，请稍后重试。');
        return;
      }
      setEditingCharacter(null);
      pushToast({
        tone: 'success',
        title: '人物小传已保存',
        message: `「${outline.characters[index]?.name ?? '人物'}」的设定已同步到项目大纲。`,
      });
    } catch (err) {
      setCharacterError(messageOf(err, '保存失败，请稍后重试'));
    } finally {
      setCharacterSaving(false);
    }
  };

  const startEditEpisode = (episodeNumber: number) => {
    const episode = outline?.episodes.find((item) => item.episodeNumber === episodeNumber);
    if (!episode) return;
    setEpisodeDraft({
      title: episode.title ?? '',
      summary: episode.summary ?? '',
      cliffhanger: episode.cliffhanger ?? '',
    });
    setEpisodeError('');
    setEditingEpisode(episodeNumber);
  };

  const cancelEditEpisode = () => {
    if (episodeSaving) return;
    setEditingEpisode(null);
    setEpisodeError('');
    setEpisodeDraft(EMPTY_EPISODE_DRAFT);
  };

  const handleSaveEpisode = async (episodeNumber: number) => {
    if (!project || !outline || episodeSaving) return;
    if (!outline.episodes.some((item) => item.episodeNumber === episodeNumber)) {
      setEditingEpisode(null);
      return;
    }
    setEpisodeSaving(true);
    setEpisodeError('');
    try {
      const nextEpisodes = outline.episodes.map((episode) =>
        episode.episodeNumber === episodeNumber
          ? {
              ...episode,
              title: episodeDraft.title.trim(),
              summary: episodeDraft.summary.trim(),
              cliffhanger: episodeDraft.cliffhanger.trim(),
            }
          : episode,
      );
      const nextOutline: ProjectOutline = {
        ...outline,
        episodes: nextEpisodes,
        updatedAt: new Date().toISOString(),
      };
      const saved = await persistOutline(nextOutline);
      if (!saved) {
        setEpisodeError('保存失败，修改仍保留在编辑态，请稍后重试。');
        return;
      }
      setEditingEpisode(null);
      pushToast({
        tone: 'success',
        title: `第 ${episodeNumber} 集梗概已保存`,
        message: '单集标题、梗概与结尾卡点已同步到项目大纲。',
      });
    } catch (err) {
      setEpisodeError(messageOf(err, '保存失败，请稍后重试'));
    } finally {
      setEpisodeSaving(false);
    }
  };

  const openVisualSettings = () => {
    if (!project) return;
    setVisualStyleDraft(project.visualStyle ?? '');
    setAspectRatioDraft(project.aspectRatio ?? ASPECT_RATIOS[0]!.value);
    setGenreDraft(project.genre ?? '');
    setVisualSettingsError('');
    setVisualPanelOpen(true);
  };

  const cancelVisualSettings = () => {
    if (visualSettingsSaving) return;
    setVisualPanelOpen(false);
    setVisualSettingsError('');
  };

  const toggleVisualSettings = () => {
    if (visualPanelOpen) {
      cancelVisualSettings();
      return;
    }
    openVisualSettings();
  };

  const handleSaveVisualSettings = async () => {
    if (!project || visualSettingsSaving) return;
    const targetProjectId = project.id;
    const nextVisualStyle = visualStyleDraft.trim();
    const nextAspectRatio = aspectRatioDraft;
    const nextGenre = genreDraft.trim();
    const currentVisualStyle = (project.visualStyle ?? '').trim();
    const currentAspectRatio = project.aspectRatio ?? ASPECT_RATIOS[0]!.value;
    const currentGenre = (project.genre ?? '').trim();
    if (
      nextVisualStyle === currentVisualStyle &&
      nextAspectRatio === currentAspectRatio &&
      nextGenre === currentGenre
    ) {
      setVisualSettingsError('设定尚未改动，请先调整美术风格、画幅或题材后再保存。');
      return;
    }
    setVisualSettingsSaving(true);
    setVisualSettingsError('');
    try {
      const updated = await useStudioStore.getState().updateProject(targetProjectId, {
        visualStyle: nextVisualStyle,
        aspectRatio: nextAspectRatio,
        genre: nextGenre,
      });
      if (!updated) {
        if (projectIdRef.current === targetProjectId) {
          setVisualSettingsError('保存失败，视觉设定未写入项目，请稍后重试。');
        }
        return;
      }
      if (projectIdRef.current !== targetProjectId) return;
      const savedVisualStyle = updated.visualStyle ?? nextVisualStyle;
      const savedAspectRatio = updated.aspectRatio ?? nextAspectRatio;
      const savedGenre = updated.genre ?? nextGenre;
      setVisualStyle(savedVisualStyle);
      setGenre(savedGenre);
      setVisualStyleDraft(savedVisualStyle);
      setAspectRatioDraft(savedAspectRatio);
      setGenreDraft(savedGenre);
      setVisualPanelOpen(false);
      pushToast({
        tone: 'success',
        title: '已更新项目视觉设定',
        message: '后续定妆生图、首尾帧与分镜提示词会自动采用新风格',
      });
    } catch (err) {
      if (projectIdRef.current !== targetProjectId) return;
      setVisualSettingsError(messageOf(err, '保存视觉设定失败，请稍后重试'));
    } finally {
      if (projectIdRef.current === targetProjectId) setVisualSettingsSaving(false);
    }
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
      setEditingCore(false);
      setEditingCharacter(null);
      setEditingEpisode(null);
      await refreshBundle();
      tabTouchedRef.current = true;
      setCopilotTab('chat');
      setCopilotOpen(true);
      if (result.fallbackReason) {
        setFallbackWarning(result.fallbackReason);
        pushToast({
          tone: 'warning',
          title: '大纲已回退本地引擎生成',
          message: result.fallbackReason,
        });
      } else {
        setFallbackWarning('');
        pushToast({
          tone: 'success',
          title: '大纲五件套已生成',
          message: `《${result.project.title}》已生成 ${result.outline.episodes.length} 集分集梗概${result.engine ? ` · ${result.engine}` : ''} · 可在右侧对话继续局部调整大纲`,
        });
      }
    } catch (err) {
      setError(messageOf(err, '生成大纲失败，请稍后重试'));
    } finally {
      setGenerating(false);
    }
  };

  const selectCopilotTab = (tab: CopilotTab) => {
    tabTouchedRef.current = true;
    setCopilotTab(tab);
    if (tab === 'chat' && projectId && chatError && !chatLoading) {
      void loadOutlineChat(projectId);
    }
  };

  const openGenerateTab = () => {
    const panelAlreadyReady = copilotOpen && copilotTab === 'generate';
    selectCopilotTab('generate');
    setCopilotOpen(true);
    setDirectoryOpen(false);
    if (panelAlreadyReady) {
      sourceInputRef.current?.focus();
      sourceInputRef.current?.scrollIntoView({ block: 'nearest' });
    } else {
      pendingSourceFocusRef.current = true;
    }
  };

  const handleSendOutlineChat = async (
    overrideText?: string,
    cardSubmission?: { messageId: string; submission: ActionCardSubmission },
  ) => {
    if (!project || chatSending) return;
    const trimmed = (overrideText ?? chatInput).trim();
    if (!trimmed) return;
    const targetProjectId = project.id;
    const content = trimmed.slice(0, 4000);
    const optimisticId = `local-${Date.now()}-${++optimisticSeqRef.current}`;
    const optimisticMessage: OutlineChatMessage = {
      id: optimisticId,
      role: 'user',
      content,
      engine: null,
      phase: 'outline',
      changesSummary: null,
      suggestedQuestions: [],
      createdAt: new Date().toISOString(),
    };
    const previousCardSubmission = cardSubmission
      ? (chatMessages.find((message) => message.id === cardSubmission.messageId)
          ?.actionCardSubmission ?? null)
      : null;

    setChatError('');
    setChatInput('');
    setChatSending(true);
    setChatMessages((prev) => [
      ...prev.map((message) =>
        cardSubmission && message.id === cardSubmission.messageId
          ? { ...message, actionCardSubmission: cardSubmission.submission }
          : message,
      ),
      optimisticMessage,
    ]);

    try {
      const result = await sendOutlineChatMessage(targetProjectId, {
        message: content,
        ...(cardSubmission
          ? {
              submittedCardMessageId: cardSubmission.messageId,
              actionCardSubmission: cardSubmission.submission,
            }
          : {}),
      });
      if (projectIdRef.current !== targetProjectId) return;
      setChatMessages((prev) => [
        ...prev.filter((message) => message.id !== optimisticId),
        result.userMessage,
        result.assistantMessage,
      ]);
      setChatCanUndo(result.canUndo);
      setLatestUndoMessageId(result.latestUndoMessageId);
      if (result.fallbackReason) {
        setChatError(`已回退本地引导：${result.fallbackReason}`);
      }
      if (result.outlineUpdated && result.outline) {
        setOutline(result.outline);
        setTargetEpisodes(result.outline.targetEpisodeCount);
        await refreshBundle();
        pushToast({
          tone: 'success',
          title: '大纲已增量更新',
          message:
            result.assistantMessage.changesSummary || '已按你的要求更新大纲，未提及的内容保持不变。',
        });
      }
    } catch (err) {
      if (projectIdRef.current !== targetProjectId) return;
      setChatMessages((prev) =>
        prev
          .filter((message) => message.id !== optimisticId)
          .map((message) =>
            cardSubmission && message.id === cardSubmission.messageId
              ? { ...message, actionCardSubmission: previousCardSubmission }
              : message,
          ),
      );
      setChatInput((current) => (current.trim().length > 0 ? current : content));
      setChatError(messageOf(err, '发送失败，请稍后重试'));
    } finally {
      if (projectIdRef.current === targetProjectId) setChatSending(false);
    }
  };

  const handleUndoOutlineChat = async () => {
    if (!project || chatUndoBusy || chatSending || !chatCanUndo) return;
    const targetProjectId = project.id;
    setChatError('');
    setChatUndoBusy(true);
    try {
      const result = await undoOutlineChat(targetProjectId);
      if (projectIdRef.current !== targetProjectId) return;
      setOutline(result.outline ?? null);
      if (result.outline) setTargetEpisodes(result.outline.targetEpisodeCount);
      setEditingCore(false);
      setEditingCharacter(null);
      setEditingEpisode(null);
      setChatCanUndo(result.canUndo);
      setLatestUndoMessageId(result.latestUndoMessageId ?? null);
      await refreshBundle();
      pushToast({
        tone: 'success',
        title: '已撤销上一版大纲',
        message: result.outline
          ? '中间画布已恢复到这次修改前的大纲快照。'
          : '已恢复到尚未生成大纲的状态。',
      });
    } catch (err) {
      if (projectIdRef.current !== targetProjectId) return;
      setChatError(messageOf(err, '撤销失败，请稍后重试'));
    } finally {
      if (projectIdRef.current === targetProjectId) setChatUndoBusy(false);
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
      if (result.fallbackReason) {
        setFallbackWarning(result.fallbackReason);
        pushToast({
          tone: 'warning',
          title: `第 ${result.episodeNumber} 集剧本已回退本地引擎生成`,
          message: result.fallbackReason,
        });
      } else {
        setFallbackWarning('');
        pushToast({
          tone: 'success',
          title: `第 ${result.episodeNumber} 集剧本已生成`,
          message: `${result.title || '未命名分集'} · ${result.scriptText.length} 字${result.engine ? ` · ${result.engine}` : ''}${autoBreakdown ? ' · 已自动拆解分镜' : ''}`,
        });
      }
    } catch (err) {
      setActionError(messageOf(err, '生成分集剧本失败，请稍后重试'));
    } finally {
      setEpisodeBusy(null);
    }
  };

  const directoryItemLabel = (active: boolean) =>
    cn(
      'flex min-w-0 flex-1 items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[11px] transition',
      active
        ? 'text-[#D99B38]'
        : 'text-[#A1A1AA] hover:text-[#EAEAE6]',
      !outline && 'cursor-default opacity-70',
    );

  const renderDirectory = () => {
    const coreReady = Boolean(
      outline &&
        (outline.coreConflict?.trim() ||
          outline.sourceSummary?.trim() ||
          outline.adaptationNotes?.trim()),
    );
    const charactersReady = Boolean(outline && outline.characters.length > 0);
    const hooksReady = Boolean(outline && sortedHooks.length > 0);
    const episodesReady = Boolean(outline && sortedEpisodes.length > 0);
    const assetsReady = Boolean(outline && outline.assetHints.length > 0);

    const renderStatusDot = (done: boolean) => (
      <span
        className={cn(
          'h-1.5 w-1.5 shrink-0 rounded-full',
          done ? 'bg-emerald-400' : 'bg-[#3F3F46]',
        )}
        aria-hidden="true"
      />
    );

    const renderCount = (value: number) => (
      <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#6E6E76]">{value}</span>
    );

    return (
      <>
        <div className="shrink-0 border-b border-white/[0.07] px-3 py-3">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#EAEAE6]">
            <ListTree className="h-3.5 w-3.5 text-[#D99B38]" />
            大纲目录
          </div>
          <p className="mt-1 text-[10px] leading-4 text-[#6E6E76]">
            {outline
              ? `${outline.episodes.length} 集 · 点击定位中间区块`
              : '尚未生成大纲 · 区块待生成'}
          </p>
        </div>
        <nav
          className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-2.5"
          aria-label="大纲目录树"
        >
          <div className="px-2 pb-1 text-[10px] font-medium tracking-wide text-[#6E6E76]">
            故事大纲
          </div>

          <button
            type="button"
            onClick={() => scrollToSection('outline-section-core')}
            disabled={!outline}
            className={directoryItemLabel(false)}
            title={outline ? '定位到核心冲突与说明' : '大纲尚未生成'}
          >
            {renderStatusDot(coreReady)}
            <span className="min-w-0 flex-1 truncate">核心冲突与说明</span>
            <span
              className={cn(
                'shrink-0 text-[10px]',
                coreReady ? 'text-[#A1A1AA]' : 'text-[#6E6E76]',
              )}
            >
              {outline ? (coreReady ? '已生成' : '待补全') : '待生成'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => scrollToSection('outline-section-characters')}
            disabled={!outline}
            className={directoryItemLabel(false)}
            title={outline ? '定位到人物小传' : '大纲尚未生成'}
          >
            {renderStatusDot(charactersReady)}
            <span className="min-w-0 flex-1 truncate">人物小传</span>
            {outline ? (
              renderCount(outline.characters.length)
            ) : (
              <span className="shrink-0 text-[10px] text-[#6E6E76]">待生成</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => scrollToSection('outline-section-hooks')}
            disabled={!outline}
            className={directoryItemLabel(false)}
            title={outline ? '定位到黄金钩子表' : '大纲尚未生成'}
          >
            {renderStatusDot(hooksReady)}
            <span className="min-w-0 flex-1 truncate">黄金钩子表</span>
            {outline ? (
              renderCount(sortedHooks.length)
            ) : (
              <span className="shrink-0 text-[10px] text-[#6E6E76]">待生成</span>
            )}
          </button>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => scrollToSection('outline-section-episodes')}
              disabled={!outline}
              className={directoryItemLabel(false)}
              title={outline ? '定位到分集梗概' : '大纲尚未生成'}
            >
              {renderStatusDot(episodesReady)}
              <span className="min-w-0 flex-1 truncate">分集梗概</span>
              {outline ? (
                renderCount(sortedEpisodes.length)
              ) : (
                <span className="shrink-0 text-[10px] text-[#6E6E76]">待生成</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setEpisodesExpanded((value) => !value)}
              disabled={!outline || sortedEpisodes.length === 0}
              aria-label={episodesExpanded ? '收起分集目录' : '展开分集目录'}
              aria-expanded={episodesExpanded}
              className="flex h-7 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#6E6E76] transition hover:bg-white/[0.04] hover:text-[#EAEAE6] disabled:cursor-default disabled:opacity-40"
            >
              {episodesExpanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
            </button>
          </div>

          {episodesExpanded && outline && sortedEpisodes.length > 0 ? (
            <div className="ml-4 space-y-0.5 border-l border-white/[0.06] pl-1.5">
              {sortedEpisodes.map((episode) => (
                <button
                  key={`dir-ep-${episode.episodeNumber}`}
                  type="button"
                  onClick={() => scrollToSection(`outline-episode-${episode.episodeNumber}`)}
                  className="block w-full truncate rounded-[5px] px-2 py-1 text-left text-[10px] leading-4 text-[#8A8A92] transition hover:bg-white/[0.03] hover:text-[#D99B38]"
                  title={`第 ${episode.episodeNumber} 集 · ${episode.title || '未命名'}`}
                >
                  第 {episode.episodeNumber} 集 · {episode.title || '未命名'}
                </button>
              ))}
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => scrollToSection('outline-section-assets')}
            disabled={!outline}
            className={directoryItemLabel(false)}
            title={outline ? '定位到叙事资产清单' : '大纲尚未生成'}
          >
            {renderStatusDot(assetsReady)}
            <span className="min-w-0 flex-1 truncate">叙事资产清单</span>
            {outline ? (
              renderCount(outline.assetHints.length)
            ) : (
              <span className="shrink-0 text-[10px] text-[#6E6E76]">待生成</span>
            )}
          </button>

          {outline ? (
            <div className="mt-3 rounded-lg border border-white/[0.05] bg-[#161618] px-2.5 py-2 text-[10px] leading-4 text-[#6E6E76]">
              点击任意条目可平滑定位到中间画布；人物与单集卡片支持直接编辑。
            </div>
          ) : (
            <div className="mt-3 rounded-lg border border-white/[0.05] bg-[#161618] px-2.5 py-2 text-[10px] leading-4 text-[#6E6E76]">
              在右侧「生成初版」输入灵感或原文后，目录会自动填充各模块状态。
            </div>
          )}
        </nav>
      </>
    );
  };

  const renderVisualSettings = () => {
    const currentVisualStyle = (project?.visualStyle ?? '').trim();
    const currentStylePreset =
      VISUAL_STYLES.find((style) => style.value === currentVisualStyle) ?? null;
    const styleSummary = currentVisualStyle
      ? (currentStylePreset?.label ?? currentVisualStyle)
      : '';
    const currentAspectRatio = project?.aspectRatio ?? ASPECT_RATIOS[0]!.value;
    const currentAspectOption =
      ASPECT_RATIOS.find((option) => option.value === currentAspectRatio) ?? null;
    const currentAspectShort = currentAspectOption
      ? currentAspectOption.label.replace(currentAspectOption.value, '').trim()
      : '';
    const currentGenre = (project?.genre ?? '').trim();
    const selectedStylePreset =
      VISUAL_STYLES.find((style) => style.value === visualStyleDraft.trim()) ?? null;

    return (
      <section
        id="outline-section-visual"
        aria-label="项目美术与规格"
        className="rounded-xl border border-[#D99B38]/20 bg-[#161618] px-4 py-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <h3 className="flex shrink-0 items-center gap-2 text-[12px] font-medium text-[#EAEAE6]">
              <Palette className="h-3.5 w-3.5 text-[#D99B38]" />
              项目美术与规格
            </h3>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 text-[10px] text-[#6E6E76]">美术风格</span>
                {styleSummary ? (
                  <span
                    className="inline-flex min-w-0 max-w-[240px] items-center rounded-full border border-[#D99B38]/25 bg-[#D99B38]/10 px-2 py-0.5 text-[10px] font-medium text-[#D99B38]"
                    title={styleSummary}
                  >
                    <span className="truncate">{styleSummary}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    未设美术风格
                  </span>
                )}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="text-[10px] text-[#6E6E76]">画幅</span>
                <span
                  className="rounded-full border border-white/[0.08] bg-[#111113] px-2 py-0.5 font-mono text-[10px] tabular-nums text-[#EAEAE6]"
                  title={currentAspectOption?.label ?? currentAspectRatio}
                >
                  {currentAspectRatio}
                </span>
                {currentAspectShort ? (
                  <span className="text-[10px] text-[#8A8A92]">{currentAspectShort}</span>
                ) : null}
              </span>
              {currentGenre ? (
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0 text-[10px] text-[#6E6E76]">题材</span>
                  <span
                    className="max-w-[220px] truncate text-[11px] text-[#EAEAE6]"
                    title={currentGenre}
                  >
                    {currentGenre}
                  </span>
                </span>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={toggleVisualSettings}
            disabled={!project || visualSettingsSaving}
            aria-expanded={visualPanelOpen}
            aria-controls="outline-visual-settings-panel"
            className={editButtonClass}
            title={visualPanelOpen ? '收起美术与规格设定' : '编辑项目美术与规格'}
          >
            {visualPanelOpen ? <X className="h-3 w-3" /> : <Pencil className="h-3 w-3" />}
            {visualPanelOpen ? '收起' : '编辑'}
          </button>
        </div>

        {visualPanelOpen ? (
          <div
            id="outline-visual-settings-panel"
            className="mt-3 space-y-3 border-t border-white/[0.06] pt-3"
          >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-medium tracking-wide text-[#D99B38]">
                  美术风格 VISUAL STYLE
                </span>
                <span className="text-[10px] text-[#6E6E76]">
                  {selectedStylePreset
                    ? `已选预设：${selectedStylePreset.label}`
                    : visualStyleDraft.trim()
                      ? '自定义风格'
                      : '尚未填写风格'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="美术风格预设">
                {VISUAL_STYLES.map((style) => {
                  const selected = visualStyleDraft.trim() === style.value;
                  return (
                    <button
                      key={style.value}
                      type="button"
                      aria-pressed={selected}
                      disabled={visualSettingsSaving}
                      title={style.description}
                      onClick={() => {
                        setVisualStyleDraft(style.value);
                        if (visualSettingsError) setVisualSettingsError('');
                      }}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
                        selected
                          ? 'border-[#D99B38] bg-[#D99B38]/15 text-[#D99B38]'
                          : 'border-white/[0.07] bg-[#111113] text-[#A1A1AA] hover:border-[#D99B38]/40 hover:text-[#EAEAE6]',
                      )}
                    >
                      {style.label}
                      {selected ? <Check className="h-3 w-3 shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
              {selectedStylePreset ? (
                <p className="text-[10px] leading-4 text-[#6E6E76]">
                  {selectedStylePreset.description}
                </p>
              ) : null}
              <label className="block">
                <span className="mb-1 block text-[10px] text-[#6E6E76]">
                  自定义风格（可保留预设值或填写任意风格描述）
                </span>
                <input
                  type="text"
                  value={visualStyleDraft}
                  onChange={(event) => {
                    setVisualStyleDraft(event.target.value);
                    if (visualSettingsError) setVisualSettingsError('');
                  }}
                  disabled={visualSettingsSaving}
                  placeholder="例：王家卫胶片霓虹"
                  className={inputClass}
                />
              </label>
            </div>

            <div className="grid gap-3 md:grid-cols-[auto_minmax(0,1fr)] md:items-end">
              <div>
                <span className="mb-1 block text-[10px] font-medium tracking-wide text-[#6E6E76]">
                  成片画幅 ASPECT RATIO
                </span>
                <div
                  role="group"
                  aria-label="成片画幅"
                  className="inline-flex w-full rounded-lg border border-white/[0.07] bg-[#161618] p-0.5 md:w-auto"
                >
                  {ASPECT_RATIOS.map((option) => {
                    const selected = aspectRatioDraft === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={selected}
                        disabled={visualSettingsSaving}
                        title={option.label}
                        onClick={() => {
                          setAspectRatioDraft(option.value);
                          if (visualSettingsError) setVisualSettingsError('');
                        }}
                        className={cn(
                          'inline-flex flex-1 items-center justify-center gap-1 rounded-[6px] px-2.5 py-1.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50 md:flex-none',
                          selected
                            ? 'bg-[#D99B38]/15 text-[#D99B38] shadow-[inset_0_0_0_1px_rgba(217,155,56,0.45)]'
                            : 'text-[#A1A1AA] hover:text-[#EAEAE6]',
                        )}
                      >
                        <span className="font-mono tabular-nums">{option.value}</span>
                        <span className="hidden text-[10px] opacity-75 sm:inline">
                          {option.label.replace(option.value, '').trim()}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="block min-w-0">
                <span className="mb-1 block text-[10px] font-medium tracking-wide text-[#6E6E76]">
                  题材标签 GENRE
                </span>
                <input
                  type="text"
                  value={genreDraft}
                  onChange={(event) => {
                    setGenreDraft(event.target.value);
                    if (visualSettingsError) setVisualSettingsError('');
                  }}
                  disabled={visualSettingsSaving}
                  placeholder="例：赛博悬疑 · 都市情感"
                  className={inputClass}
                />
              </label>
            </div>

            {visualSettingsError ? (
              <div className={inlineErrorClass} role="alert">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {visualSettingsError}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] leading-4 text-[#6E6E76]">
                保存后，后续定妆生图、首尾帧与分镜提示词会自动采用新风格。
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={cancelVisualSettings}
                  disabled={visualSettingsSaving}
                  className={cancelButtonClass}
                >
                  <X className="h-3 w-3" />
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveVisualSettings()}
                  disabled={visualSettingsSaving || !project}
                  className={saveButtonClass}
                >
                  {visualSettingsSaving ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Check className="h-3 w-3" />
                  )}
                  {visualSettingsSaving ? '保存中…' : '保存设定'}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </section>
    );
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden bg-[#111113]">
      <StageHeader
        step={1}
        title="故事大纲"
        subtitle={
          outline
            ? `项目设定 · 全剧共用 · 已生成 ${outline.episodes.length} 集 · 左栏目录定位 / 右侧 AI 副驾可对话改大纲`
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
          <>
            <button
              type="button"
              onClick={() => setDirectoryOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-white/[0.07] bg-[#1C1C1F] px-2.5 text-[11px] font-medium text-[#A1A1AA] transition hover:border-white/[0.12] hover:bg-[#242428] hover:text-[#EAEAE6] lg:hidden"
              title="打开大纲目录"
            >
              <ListTree className="h-3.5 w-3.5" />
              目录
            </button>
            <button
              type="button"
              onClick={openQualityGate}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-white/[0.07] bg-[#1C1C1F] px-2.5 text-[11px] font-medium text-[#A1A1AA] transition hover:border-white/[0.12] hover:bg-[#242428] hover:text-[#EAEAE6]"
              title="打开大纲质检（15 道质量门）并定位到「大纲」阶段"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              大纲质检
            </button>
            <button
              type="button"
              onClick={() => setActiveStage('assets')}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[#D99B38]/40 bg-[#D99B38]/15 px-3 text-[11px] font-semibold text-[#D99B38] transition hover:border-[#D99B38]/60 hover:bg-[#D99B38]/25"
              title="进入 2. 资产定妆，从叙事资产清单建立定妆资产"
            >
              去资产定妆
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </>
        }
        primaryAction={
          <button
            type="button"
            onClick={() => setCopilotOpen((value) => !value)}
            aria-pressed={copilotOpen}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-[7px] border px-2.5 text-[11px] font-medium transition',
              copilotOpen
                ? 'border-white/[0.07] bg-[#1C1C1F] text-[#A1A1AA] hover:bg-[#242428] hover:text-[#EAEAE6]'
                : 'border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38] hover:bg-[#D99B38]/15',
            )}
            title={copilotOpen ? '收起右侧 AI 副驾' : '展开右侧 AI 副驾'}
          >
            {copilotOpen ? (
              <PanelRightClose className="h-3.5 w-3.5" />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5" />
            )}
            {copilotOpen ? '收起 AI 副驾' : '展开 AI 副驾'}
          </button>
        }
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: outline directory tree (desktop) */}
        <aside className="hidden min-h-0 w-[216px] shrink-0 flex-col border-r border-white/[0.07] bg-[#111113] lg:flex">
          {renderDirectory()}
        </aside>

        {/* Left: mobile directory drawer */}
        {directoryOpen ? (
          <>
            <button
              type="button"
              aria-label="关闭大纲目录"
              onClick={() => setDirectoryOpen(false)}
              className="absolute inset-0 z-30 bg-black/55 lg:hidden"
            />
            <aside className="absolute inset-y-0 left-0 z-40 flex min-h-0 w-[248px] flex-col border-r border-white/[0.07] bg-[#111113] shadow-2xl lg:hidden">
              {renderDirectory()}
            </aside>
          </>
        ) : null}

        {/* Middle: five-part outline canvas */}
        <section
          aria-label="大纲主画布"
          className={cn(
            'min-h-0 min-w-0 flex-1 overflow-y-auto',
            copilotOpen && 'hidden md:block',
          )}
        >
          {fallbackWarning && (
            <div
              role="alert"
              className="sticky top-0 z-20 flex shrink-0 items-start gap-2 border-b border-[#D99B38]/35 bg-[rgba(217,155,56,0.1)] px-4 py-2 text-[11px] leading-5 text-amber-100"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D99B38]" />
              <div className="max-h-36 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-all select-text">
                {fallbackWarning}
              </div>
              <button
                type="button"
                onClick={() => setFallbackWarning('')}
                className="shrink-0 rounded p-0.5 text-amber-200/70 transition hover:text-amber-100"
                aria-label="关闭降级提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <div className="flex min-h-full flex-col">
            <div className="mx-auto w-full max-w-[1120px] px-4 pt-4 sm:px-6">
              {renderVisualSettings()}
            </div>
          {!outline ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/[0.08] bg-[#161618] text-[#D99B38]">
                <BookOpenText className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-[15px] font-medium text-[#EAEAE6]">还没有故事大纲</h2>
              <p className="mt-1.5 max-w-md text-[12px] leading-5 text-[#6E6E76]">
                在右侧 AI 副驾的「生成初版」输入一句话灵感或粘贴小说原文，AI
                会生成核心冲突、人物小传、黄金钩子表、分集梗概与叙事资产清单。
              </p>
              <button
                type="button"
                onClick={openGenerateTab}
                className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[#D99B38]/30 bg-[#D99B38]/10 px-3 text-[11px] font-medium text-[#D99B38] transition hover:bg-[#D99B38]/15"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {copilotOpen && copilotTab === 'generate'
                  ? '聚焦到灵感输入框'
                  : '打开 AI 副驾开始生成'}
              </button>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-[1120px] space-y-4 px-4 py-4 sm:px-6">
              {actionError ? (
                <div className={inlineErrorClass}>
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {actionError}
                </div>
              ) : null}

              {/* 1. Core conflict & adaptation */}
              <section
                id="outline-section-core"
                className="scroll-mt-4 rounded-xl border border-white/[0.07] bg-[#161618] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-[12px] font-medium text-[#EAEAE6]">
                    <Flame className="h-3.5 w-3.5 text-[#D99B38]" />
                    核心冲突与说明
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] tabular-nums text-[#6E6E76]">
                      目标 {outline.targetEpisodeCount} 集 · 已出 {outline.episodes.length} 集
                    </span>
                    {editingCore ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={cancelEditCore}
                          disabled={coreSaving}
                          className={cancelButtonClass}
                        >
                          <X className="h-3 w-3" />
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveCore()}
                          disabled={coreSaving}
                          className={saveButtonClass}
                        >
                          {coreSaving ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Check className="h-3 w-3" />
                          )}
                          {coreSaving ? '保存中…' : '保存'}
                        </button>
                      </div>
                    ) : (
                      <button type="button" onClick={startEditCore} className={editButtonClass}>
                        <Pencil className="h-3 w-3" />
                        编辑
                      </button>
                    )}
                  </div>
                </div>
                {coreError ? (
                  <div className={cn(inlineErrorClass, 'mt-3')}>
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {coreError}
                  </div>
                ) : null}
                {editingCore ? (
                  <div className="mt-3 space-y-3">
                    <label className="block">
                      <span className="mb-1 block text-[10px] font-medium tracking-wide text-[#D99B38]">
                        核心矛盾 CORE CONFLICT
                      </span>
                      <textarea
                        value={coreDraft.coreConflict}
                        onChange={(event) =>
                          setCoreDraft((prev) => ({ ...prev, coreConflict: event.target.value }))
                        }
                        rows={3}
                        disabled={coreSaving}
                        placeholder="一句话写清全剧最核心的矛盾与对抗关系…"
                        className={cn(editFieldClass, 'resize-y text-[12px] leading-5')}
                      />
                    </label>
                    <div className="grid gap-3 md:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block text-[10px] font-medium tracking-wide text-[#6E6E76]">
                          原著 / 灵感提炼 SOURCE SUMMARY
                        </span>
                        <textarea
                          value={coreDraft.sourceSummary}
                          onChange={(event) =>
                            setCoreDraft((prev) => ({
                              ...prev,
                              sourceSummary: event.target.value,
                            }))
                          }
                          rows={5}
                          disabled={coreSaving}
                          placeholder="概括原著或灵感的核心设定、主线事件…"
                          className={cn(editFieldClass, 'resize-y')}
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[10px] font-medium tracking-wide text-[#6E6E76]">
                          短剧化改编说明 ADAPTATION NOTES
                        </span>
                        <textarea
                          value={coreDraft.adaptationNotes}
                          onChange={(event) =>
                            setCoreDraft((prev) => ({
                              ...prev,
                              adaptationNotes: event.target.value,
                            }))
                          }
                          rows={5}
                          disabled={coreSaving}
                          placeholder="说明短剧化节奏、爽点前置与删改取舍…"
                          className={cn(editFieldClass, 'resize-y')}
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <>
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
                  </>
                )}
              </section>

              {/* 2. Characters */}
              <section
                id="outline-section-characters"
                className="scroll-mt-4 rounded-xl border border-white/[0.07] bg-[#161618] p-4"
              >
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
                    {outline.characters.map((character, index) => {
                      const isEditing = editingCharacter === index;
                      return (
                        <div
                          key={`${character.name}-${index}`}
                          className={cn(
                            'rounded-lg border bg-[#111113] p-3 transition',
                            isEditing
                              ? 'border-[#D99B38]/40'
                              : 'border-white/[0.05] hover:border-white/[0.1]',
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              <span className="text-[12px] font-medium text-[#EAEAE6]">
                                {character.name}
                              </span>
                              {!isEditing && character.role ? (
                                <span className="rounded-full border border-[#D99B38]/25 bg-[#D99B38]/10 px-2 py-0.5 text-[10px] text-[#D99B38]">
                                  {character.role}
                                </span>
                              ) : null}
                            </div>
                            {isEditing ? (
                              <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={cancelEditCharacter}
                                  disabled={characterSaving}
                                  className={cancelButtonClass}
                                >
                                  <X className="h-3 w-3" />
                                  取消
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSaveCharacter(index)}
                                  disabled={characterSaving}
                                  className={saveButtonClass}
                                >
                                  {characterSaving ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Check className="h-3 w-3" />
                                  )}
                                  {characterSaving ? '保存中…' : '保存'}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startEditCharacter(index)}
                                className={editButtonClass}
                              >
                                <Pencil className="h-3 w-3" />
                                编辑
                              </button>
                            )}
                          </div>
                          {isEditing ? (
                            <div className="mt-2.5 space-y-2">
                              {characterError ? (
                                <div className={inlineErrorClass}>
                                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                  {characterError}
                                </div>
                              ) : null}
                              <label className="block">
                                <span className="mb-1 block text-[10px] text-[#6E6E76]">
                                  角色定位 ROLE
                                </span>
                                <input
                                  type="text"
                                  value={characterDraft.role}
                                  onChange={(event) =>
                                    setCharacterDraft((prev) => ({
                                      ...prev,
                                      role: event.target.value,
                                    }))
                                  }
                                  disabled={characterSaving}
                                  placeholder="如：女主 / 反派 / 关键配角"
                                  className={editFieldClass}
                                />
                              </label>
                              <label className="block">
                                <span className="mb-1 block text-[10px] text-[#6E6E76]">
                                  核心动机 MOTIVATION
                                </span>
                                <textarea
                                  value={characterDraft.motivation}
                                  onChange={(event) =>
                                    setCharacterDraft((prev) => ({
                                      ...prev,
                                      motivation: event.target.value,
                                    }))
                                  }
                                  rows={2}
                                  disabled={characterSaving}
                                  placeholder="这个人物最想要什么…"
                                  className={cn(editFieldClass, 'resize-y')}
                                />
                              </label>
                              <label className="block">
                                <span className="mb-1 block text-[10px] text-[#6E6E76]">
                                  人物弧光 ARC
                                </span>
                                <textarea
                                  value={characterDraft.arc}
                                  onChange={(event) =>
                                    setCharacterDraft((prev) => ({
                                      ...prev,
                                      arc: event.target.value,
                                    }))
                                  }
                                  rows={2}
                                  disabled={characterSaving}
                                  placeholder="从什么状态走向什么状态…"
                                  className={cn(editFieldClass, 'resize-y')}
                                />
                              </label>
                              <div className="grid gap-2">
                                <label className="block">
                                  <span className="mb-1 block text-[10px] text-[#6E6E76]">
                                    造型提示 APPEARANCE
                                  </span>
                                  <input
                                    type="text"
                                    value={characterDraft.appearanceHint}
                                    onChange={(event) =>
                                      setCharacterDraft((prev) => ({
                                        ...prev,
                                        appearanceHint: event.target.value,
                                      }))
                                    }
                                    disabled={characterSaving}
                                    placeholder="服装、发型、年龄感…"
                                    className={editFieldClass}
                                  />
                                </label>
                                <label className="block">
                                  <span className="mb-1 block text-[10px] text-[#6E6E76]">
                                    声线提示 VOICE
                                  </span>
                                  <input
                                    type="text"
                                    value={characterDraft.voiceHint}
                                    onChange={(event) =>
                                      setCharacterDraft((prev) => ({
                                        ...prev,
                                        voiceHint: event.target.value,
                                      }))
                                    }
                                    disabled={characterSaving}
                                    placeholder="音色、语速、说话习惯…"
                                    className={editFieldClass}
                                  />
                                </label>
                              </div>
                            </div>
                          ) : (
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
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* 3. Hook table */}
              <section
                id="outline-section-hooks"
                className="scroll-mt-4 rounded-xl border border-white/[0.07] bg-[#161618] p-4"
              >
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
              <section
                id="outline-section-episodes"
                className="scroll-mt-4 rounded-xl border border-white/[0.07] bg-[#161618] p-4"
              >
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
                    大纲里还没有分集梗概，可在右侧重新生成。
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {sortedEpisodes.map((episode) => {
                      const busyHere = episodeBusy?.episodeNumber === episode.episodeNumber;
                      const scriptMode = busyHere && episodeBusy?.mode === 'script';
                      const breakdownMode = busyHere && episodeBusy?.mode === 'breakdown';
                      const isEditing = editingEpisode === episode.episodeNumber;
                      return (
                        <div
                          key={episode.episodeNumber}
                          id={`outline-episode-${episode.episodeNumber}`}
                          className={cn(
                            'scroll-mt-4 rounded-xl border bg-[#111113] p-3.5 transition',
                            busyHere || isEditing
                              ? 'border-[#D99B38]/45'
                              : 'border-white/[0.06] hover:border-white/[0.11]',
                          )}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                  <span className="rounded border border-[#D99B38]/25 bg-[#D99B38]/10 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#D99B38]">
                                    EP {String(episode.episodeNumber).padStart(2, '0')}
                                  </span>
                                  {isEditing ? (
                                    <span className="text-[11px] text-[#A1A1AA]">
                                      编辑第 {episode.episodeNumber} 集梗概
                                    </span>
                                  ) : (
                                    <h4 className="text-[12px] font-medium text-[#EAEAE6]">
                                      {episode.title || `第 ${episode.episodeNumber} 集`}
                                    </h4>
                                  )}
                                </div>
                                {isEditing ? (
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={cancelEditEpisode}
                                      disabled={episodeSaving}
                                      className={cancelButtonClass}
                                    >
                                      <X className="h-3 w-3" />
                                      取消
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleSaveEpisode(episode.episodeNumber)
                                      }
                                      disabled={episodeSaving}
                                      className={saveButtonClass}
                                    >
                                      {episodeSaving ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Check className="h-3 w-3" />
                                      )}
                                      {episodeSaving ? '保存中…' : '保存'}
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => startEditEpisode(episode.episodeNumber)}
                                    className={editButtonClass}
                                    title={`直接编辑第 ${episode.episodeNumber} 集梗概`}
                                  >
                                    <Pencil className="h-3 w-3" />
                                    编辑
                                  </button>
                                )}
                              </div>

                              {isEditing ? (
                                <div className="mt-2.5 space-y-2">
                                  {episodeError ? (
                                    <div className={inlineErrorClass}>
                                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                      {episodeError}
                                    </div>
                                  ) : null}
                                  <label className="block">
                                    <span className="mb-1 block text-[10px] text-[#6E6E76]">
                                      分集标题 TITLE
                                    </span>
                                    <input
                                      type="text"
                                      value={episodeDraft.title}
                                      onChange={(event) =>
                                        setEpisodeDraft((prev) => ({
                                          ...prev,
                                          title: event.target.value,
                                        }))
                                      }
                                      disabled={episodeSaving}
                                      placeholder={`第 ${episode.episodeNumber} 集标题`}
                                      className={editFieldClass}
                                    />
                                  </label>
                                  <label className="block">
                                    <span className="mb-1 block text-[10px] text-[#6E6E76]">
                                      本集梗概 SUMMARY
                                    </span>
                                    <textarea
                                      value={episodeDraft.summary}
                                      onChange={(event) =>
                                        setEpisodeDraft((prev) => ({
                                          ...prev,
                                          summary: event.target.value,
                                        }))
                                      }
                                      rows={4}
                                      disabled={episodeSaving}
                                      placeholder="本集主要事件、冲突升级与爽点…"
                                      className={cn(editFieldClass, 'resize-y')}
                                    />
                                  </label>
                                  <label className="block">
                                    <span className="mb-1 block text-[10px] text-[#6E6E76]">
                                      结尾卡点 CLIFFHANGER
                                    </span>
                                    <textarea
                                      value={episodeDraft.cliffhanger}
                                      onChange={(event) =>
                                        setEpisodeDraft((prev) => ({
                                          ...prev,
                                          cliffhanger: event.target.value,
                                        }))
                                      }
                                      rows={2}
                                      disabled={episodeSaving}
                                      placeholder="本集结尾留下的悬念或反转钩子…"
                                      className={cn(editFieldClass, 'resize-y')}
                                    />
                                  </label>
                                </div>
                              ) : (
                                <>
                                  {episode.summary ? (
                                    <p className="mt-1.5 text-[11px] leading-5 text-[#A1A1AA] whitespace-pre-wrap">
                                      {episode.summary}
                                    </p>
                                  ) : null}
                                  {episode.cliffhanger ? (
                                    <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-[#D99B38]/15 bg-[#D99B38]/[0.04] px-2.5 py-1.5">
                                      <Flame className="mt-0.5 h-3 w-3 shrink-0 text-[#D99B38]" />
                                      <div className="text-[10px] leading-4">
                                        <span className="font-medium text-[#D99B38]">
                                          结尾卡点：
                                        </span>
                                        <span className="text-[#A1A1AA]">
                                          {episode.cliffhanger}
                                        </span>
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
                                </>
                              )}
                            </div>
                            <div className="flex w-full shrink-0 flex-row flex-wrap gap-1.5 sm:w-auto sm:flex-col sm:items-stretch">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleGenerateEpisode(episode.episodeNumber, false)
                                }
                                disabled={busy || isEditing}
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
                                disabled={busy || isEditing}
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
              <section
                id="outline-section-assets"
                className="scroll-mt-4 rounded-xl border border-white/[0.07] bg-[#161618] p-4"
              >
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
          </div>
        </section>

        {/* Right: persistent AI copilot */}
        {copilotOpen ? (
          <aside
            style={{ '--copilot-width': `${copilotWidth}px` } as CSSProperties}
            className="relative flex min-h-0 w-full shrink-0 flex-col border-l border-white/[0.07] bg-[#111113] md:w-[var(--copilot-width)]"
          >
            <PanelResizeHandle
              width={copilotWidth}
              isDragging={copilotDragging}
              onResizeStart={startCopilotResize}
              onReset={resetCopilotWidth}
              onStep={stepCopilotWidth}
              className="hidden md:flex"
            />
            <div className="flex shrink-0 items-center gap-1.5 border-b border-white/[0.07] px-2.5 py-2">
              <div className="flex min-w-0 flex-1 rounded-lg border border-white/[0.07] bg-[#161618] p-0.5">
                <button
                  type="button"
                  onClick={() => selectCopilotTab('chat')}
                  disabled={busy}
                  className={cn(
                    'inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-[6px] px-2 text-[11px] font-medium transition disabled:opacity-40',
                    copilotTab === 'chat'
                      ? 'bg-[#D99B38]/15 text-[#D99B38]'
                      : 'text-[#A1A1AA] hover:text-[#EAEAE6]',
                  )}
                >
                  <MessageSquareText className="h-3.5 w-3.5" />
                  对话改大纲
                </button>
                <button
                  type="button"
                  onClick={() => selectCopilotTab('generate')}
                  disabled={busy}
                  className={cn(
                    'inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-[6px] px-2 text-[11px] font-medium transition disabled:opacity-40',
                    copilotTab === 'generate'
                      ? 'bg-[#D99B38]/15 text-[#D99B38]'
                      : 'text-[#A1A1AA] hover:text-[#EAEAE6]',
                  )}
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  生成初版
                </button>
              </div>
              {copilotTab === 'chat' ? (
                <button
                  type="button"
                  onClick={() => void handleUndoOutlineChat()}
                  disabled={!chatCanUndo || chatUndoBusy || chatSending || busy}
                  title={
                    chatCanUndo
                      ? '撤销最近一次对话改大纲，恢复修改前的完整大纲'
                      : '暂无可撤销的大纲修改'
                  }
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[7px] border border-white/[0.07] bg-[#1C1C1F] px-2 text-[11px] font-medium text-[#A1A1AA] transition hover:border-[#D99B38]/35 hover:text-[#D99B38] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-white/[0.07] disabled:hover:text-[#A1A1AA]"
                >
                  {chatUndoBusy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Undo2 className="h-3 w-3" />
                  )}
                  撤销上一版
                </button>
              ) : null}
            </div>

            {copilotTab === 'chat' ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div
                  ref={chatScrollRef}
                  className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3.5"
                >
                  {chatLoading ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-[11px] text-[#6E6E76]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D99B38]" />
                      正在加载对话记录…
                    </div>
                  ) : chatError && chatMessages.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 rounded-lg border border-rose-400/25 bg-rose-500/[0.08] px-3 py-3 text-center text-[11px] leading-4 text-rose-200">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>{chatError}</span>
                      <button
                        type="button"
                        onClick={() => {
                          if (projectId) void loadOutlineChat(projectId);
                        }}
                        className="rounded-md border border-white/[0.1] bg-[#161618] px-2 py-1 text-[10px] text-[#EAEAE6] hover:bg-[#242428]"
                      >
                        重新加载
                      </button>
                    </div>
                  ) : chatMessages.length === 0 ? (
                    <div className="rounded-lg border border-white/[0.07] bg-[#161618] px-3 py-3 text-[11px] leading-5 text-[#A1A1AA]">
                      {outline
                        ? '还没有对话记录。直接说要改哪一集、哪个人物或哪个钩子，未提及的内容会自动保留。'
                        : '项目还没有第一版大纲。可以先切到「生成初版」生成，或在这里直接聊你想怎么调整。'}
                    </div>
                  ) : (
                    chatMessages.map((message, index) => {
                      const previous = index > 0 ? chatMessages[index - 1] : null;
                      const showBrainstormHeader =
                        message.phase === 'brainstorm' && previous?.phase !== 'brainstorm';
                      const showOutlineHeader =
                        message.phase !== 'brainstorm' && previous?.phase === 'brainstorm';
                      const isLatestAssistant =
                        message.role === 'assistant' && message.id === latestAssistantId;
                      const suggestions = message.suggestedQuestions ?? [];
                      const actionCard = message.actionCard ?? null;
                      return (
                        <div key={message.id} className="space-y-2">
                          {showBrainstormHeader ? (
                            <div className="flex items-center gap-2 pt-1 text-[10px] text-[#6E6E76]">
                              <span className="h-px flex-1 bg-white/[0.06]" />
                              <span className="rounded-full border border-white/[0.07] bg-[#161618] px-2 py-0.5">
                                建项构思
                              </span>
                              <span className="h-px flex-1 bg-white/[0.06]" />
                            </div>
                          ) : null}
                          {showOutlineHeader ? (
                            <div className="flex items-center gap-2 pt-1 text-[10px] text-[#6E6E76]">
                              <span className="h-px flex-1 bg-white/[0.06]" />
                              <span>对话改大纲</span>
                              <span className="h-px flex-1 bg-white/[0.06]" />
                            </div>
                          ) : null}
                          {message.role === 'user' ? (
                            <div className="flex justify-end">
                              <div className="max-w-[88%] whitespace-pre-wrap break-words rounded-[10px] rounded-tr-[3px] border border-[#D99B38]/25 bg-[#D99B38]/[0.10] px-3 py-2 text-[12px] leading-5 text-[#EAEAE6]">
                                {message.content}
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-start gap-2">
                              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/[0.07] bg-[#161618] text-[#D99B38]">
                                <Sparkles className="h-3 w-3" />
                              </div>
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="whitespace-pre-wrap break-words rounded-[10px] rounded-tl-[3px] border border-white/[0.07] bg-[#161618] px-3 py-2 text-[12px] leading-5 text-[#D4D4D8]">
                                  {message.content}
                                </div>
                                {actionCard ? (
                                  <ActionCardView
                                    card={actionCard}
                                    submission={message.actionCardSubmission}
                                    disabled={chatSending || chatUndoBusy}
                                    onSubmit={(submission, summary) =>
                                      void handleSendOutlineChat(summary, {
                                        messageId: message.id,
                                        submission,
                                      })
                                    }
                                  />
                                ) : null}
                                {message.changesSummary ? (
                                  <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#D99B38]/25 bg-[#D99B38]/10 px-2 py-0.5 text-[10px] font-medium text-[#D99B38]">
                                    <Sparkles className="h-3 w-3 shrink-0" />
                                    <span className="truncate">
                                      已更新大纲 · {message.changesSummary}
                                    </span>
                                  </span>
                                ) : null}
                                {message.engine === 'local' ? (
                                  <span className="inline-flex items-center rounded-full border border-white/[0.07] bg-[#1C1C1F] px-2 py-0.5 text-[10px] text-[#6E6E76]">
                                    本地引导 · 未配置或未连上模型
                                  </span>
                                ) : null}
                                {isLatestAssistant &&
                                suggestions.length > 0 &&
                                !hasPendingActionCard ? (
                                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                                    {suggestions.map((question, questionIndex) => (
                                      <button
                                        key={`${message.id}-suggestion-${questionIndex}`}
                                        type="button"
                                        disabled={chatSending}
                                        onClick={() => void handleSendOutlineChat(question)}
                                        className="inline-flex items-center gap-1 rounded-full border border-white/[0.07] bg-[#111113] px-2.5 py-1 text-left text-[11px] leading-4 text-[#A1A1AA] transition hover:border-[#D99B38]/40 hover:text-[#D99B38] disabled:cursor-not-allowed disabled:opacity-40"
                                      >
                                        <ArrowRight className="h-3 w-3 shrink-0 text-[#D99B38]" />
                                        {question}
                                      </button>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                  {chatSending ? (
                    <div className="flex items-center gap-2 text-[11px] text-[#6E6E76]">
                      <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/[0.07] bg-[#161618] text-[#D99B38]">
                        <Loader2 className="h-3 w-3 animate-spin" />
                      </div>
                      <span>AI 正在按你的要求增量改大纲…</span>
                    </div>
                  ) : null}
                  <div ref={chatEndRef} />
                </div>

                <div className="shrink-0 border-t border-white/[0.07] bg-[#111113] p-3">
                  {chatError && chatMessages.length > 0 ? (
                    <div className="mb-2 flex items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-500/[0.08] px-3 py-2 text-[11px] leading-4 text-rose-200">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {chatError}
                    </div>
                  ) : null}
                  <textarea
                    value={chatInput}
                    onChange={(event) => {
                      setChatInput(event.target.value);
                      if (chatError) setChatError('');
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.key === 'Enter' &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        void handleSendOutlineChat();
                      }
                    }}
                    rows={2}
                    maxLength={4000}
                    disabled={chatSending || busy}
                    placeholder="说说想改哪一集、哪个角色或钩子… 例如「把第 3 集结尾改狠一点」"
                    aria-label="对话改大纲输入框"
                    className={cn(inputClass, 'min-h-[58px] resize-none text-[12px] leading-5')}
                  />
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[10px] leading-4 text-[#6E6E76]">
                      Enter 发送 · Shift+Enter 换行 · 只改提到的部分
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleSendOutlineChat()}
                      disabled={chatSending || busy || !chatInput.trim()}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] bg-[#D99B38] px-3 text-[11px] font-medium text-[#111113] transition hover:bg-[#E5AA4A] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {chatSending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      {chatSending ? '修改中' : '发送'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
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
                      ref={sourceInputRef}
                      value={sourceText}
                      onChange={(event) => {
                        setSourceText(event.target.value);
                        if (error) setError('');
                      }}
                      rows={10}
                      disabled={generating}
                      aria-label="一句话灵感或小说原文输入框"
                      placeholder={
                        '例：被家族抛弃的私生女重回豪门宴会，当众撕开继母伪善面具；或直接粘贴整章小说原文…\n\nAI 会提炼核心冲突、人物动机、每集爽点钩子与结尾卡点。'
                      }
                      className="min-h-[220px] w-full resize-y rounded-lg border border-white/[0.07] bg-[#161618] px-3 py-2.5 font-serif text-[12px] leading-6 text-[#EAEAE6] placeholder:text-[#5E5E66] outline-none transition focus:border-[#D99B38]/45"
                    />
                  </div>

                  <div className="space-y-2.5">
                    <label className="block">
                      <span className="mb-1 block text-[10px] text-[#6E6E76]">
                        目标集数（1–120）
                      </span>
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
                        <span className="mb-1 block text-[10px] text-[#6E6E76]">
                          题材类型（可选）
                        </span>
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
                        <span className="mb-1 block text-[10px] text-[#6E6E76]">
                          视觉风格（可选）
                        </span>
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
                      项目已有大纲（{outline.episodes.length}{' '}
                      集）。重新生成会覆盖现有大纲，但不会删除已写好的场次与分镜。
                    </div>
                  ) : null}

                  {error ? (
                    <div className={inlineErrorClass}>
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
                      <span className="truncate font-mono text-[10px] text-[#A1A1AA]">
                        {engine}
                      </span>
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
              </>
            )}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
