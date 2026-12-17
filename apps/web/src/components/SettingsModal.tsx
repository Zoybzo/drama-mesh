import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Image as ImageIcon,
  Loader2,
  Mic,
  Save,
  ShieldCheck,
  Sparkles,
  Video,
  Wand2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  ProviderMode,
  ProviderSettingsInput,
  PublicProviderEndpointConfig,
  PublicTtsProviderConfig,
  PublicVideoProviderConfig,
  VideoAsyncMode,
} from '@drama-mesh/shared';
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

  useEffect(() => {
    if (!settingsModalOpen) return;
    void loadProviders();
    setTests(EMPTY_TEST);
  }, [settingsModalOpen, loadProviders]);

  useEffect(() => {
    if (!settingsModalOpen || !providers) return;
    setMode(providers.mode);
    setDraft({
      llm: draftFromPublic(providers.llm, 'llm'),
      image: draftFromPublic(providers.image, 'image'),
      video: draftFromPublic(providers.video, 'video'),
      tts: draftFromPublic(providers.tts, 'tts'),
    });
  }, [settingsModalOpen, providers]);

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

  if (!settingsModalOpen) return null;

  const buildInput = (): ProviderSettingsInput => ({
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
      ...(draft.video.pollPath?.trim()
        ? { pollPath: draft.video.pollPath.trim() }
        : {}),
    },
    tts: {
      enabled: draft.tts.enabled,
      baseUrl: draft.tts.baseUrl.trim(),
      apiKey: draft.tts.apiKey,
      model: draft.tts.model.trim(),
      defaultVoice: draft.tts.defaultVoice?.trim() ?? '',
      ...(draft.tts.clearApiKey ? { clearApiKey: true } : {}),
    },
  });

  const patchDraft = (kind: ProviderKind, patch: Partial<EndpointDraft>) => {
    setDraft((current) => ({ ...current, [kind]: { ...current[kind], ...patch } }));
    setTests((current) => ({ ...current, [kind]: { status: 'idle' } }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await saveProviders(buildInput());
      if (saved) {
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
              <h2 className="text-base font-bold tracking-tight text-white">AI 引擎设置</h2>
              <p className="text-[11px] text-slate-400">
                默认零配置离线运行；也可接入外部兼容 API 获得更强的拆解与生图能力。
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
          {/* Mode selector */}
          <section>
            <div className="eyebrow mb-2">运行模式</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setMode('local_studio')}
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
                onClick={() => setMode('hybrid')}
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
            {saving ? '保存中…' : '保存引擎配置'}
          </button>
        </div>
      </div>
    </div>
  );
}
