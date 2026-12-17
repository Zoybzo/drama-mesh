import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Mic,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Video,
  Wand2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  AGENT_ROLES,
  PROVIDER_PRESETS,
  type AgentPromptOverrides,
  type AgentRoleKey,
  type ProviderMode,
  type ProviderPreset,
  type ProviderSettingsInput,
  type PublicProviderEndpointConfig,
  type PublicTtsProviderConfig,
  type PublicVideoProviderConfig,
  type TtsProviderConfig,
  type VideoAsyncMode,
  type VideoProviderConfig,
} from '@drama-mesh/shared';
import { getProviderPresets } from '../lib/api-director';
import { useStudioStore } from '../store/useStudioStore';
import type { ProviderKind } from '../lib/api';
import { cn, roleLabel } from '../lib/ui';

interface EndpointDraft {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  defaultVoice?: string;
  clearApiKey?: boolean;
  asyncMode?: VideoAsyncMode;
  pollPath?: string;
}

type DraftMap = Record<ProviderKind, EndpointDraft>;
type TestState = { status: 'idle' | 'testing' | 'done'; ok?: boolean; message?: string; latencyMs?: number };

const EMPTY_DRAFT: DraftMap = {
  llm: { enabled: false, baseUrl: '', apiKey: '', model: '' },
  image: { enabled: false, baseUrl: '', apiKey: '', model: '' },
  video: { enabled: false, baseUrl: '', apiKey: '', model: '', asyncMode: 'auto', pollPath: '' },
  tts: { enabled: false, baseUrl: '', apiKey: '', model: '', defaultVoice: '' },
};

const EMPTY_TEST: Record<ProviderKind, TestState> = {
  llm: { status: 'idle' },
  image: { status: 'idle' },
  video: { status: 'idle' },
  tts: { status: 'idle' },
};

const PROVIDER_META: Array<{
  kind: ProviderKind;
  title: string;
  subtitle: string;
  icon: typeof Cpu;
  baseUrlPlaceholder: string;
  modelPlaceholder: string;
  accent: string;
}> = [
  {
    kind: 'llm',
    title: 'LLM 剧本大脑',
    subtitle: '剧本拆解 · 台词润色 · 分镜提示词',
    icon: Sparkles,
    baseUrlPlaceholder: 'https://api.openai.com/v1',
    modelPlaceholder: 'gpt-4o-mini / deepseek-chat',
    accent: 'text-amber-300 border-amber-400/30 bg-amber-400/10',
  },
  {
    kind: 'image',
    title: 'Image 定妆与关键帧',
    subtitle: '角色定妆卡 · 首尾帧画面生成',
    icon: ImageIcon,
    baseUrlPlaceholder: 'https://api.openai.com/v1',
    modelPlaceholder: 'gpt-image-1 / flux-schnell',
    accent: 'text-cyan-300 border-cyan-400/30 bg-cyan-400/10',
  },
  {
    kind: 'video',
    title: 'Video 镜头视频',
    subtitle: '图生视频 · 镜头动态预演',
    icon: Video,
    baseUrlPlaceholder: 'https://api.example.com/v1',
    modelPlaceholder: 'video-model-id',
    accent: 'text-violet-300 border-violet-400/30 bg-violet-400/10',
  },
  {
    kind: 'tts',
    title: 'TTS 角色配音',
    subtitle: '角色音色 · 对白自动配音',
    icon: Mic,
    baseUrlPlaceholder: 'https://api.openai.com/v1',
    modelPlaceholder: 'tts-1 / cosyvoice',
    accent: 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10',
  },
];

const AGENT_ROLE_HINTS: Record<AgentRoleKey, string> = {
  outline_architect:
    '负责整季故事大纲、核心冲突、人物弧光、钩子表与分集梗概；输出需结构化且可直接驱动后续分集创作。',
  script_writer:
    '负责单集剧本正文、场景拆分、对白与动作描写；保持人物口吻一致并服务每集结尾钩子。',
  art_director:
    '负责美术风格、角色定妆、场景设定与连戏锁定词；保证全剧视觉资产统一、可跨镜头复用。',
  storyboard_director:
    '负责分镜拆解、景别/运镜/时长与画面及动态提示词；兼顾首帧静态构图与视频运镜连续性。',
  quality_reviewer:
    '负责成片质检与审片，识别连戏穿帮、节奏拖沓、提示词冲突、合规与音画问题并给出可执行修改建议。',
};

function draftFromPublic(
  endpoint: PublicProviderEndpointConfig | PublicTtsProviderConfig,
  kind: ProviderKind,
): EndpointDraft {
  return {
    enabled: endpoint.enabled,
    baseUrl: endpoint.baseUrl ?? '',
    apiKey: '',
    model: endpoint.model ?? '',
    ...(kind === 'tts'
      ? { defaultVoice: (endpoint as PublicTtsProviderConfig).defaultVoice ?? '' }
      : {}),
    ...(kind === 'video'
      ? {
          asyncMode:
            (endpoint as PublicVideoProviderConfig).asyncMode ?? 'auto',
          pollPath: (endpoint as PublicVideoProviderConfig).pollPath ?? '',
        }
      : {}),
  };
}

function publicEndpointFor(
  providers: {
    llm: PublicProviderEndpointConfig;
    image: PublicProviderEndpointConfig;
    video: PublicProviderEndpointConfig;
    tts: PublicTtsProviderConfig;
  },
  kind: ProviderKind,
): PublicProviderEndpointConfig | PublicTtsProviderConfig {
  if (kind === 'tts') return providers.tts;
  return providers[kind];
}

export default function SettingsModal() {
  const settingsModalOpen = useStudioStore((state) => state.settingsModalOpen);
  const setSettingsModalOpen = useStudioStore((state) => state.setSettingsModalOpen);
  const providers = useStudioStore((state) => state.providers);
  const providersLoading = useStudioStore((state) => state.providersLoading);
  const loadProviders = useStudioStore((state) => state.loadProviders);
  const saveProviders = useStudioStore((state) => state.saveProviders);
  const testProvider = useStudioStore((state) => state.testProvider);
  const identity = useStudioStore((state) => state.identity);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [mode, setMode] = useState<ProviderMode>('local_studio');
  const [draft, setDraft] = useState<DraftMap>(EMPTY_DRAFT);
  const [tests, setTests] = useState<Record<ProviderKind, TestState>>(EMPTY_TEST);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'engine' | 'agents'>('engine');
  const [presets, setPresets] = useState<readonly ProviderPreset[]>(PROVIDER_PRESETS);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [agentPrompts, setAgentPrompts] = useState<AgentPromptOverrides>({});
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);

  useEffect(() => {
    dirtyRef.current = false;
    setDirty(false);
    if (!settingsModalOpen) return;
    setTests(EMPTY_TEST);
    setActivePresetId(null);
    const state = useStudioStore.getState();
    if (!state.providers && !state.providersLoading) {
      void loadProviders();
    }
    let cancelled = false;
    void getProviderPresets()
      .then(({ presets: remotePresets }) => {
        if (!cancelled && remotePresets.length > 0) setPresets(remotePresets);
      })
      .catch(() => {
        if (!cancelled) setPresets(PROVIDER_PRESETS);
      });
    return () => {
      cancelled = true;
    };
  }, [settingsModalOpen, loadProviders]);

  useEffect(() => {
    if (!settingsModalOpen || !providers || dirty || dirtyRef.current) return;
    setMode(providers.mode);
    setDraft({
      llm: draftFromPublic(providers.llm, 'llm'),
      image: draftFromPublic(providers.image, 'image'),
      video: draftFromPublic(providers.video, 'video'),
      tts: draftFromPublic(providers.tts, 'tts'),
    });
    setAgentPrompts(
      Object.fromEntries(
        Object.entries(providers.agentPrompts ?? {}).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[1].trim().length > 0,
        ),
      ),
    );
  }, [settingsModalOpen, providers, dirty]);

  useEffect(() => {
    if (!settingsModalOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSettingsModalOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [settingsModalOpen, setSettingsModalOpen]);

  const hybridConfiguredCount = useMemo(() => {
    return (['llm', 'image', 'video', 'tts'] as ProviderKind[]).filter(
      (kind) => draft[kind].enabled && draft[kind].baseUrl.trim(),
    ).length;
  }, [draft]);

  const agentOverrideCount = useMemo(
    () =>
      AGENT_ROLES.filter((role) =>
        Boolean(agentPrompts[role.value]?.trim()),
      ).length,
    [agentPrompts],
  );

  if (!settingsModalOpen) return null;

  const activePreset =
    presets.find((item) => item.id === activePresetId) ??
    PROVIDER_PRESETS.find((item) => item.id === activePresetId) ??
    null;

  const buildInput = (): ProviderSettingsInput => {
    const normalizedAgentPrompts: AgentPromptOverrides = {};
    for (const role of AGENT_ROLES) {
      normalizedAgentPrompts[role.value] = agentPrompts[role.value]?.trim() ?? '';
    }
    return {
      mode,
      llm: {
        enabled: draft.llm.enabled,
        baseUrl: draft.llm.baseUrl.trim(),
        apiKey: draft.llm.apiKey,
        model: draft.llm.model.trim(),
        ...(draft.llm.clearApiKey ? { clearApiKey: true } : {}),
      },
      image: {
        enabled: draft.image.enabled,
        baseUrl: draft.image.baseUrl.trim(),
        apiKey: draft.image.apiKey,
        model: draft.image.model.trim(),
        ...(draft.image.clearApiKey ? { clearApiKey: true } : {}),
      },
      video: {
        enabled: draft.video.enabled,
        baseUrl: draft.video.baseUrl.trim(),
        apiKey: draft.video.apiKey,
        model: draft.video.model.trim(),
        ...(draft.video.clearApiKey ? { clearApiKey: true } : {}),
        asyncMode: draft.video.asyncMode ?? 'auto',
        pollPath: draft.video.pollPath?.trim() ?? '',
      },
      tts: {
        enabled: draft.tts.enabled,
        baseUrl: draft.tts.baseUrl.trim(),
        apiKey: draft.tts.apiKey,
        model: draft.tts.model.trim(),
        defaultVoice: draft.tts.defaultVoice?.trim() ?? '',
        ...(draft.tts.clearApiKey ? { clearApiKey: true } : {}),
      },
      agentPrompts: normalizedAgentPrompts,
    };
  };

  const markDirty = () => {
    dirtyRef.current = true;
    setDirty(true);
  };

  const patchDraft = (kind: ProviderKind, patch: Partial<EndpointDraft>) => {
    markDirty();
    setDraft((current) => ({ ...current, [kind]: { ...current[kind], ...patch } }));
    setTests((current) => ({ ...current, [kind]: { status: 'idle' } }));
  };

  const applyPreset = (preset: ProviderPreset) => {
    markDirty();
    setMode('hybrid');
    setActivePresetId(preset.id);
    setDraft((current) => {
      const next: DraftMap = { ...current };
      const kinds: ProviderKind[] = ['llm', 'image', 'video', 'tts'];
      for (const kind of kinds) {
        const presetEndpoint = preset[kind];
        if (!presetEndpoint) continue;
        const existing = current[kind];
        next[kind] = {
          ...existing,
          enabled: true,
          baseUrl: presetEndpoint.baseUrl ?? existing.baseUrl,
          model: presetEndpoint.model ?? existing.model,
          ...(kind === 'video'
            ? {
                asyncMode:
                  (presetEndpoint as Partial<VideoProviderConfig>).asyncMode ??
                  existing.asyncMode,
                pollPath:
                  (presetEndpoint as Partial<VideoProviderConfig>).pollPath ??
                  existing.pollPath,
              }
            : {}),
          ...(kind === 'tts'
            ? {
                defaultVoice:
                  (presetEndpoint as Partial<TtsProviderConfig>).defaultVoice ??
                  existing.defaultVoice,
              }
            : {}),
          // 保留用户已填写的 API Key 与清空密钥选择
          apiKey: existing.apiKey,
          clearApiKey: existing.clearApiKey,
        };
      }
      return next;
    });
    setTests(EMPTY_TEST);
    pushToast({
      tone: 'success',
      title: `已套用 ${preset.name}`,
      message: '已自动填入 Base URL、推荐 Model 与异步模式，仅需补填 API Key。',
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await saveProviders(buildInput());
      if (saved) {
        dirtyRef.current = false;
        setDirty(false);
        setDraft((current) => ({
          llm: { ...current.llm, apiKey: '', clearApiKey: false },
          image: { ...current.image, apiKey: '', clearApiKey: false },
          video: { ...current.video, apiKey: '', clearApiKey: false },
          tts: { ...current.tts, apiKey: '', clearApiKey: false },
        }));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (kind: ProviderKind) => {
    if (mode === 'local_studio') {
      pushToast({
        tone: 'info',
        title: '离线 Local Studio',
        message: '当前为零配置离线引擎，无需外部连接；切换到混合模式后可测试外部 API。',
      });
      return;
    }
    setTests((current) => ({ ...current, [kind]: { status: 'testing' } }));
    const saved = await saveProviders(buildInput());
    if (!saved) {
      setTests((current) => ({
        ...current,
        [kind]: { status: 'done', ok: false, message: '配置保存失败，请检查输入', latencyMs: 0 },
      }));
      return;
    }
    setDraft((current) => ({
      ...current,
      [kind]: { ...current[kind], apiKey: '' },
    }));
    const result = await testProvider(kind);
    if (!result) {
      setTests((current) => ({
        ...current,
        [kind]: { status: 'done', ok: false, message: '连接测试未返回结果', latencyMs: 0 },
      }));
      return;
    }
    setTests((current) => ({
      ...current,
      [kind]: {
        status: 'done',
        ok: result.ok,
        message: result.message,
        latencyMs: result.latencyMs,
      },
    }));
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setSettingsModalOpen(false);
      }}
    >
      <div className="modal-card max-w-4xl" role="dialog" aria-modal="true" aria-label="AI 引擎设置">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-studio-border/80 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/10 text-amber-300">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-tight text-white">
                {activeTab === 'engine' ? 'AI 引擎设置' : 'AI 剧组 Agent 提示词'}
              </h2>
              <p className="text-[11px] text-slate-400">
                {activeTab === 'engine'
                  ? '默认零配置离线运行；也可接入外部兼容 API 获得更强的拆解与生图能力。'
                  : '在线定制 5 类剧组 Agent 的 System Prompt，留空即恢复内置默认。'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSettingsModalOpen(false)}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-2 text-slate-400 transition hover:text-white"
            aria-label="关闭 AI 引擎设置"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-5 overflow-y-auto px-6 py-5" style={{ maxHeight: 'calc(88vh - 140px)' }}>
          {/* Top tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-studio-border/70 pb-3">
            <div
              className="inline-flex rounded-xl border border-studio-border bg-black/30 p-0.5"
              role="tablist"
              aria-label="AI 设置分类"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'engine'}
                onClick={() => setActiveTab('engine')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition',
                  activeTab === 'engine'
                    ? 'bg-amber-400/15 text-amber-200 shadow-[inset_0_0_0_1px_rgba(245,158,11,0.35)]'
                    : 'text-slate-400 hover:text-slate-100',
                )}
              >
                <Cpu className="h-3.5 w-3.5" />
                AI 引擎配置
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'agents'}
                onClick={() => setActiveTab('agents')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition',
                  activeTab === 'agents'
                    ? 'bg-violet-500/20 text-violet-100 shadow-[inset_0_0_0_1px_rgba(139,92,246,0.4)]'
                    : 'text-slate-400 hover:text-slate-100',
                )}
              >
                <Wand2 className="h-3.5 w-3.5" />
                AI 剧组 Agent 提示词
                {agentOverrideCount > 0 ? (
                  <span className="rounded-full border border-violet-400/40 bg-violet-500/20 px-1.5 py-0.5 text-[9px] font-bold text-violet-100">
                    {agentOverrideCount}
                  </span>
                ) : null}
              </button>
            </div>
            <span className="text-[10px] text-slate-500">
              {activeTab === 'engine'
                ? '配置外部模型端点与运行模式'
                : '定制剧组 5 类 Agent 的 System Prompt'}
            </span>
          </div>

          {activeTab === 'engine' ? (
            <>
          {/* Mode selector */}
          <section>
            <div className="eyebrow mb-2">运行模式</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  markDirty();
                  setMode('local_studio');
                }}
                className={cn(
                  'group relative overflow-hidden rounded-xl border p-4 text-left transition',
                  mode === 'local_studio'
                    ? 'border-amber-400/60 bg-amber-400/[0.08] shadow-[0_0_0_1px_rgba(245,158,11,0.25),0_12px_30px_-18px_rgba(245,158,11,0.4)]'
                    : 'border-studio-border bg-studio-panel/60 hover:border-studio-border-strong hover:bg-studio-raised/60',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Zap className="h-4 w-4 text-amber-300" />
                    <span className="text-sm font-bold text-white">离线 Local Studio 引擎</span>
                  </div>
                  <span
                    className={cn(
                      'mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 transition',
                      mode === 'local_studio'
                        ? 'border-amber-400 bg-amber-400 shadow-[inset_0_0_0_2px_#111520]'
                        : 'border-slate-600',
                    )}
                  />
                </div>
                <p className="mt-2 text-[11px] leading-5 text-slate-400">
                  零配置、免密钥、开箱即用。使用内置确定性剧本拆解、SVG 分镜画面生成与本地合成管线，特别适合局域网演示与离线创作。
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="chip !py-0.5 !text-[10px]">免 API Key</span>
                  <span className="chip !py-0.5 !text-[10px]">离线可用</span>
                  <span className="chip !py-0.5 !text-[10px]">内置合成</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  markDirty();
                  setMode('hybrid');
                }}
                className={cn(
                  'group relative overflow-hidden rounded-xl border p-4 text-left transition',
                  mode === 'hybrid'
                    ? 'border-cyan-400/60 bg-cyan-400/[0.08] shadow-[0_0_0_1px_rgba(34,211,238,0.25),0_12px_30px_-18px_rgba(34,211,238,0.4)]'
                    : 'border-studio-border bg-studio-panel/60 hover:border-studio-border-strong hover:bg-studio-raised/60',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wand2 className="h-4 w-4 text-cyan-300" />
                    <span className="text-sm font-bold text-white">混合模式（外部 API）</span>
                  </div>
                  <span
                    className={cn(
                      'mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 transition',
                      mode === 'hybrid'
                        ? 'border-cyan-400 bg-cyan-400 shadow-[inset_0_0_0_2px_#111520]'
                        : 'border-slate-600',
                    )}
                  />
                </div>
                <p className="mt-2 text-[11px] leading-5 text-slate-400">
                  对接 OpenAI 兼容的 LLM / 生图 / 图生视频 / 语音接口。未启用或调用失败的能力会自动回退到离线 Local Studio，创作不中断。
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="chip !py-0.5 !text-[10px]">OpenAI 兼容</span>
                  <span className="chip !py-0.5 !text-[10px]">已启用 {hybridConfiguredCount} 项</span>
                </div>
              </button>
            </div>
            {mode === 'local_studio' ? (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.06] px-3 py-2 text-[11px] text-emerald-200">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                当前所有 AI 能力由本机离线引擎提供，无需联网或填写任何密钥；下方外部 API 配置将被保留但不会调用。
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-cyan-400/25 bg-cyan-400/[0.06] px-3 py-2 text-[11px] text-cyan-200">
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                混合模式已启用：开启并填写对应服务后优先调用外部 API，失败自动回退本地引擎。
              </div>
            )}
          </section>

          {/* Platform presets (hybrid mode) */}
          {mode === 'hybrid' ? (
            <section>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="eyebrow">主流平台一键模板</div>
                <span className="text-[10px] text-slate-500">
                  点击自动填充 Base URL / 推荐 Model / 异步模式 · 不覆盖已填 API Key
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {presets.map((preset) => {
                  const selected = activePresetId === preset.id;
                  return (
                    <div
                      key={preset.id}
                      className={cn(
                        'flex flex-col justify-between rounded-xl border p-2.5 text-left transition',
                        selected
                          ? 'border-cyan-400/60 bg-cyan-400/[0.08] shadow-[0_0_0_1px_rgba(34,211,238,0.25)]'
                          : 'border-studio-border bg-studio-panel/55 hover:border-cyan-400/35 hover:bg-studio-raised/50',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => applyPreset(preset)}
                        aria-pressed={selected}
                        className="w-full text-left focus:outline-none"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-white">
                            <span>{preset.name}</span>
                            {preset.perkBadge ? (
                              <span className="rounded-full border border-amber-400/35 bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-200">
                                {preset.perkBadge}
                              </span>
                            ) : null}
                          </span>
                          {selected ? (
                            <span className="shrink-0 rounded-full border border-cyan-400/40 bg-cyan-400/15 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200">
                              已套用
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full border border-studio-border bg-black/25 px-1.5 py-0.5 text-[9px] text-slate-400">
                              一键填入
                            </span>
                          )}
                        </div>
                        <p className="mt-1 line-clamp-2 text-[10px] leading-4 text-slate-400">
                          {preset.description}
                        </p>
                      </button>
                      {preset.signupUrl ? (
                        <div className="mt-2 flex items-center justify-end border-t border-white/5 pt-1.5">
                          <a
                            href={preset.signupUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-cyan-300 transition hover:text-cyan-200"
                          >
                            <span>{preset.signupLabel ?? '获取 API Key'}</span>
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              {activePreset ? (
                <div className="mt-2 flex flex-wrap items-start justify-between gap-2 rounded-lg border border-cyan-400/25 bg-cyan-400/[0.05] px-3 py-2 text-[10px] leading-4 text-cyan-100/90">
                  <div className="flex items-start gap-2">
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" />
                    <span>
                      <strong className="font-semibold text-cyan-100">
                        {activePreset.name} 接入提示：
                      </strong>
                      {activePreset.docsHint} 已有 API Key 保持不变，补填缺失的 Key 后即可保存并测试连接。
                    </span>
                  </div>
                  {activePreset.signupUrl ? (
                    <a
                      href={activePreset.signupUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-cyan-400/40 bg-cyan-400/15 px-2 py-1 text-[10px] font-semibold text-cyan-100 transition hover:bg-cyan-400/25"
                    >
                      <span>{activePreset.signupLabel ?? '前往获取 API Key'}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : null}
                </div>
              ) : (
                <p className="mt-2 text-[10px] leading-4 text-slate-500">
                  选择上方任一平台模板即可一键填入端点地址、推荐模型与异步轮询模式，仅需补填 API Key。推荐平台链接含新人体验额度，同时支持本项目维护。
                </p>
              )}
            </section>
          ) : null}

          {/* Provider cards */}
          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="eyebrow">外部能力接入（混合模式生效）</div>
              <span className="text-[10px] text-slate-500">
                留空 API Key 会保留服务端已存密钥 · 测试连接前会自动保存当前配置
              </span>
            </div>

            {providersLoading && !providers ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {[0, 1, 2, 3].map((index) => (
                  <div key={index} className="studio-skeleton h-48 rounded-xl" />
                ))}
              </div>
            ) : (
              <div className="grid gap-3 lg:grid-cols-2">
                {PROVIDER_META.map((meta) => {
                  const Icon = meta.icon;
                  const item = draft[meta.kind];
                  const publicEndpoint = providers
                    ? publicEndpointFor(providers, meta.kind)
                    : null;
                  const test = tests[meta.kind];
                  const isTts = meta.kind === 'tts';
                  const disabled = mode === 'local_studio';
                  return (
                    <div
                      key={meta.kind}
                      className={cn(
                        'rounded-xl border border-studio-border bg-studio-panel/55 p-4 transition',
                        disabled && 'opacity-70',
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={cn(
                              'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                              meta.accent,
                            )}
                          >
                            <Icon className="h-4 w-4" />
                          </div>
                          <div>
                            <div className="text-xs font-bold text-white">{meta.title}</div>
                            <div className="text-[10px] text-slate-500">{meta.subtitle}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={item.enabled}
                          aria-label={`启用 ${meta.title}`}
                          disabled={disabled}
                          onClick={() => {
                            if (disabled) return;
                            patchDraft(meta.kind, { enabled: !item.enabled });
                          }}
                          title={disabled ? '离线 Local Studio 模式下外部端点不可启用' : undefined}
                          className={cn(
                            'relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition disabled:cursor-not-allowed disabled:opacity-45',
                            item.enabled
                              ? 'border-emerald-400/60 bg-emerald-500/30'
                              : 'border-studio-border bg-black/40',
                          )}
                        >
                          <span
                            className={cn(
                              'absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all',
                              item.enabled
                                ? 'left-[18px] bg-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.7)]'
                                : 'left-0.5 bg-slate-500',
                            )}
                          />
                        </button>
                      </div>

                      <div className="mt-3 space-y-2.5">
                        <label className="block">
                          <span className="studio-label !mb-1 !text-[10px]">Base URL</span>
                          <input
                            type="text"
                            value={item.baseUrl}
                            onChange={(event) =>
                              patchDraft(meta.kind, { baseUrl: event.target.value })
                            }
                            placeholder={meta.baseUrlPlaceholder}
                            className="studio-input !py-1.5 text-xs"
                            disabled={disabled}
                          />
                        </label>
                        <div className="grid gap-2.5 sm:grid-cols-2">
                          <label className="block">
                            <span className="studio-label !mb-1 !text-[10px]">API Key</span>
                            <input
                              type="password"
                              value={item.apiKey}
                              onChange={(event) =>
                                patchDraft(meta.kind, { apiKey: event.target.value })
                              }
                              placeholder={
                                item.clearApiKey
                                  ? '保存后将清空已存密钥'
                                  : publicEndpoint?.hasApiKey
                                    ? `${publicEndpoint.apiKeyMasked || '已存储'}（留空保留）`
                                    : 'sk-...'
                              }
                              autoComplete="off"
                              className="studio-input !py-1.5 text-xs"
                              disabled={disabled}
                            />
                          </label>
                          <label className="block">
                            <span className="studio-label !mb-1 !text-[10px]">Model</span>
                            <input
                              type="text"
                              value={item.model}
                              onChange={(event) =>
                                patchDraft(meta.kind, { model: event.target.value })
                              }
                              placeholder={meta.modelPlaceholder}
                              className="studio-input !py-1.5 text-xs"
                              disabled={disabled}
                            />
                          </label>
                        </div>
                        {isTts ? (
                          <label className="block">
                            <span className="studio-label !mb-1 !text-[10px]">默认音色 Default Voice</span>
                            <input
                              type="text"
                              value={item.defaultVoice ?? ''}
                              onChange={(event) =>
                                patchDraft(meta.kind, { defaultVoice: event.target.value })
                              }
                              placeholder="alloy / nova / zh-CN-XiaoxiaoNeural"
                              className="studio-input !py-1.5 text-xs"
                              disabled={disabled}
                            />
                          </label>
                        ) : null}

                        {meta.kind === 'video' ? (
                          <div className="grid gap-2.5 border-t border-studio-border-soft/70 pt-2.5 sm:grid-cols-2">
                            <label className="block">
                              <span className="studio-label !mb-1 !text-[10px]">
                                异步模式 Async Mode
                              </span>
                              <select
                                value={item.asyncMode ?? 'auto'}
                                onChange={(event) =>
                                  patchDraft(meta.kind, {
                                    asyncMode: event.target.value as VideoAsyncMode,
                                  })
                                }
                                className="studio-input !py-1.5 text-xs"
                                disabled={disabled}
                              >
                                <option value="auto">自动识别（推荐）</option>
                                <option value="sync">同步返回</option>
                                <option value="async">异步任务轮询</option>
                              </select>
                              <span className="mt-1 block text-[9px] leading-4 text-slate-500">
                                自动识别兼容多数异步图生视频网关；异步模式将轮询任务状态直至完成。
                              </span>
                            </label>
                            <label className="block">
                              <span className="studio-label !mb-1 !text-[10px]">
                                轮询路径 Poll Path（可选）
                              </span>
                              <input
                                type="text"
                                value={item.pollPath ?? ''}
                                onChange={(event) =>
                                  patchDraft(meta.kind, {
                                    pollPath: event.target.value,
                                  })
                                }
                                placeholder="/v1/videos/{taskId}（留空自动拼接）"
                                className="studio-input !py-1.5 text-xs"
                                disabled={disabled}
                              />
                              <span className="mt-1 block text-[9px] leading-4 text-slate-500">
                                兼容任意异步图生视频网关，可用 {'{taskId}'} 占位符。
                              </span>
                            </label>
                          </div>
                        ) : null}

                        {publicEndpoint?.hasApiKey ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-emerald-300/90">
                            <span className="flex items-center gap-1.5">
                              <ShieldCheck className="h-3 w-3" />
                              {item.clearApiKey
                                ? '保存后将清空服务端已存密钥'
                                : `服务端已保存密钥：${publicEndpoint.apiKeyMasked || '••••••••'}`}
                            </span>
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() =>
                                patchDraft(meta.kind, {
                                  clearApiKey: !item.clearApiKey,
                                  apiKey: '',
                                })
                              }
                              className={cn(
                                'rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-45',
                                item.clearApiKey
                                  ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                                  : 'border-rose-400/35 bg-rose-500/10 text-rose-200 hover:border-rose-300/60',
                              )}
                              title={
                                item.clearApiKey
                                  ? '点击撤销清空，保留已存密钥'
                                  : '保存配置时清空服务端已存密钥'
                              }
                            >
                              {item.clearApiKey ? '撤销清空' : '清空已存密钥'}
                            </button>
                          </div>
                        ) : null}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => void handleTest(meta.kind)}
                            disabled={disabled || test.status === 'testing'}
                            className="btn btn-secondary btn-xs disabled:cursor-not-allowed disabled:opacity-50"
                            title={
                              disabled
                                ? '离线模式下无需测试外部连接'
                                : '保存当前配置并测试外部 API 连通性'
                            }
                          >
                            {test.status === 'testing' ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Cpu className="h-3 w-3" />
                            )}
                            测试连接
                          </button>
                          {test.status === 'done' ? (
                            <span
                              className={cn(
                                'inline-flex min-w-0 items-center gap-1 text-[10px]',
                                test.ok ? 'text-emerald-300' : 'text-rose-300',
                              )}
                            >
                              {test.ok ? (
                                <CheckCircle2 className="h-3 w-3 shrink-0" />
                              ) : (
                                <XCircle className="h-3 w-3 shrink-0" />
                              )}
                              <span className="max-w-[190px] truncate" title={test.message}>
                                {test.ok ? '连接成功' : test.message || '连接失败'}
                                {test.ok && test.latencyMs != null ? ` · ${test.latencyMs}ms` : ''}
                              </span>
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-600">
                              {item.enabled ? '已启用' : '未启用'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="flex items-center justify-between rounded-lg border border-studio-border-soft bg-black/20 px-3 py-2 text-[10px] text-slate-500">
            <span>
              当前操作者：{roleLabel(identity.role)} · {identity.name}
            </span>
            <span>设置全局生效，所有局域网连接设备共享同一引擎配置</span>
          </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-violet-400/25 bg-violet-500/[0.06] px-4 py-3">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-violet-100">
                    <Wand2 className="h-3.5 w-3.5" />
                    AI 剧组 Agent 提示词定制
                  </div>
                  <p className="mt-1 max-w-[560px] text-[10px] leading-4 text-slate-400">
                    在线微调大纲架构师、分集编剧、美术总监、分镜导演、质量审查员 5 类剧组 Agent 的 System Prompt。
                    留空表示使用内置默认提示词；已自定义 {agentOverrideCount} / {AGENT_ROLES.length} 项，将随「保存」一并提交。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    markDirty();
                    setAgentPrompts({});
                  }}
                  disabled={agentOverrideCount === 0}
                  className="btn btn-secondary btn-xs disabled:cursor-not-allowed disabled:opacity-40"
                  title="清空全部自定义提示词，恢复内置默认"
                >
                  <RefreshCw className="h-3 w-3" />
                  全部恢复默认
                </button>
              </div>

              <div className="space-y-3">
                {AGENT_ROLES.map((role) => {
                  const value = agentPrompts[role.value] ?? '';
                  const customized = value.trim().length > 0;
                  return (
                    <div
                      key={role.value}
                      className={cn(
                        'rounded-xl border bg-studio-panel/55 p-4 transition',
                        customized
                          ? 'border-violet-400/35 shadow-[0_0_0_1px_rgba(139,92,246,0.12)]'
                          : 'border-studio-border',
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-white">{role.label}</span>
                          <span className="text-[10px] text-slate-500">
                            {role.labelEn} · <span className="font-mono">{role.value}</span>
                          </span>
                          <span
                            className={cn(
                              'rounded-full border px-1.5 py-0.5 text-[9px] font-semibold',
                              customized
                                ? 'border-violet-400/40 bg-violet-500/15 text-violet-200'
                                : 'border-slate-600/50 bg-slate-800/50 text-slate-400',
                            )}
                          >
                            {customized ? '已自定义' : '内置默认'}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={!customized}
                          onClick={() => {
                            markDirty();
                            setAgentPrompts((current) => {
                              const next = { ...current };
                              delete next[role.value];
                              return next;
                            });
                          }}
                          className="btn btn-secondary btn-xs disabled:cursor-not-allowed disabled:opacity-40"
                          title={`清空并恢复${role.label}默认 System Prompt`}
                        >
                          <RefreshCw className="h-3 w-3" />
                          恢复默认
                        </button>
                      </div>
                      <p className="mt-1.5 text-[10px] leading-4 text-slate-400">
                        {AGENT_ROLE_HINTS[role.value]}
                      </p>
                      <textarea
                        value={value}
                        onChange={(event) => {
                          markDirty();
                          setAgentPrompts((current) => ({
                            ...current,
                            [role.value]: event.target.value,
                          }));
                        }}
                        rows={5}
                        maxLength={8000}
                        placeholder={`${AGENT_ROLE_HINTS[role.value]}（留空使用内置默认 System Prompt）`}
                        aria-label={`${role.label} System Prompt`}
                        className="studio-input mt-2 resize-y font-mono text-[11px] leading-5"
                      />
                      <div className="mt-1 flex items-center justify-between text-[9px] text-slate-500">
                        <span>
                          {customized
                            ? '将覆盖服务端内置 System Prompt'
                            : '未填写时由服务端使用内置默认 System Prompt'}
                        </span>
                        <span className="timecode">{value.length} / 8000</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-studio-border-soft bg-black/20 px-3 py-2 text-[10px] text-slate-500">
                <span>
                  当前操作者：{roleLabel(identity.role)} · {identity.name}
                </span>
                <span>Agent 提示词与引擎配置一并保存，全局生效</span>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-studio-border/80 bg-black/20 px-6 py-3.5">
          <button
            type="button"
            onClick={() => setSettingsModalOpen(false)}
            className="btn btn-secondary btn-sm"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="btn btn-primary btn-sm"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {saving
              ? '保存中…'
              : activeTab === 'agents'
                ? '保存 Agent 提示词'
                : '保存引擎配置'}
          </button>
        </div>
      </div>
    </div>
  );
}
