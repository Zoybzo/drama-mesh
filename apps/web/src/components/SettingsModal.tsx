import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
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
import { cn, copyToClipboard, roleLabel } from '../lib/ui';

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
type ExpandedMap = Record<ProviderKind, boolean>;

const PROVIDER_KINDS: ProviderKind[] = ['llm', 'image', 'video', 'tts'];

const OPENCODE_GO_MODEL_PRESETS = [
  'deepseek-v4.1-flash',
  'deepseek-v4-pro',
  'glm-5.3',
  'kimi-k3.1-pro',
] as const;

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

const DEFAULT_EXPANDED: ExpandedMap = {
  llm: true,
  image: false,
  video: false,
  tts: false,
};

const PROVIDER_META: Array<{
  kind: ProviderKind;
  title: string;
  subtitle: string;
  icon: typeof Cpu;
  baseUrlPlaceholder: string;
  modelPlaceholder: string;
}> = [
  {
    kind: 'llm',
    title: 'LLM 剧本与对话大脑',
    subtitle: '剧本拆解 · 对话构思 · 分镜提示词',
    icon: Sparkles,
    baseUrlPlaceholder: 'https://api.openai.com/v1',
    modelPlaceholder: 'gpt-4o-mini / deepseek-v4.1-flash',
  },
  {
    kind: 'image',
    title: 'Image 生图',
    subtitle: '角色定妆 · 首尾帧画面',
    icon: ImageIcon,
    baseUrlPlaceholder: 'https://api.openai.com/v1',
    modelPlaceholder: 'gpt-image-1 / flux-schnell',
  },
  {
    kind: 'video',
    title: 'Video 视频',
    subtitle: '图生视频 · 镜头动态预演',
    icon: Video,
    baseUrlPlaceholder: 'https://api.example.com/v1',
    modelPlaceholder: 'video-model-id',
  },
  {
    kind: 'tts',
    title: 'TTS 配音',
    subtitle: '角色音色 · 对白自动配音',
    icon: Mic,
    baseUrlPlaceholder: 'https://api.openai.com/v1',
    modelPlaceholder: 'tts-1 / cosyvoice',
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
  const [copiedErrorKind, setCopiedErrorKind] = useState<ProviderKind | null>(null);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'engine' | 'agents'>('engine');
  const [presets, setPresets] = useState<readonly ProviderPreset[]>(PROVIDER_PRESETS);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [agentPrompts, setAgentPrompts] = useState<AgentPromptOverrides>({});
  const [dirty, setDirty] = useState(false);
  const [expanded, setExpanded] = useState<ExpandedMap>(DEFAULT_EXPANDED);
  const [videoAdvancedOpen, setVideoAdvancedOpen] = useState(false);
  const dirtyRef = useRef(false);

  useEffect(() => {
    dirtyRef.current = false;
    setDirty(false);
    if (!settingsModalOpen) return;
    setTests(EMPTY_TEST);
    setActivePresetId(null);
    setExpanded({ ...DEFAULT_EXPANDED });
    setVideoAdvancedOpen(false);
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
    return PROVIDER_KINDS.filter(
      (kind) => draft[kind].enabled && draft[kind].baseUrl.trim(),
    ).length;
  }, [draft]);

  const disabledCapabilityCount = useMemo(
    () => PROVIDER_KINDS.filter((kind) => !draft[kind].enabled).length,
    [draft],
  );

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

  const showOpenCodeModels =
    activePresetId === 'opencode_go' ||
    draft.llm.baseUrl.includes('opencode.ai/inference/go');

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
      for (const kind of PROVIDER_KINDS) {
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
        setSettingsModalOpen(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (kind: ProviderKind) => {
    if (mode === 'local_studio') {
      pushToast({
        tone: 'info',
        title: '离线预演',
        message: '当前为零配置离线引擎，无需外部连接；切换到在线模型（API）后可测试外部 API。',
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
      <div
        className="modal-card max-w-3xl overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="AI 引擎设置"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-studio-border bg-studio-panel/60 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-studio-border bg-studio-raised text-studio-accent">
              <Cpu className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold tracking-tight text-studio-text">
                {activeTab === 'engine' ? 'AI 引擎设置' : 'AI 剧组 Agent 提示词'}
              </h2>
              <p className="truncate text-[11px] text-studio-text-secondary">
                {activeTab === 'engine'
                  ? '离线零配置即可创作，也可接入外部兼容 API 获得更强的拆解与生图能力。'
                  : '按需定制 5 类剧组 Agent 的 System Prompt，留空即恢复内置默认。'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSettingsModalOpen(false)}
            className="shrink-0 rounded-[6px] border border-studio-border bg-studio-bg p-1.5 text-studio-text-secondary transition-colors hover:border-studio-border-strong hover:text-studio-text"
            aria-label="关闭 AI 引擎设置"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div
          className="min-h-0 space-y-4 overflow-y-auto px-5 py-4"
          style={{ maxHeight: 'calc(88vh - 150px)' }}
        >
          {/* Top tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-studio-border-soft pb-3">
            <div
              className="inline-flex rounded-[8px] border border-studio-border bg-studio-bg p-0.5"
              role="tablist"
              aria-label="AI 设置分类"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'engine'}
                onClick={() => setActiveTab('engine')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[11px] font-semibold transition-colors',
                  activeTab === 'engine'
                    ? 'bg-[rgba(217,155,56,0.14)] text-studio-accent'
                    : 'text-studio-text-secondary hover:text-studio-text',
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
                  'inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[11px] font-semibold transition-colors',
                  activeTab === 'agents'
                    ? 'bg-[rgba(217,155,56,0.14)] text-studio-accent'
                    : 'text-studio-text-secondary hover:text-studio-text',
                )}
              >
                <Wand2 className="h-3.5 w-3.5" />
                AI 剧组 Agent 提示词
                {agentOverrideCount > 0 ? (
                  <span className="rounded-full border border-[#D99B38]/40 bg-[rgba(217,155,56,0.12)] px-1.5 py-0.5 text-[9px] font-semibold leading-none text-studio-accent">
                    {agentOverrideCount}
                  </span>
                ) : null}
              </button>
            </div>
            <span className="text-[10px] text-studio-text-muted">
              {activeTab === 'engine'
                ? '配置外部模型端点与运行模式'
                : '定制剧组 5 类 Agent 的 System Prompt'}
            </span>
          </div>

          {activeTab === 'engine' ? (
            <>
              {/* Compact mode switch */}
              <section className="flex flex-wrap items-center justify-between gap-2.5">
                <div
                  className="inline-flex rounded-[8px] border border-studio-border bg-studio-bg p-0.5"
                  role="group"
                  aria-label="运行模式"
                >
                  <button
                    type="button"
                    aria-pressed={mode === 'local_studio'}
                    onClick={() => {
                      markDirty();
                      setMode('local_studio');
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                      mode === 'local_studio'
                        ? 'bg-[rgba(217,155,56,0.16)] text-studio-accent'
                        : 'text-studio-text-secondary hover:text-studio-text',
                    )}
                    title="离线预演：免 Key 本地合成"
                  >
                    <Zap className="h-3 w-3" />
                    离线预演
                    <span className="hidden text-[10px] font-normal text-studio-text-muted sm:inline">
                      免 Key 本地合成
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === 'hybrid'}
                    onClick={() => {
                      markDirty();
                      setMode('hybrid');
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                      mode === 'hybrid'
                        ? 'bg-[rgba(217,155,56,0.16)] text-studio-accent'
                        : 'text-studio-text-secondary hover:text-studio-text',
                    )}
                    title="在线模型（API）：调用外部 API，失败自动回退本地"
                  >
                    <Wand2 className="h-3 w-3" />
                    在线模型（API）
                    <span className="hidden text-[10px] font-normal text-studio-text-muted sm:inline">
                      失败自动回退本地
                    </span>
                  </button>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-studio-text-secondary">
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      hybridConfiguredCount > 0 ? 'bg-emerald-400' : 'bg-studio-text-muted',
                    )}
                  />
                  已启用 {hybridConfiguredCount}/4 项
                </span>
              </section>

              {/* Quick platform pills */}
              {mode === 'hybrid' ? (
                <section>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="eyebrow !mb-0">快速选平台</span>
                    <span className="text-[10px] text-studio-text-muted">
                      点选自动启用对应能力并填入端点与推荐模型 · 不覆盖已填 API Key
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="快速选平台">
                    {presets.map((preset) => {
                      const selected = activePresetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => applyPreset(preset)}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors',
                            selected
                              ? 'border-[#D99B38]/70 bg-[rgba(217,155,56,0.14)] text-studio-text'
                              : 'border-studio-border bg-studio-bg text-studio-text-secondary hover:border-studio-border-strong hover:text-studio-text',
                          )}
                        >
                          <span>{preset.name}</span>
                          {preset.perkBadge ? (
                            <span
                              className={cn(
                                'rounded-full px-1.5 py-px text-[9px] font-semibold leading-none',
                                selected
                                  ? 'bg-[#D99B38]/25 text-studio-accent-bright'
                                  : 'bg-[rgba(217,155,56,0.1)] text-studio-accent',
                              )}
                            >
                              {preset.perkBadge}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                  {activePreset ? (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-studio-border-soft bg-studio-bg px-2.5 py-1.5 text-[11px] leading-4 text-studio-text-secondary">
                      <span className="min-w-0">
                        <span className="font-medium text-studio-text">{activePreset.name}</span>
                        <span className="text-studio-text-muted"> · {activePreset.docsHint}</span>
                      </span>
                      {activePreset.signupUrl ? (
                        <a
                          href={activePreset.signupUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-studio-accent transition-colors hover:text-studio-accent-bright"
                        >
                          <span>{activePreset.signupLabel ?? '前往获取 API Key'}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : null}
                    </div>
                  ) : (
                    <p className="mt-2 text-[10px] leading-4 text-studio-text-muted">
                      选择上方平台胶囊即可一键填入端点地址、推荐模型与异步轮询模式，仅需补填 API Key。
                    </p>
                  )}
                </section>
              ) : null}

              {/* Progressive provider accordion */}
              <section>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="eyebrow !mb-0">能力配置</span>
                  <span className="text-[10px] text-studio-text-muted">
                    测试连接前会自动保存当前配置
                  </span>
                </div>

                {mode === 'local_studio' || disabledCapabilityCount > 0 ? (
                  <div className="mb-2 flex items-start gap-1.5 rounded-[6px] border border-studio-border-soft bg-studio-bg px-2.5 py-2 text-[10px] leading-4 text-studio-text-secondary">
                    <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-studio-text-muted" />
                    <span>
                      {mode === 'local_studio'
                        ? '离线模式下不会调用外部 API（测试连接已停用）。可先配置端点，切换到「在线模型（API）」并开启对应开关后测试连通性并生效。'
                        : `在线模型模式下仅已开启开关且填好 Base URL 的能力会调用外部 API；还有 ${disabledCapabilityCount} 项开关未开启，可先测试连通性，再打开对应开关使其生效。`}
                    </span>
                  </div>
                ) : null}

                {providersLoading && !providers ? (
                  <div className="space-y-2">
                    {[0, 1, 2, 3].map((index) => (
                      <div key={index} className="studio-skeleton h-11 rounded-[8px]" />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {PROVIDER_META.map((meta) => {
                      const Icon = meta.icon;
                      const item = draft[meta.kind];
                      const publicEndpoint = providers
                        ? publicEndpointFor(providers, meta.kind)
                        : null;
                      const test = tests[meta.kind];
                      const isTts = meta.kind === 'tts';
                      const isExpanded = expanded[meta.kind];
                      const disabled = mode === 'local_studio';
                      const apiKeyPlaceholder = item.clearApiKey
                        ? '保存后将清空已存密钥'
                        : publicEndpoint?.hasApiKey
                          ? `${publicEndpoint.apiKeyMasked || '已存储'}（留空保留）`
                          : 'sk-...';
                      return (
                        <div
                          key={meta.kind}
                          className={cn(
                            'overflow-hidden rounded-[8px] border bg-studio-panel/70 transition-colors',
                            isExpanded ? 'border-studio-border-strong' : 'border-studio-border',
                            disabled && 'opacity-75',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpanded((current) => ({
                                  ...current,
                                  [meta.kind]: !current[meta.kind],
                                }))
                              }
                              aria-expanded={isExpanded}
                              className="flex min-w-0 flex-1 items-center gap-2.5 text-left focus:outline-none"
                            >
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-studio-border bg-studio-raised text-studio-accent">
                                <Icon className="h-3.5 w-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-[12px] font-semibold text-studio-text">
                                    {meta.title}
                                  </span>
                                  {item.enabled ? (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-px text-[9px] font-medium leading-none text-emerald-300">
                                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                                      已启用
                                    </span>
                                  ) : (
                                    <span className="rounded-full border border-studio-border-soft bg-studio-bg px-1.5 py-px text-[9px] leading-none text-studio-text-muted">
                                      未开启
                                    </span>
                                  )}
                                  {publicEndpoint?.hasApiKey ? (
                                    <span className="inline-flex items-center gap-1 text-[9px] leading-none text-studio-text-secondary">
                                      <ShieldCheck className="h-2.5 w-2.5" />
                                      {item.clearApiKey ? '待清空 Key' : '已存 Key'}
                                    </span>
                                  ) : null}
                                </span>
                                <span className="mt-1 block truncate text-[10px] text-studio-text-muted">
                                  {meta.subtitle}
                                </span>
                              </span>
                            </button>
                            <div className="flex shrink-0 items-center gap-1.5">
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
                                title={
                                  disabled ? '离线预演模式下外部端点不可启用' : undefined
                                }
                                className={cn(
                                  'relative h-5 w-9 shrink-0 rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                                  item.enabled
                                    ? 'border-emerald-400/50 bg-emerald-500/25'
                                    : 'border-studio-border bg-studio-bg',
                                )}
                              >
                                <span
                                  className={cn(
                                    'absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all',
                                    item.enabled
                                      ? 'left-[18px] bg-emerald-300'
                                      : 'left-0.5 bg-studio-text-muted',
                                  )}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpanded((current) => ({
                                    ...current,
                                    [meta.kind]: !current[meta.kind],
                                  }))
                                }
                                aria-label={isExpanded ? `收起 ${meta.title}` : `展开 ${meta.title}`}
                                className="rounded-[6px] p-1 text-studio-text-muted transition-colors hover:bg-studio-raised hover:text-studio-text"
                              >
                                <ChevronDown
                                  className={cn(
                                    'h-3.5 w-3.5 transition-transform',
                                    isExpanded && 'rotate-180',
                                  )}
                                />
                              </button>
                            </div>
                          </div>

                          {isExpanded ? (
                            <div className="space-y-2.5 border-t border-studio-border-soft bg-studio-bg/40 px-3 py-3">
                              <div className="grid gap-2.5 sm:grid-cols-2">
                                <label className="block">
                                  <span className="studio-label !mb-1 !text-[10px]">API Key</span>
                                  <input
                                    type="password"
                                    value={item.apiKey}
                                    onChange={(event) =>
                                      patchDraft(meta.kind, { apiKey: event.target.value })
                                    }
                                    placeholder={apiKeyPlaceholder}
                                    autoComplete="off"
                                    className="studio-input !py-1.5 text-xs"
                                    disabled={disabled}
                                  />
                                </label>
                                <label className="block">
                                  <span className="studio-label !mb-1 !text-[10px]">模型 Model</span>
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

                              {meta.kind === 'llm' && showOpenCodeModels ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[10px] text-studio-text-muted">
                                    OpenCode Go 常用模型
                                  </span>
                                  {OPENCODE_GO_MODEL_PRESETS.map((model) => {
                                    const selectedModel = item.model.trim() === model;
                                    return (
                                      <button
                                        key={model}
                                        type="button"
                                        disabled={disabled}
                                        aria-pressed={selectedModel}
                                        onClick={() => patchDraft('llm', { model })}
                                        className={cn(
                                          'rounded-full border px-2 py-0.5 text-[10px] transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                                          selectedModel
                                            ? 'border-[#D99B38]/70 bg-[rgba(217,155,56,0.14)] text-studio-text'
                                            : 'border-studio-border bg-studio-bg text-studio-text-secondary hover:border-studio-border-strong hover:text-studio-text',
                                        )}
                                      >
                                        {model}
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : null}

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

                              {isTts ? (
                                <label className="block">
                                  <span className="studio-label !mb-1 !text-[10px]">
                                    默认音色 Default Voice
                                  </span>
                                  <input
                                    type="text"
                                    value={item.defaultVoice ?? ''}
                                    onChange={(event) =>
                                      patchDraft(meta.kind, {
                                        defaultVoice: event.target.value,
                                      })
                                    }
                                    placeholder="alloy / nova / zh-CN-XiaoxiaoNeural"
                                    className="studio-input !py-1.5 text-xs"
                                    disabled={disabled}
                                  />
                                </label>
                              ) : null}

                              {meta.kind === 'video' ? (
                                <div className="rounded-[6px] border border-studio-border-soft bg-studio-bg/60">
                                  <button
                                    type="button"
                                    onClick={() => setVideoAdvancedOpen((open) => !open)}
                                    aria-expanded={videoAdvancedOpen}
                                    className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-[10px] text-studio-text-secondary transition-colors hover:text-studio-text"
                                  >
                                    <span>高级选项 · 异步模式与轮询路径</span>
                                    <ChevronDown
                                      className={cn(
                                        'h-3 w-3 transition-transform',
                                        videoAdvancedOpen && 'rotate-180',
                                      )}
                                    />
                                  </button>
                                  {videoAdvancedOpen ? (
                                    <div className="grid gap-2.5 border-t border-studio-border-soft px-2.5 py-2.5 sm:grid-cols-2">
                                      <label className="block">
                                        <span className="studio-label !mb-1 !text-[10px]">
                                          异步模式 Async Mode
                                        </span>
                                        <select
                                          value={item.asyncMode ?? 'auto'}
                                          onChange={(event) =>
                                            patchDraft('video', {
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
                                        <span className="mt-1 block text-[9px] leading-4 text-studio-text-muted">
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
                                            patchDraft('video', { pollPath: event.target.value })
                                          }
                                          placeholder="/v1/videos/{taskId}（留空自动拼接）"
                                          className="studio-input !py-1.5 text-xs"
                                          disabled={disabled}
                                        />
                                        <span className="mt-1 block text-[9px] leading-4 text-studio-text-muted">
                                          兼容任意异步图生视频网关，可用 {'{taskId}'} 占位符。
                                        </span>
                                      </label>
                                    </div>
                                  ) : null}
                                </div>
                              ) : null}

                              {publicEndpoint?.hasApiKey ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-studio-text-secondary">
                                  <span className="flex items-center gap-1.5">
                                    <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-300" />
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
                                      'rounded-[6px] border px-1.5 py-0.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                                      item.clearApiKey
                                        ? 'border-[#D99B38]/50 bg-[rgba(217,155,56,0.14)] text-studio-accent'
                                        : 'border-studio-border bg-studio-bg text-studio-text-secondary hover:border-studio-danger/50 hover:text-studio-danger',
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
                                      ? '离线预演模式下无需测试外部连接'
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
                                {test.status === 'done' && test.ok ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300">
                                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                                    <span>
                                      连接成功
                                      {test.latencyMs != null ? ` · ${test.latencyMs}ms` : ''}
                                    </span>
                                  </span>
                                ) : test.status === 'done' && !test.ok ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-studio-danger">
                                    <XCircle className="h-3 w-3 shrink-0" />
                                    <span>连接失败</span>
                                  </span>
                                ) : item.enabled ? (
                                  <span className="text-[10px] text-emerald-300/80">
                                    将调用外部 API，失败自动回退本地
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-studio-text-muted">
                                    开启后优先使用外部 API
                                  </span>
                                )}
                              </div>
                              {disabled || !item.enabled ? (
                                <p className="text-[10px] leading-4 text-studio-text-muted">
                                  {disabled
                                    ? '离线预演下不会调用外部 API：切换至「在线模型（API）」并开启该能力开关后，测试连接与配置才会生效。'
                                    : '该能力开关尚未开启：可先测试连通性，打开开关并保存后才会调用外部 API。'}
                                </p>
                              ) : null}
                              {test.status === 'done' && !test.ok ? (
                                <div
                                  role="alert"
                                  className="rounded-[6px] border border-studio-danger/35 bg-studio-danger/10 p-2.5 text-[11px] text-studio-danger"
                                >
                                  <div className="mb-1 flex items-center justify-between gap-2">
                                    <span className="font-medium">完整报错信息</span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const text = test.message || '连接失败';
                                        void copyToClipboard(text).then((ok) => {
                                          if (!ok) return;
                                          setCopiedErrorKind(meta.kind);
                                          window.setTimeout(() => {
                                            setCopiedErrorKind((current) =>
                                              current === meta.kind ? null : current,
                                            );
                                          }, 1800);
                                        });
                                      }}
                                      className="inline-flex items-center gap-1 rounded border border-studio-danger/35 bg-black/20 px-1.5 py-0.5 text-[10px] text-rose-200 transition hover:bg-black/35"
                                    >
                                      {copiedErrorKind === meta.kind ? (
                                        <>
                                          <Check className="h-2.5 w-2.5" />
                                          已复制
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="h-2.5 w-2.5" />
                                          复制
                                        </>
                                      )}
                                    </button>
                                  </div>
                                  <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-4 text-rose-100 select-text">
                                    {test.message || '连接失败'}
                                  </pre>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-studio-border-soft bg-studio-bg/60 px-3 py-2 text-[10px] text-studio-text-muted">
                <span>
                  当前操作者：{roleLabel(identity.role)} · {identity.name}
                </span>
                <span>设置全局生效，所有局域网连接设备共享同一引擎配置</span>
              </div>
            </>
          ) : (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-[8px] border border-studio-border bg-studio-panel/60 px-3.5 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-studio-text">
                    <Wand2 className="h-3.5 w-3.5 text-studio-accent" />
                    AI 剧组 Agent 提示词定制
                  </div>
                  <p className="mt-1 max-w-[560px] text-[10px] leading-4 text-studio-text-secondary">
                    在线微调大纲架构师、分集编剧、美术总监、分镜导演、质量审查员 5 类剧组 Agent 的
                    System Prompt。留空表示使用内置默认提示词；已自定义 {agentOverrideCount} /{' '}
                    {AGENT_ROLES.length} 项，将随「保存配置」一并提交。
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

              <div className="space-y-2.5">
                {AGENT_ROLES.map((role) => {
                  const value = agentPrompts[role.value] ?? '';
                  const customized = value.trim().length > 0;
                  return (
                    <div
                      key={role.value}
                      className={cn(
                        'rounded-[8px] border bg-studio-panel/55 p-3.5 transition-colors',
                        customized ? 'border-[#D99B38]/45' : 'border-studio-border',
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-studio-text">
                            {role.label}
                          </span>
                          <span className="text-[10px] text-studio-text-muted">
                            {role.labelEn} · <span className="font-mono">{role.value}</span>
                          </span>
                          <span
                            className={cn(
                              'rounded-full border px-1.5 py-0.5 text-[9px] font-semibold leading-none',
                              customized
                                ? 'border-[#D99B38]/40 bg-[rgba(217,155,56,0.12)] text-studio-accent'
                                : 'border-studio-border-soft bg-studio-bg text-studio-text-muted',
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
                      <p className="mt-1.5 text-[10px] leading-4 text-studio-text-secondary">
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
                      <div className="mt-1 flex items-center justify-between text-[9px] text-studio-text-muted">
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

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-studio-border-soft bg-studio-bg/60 px-3 py-2 text-[10px] text-studio-text-muted">
                <span>
                  当前操作者：{roleLabel(identity.role)} · {identity.name}
                </span>
                <span>Agent 提示词与引擎配置一并保存，全局生效</span>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-studio-border bg-studio-panel/60 px-5 py-3">
          <p className="min-w-0 truncate text-[10px] text-studio-text-muted">
            留空 API Key 会保留服务端已存密钥
          </p>
          <div className="flex shrink-0 items-center gap-2">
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
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saving ? '保存中…' : '保存配置'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
