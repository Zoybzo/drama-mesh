import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Clapperboard,
  Hash,
  Image as ImageIcon,
  Loader2,
  Lock,
  LockOpen,
  MapPin,
  Mic,
  Package,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Shirt,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  UserRound,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import {
  ASSET_TYPES,
  REFERENCE_VIEW_KINDS,
  type Asset,
  type AssetSheetStyle,
  type BatchDryRunPreview,
  type AssetReferenceView,
  type AssetType,
  type ProjectOutline,
  type ReferenceViewKind,
  type UpdateAssetInput,
  type WardrobeItemInput,
} from '@drama-mesh/shared';
import { mediaUrl } from '../lib/api';
import { previewBatchAssets } from '../lib/api-director';
import { generateAssetView, importAssetsFromOutline } from '../lib/api-preprod';
import { useStudioStore } from '../store/useStudioStore';
import BatchDryRunModal from './BatchDryRunModal';
import { ConfirmDialog } from './ConfirmDialog';
import { StageCopilotPanel } from './StageCopilotPanel';
import {
  assetTypeLabel,
  cn,
  formatMemberTag,
  formatRelativeTime,
  generateConsistencySeed,
  initialsOf,
  makeId,
  messageOf,
} from '../lib/ui';

const REFERENCE_VIEW_META: Record<
  ReferenceViewKind,
  { label: string; hint: string }
> = {
  front_anchor: { label: '正面锚点', hint: '正面全身，锁定体型、轮廓与主服装' },
  closeup: { label: '大头特写', hint: '面部五官、妆容与发型特写' },
  side_90: { label: '90°侧面', hint: '纯侧面轮廓、头身比与侧面服装' },
  back: { label: '背面', hint: '背面发型、服装背部结构与配饰' },
  detail: { label: '服装细节', hint: '材质、纹样、配饰与手部细节' },
};

const SCENE_LIGHTING_PRESETS = [
  '清晨',
  '正午',
  '黄昏',
  '夜景',
  '雨夜',
  '室内暖光',
  '室内冷光',
];

function serializeReferenceViews(views: AssetReferenceView[]): string {
  // stale / updatedAt are server-driven metadata; only user-editable fields
  // should mark the draft dirty.
  return JSON.stringify(
    views.map((view) => ({
      kind: view.kind,
      label: view.label,
      imageUrl: view.imageUrl.trim(),
      prompt: view.prompt ?? '',
    })),
  );
}

function deriveLockPhraseFromAppearance(text: string): string {
  const cleaned = text.trim();
  if (!cleaned) return '';
  const ignored =
    /(镜头|机位|光线|打光|背景|氛围|电影感|景深|构图|画质|高清|超清|写实|4k|8k|渲染|插画|风格)/i;
  const parts = cleaned
    .split(/[，,。.；;、\n]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !ignored.test(part));
  const picked = parts.slice(0, 4).join('，');
  return (picked || cleaned).slice(0, 80);
}

const TYPE_STYLE: Record<
  AssetType,
  { badge: string; accent: string; gradient: string; icon: typeof UserRound }
> = {
  character: {
    badge: 'border-amber-400/40 bg-amber-400/12 text-amber-200',
    accent: 'text-amber-300',
    gradient: 'from-amber-500/25 via-orange-500/10 to-transparent',
    icon: UserRound,
  },
  scene: {
    badge: 'border-cyan-400/40 bg-cyan-400/12 text-cyan-200',
    accent: 'text-cyan-300',
    gradient: 'from-cyan-500/25 via-sky-500/10 to-transparent',
    icon: MapPin,
  },
  prop: {
    badge: 'border-violet-400/40 bg-violet-400/12 text-violet-200',
    accent: 'text-violet-300',
    gradient: 'from-violet-500/25 via-fuchsia-500/10 to-transparent',
    icon: Package,
  },
};

type IssueFilter = 'all' | 'missing_image' | 'missing_lock' | 'stale_views' | 'unused';

const ISSUE_FILTER_LABEL: Record<Exclude<IssueFilter, 'all'>, string> = {
  missing_image: '缺定妆图',
  missing_lock: '缺连戏词',
  stale_views: '视图过期',
  unused: '未引用',
};

const SHEET_STYLE_STORAGE_KEY = 'dramamesh.asset_sheet_style';
const COPILOT_OPEN_STORAGE_KEY = 'dramamesh.assets_copilot_open';
const CHARACTER_SHEET_STYLE_OPTIONS: ReadonlyArray<{
  value: AssetSheetStyle;
  label: string;
  hint: string;
}> = [
  {
    value: 'closeup_turnaround',
    label: '头肩+三视图',
    hint: '左侧头肩特写 + 右侧正/侧/背全身三视图，适合锁脸又锁装',
  },
  {
    value: 'headless_turnaround',
    label: '无头三视图',
    hint: '颈部以下正/侧/背服装结构三视图，适合纯锁穿搭',
  },
  {
    value: 'portrait',
    label: '单立绘',
    hint: '竖幅角色立绘定妆卡，适合海报与主卡展示',
  },
];

function readStoredAssetSheetStyle(): AssetSheetStyle {
  try {
    const stored = window.localStorage.getItem(SHEET_STYLE_STORAGE_KEY);
    if (
      stored === 'closeup_turnaround' ||
      stored === 'headless_turnaround' ||
      stored === 'portrait'
    ) {
      return stored;
    }
  } catch {
    // localStorage may be unavailable (private mode / embedded webview); use default.
  }
  return 'closeup_turnaround';
}

function persistAssetSheetStyle(style: AssetSheetStyle): void {
  try {
    window.localStorage.setItem(SHEET_STYLE_STORAGE_KEY, style);
  } catch {
    // Ignore storage failures; the selection still applies to this session.
  }
}

export interface PendingOutlineAsset {
  type: AssetType;
  name: string;
  summary: string;
  appearancePrompt: string;
  voiceProfile: string;
  note: string;
  role: string;
  tags: string[];
}

function outlineAssetKey(item: Pick<PendingOutlineAsset, 'type' | 'name'>): string {
  return `${item.type}:${item.name.trim().toLowerCase()}`;
}

/**
 * Mirrors the server's outline → asset derivation so the UI preview always
 * matches what `POST /api/projects/:projectId/assets/import-from-outline`
 * will create. Existing assets are excluded by `(type, lowercased name)`.
 */
export function derivePendingOutlineAssets(
  outline: ProjectOutline | null | undefined,
  existingAssets: Asset[],
): PendingOutlineAsset[] {
  if (!outline) return [];
  const characters = outline.characters ?? [];
  const charactersByName = new Map<string, (typeof characters)[number]>();
  for (const character of characters) {
    const key = (character.name ?? '').trim().toLowerCase();
    if (!key || charactersByName.has(key)) continue;
    charactersByName.set(key, character);
  }

  const drafts: PendingOutlineAsset[] = [];
  const seen = new Set<string>();
  const addDraft = (
    type: AssetType,
    rawName: string,
    note: string,
    isNarrativeProp?: boolean,
  ): void => {
    const name = rawName.trim();
    if (!name) return;
    const key = outlineAssetKey({ type, name });
    if (seen.has(key)) return;
    seen.add(key);

    const trimmedNote = note.trim();
    let summary = '';
    let appearancePrompt = '';
    let voiceProfile = '';
    let role = '';
    if (type === 'character') {
      const character = charactersByName.get(name.toLowerCase());
      role = character?.role?.trim() ?? '';
      const parts: string[] = [];
      const pushPart = (value: string | undefined): void => {
        const trimmed = (value ?? '').trim();
        if (!trimmed || parts.includes(trimmed)) return;
        parts.push(trimmed);
      };
      pushPart(trimmedNote);
      pushPart(character?.role);
      pushPart(character?.motivation);
      pushPart(character?.arc);
      summary = parts.join('；');
      appearancePrompt = character?.appearanceHint?.trim() || trimmedNote;
      voiceProfile = character?.voiceHint?.trim() ?? '';
    } else {
      summary = trimmedNote;
      appearancePrompt = trimmedNote;
    }

    const tags: string[] = [];
    if (isNarrativeProp === true) tags.push('叙事关键道具');
    tags.push('大纲导入');
    drafts.push({
      type,
      name,
      summary,
      appearancePrompt,
      voiceProfile,
      note: trimmedNote,
      role,
      tags,
    });
  };

  for (const hint of outline.assetHints ?? []) {
    addDraft(hint.type, hint.name, hint.note ?? '', hint.isNarrativeProp);
  }
  for (const character of characters) {
    addDraft('character', character.name, '', undefined);
  }

  const existingKeys = new Set(existingAssets.map((asset) => outlineAssetKey(asset)));
  return drafts.filter((draft) => !existingKeys.has(outlineAssetKey(draft)));
}

interface WardrobeDraft {
  key: string;
  id?: string;
  name: string;
  description: string;
  imageUrl: string;
}

interface AssetDraft {
  type: AssetType;
  name: string;
  summary: string;
  appearancePrompt: string;
  consistencySeed: string;
  voiceProfile: string;
  referenceImageUrl: string;
  lockPhrase: string;
  lightingVariants: string[];
  referenceViews: AssetReferenceView[];
  wardrobes: WardrobeDraft[];
  tagsText: string;
}

function makeDraft(asset: Asset): AssetDraft {
  return {
    type: asset.type,
    name: asset.name,
    summary: asset.summary,
    appearancePrompt: asset.appearancePrompt,
    consistencySeed: asset.consistencySeed,
    voiceProfile: asset.voiceProfile,
    referenceImageUrl: asset.referenceImageUrl,
    lockPhrase: asset.lockPhrase ?? '',
    lightingVariants: [...(asset.lightingVariants ?? [])],
    referenceViews: (asset.referenceViews ?? []).map((view) => ({
      ...view,
      stale: view.stale === true,
    })),
    wardrobes: asset.wardrobes.map((item) => ({
      key: item.id,
      id: item.id,
      name: item.name,
      description: item.description,
      imageUrl: item.imageUrl ?? '',
    })),
    tagsText: asset.tags.join('，'),
  };
}

function draftContentSignature(draft: AssetDraft): string {
  return JSON.stringify({
    type: draft.type,
    name: draft.name,
    summary: draft.summary,
    appearancePrompt: draft.appearancePrompt,
    consistencySeed: draft.consistencySeed,
    voiceProfile: draft.voiceProfile,
    referenceImageUrl: draft.referenceImageUrl,
    lockPhrase: draft.lockPhrase,
    lightingVariants: draft.lightingVariants,
    referenceViews: serializeReferenceViews(draft.referenceViews),
    wardrobes: draft.wardrobes.map((item) => ({
      id: item.id ?? '',
      name: item.name,
      description: item.description,
      imageUrl: item.imageUrl,
    })),
    tagsText: draft.tagsText,
  });
}

function assetVersionOf(asset: Asset): string {
  return JSON.stringify([
    asset.updatedAt,
    asset.type,
    asset.name,
    asset.summary,
    asset.appearancePrompt,
    asset.consistencySeed,
    asset.voiceProfile,
    asset.referenceImageUrl,
    asset.lockPhrase ?? '',
    asset.lightingVariants ?? [],
    asset.referenceViews ?? [],
    asset.tags,
    asset.wardrobes,
  ]);
}

export default function AssetBible() {
  const bundle = useStudioStore((state) => state.bundle);
  const identity = useStudioStore((state) => state.identity);
  const locks = useStudioStore((state) => state.locks);
  const peers = useStudioStore((state) => state.peers);
  const startBatchGenerateAssets = useStudioStore((state) => state.startBatchGenerateAssets);
  const setActiveStage = useStudioStore((state) => state.setActiveStage);
  const activeEntity = useStudioStore((state) => state.activeEntity);
  const renderJobs = useStudioStore((state) => state.renderJobs);
  const pushToast = useStudioStore((state) => state.pushToast);
  const refreshBundle = useStudioStore((state) => state.refreshBundle);

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | AssetType>('all');
  const [issueFilter, setIssueFilter] = useState<IssueFilter>('all');
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [batchStarting, setBatchStarting] = useState(false);
  const [dryRunLoading, setDryRunLoading] = useState(false);
  const [batchDryRun, setBatchDryRun] = useState<BatchDryRunPreview | null>(null);
  const [importingOutline, setImportingOutline] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(COPILOT_OPEN_STORAGE_KEY) === 'true') {
        setCopilotOpen(true);
      }
    } catch {
      // localStorage may be unavailable (private mode / embedded webview); keep default closed.
    }
  }, []);

  const toggleCopilotOpen = () => {
    setCopilotOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(COPILOT_OPEN_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage failures; the toggle still applies to this session.
      }
      return next;
    });
  };

  const closeCopilot = () => {
    setCopilotOpen(false);
    try {
      window.localStorage.setItem(COPILOT_OPEN_STORAGE_KEY, 'false');
    } catch {
      // Ignore storage failures; the panel still closes for this session.
    }
  };

  const assets = bundle?.assets ?? [];
  const pendingOutlineAssets = useMemo(
    () => derivePendingOutlineAssets(bundle?.project.outline, assets),
    [bundle?.project.outline, assets],
  );

  useEffect(() => {
    if (importModalOpen && pendingOutlineAssets.length === 0) setImportModalOpen(false);
  }, [importModalOpen, pendingOutlineAssets.length]);
  const shots = bundle?.shots ?? [];
  const assetsWithImage = assets.filter((asset) => Boolean(asset.referenceImageUrl)).length;
  const missingImageCount = assets.length - assetsWithImage;
  const allAssetsStyled = assets.length > 0 && missingImageCount === 0;
  const missingLockPhraseCount = assets.filter(
    (asset) => asset.type === 'character' && !asset.lockPhrase?.trim(),
  ).length;
  const staleViewCount = assets.filter((asset) =>
    Boolean(asset.referenceViews?.some((view) => view.stale)),
  ).length;

  const toggleIssueFilter = (
    filter: Exclude<IssueFilter, 'all'>,
    count: number,
    emptyMessage: string,
  ) => {
    if (count === 0) {
      pushToast({ tone: 'info', message: emptyMessage });
      return;
    }
    if (issueFilter === filter) {
      setIssueFilter('all');
      return;
    }
    setIssueFilter(filter);
    setTypeFilter('all');
  };

  const resetFilters = () => {
    setQuery('');
    setTypeFilter('all');
    setIssueFilter('all');
  };

  const activeBatchJob = useMemo(() => {
    const projectId = bundle?.project.id;
    if (!projectId) return null;
    return (
      Object.values(renderJobs).find(
        (job) =>
          job.projectId === projectId &&
          job.type === 'batch_assets' &&
          (job.status === 'queued' || job.status === 'running'),
      ) ?? null
    );
  }, [bundle?.project.id, renderJobs]);
  const batchBusy = batchStarting || Boolean(activeBatchJob);

  const handleBatchGenerate = async () => {
    if (!bundle || batchBusy || dryRunLoading) return;
    if (assets.length === 0) {
      pushToast({ tone: 'info', message: '还没有资产，请先在剧本工坊拆解剧本或手动新建资产。' });
      return;
    }
    if (missingImageCount === 0) {
      pushToast({ tone: 'info', message: '所有资产均已有定妆参考图，无需批量生成。' });
      return;
    }
    setDryRunLoading(true);
    try {
      const { preview } = await previewBatchAssets(bundle.project.id, { onlyMissing: true });
      if (preview.items.length === 0) {
        pushToast({ tone: 'info', message: '本次预演没有需要补生成的定妆卡，未产生任何消耗。' });
        return;
      }
      setBatchDryRun(preview);
    } catch (error) {
      pushToast({
        tone: 'error',
        title: '预算预览失败',
        message: messageOf(error, '无法获取批量定妆预览，请稍后重试'),
      });
    } finally {
      setDryRunLoading(false);
    }
  };

  const handleConfirmBatchGenerate = async (selectedIds?: string[]) => {
    if (!batchDryRun || batchStarting) return;
    setBatchStarting(true);
    try {
      const job = await startBatchGenerateAssets(
        selectedIds && selectedIds.length > 0
          ? { onlyMissing: true, assetIds: selectedIds }
          : { onlyMissing: true },
      );
      if (job) setBatchDryRun(null);
    } catch (error) {
      pushToast({
        tone: 'error',
        title: '提交批量任务失败',
        message: messageOf(error, '请稍后重试'),
      });
    } finally {
      setBatchStarting(false);
    }
  };

  const handleImportOutlineAssets = async (keys?: string[]) => {
    if (!bundle || importingOutline) return;
    if (keys !== undefined && keys.length === 0) {
      pushToast({
        tone: 'warning',
        title: '未选择任何资产',
        message: '请至少勾选一个叙事资产后再导入。',
      });
      return;
    }
    setImportingOutline(true);
    try {
      const result =
        keys !== undefined
          ? await importAssetsFromOutline(bundle.project.id, { keys })
          : await importAssetsFromOutline(bundle.project.id);
      await refreshBundle();
      if (keys !== undefined) setImportModalOpen(false);
      const skippedNote =
        result.skippedCount > 0 ? `，跳过 ${result.skippedCount} 个已存在资产` : '';
      pushToast({
        tone: 'success',
        title: '大纲资产已导入',
        message: `已从大纲导入 ${result.created.length} 个资产${skippedNote}`,
      });
    } catch (error) {
      pushToast({
        tone: 'error',
        title: '从大纲导入失败',
        message: messageOf(error, '无法导入大纲资产，请稍后重试'),
      });
    } finally {
      setImportingOutline(false);
    }
  };

  useEffect(() => {
    if (selectedAssetId && bundle && !bundle.assets.some((asset) => asset.id === selectedAssetId)) {
      setSelectedAssetId(null);
    }
  }, [selectedAssetId, bundle]);

  useEffect(() => {
    if (!activeEntity || activeEntity.type !== 'asset') return;
    const target = bundle?.assets.find((asset) => asset.id === activeEntity.id);
    if (!target) return;
    setSelectedAssetId((current) => (current === target.id ? current : target.id));
  }, [activeEntity, bundle?.assets]);

  const referenceCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const shot of shots) {
      const ids = new Set<string>([...shot.boundAssetIds, ...(shot.speakerAssetId ? [shot.speakerAssetId] : [])]);
      for (const id of ids) {
        map.set(id, (map.get(id) ?? 0) + 1);
      }
    }
    return map;
  }, [shots]);

  const unusedAssetCount =
    shots.length > 0
      ? assets.filter((asset) => (referenceCounts.get(asset.id) ?? 0) === 0).length
      : 0;

  const counts = useMemo(() => {
    return {
      all: assets.length,
      character: assets.filter((asset) => asset.type === 'character').length,
      scene: assets.filter((asset) => asset.type === 'scene').length,
      prop: assets.filter((asset) => asset.type === 'prop').length,
    };
  }, [assets]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return assets
      .filter((asset) => typeFilter === 'all' || asset.type === typeFilter)
      .filter((asset) => {
        if (issueFilter === 'missing_image') return !asset.referenceImageUrl;
        if (issueFilter === 'missing_lock') {
          return asset.type === 'character' && !asset.lockPhrase?.trim();
        }
        if (issueFilter === 'stale_views') {
          return Boolean(asset.referenceViews?.some((view) => view.stale));
        }
        if (issueFilter === 'unused') {
          return shots.length > 0 && (referenceCounts.get(asset.id) ?? 0) === 0;
        }
        return true;
      })
      .filter((asset) => {
        if (!keyword) return true;
        return (
          asset.name.toLowerCase().includes(keyword) ||
          asset.summary.toLowerCase().includes(keyword) ||
          asset.appearancePrompt.toLowerCase().includes(keyword) ||
          asset.tags.some((tag) => tag.toLowerCase().includes(keyword))
        );
      })
      .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  }, [assets, typeFilter, issueFilter, query, referenceCounts, shots.length]);

  if (!bundle) return null;

  const selectedAsset = selectedAssetId
    ? assets.find((asset) => asset.id === selectedAssetId) ?? null
    : null;
  const hasScriptScenes = bundle.episodes.length > 0 && bundle.scenes.length > 0;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header */}
      <header className="shrink-0 border-b border-white/[0.07] bg-[#161618] px-4 pt-4 pb-3 sm:px-6">
        <div className="mx-auto max-w-[1500px]">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="text-[10px] font-semibold tracking-[0.18em] text-zinc-500 uppercase">
                Asset Bible · 资产定妆库
              </div>
              <h1 className="mt-1 flex items-center gap-2.5 text-xl font-semibold tracking-tight text-zinc-100">
                角色 · 场景 · 道具定妆库
                <span className="rounded-md border border-white/[0.07] bg-[#1C1C1F] px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-400">
                  {assets.length} ASSETS
                </span>
              </h1>
              <p className="mt-1 text-[11px] text-zinc-500">
                为角色 / 场景 / 道具定妆并锁定参考图与 Consistency Seed，保证每一镜外观一致。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索资产名称、外观提示词…"
                  className="studio-input !w-56 !py-1.5 !pl-8 text-xs"
                  aria-label="搜索资产"
                />
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="btn btn-primary btn-sm"
              >
                <Plus className="h-4 w-4" />
                新建资产
              </button>
            </div>
          </div>

          {/* 定妆就绪度与步骤操作 */}
          <div className="mt-3 rounded-xl border border-white/[0.07] bg-[#1C1C1F] px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="flex min-w-[200px] flex-1 items-center gap-2.5">
                <StatusMetric
                  active={issueFilter === 'missing_image'}
                  label="已定妆"
                  value={`${assetsWithImage}/${assets.length}`}
                  hint="点击筛选尚未定妆的资产"
                  icon={
                    <CheckCircle2
                      className={cn(
                        'h-3.5 w-3.5',
                        assets.length > 0 && missingImageCount === 0
                          ? 'text-[#4EA87E]'
                          : 'text-zinc-500',
                      )}
                    />
                  }
                  onClick={() =>
                    toggleIssueFilter(
                      'missing_image',
                      missingImageCount,
                      '所有资产均已定妆，无需补图。',
                    )
                  }
                />
                <div className="h-1.5 min-w-[80px] flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${assets.length > 0 ? Math.round((assetsWithImage / assets.length) * 100) : 0}%`,
                      backgroundColor: '#4EA87E',
                    }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <StatusMetric
                  active={issueFilter === 'missing_lock'}
                  label="缺连戏词"
                  value={String(missingLockPhraseCount)}
                  hint="仅统计尚未填写连戏锁定词的角色资产，点击筛选"
                  icon={
                    <LockOpen
                      className={cn(
                        'h-3.5 w-3.5',
                        missingLockPhraseCount > 0 ? 'text-amber-300/75' : 'text-zinc-600',
                      )}
                    />
                  }
                  onClick={() =>
                    toggleIssueFilter(
                      'missing_lock',
                      missingLockPhraseCount,
                      '所有角色均已填写连戏锁定词。',
                    )
                  }
                />
                <StatusMetric
                  active={issueFilter === 'stale_views'}
                  label="视图过期"
                  value={String(staleViewCount)}
                  hint="统计参考多视图已过期的资产，点击筛选"
                  icon={
                    <AlertTriangle
                      className={cn(
                        'h-3.5 w-3.5',
                        staleViewCount > 0 ? 'text-amber-300/75' : 'text-zinc-600',
                      )}
                    />
                  }
                  onClick={() =>
                    toggleIssueFilter(
                      'stale_views',
                      staleViewCount,
                      '暂无过期视图，多视图锚点均为最新。',
                    )
                  }
                />
                {shots.length > 0 ? (
                  <StatusMetric
                    active={issueFilter === 'unused'}
                    label="未引用"
                    value={String(unusedAssetCount)}
                    hint="点击筛选尚未被任何分镜引用的资产"
                    icon={
                      <Clapperboard
                        className={cn(
                          'h-3.5 w-3.5',
                          unusedAssetCount > 0 ? 'text-[#D99B38]' : 'text-zinc-600',
                        )}
                      />
                    }
                    onClick={() =>
                      toggleIssueFilter(
                        'unused',
                        unusedAssetCount,
                        '所有资产都已被分镜引用。',
                      )
                    }
                  />
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {pendingOutlineAssets.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setImportModalOpen(true)}
                    disabled={importingOutline}
                    className="btn btn-outline btn-xs"
                    title="打开选择导入弹窗，从故事大纲的叙事资产清单中勾选要建卡的资产"
                  >
                    {importingOutline ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    {importingOutline
                      ? '正在导入…'
                      : `从大纲导入 (${pendingOutlineAssets.length})`}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void handleBatchGenerate()}
                  disabled={
                    dryRunLoading || batchBusy || missingImageCount === 0 || assets.length === 0
                  }
                  className="btn btn-secondary btn-xs"
                  title={
                    activeBatchJob
                      ? '后台批量定妆任务进行中，完成前请勿重复提交'
                      : allAssetsStyled
                        ? '所有资产均已有定妆参考图，如需重出可点开单张卡片重新生成'
                        : '先预演预算确认单，确认后再为缺失定妆卡的资产生成视觉卡'
                  }
                >
                  {allAssetsStyled ? (
                    <CheckCircle2 className="h-3 w-3 text-[#4EA87E]" />
                  ) : dryRunLoading || batchBusy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Wand2 className="h-3 w-3 text-zinc-400" />
                  )}
                  {allAssetsStyled
                    ? '全员已定妆'
                    : dryRunLoading
                      ? '正在预演预算…'
                      : batchStarting
                        ? '正在提交批量任务…'
                        : activeBatchJob
                          ? `批量定妆进行中 ${activeBatchJob.completedItems ?? 0}/${activeBatchJob.totalItems ?? assets.length} · ${Math.round(Math.min(100, Math.max(0, activeBatchJob.progress)))}%`
                          : `批量生成缺失定妆卡${missingImageCount > 0 ? ` (${missingImageCount})` : ''}`}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent('drama:open-quality-gate', {
                        detail: { stage: 'assets' },
                      }),
                    )
                  }
                  className="btn btn-secondary btn-xs"
                  title="打开资产质量门，检查缺定妆图、缺连戏词与过期视图"
                >
                  <ShieldCheck className="h-3 w-3" />
                  资产质检
                </button>
                <button
                  type="button"
                  onClick={toggleCopilotOpen}
                  aria-pressed={copilotOpen}
                  className={cn(
                    'btn btn-secondary btn-xs',
                    copilotOpen &&
                      '!border-[#D99B38]/60 !bg-[#D99B38]/15 !text-[#D99B38] hover:!bg-[#D99B38]/20',
                  )}
                  title="展开或收起资产定妆 AI 助手，支持对话补全连戏词、提示词与新增资产"
                >
                  <PanelRightOpen className="h-3 w-3" />
                  AI 助手
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setActiveStage(hasScriptScenes ? 'storyboard_design' : 'script')
                  }
                  disabled={assets.length === 0}
                  className="btn btn-primary btn-xs"
                  title={
                    hasScriptScenes
                      ? '进入 4. 分镜设计，编排镜头与提示词'
                      : '进入 3. 剧本场次，按大纲生成或拆解剧本'
                  }
                >
                  {hasScriptScenes ? '下一步：去分镜导演台' : '下一步：去剧本场次'}
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>

          {/* Filter tabs */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <FilterPill
              active={typeFilter === 'all'}
              label="全部资产"
              count={counts.all}
              icon={<Sparkles className="h-3 w-3" />}
              onClick={() => setTypeFilter('all')}
            />
            {ASSET_TYPES.map((meta) => {
              const style = TYPE_STYLE[meta.value];
              const Icon = style.icon;
              return (
                <FilterPill
                  key={meta.value}
                  active={typeFilter === meta.value}
                  label={meta.label}
                  count={counts[meta.value]}
                  icon={<Icon className="h-3 w-3" />}
                  onClick={() => setTypeFilter(meta.value)}
                />
              );
            })}
            {issueFilter !== 'all' ? (
              <button
                type="button"
                onClick={() => setIssueFilter('all')}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.14] bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-white/[0.1]"
                title="清除一致性筛选"
              >
                筛选：{ISSUE_FILTER_LABEL[issueFilter]}
                <X className="h-3 w-3" />
              </button>
            ) : null}
            <span className="ml-auto hidden items-center gap-1.5 text-[10px] text-zinc-600 sm:flex">
              <Users className="h-3 w-3 text-[#4EA87E]/80" />
              {peers.length} 位成员在线协作 · 点击卡片编辑会申请资产软锁
            </span>
          </div>
        </div>
      </header>

      {/* Grid + AI Copilot */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <section
          aria-label="资产定妆卡片墙"
          className={cn(
            'min-h-0 min-w-0 flex-1 overflow-y-auto',
            copilotOpen && 'hidden md:block',
          )}
        >
          <div className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6">
          {assets.length === 0 && pendingOutlineAssets.length > 0 ? (
            <OutlineImportPreview
              items={pendingOutlineAssets}
              busy={importingOutline}
              onImport={(keys) => void handleImportOutlineAssets(keys)}
              onCreate={() => setCreateOpen(true)}
            />
          ) : (
            <>
              {assets.length > 0 && pendingOutlineAssets.length > 0 ? (
                <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-400/[0.08] px-3 py-2">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span className="text-xs font-medium text-amber-100">
                    大纲里还有{' '}
                    <span className="font-mono font-bold text-amber-200">
                      {pendingOutlineAssets.length}
                    </span>{' '}
                    个叙事资产未建卡
                  </span>
                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setImportModalOpen(true)}
                      disabled={importingOutline}
                      className="btn btn-secondary btn-xs"
                      title="打开选择导入弹窗，勾选要建卡的叙事资产"
                    >
                      <Sparkles className="h-3 w-3" />
                      选择导入
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleImportOutlineAssets()}
                      disabled={importingOutline}
                      className="btn btn-outline btn-xs"
                      title="一键补齐大纲中尚未建卡的叙事资产，已存在资产不会被覆盖"
                    >
                      {importingOutline ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Upload className="h-3 w-3" />
                      )}
                      {importingOutline ? '导入中…' : '一键补齐'}
                    </button>
                  </div>
                </div>
              ) : null}
              {filtered.length === 0 ? (
            <div className="panel flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
                {assets.length === 0 ? (
                  <Camera className="h-7 w-7" />
                ) : (
                  <Search className="h-7 w-7" />
                )}
              </div>
              <h3 className="text-base font-bold text-white">
                {assets.length === 0 ? '还没有定妆资产' : '没有匹配的资产'}
              </h3>
              <p className="max-w-md text-xs leading-5 text-slate-400">
                {assets.length === 0
                  ? '新建角色、场景或道具资产，或在剧本工坊使用「AI 一键拆解」自动提取角色与关键场景。'
                  : issueFilter !== 'all'
                    ? '当前一致性筛选下没有匹配的资产，可清除筛选查看全部。'
                    : '换一个关键词，或切换到其他资产类型分类看看。'}
              </p>
              {assets.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="btn btn-primary btn-sm mt-1"
                >
                  <Plus className="h-4 w-4" />
                  新建第一个资产
                </button>
              ) : (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="btn btn-secondary btn-sm mt-1"
                >
                  清除筛选
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {filtered.map((asset) => {
                const style = TYPE_STYLE[asset.type];
                const Icon = style.icon;
                const lock =
                  locks.find(
                    (item) =>
                      item.entityType === 'asset' &&
                      item.entityId === asset.id &&
                      item.clientId !== identity.clientId,
                  ) ?? null;
                const viewers = peers.filter(
                  (peer) =>
                    peer.clientId !== identity.clientId &&
                    peer.activeEntityType === 'asset' &&
                    peer.activeEntityId === asset.id,
                );
                const preview =
                  asset.referenceImageUrl ||
                  asset.wardrobes.find((wardrobe) => wardrobe.imageUrl)?.imageUrl ||
                  '';
                const missingReference = !asset.referenceImageUrl;
                const refCount = referenceCounts.get(asset.id) ?? 0;
                const assetStaleViewCount = (asset.referenceViews ?? []).filter(
                  (view) => view.stale,
                ).length;
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => setSelectedAssetId(asset.id)}
                    className={cn(
                      'group overflow-hidden rounded-2xl border bg-studio-panel/70 text-left transition duration-200 hover:-translate-y-0.5 hover:bg-studio-panel',
                      lock
                        ? ''
                        : missingReference
                          ? 'border-amber-400/45 hover:border-amber-400/70 hover:shadow-[0_20px_50px_-30px_rgba(251,191,36,0.35)]'
                          : 'border-studio-border hover:border-studio-border-strong hover:shadow-[0_20px_50px_-30px_rgba(0,0,0,0.9)]',
                    )}
                    style={
                      lock
                        ? {
                            borderColor: `${lock.holderColor}aa`,
                            boxShadow: `0 0 0 1px ${lock.holderColor}33, 0 20px 45px -30px ${lock.holderColor}66`,
                          }
                        : undefined
                    }
                  >
                    <div className="relative aspect-[3/4] w-full overflow-hidden bg-studio-bg">
                      {preview ? (
                        <img
                          src={mediaUrl(preview)}
                          alt={asset.name}
                          loading="lazy"
                          className="h-full w-full object-cover object-top transition duration-500 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div
                          className={cn(
                            'relative flex h-full w-full items-center justify-center bg-gradient-to-br',
                            style.gradient,
                          )}
                        >
                          <div className="film-strip pointer-events-none absolute inset-0 opacity-40" />
                          <div className="flex flex-col items-center gap-1.5">
                            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-black/30 backdrop-blur">
                              <Icon className={cn('h-7 w-7', style.accent)} />
                            </div>
                            <span className="timecode text-[10px] tracking-widest text-slate-500 uppercase">
                              {assetTypeLabel(asset.type)} · No Ref
                            </span>
                          </div>
                        </div>
                      )}
                      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-gradient-to-b from-black/70 via-black/20 to-transparent p-2.5">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold backdrop-blur',
                              style.badge,
                            )}
                          >
                            <Icon className="h-3 w-3" />
                            {assetTypeLabel(asset.type)}
                          </span>
                          {missingReference ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/50 bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-100 backdrop-blur">
                              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-300" />
                              待定妆
                            </span>
                          ) : null}
                        </div>
                        {lock ? (
                          <span
                            className="inline-flex max-w-[65%] items-center gap-1 truncate rounded-full border px-2 py-0.5 text-[10px] font-semibold backdrop-blur"
                            style={{
                              color: lock.holderColor,
                              borderColor: `${lock.holderColor}88`,
                              backgroundColor: `${lock.holderColor}22`,
                            }}
                            title={`${formatMemberTag(lock.holderRole, lock.holderName)} 正在编辑`}
                          >
                            <Lock className="h-2.5 w-2.5" />
                            {formatMemberTag(lock.holderRole, lock.holderName)} 编辑中
                          </span>
                        ) : viewers.length > 0 ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium backdrop-blur"
                            style={{
                              color: viewers[0].color,
                              borderColor: `${viewers[0].color}66`,
                              backgroundColor: `${viewers[0].color}1c`,
                            }}
                          >
                            <span
                              className="live-dot"
                              style={{ backgroundColor: viewers[0].color }}
                            />
                            {formatMemberTag(viewers[0].role, viewers[0].name)} 在看
                          </span>
                        ) : null}
                      </div>
                      {asset.consistencySeed ? (
                        <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/85 to-transparent px-2.5 pt-6 pb-2">
                          <Hash className="h-3 w-3 shrink-0 text-amber-300/90" />
                          <span className="timecode truncate text-[10px] text-amber-100/90">
                            {asset.consistencySeed}
                          </span>
                        </div>
                      ) : null}
                    </div>

                    <div className="p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="truncate text-sm font-bold text-white">{asset.name}</h3>
                        {shots.length > 0 && refCount === 0 ? (
                          <span
                            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#D99B38]/60 bg-[#D99B38]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#F0C67A]"
                            title="该资产尚未被当前项目的任何分镜引用，可在分镜导演台绑定或清理冗余资产"
                          >
                            <AlertTriangle className="h-2.5 w-2.5" />
                            未引用
                          </span>
                        ) : (
                          <span className="timecode shrink-0 rounded bg-black/30 px-1.5 py-0.5 text-[10px] text-slate-400">
                            引 {refCount} 镜
                          </span>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-2 min-h-[32px] text-[11px] leading-4 text-slate-400">
                        {asset.summary || asset.appearancePrompt || '尚未填写资产简介与外观提示词…'}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {asset.type === 'character' && asset.wardrobes.length > 0 ? (
                          <span className="chip !py-0.5 !text-[10px]">
                            <Shirt className="h-2.5 w-2.5 text-violet-300" />
                            {asset.wardrobes.length} 套造型
                          </span>
                        ) : null}
                        {asset.voiceProfile ? (
                          <span className="chip !py-0.5 !text-[10px]">
                            <Mic className="h-2.5 w-2.5 text-cyan-300" />
                            音色已设
                          </span>
                        ) : null}
                        {asset.lockPhrase ? (
                          <span
                            className="chip !py-0.5 !text-[10px] !border-amber-400/40 !text-amber-200"
                            title={`连戏锁定词：${asset.lockPhrase}`}
                          >
                            <Lock className="h-2.5 w-2.5 text-amber-300" />
                            连戏锁定
                          </span>
                        ) : null}
                        {asset.type === 'scene' && (asset.lightingVariants?.length ?? 0) > 0 ? (
                          <span className="chip !py-0.5 !text-[10px]">
                            <Sun className="h-2.5 w-2.5 text-cyan-300" />
                            {asset.lightingVariants?.length} 光照变体
                          </span>
                        ) : null}
                        {assetStaleViewCount > 0 ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full border border-amber-400/55 bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-200"
                            title="有衍生多视图已过期，建议重新生成"
                          >
                            <AlertTriangle className="h-2.5 w-2.5" />
                            {assetStaleViewCount} 视图过期
                          </span>
                        ) : null}
                        {asset.tags.slice(0, 2).map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full border border-studio-border bg-black/20 px-1.5 py-0.5 text-[10px] text-slate-400"
                          >
                            #{tag}
                          </span>
                        ))}
                        <span className="ml-auto text-[10px] text-slate-600">
                          {formatRelativeTime(asset.updatedAt)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
            </>
          )}
          </div>
        </section>

        {copilotOpen ? (
          <StageCopilotPanel
            projectId={bundle.project.id}
            stage="assets"
            title="资产 AI 助手"
            subtitle="补全连戏词 · 优化外观提示词 · 新增缺失资产"
            emptyHint="说说想补全哪个角色、场景或道具。比如补齐缺连戏词的角色、优化主角外貌描述，或检查未被引用的资产。"
            placeholder="说说想怎么调整资产… 例如「给主角补一段稳定的连戏锁定词」"
            quickStarters={[
              '帮我补齐缺连戏词的角色',
              '检查有哪些资产没被分镜引用',
              '优化主角的外观一致性提示词',
            ]}
            onClose={closeCopilot}
          />
        ) : null}
      </div>

      {importModalOpen && pendingOutlineAssets.length > 0 ? (
        <OutlineImportModal
          items={pendingOutlineAssets}
          busy={importingOutline}
          onImport={(keys) => void handleImportOutlineAssets(keys)}
          onClose={() => {
            if (!importingOutline) setImportModalOpen(false);
          }}
        />
      ) : null}

      {createOpen ? (
        <CreateAssetModal
          onClose={() => setCreateOpen(false)}
        />
      ) : null}

      {selectedAsset ? (
        <AssetEditorDrawer
          key={selectedAsset.id}
          asset={selectedAsset}
          refCount={referenceCounts.get(selectedAsset.id) ?? 0}
          hasShots={shots.length > 0}
          onClose={() => setSelectedAssetId(null)}
        />
      ) : null}

      {batchDryRun ? (
        <BatchDryRunModal
          preview={batchDryRun}
          busy={batchStarting}
          onCancel={() => {
            if (!batchStarting) setBatchDryRun(null);
          }}
          onConfirm={(ids) => void handleConfirmBatchGenerate(ids)}
        />
      ) : null}
    </div>
  );
}

function SelectableOutlineGrid({
  items,
  busy,
  onImport,
  onCreate,
  onCancel,
}: {
  items: PendingOutlineAsset[];
  busy: boolean;
  onImport: (keys: string[]) => void;
  onCreate?: () => void;
  onCancel?: () => void;
}) {
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () => new Set(items.map((item) => outlineAssetKey(item))),
  );
  const previousKeysRef = useRef<Set<string>>(
    new Set(items.map((item) => outlineAssetKey(item))),
  );

  // Prune keys that no longer exist and select newly appeared pending items by
  // default while preserving the user's explicit choices for existing items.
  useEffect(() => {
    const currentKeys = items.map((item) => outlineAssetKey(item));
    const currentSet = new Set(currentKeys);
    const previous = previousKeysRef.current;
    setSelectedKeys((prev) => {
      const next = new Set<string>();
      for (const key of currentKeys) {
        if (!previous.has(key) || prev.has(key)) next.add(key);
      }
      const unchanged =
        next.size === prev.size && [...next].every((key) => prev.has(key));
      return unchanged ? prev : next;
    });
    previousKeysRef.current = currentSet;
  }, [items]);

  const selectedKeyList = items
    .filter((item) => selectedKeys.has(outlineAssetKey(item)))
    .map((item) => outlineAssetKey(item));
  const selectedCount = selectedKeyList.length;
  const allSelected = items.length > 0 && selectedCount === items.length;

  const keysOfType = (type: AssetType): string[] =>
    items.filter((item) => item.type === type).map((item) => outlineAssetKey(item));
  const isTypeFullySelected = (type: AssetType): boolean => {
    const keys = keysOfType(type);
    return keys.length > 0 && keys.every((key) => selectedKeys.has(key));
  };
  const toggleKey = (key: string): void => {
    if (busy) return;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const selectAll = (): void => {
    if (busy) return;
    setSelectedKeys(new Set(items.map((item) => outlineAssetKey(item))));
  };
  const clearAll = (): void => {
    if (busy) return;
    setSelectedKeys(new Set());
  };
  const toggleType = (type: AssetType): void => {
    if (busy) return;
    const keys = keysOfType(type);
    if (keys.length === 0) return;
    const fullySelected = keys.every((key) => selectedKeys.has(key));
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const key of keys) {
        if (fullySelected) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  };

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.07] bg-black/20 px-4 py-2.5 sm:px-5">
        <span className="text-[11px] font-medium text-zinc-400">
          已选{' '}
          <span className="font-semibold tabular-nums text-amber-200">{selectedCount}</span> /{' '}
          <span className="tabular-nums text-zinc-300">{items.length}</span>
        </span>
        <button
          type="button"
          onClick={selectAll}
          disabled={busy || allSelected}
          className="rounded-md border border-white/[0.1] bg-[#161618] px-2 py-0.5 text-[11px] font-medium text-zinc-300 transition hover:border-white/[0.18] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          全选
        </button>
        <button
          type="button"
          onClick={clearAll}
          disabled={busy || selectedCount === 0}
          className="rounded-md border border-white/[0.1] bg-[#161618] px-2 py-0.5 text-[11px] font-medium text-zinc-300 transition hover:border-white/[0.18] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          全不选
        </button>
        <span className="mx-1 hidden h-3.5 w-px bg-white/10 sm:inline-block" />
        {ASSET_TYPES.map((meta) => {
          const count = keysOfType(meta.value).length;
          if (count === 0) return null;
          const active = isTypeFullySelected(meta.value);
          return (
            <button
              key={meta.value}
              type="button"
              aria-pressed={active}
              onClick={() => toggleType(meta.value)}
              disabled={busy}
              title={active ? `取消选择全部${meta.label}` : `选择全部${meta.label}`}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition disabled:opacity-50',
                active
                  ? 'border-[#D99B38]/60 bg-[#D99B38]/15 text-[#E7B55A]'
                  : 'border-white/[0.1] bg-[#161618] text-zinc-400 hover:border-white/[0.18] hover:text-zinc-200',
              )}
            >
              {meta.label} ({count})
            </button>
          );
        })}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {onCreate ? (
            <button
              type="button"
              onClick={onCreate}
              disabled={busy}
              className="btn btn-secondary btn-sm"
            >
              <Plus className="h-3.5 w-3.5" />
              手动新建资产
            </button>
          ) : null}
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="btn btn-secondary btn-sm"
            >
              取消
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onImport(selectedKeyList)}
            disabled={busy || selectedCount === 0}
            className="btn btn-primary btn-sm"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            {`导入所选 (${selectedCount})`}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((item) => {
          const key = outlineAssetKey(item);
          const selected = selectedKeys.has(key);
          const style = TYPE_STYLE[item.type];
          const Icon = style.icon;
          const isKeyProp = item.tags.includes('叙事关键道具');
          const detail = [item.role, item.note].filter(Boolean).join(' · ') || item.summary;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={selected}
              disabled={busy}
              onClick={() => toggleKey(key)}
              className={cn(
                'group relative rounded-xl border p-3 text-left transition disabled:cursor-default',
                selected
                  ? 'border-[#D99B38]/60 bg-[#D99B38]/[0.07] hover:border-[#D99B38]/80'
                  : 'border-white/[0.07] bg-[#161618] opacity-65 hover:border-white/[0.16] hover:opacity-85',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'absolute right-2 top-2 flex h-4 w-4 items-center justify-center rounded-[5px] border transition',
                  selected
                    ? 'border-[#D99B38]/60 bg-[#D99B38] text-[#1B1204]'
                    : 'border-white/25 bg-black/30 text-transparent',
                )}
              >
                <Check className="h-3 w-3" strokeWidth={3} />
              </span>
              <div className="flex items-center justify-between gap-2 pr-6">
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold',
                    style.badge,
                  )}
                >
                  <Icon className="h-3 w-3" />
                  {assetTypeLabel(item.type)}
                </span>
                {isKeyProp ? (
                  <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                    关键道具
                  </span>
                ) : null}
              </div>
              <h4 className="mt-2 truncate text-sm font-bold text-white">{item.name}</h4>
              <p className="mt-1 line-clamp-2 min-h-[32px] text-[11px] leading-4 text-slate-400">
                {detail || '大纲已列出，等待补充设定…'}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function OutlineImportPreview({
  items,
  busy,
  onImport,
  onCreate,
}: {
  items: PendingOutlineAsset[];
  busy: boolean;
  onImport: (keys: string[]) => void;
  onCreate: () => void;
}) {
  const characterCount = items.filter((item) => item.type === 'character').length;
  const sceneCount = items.filter((item) => item.type === 'scene').length;
  const propCount = items.filter((item) => item.type === 'prop').length;
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.07] bg-gradient-to-r from-amber-400/[0.08] via-transparent to-transparent px-4 py-3.5 sm:px-5">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/10 text-amber-300">
            <Sparkles className="h-4.5 w-4.5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">大纲已提取叙事资产，可勾选后建卡</h3>
            <p className="mt-0.5 text-[11px] leading-4 text-slate-400">
              共 {items.length} 项：角色 {characterCount} · 场景 {sceneCount} · 道具 {propCount}。默认全选，可逐项或按类型勾选；导入后写入定妆库，可继续补充设定并生成视觉卡。
            </p>
          </div>
        </div>
      </div>
      <SelectableOutlineGrid
        items={items}
        busy={busy}
        onImport={onImport}
        onCreate={onCreate}
      />
    </section>
  );
}

function OutlineImportModal({
  items,
  busy,
  onImport,
  onClose,
}: {
  items: PendingOutlineAsset[];
  busy: boolean;
  onImport: (keys: string[]) => void;
  onClose: () => void;
}) {
  const characterCount = items.filter((item) => item.type === 'character').length;
  const sceneCount = items.filter((item) => item.type === 'scene').length;
  const propCount = items.filter((item) => item.type === 'prop').length;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [busy, onClose]);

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
        aria-label="选择导入大纲资产"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-studio-border/80 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-400/10 text-amber-300">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="eyebrow">Outline Assets · 选择性导入</div>
              <h2 className="truncate text-base font-bold text-white">选择导入大纲资产</h2>
              <p className="mt-0.5 text-[11px] text-slate-400">
                共 {items.length} 项：角色 {characterCount} · 场景 {sceneCount} · 道具{' '}
                {propCount}。只导入勾选的资产，已存在资产不会被覆盖。
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-1.5 text-slate-400 hover:text-white disabled:opacity-40"
            aria-label="关闭选择导入弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <SelectableOutlineGrid
            items={items}
            busy={busy}
            onImport={onImport}
            onCancel={onClose}
          />
        </div>
      </div>
    </div>
  );
}

function FilterPill({
  active,
  label,
  count,
  icon,
  onClick,
}: {
  active: boolean;
  label: string;
  count: number;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition',
        active
          ? 'border-white/[0.14] bg-white/[0.07] text-zinc-100'
          : 'border-white/[0.07] bg-[#1C1C1F] text-zinc-400 hover:border-white/[0.12] hover:text-zinc-200',
      )}
    >
      {icon}
      {label}
      <span
        className={cn(
          'timecode rounded-full px-1 text-[10px]',
          active ? 'bg-white/[0.08] text-zinc-300' : 'bg-black/30 text-zinc-500',
        )}
      >
        {count}
      </span>
    </button>
  );
}

function StatusMetric({
  active,
  label,
  value,
  hint,
  icon,
  onClick,
}: {
  active: boolean;
  label: string;
  value: string;
  hint: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition',
        active
          ? 'border-white/[0.16] bg-white/[0.08] text-zinc-100'
          : 'border-white/[0.07] bg-[#161618] text-zinc-400 hover:border-white/[0.12] hover:text-zinc-200',
      )}
    >
      {icon}
      <span>{label}</span>{' '}
      <span className="font-mono text-[11px] text-zinc-200">{value}</span>
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Create Asset Modal                                                         */
/* -------------------------------------------------------------------------- */

function CreateAssetModal({ onClose }: { onClose: () => void }) {
  const createAsset = useStudioStore((state) => state.createAsset);

  const [type, setType] = useState<AssetType>('character');
  const [name, setName] = useState('');
  const [summary, setSummary] = useState('');
  const [appearancePrompt, setAppearancePrompt] = useState('');
  const [consistencySeed, setConsistencySeed] = useState(() => generateConsistencySeed());
  const [voiceProfile, setVoiceProfile] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('请填写资产名称');
      return;
    }
    setError('');
    setBusy(true);
    const created = await createAsset({
      type,
      name: trimmed,
      summary: summary.trim(),
      appearancePrompt: appearancePrompt.trim(),
      consistencySeed: consistencySeed.trim(),
      voiceProfile: type === 'character' ? voiceProfile.trim() : '',
      referenceImageUrl: '',
      wardrobes: [],
      tags: tagsText
        .split(/[,，]/)
        .map((item) => item.trim())
        .filter(Boolean),
    });
    setBusy(false);
    if (created) {
      onClose();
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <form
        onSubmit={submit}
        className="modal-card max-w-xl"
        role="dialog"
        aria-modal="true"
        aria-label="新建资产"
      >
        <div className="flex items-center justify-between border-b border-studio-border/80 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/10 text-amber-300">
              <Sparkles className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">新建定妆资产</h3>
              <p className="text-[10px] text-slate-500">
                在开拍前锁定角色外观、场景氛围或关键道具的视觉一致性。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-1.5 text-slate-400 hover:text-white"
            aria-label="关闭新建资产弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <span className="studio-label">资产类型</span>
            <div className="grid grid-cols-3 gap-2">
              {ASSET_TYPES.map((meta) => {
                const style = TYPE_STYLE[meta.value];
                const Icon = style.icon;
                const active = type === meta.value;
                return (
                  <button
                    key={meta.value}
                    type="button"
                    onClick={() => setType(meta.value)}
                    className={cn(
                      'flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left transition',
                      active
                        ? 'border-amber-400/55 bg-amber-400/10'
                        : 'border-studio-border bg-black/20 hover:border-studio-border-strong',
                    )}
                  >
                    <Icon className={cn('h-4 w-4', style.accent)} />
                    <div>
                      <div className="text-xs font-bold text-white">{meta.label}</div>
                      <div className="text-[9px] tracking-wide text-slate-500 uppercase">
                        {meta.labelEn}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block">
            <span className="studio-label">
              资产名称 <span className="text-rose-400">*</span>
            </span>
            <input
              type="text"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError('');
              }}
              autoFocus
              maxLength={60}
              placeholder={
                type === 'character'
                  ? '例：林夏 / 陆沉'
                  : type === 'scene'
                    ? '例：霓虹后巷 / 旧书店'
                    : '例：烧焦的胶片 / 匿名短信'
              }
              className={cn('studio-input text-sm', error && '!border-rose-500/60')}
            />
            {error ? <p className="mt-1 text-[11px] text-rose-300">{error}</p> : null}
          </label>

          <label className="block">
            <span className="studio-label">简介</span>
            <textarea
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              rows={2}
              placeholder="一句话概括身份、性格或视觉特征…"
              className="studio-input resize-none text-xs leading-5"
            />
          </label>

          <label className="block">
            <span className="studio-label">外观一致性提示词 appearancePrompt</span>
            <textarea
              value={appearancePrompt}
              onChange={(event) => setAppearancePrompt(event.target.value)}
              rows={3}
              placeholder="详细描述脸型、发型、服装材质、配色与标志性特征，用于编译每一镜的定妆提示词…"
              className="studio-input resize-y text-xs leading-5"
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="studio-label">Consistency Seed</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={consistencySeed}
                  onChange={(event) => setConsistencySeed(event.target.value)}
                  className="studio-input timecode text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => setConsistencySeed(generateConsistencySeed())}
                  className="btn btn-secondary btn-sm !px-2"
                  title="随机生成一致性 Seed"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
            </label>
            <label className="block">
              <span className="studio-label">标签（逗号分隔）</span>
              <input
                type="text"
                value={tagsText}
                onChange={(event) => setTagsText(event.target.value)}
                placeholder="主角，雨夜，黑伞"
                className="studio-input text-xs"
              />
            </label>
          </div>

          {type === 'character' ? (
            <label className="block">
              <span className="studio-label">专属音色配置 voiceProfile</span>
              <input
                type="text"
                value={voiceProfile}
                onChange={(event) => setVoiceProfile(event.target.value)}
                placeholder="例：低沉克制女声，语速偏慢，尾音略带沙哑"
                className="studio-input text-xs"
              />
            </label>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-studio-border/80 bg-black/20 px-5 py-3.5">
          <span className="hidden text-[10px] text-slate-600 sm:block">
            创建后可在详情中上传参考图、多套衣橱造型与生成定妆视觉卡。
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="btn btn-secondary btn-sm">
              取消
            </button>
            <button type="submit" disabled={busy} className="btn btn-primary btn-sm">
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              {busy ? '创建中…' : '创建资产'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Asset Editor Drawer                                                        */
/* -------------------------------------------------------------------------- */

const ASSET_MODAL_COPILOT_STORAGE_KEY = 'dramamesh.asset_modal_copilot_open';

const ASSET_MODAL_QUICK_STARTERS: Record<AssetType, string[]> = {
  character: [
    '把角色气质改得更冷峻，补强外观提示词',
    '帮我补一段稳定的连戏锁定词',
    '给角色增加一套雨夜造型',
  ],
  scene: [
    '把场景氛围改成暴雨夜霓虹',
    '补充一段适合生图的外观提示词',
    '增加清晨与黄昏两种光照变体',
  ],
  prop: [
    '细化道具的材质与磨损痕迹',
    '补一段道具外观一致性提示词',
    '补充连戏锁定词与关键特征标签',
  ],
};

function readAssetModalCopilotOpen(): boolean {
  try {
    const stored = window.localStorage.getItem(ASSET_MODAL_COPILOT_STORAGE_KEY);
    if (stored === 'false') return false;
    if (stored === 'true') return true;
  } catch {
    // Ignore storage access failures (private mode / restricted webview).
  }
  return true;
}

function persistAssetModalCopilotOpen(open: boolean): void {
  try {
    window.localStorage.setItem(ASSET_MODAL_COPILOT_STORAGE_KEY, open ? 'true' : 'false');
  } catch {
    // Ignore storage write failures.
  }
}

function AssetEditorDrawer({
  asset,
  refCount,
  hasShots,
  onClose,
}: {
  asset: Asset;
  refCount: number;
  hasShots: boolean;
  onClose: () => void;
}) {
  const identity = useStudioStore((state) => state.identity);
  const locks = useStudioStore((state) => state.locks);
  const peers = useStudioStore((state) => state.peers);
  const wsStatus = useStudioStore((state) => state.wsStatus);
  const acquireLock = useStudioStore((state) => state.acquireLock);
  const releaseLock = useStudioStore((state) => state.releaseLock);
  const setActiveEntity = useStudioStore((state) => state.setActiveEntity);
  const clearActiveEntity = useStudioStore((state) => state.clearActiveEntity);
  const updateAsset = useStudioStore((state) => state.updateAsset);
  const deleteAsset = useStudioStore((state) => state.deleteAsset);
  const generateAssetImage = useStudioStore((state) => state.generateAssetImage);
  const uploadFile = useStudioStore((state) => state.uploadFile);
  const refreshBundle = useStudioStore((state) => state.refreshBundle);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [draft, setDraft] = useState<AssetDraft>(() => makeDraft(asset));
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [sheetStyle, setSheetStyle] = useState<AssetSheetStyle>(() =>
    readStoredAssetSheetStyle(),
  );
  const [uploading, setUploading] = useState(false);
  const [uploadingWardrobeKey, setUploadingWardrobeKey] = useState<string | null>(null);
  const [generatingViewKind, setGeneratingViewKind] = useState<ReferenceViewKind | null>(null);
  const [uploadingViewKind, setUploadingViewKind] = useState<ReferenceViewKind | null>(null);
  const [viewBatch, setViewBatch] = useState<{
    total: number;
    current: number;
  } | null>(null);
  const viewBatchStopRef = useRef(false);
  const viewBatchRunningRef = useRef(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [variantInput, setVariantInput] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState('');
  const [modalCopilotOpen, setModalCopilotOpen] = useState<boolean>(() =>
    readAssetModalCopilotOpen(),
  );
  const [mobilePane, setMobilePane] = useState<'editor' | 'copilot'>('editor');
  const [externalUpdateWhileDirty, setExternalUpdateWhileDirty] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    acquireLock('asset', asset.id);
    setActiveEntity('asset', asset.id);
    return () => {
      releaseLock('asset', asset.id);
      clearActiveEntity('asset', asset.id);
    };
  }, [asset.id, acquireLock, releaseLock, setActiveEntity, clearActiveEntity]);

  const lastAssetVersionRef = useRef('');
  const lastSyncedAssetRef = useRef<Asset>(asset);
  const draftRef = useRef<AssetDraft>(draft);
  draftRef.current = draft;
  const dirtyRef = useRef(false);

  const rememberSyncedAsset = (nextAsset: Asset) => {
    lastAssetVersionRef.current = assetVersionOf(nextAsset);
    lastSyncedAssetRef.current = nextAsset;
  };
  const isBusy = Boolean(
    saving ||
      generating ||
      uploading ||
      generatingViewKind ||
      uploadingViewKind ||
      uploadingWardrobeKey ||
      viewBatch,
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) {
        if (confirmDiscardOpen) return;
        if (dirtyRef.current) {
          setConfirmDiscardOpen(true);
          return;
        }
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, isBusy, confirmDiscardOpen]);

  const lock =
    locks.find(
      (item) =>
        item.entityType === 'asset' &&
        item.entityId === asset.id &&
        item.clientId !== identity.clientId,
    ) ?? null;
  const lockedByOther = Boolean(lock);
  const viewers = peers.filter(
    (peer) =>
      peer.clientId !== identity.clientId &&
      peer.activeEntityType === 'asset' &&
      peer.activeEntityId === asset.id,
  );
  const style = TYPE_STYLE[draft.type];
  const Icon = style.icon;
  const activeSheetStyleOption =
    CHARACTER_SHEET_STYLE_OPTIONS.find((option) => option.value === sheetStyle) ??
    CHARACTER_SHEET_STYLE_OPTIONS[0];
  const missingOrStaleViewKinds = REFERENCE_VIEW_KINDS.map(({ value }) => value).filter(
    (kind) => {
      const view = draft.referenceViews.find((item) => item.kind === kind);
      return !view?.imageUrl?.trim() || view.stale === true;
    },
  );

  const dirty = useMemo(() => {
    const base = makeDraft(asset);
    return (
      base.type !== draft.type ||
      base.name !== draft.name ||
      base.summary !== draft.summary ||
      base.appearancePrompt !== draft.appearancePrompt ||
      base.consistencySeed !== draft.consistencySeed ||
      base.voiceProfile !== draft.voiceProfile ||
      base.referenceImageUrl !== draft.referenceImageUrl ||
      base.lockPhrase !== draft.lockPhrase ||
      base.tagsText !== draft.tagsText ||
      JSON.stringify(base.lightingVariants) !== JSON.stringify(draft.lightingVariants) ||
      serializeReferenceViews(base.referenceViews) !==
        serializeReferenceViews(draft.referenceViews) ||
      base.wardrobes.length !== draft.wardrobes.length ||
      base.wardrobes.some((item, index) => {
        const next = draft.wardrobes[index];
        return (
          !next ||
          item.id !== next.id ||
          item.name !== next.name ||
          item.description !== next.description ||
          item.imageUrl !== next.imageUrl
        );
      })
    );
  }, [asset, draft]);
  dirtyRef.current = dirty;

  const requestClose = () => {
    if (isBusy) return;
    if (dirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const toggleModalCopilot = () => {
    const next = !modalCopilotOpen;
    setModalCopilotOpen(next);
    persistAssetModalCopilotOpen(next);
    setMobilePane(next ? 'copilot' : 'editor');
  };

  const handleRevertDraft = () => {
    setDraft(makeDraft(asset));
    rememberSyncedAsset(asset);
    setExternalUpdateWhileDirty(false);
    setFormError('');
  };

  // Sync remote WS / AI updates when the local draft had no unsaved edits
  // before the incoming asset change arrived.
  useEffect(() => {
    const version = assetVersionOf(asset);
    if (lastAssetVersionRef.current === '') {
      lastAssetVersionRef.current = version;
      lastSyncedAssetRef.current = asset;
      return;
    }
    if (version === lastAssetVersionRef.current) {
      lastSyncedAssetRef.current = asset;
      return;
    }
    const hadUserEdits =
      draftContentSignature(draftRef.current) !==
      draftContentSignature(makeDraft(lastSyncedAssetRef.current));
    lastAssetVersionRef.current = version;
    if (hadUserEdits) {
      setExternalUpdateWhileDirty(true);
      return;
    }
    setDraft(makeDraft(asset));
    lastSyncedAssetRef.current = asset;
    setExternalUpdateWhileDirty(false);
    pushToast({
      tone: 'info',
      title: '已同步协作更新',
      message: '其他成员或 AI 刚刚更新了该资产，内容已自动同步。',
    });
  }, [asset, pushToast]);

  const patchDraft = (patch: Partial<AssetDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    if (formError) setFormError('');
  };

  const handleGenerate = async () => {
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '资产正被其他成员编辑，无法生成定妆视觉卡' });
      return;
    }
    setGenerating(true);
    if (dirty) {
      const saved = await persistDraft();
      if (!saved) {
        setGenerating(false);
        return;
      }
      pushToast({ tone: 'info', message: '已先自动保存资产草稿，正在生成定妆视觉卡…' });
    }
    const updated = await generateAssetImage(
      asset.id,
      draft.type === 'character' ? { sheetStyle } : undefined,
    );
    setGenerating(false);
    if (updated) {
      rememberSyncedAsset(updated);
      patchDraft({ referenceImageUrl: updated.referenceImageUrl });
    }
  };

  const handleUpload = async (file: File | undefined) => {
    if (!file) return;
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '资产正被其他成员编辑，无法上传参考图' });
      return;
    }
    setUploading(true);
    const uploaded = await uploadFile(file);
    if (uploaded) {
      patchDraft({ referenceImageUrl: uploaded.url });
      const updated = await updateAsset(
        asset.id,
        { referenceImageUrl: uploaded.url },
        { silent: true },
      );
      if (updated) {
        rememberSyncedAsset(updated);
        pushToast({ tone: 'success', message: '参考图已上传并保存到资产' });
      }
    }
    setUploading(false);
  };

  const handleWardrobeUpload = async (key: string, file: File | undefined) => {
    if (!file) return;
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '资产正被其他成员编辑，无法上传造型参考图' });
      return;
    }
    setUploadingWardrobeKey(key);
    const uploaded = await uploadFile(file);
    setUploadingWardrobeKey(null);
    if (uploaded) {
      patchWardrobe(key, { imageUrl: uploaded.url });
      pushToast({
        tone: 'success',
        message: '造型参考图已上传，保存资产设定后生效',
      });
    }
  };

  const handleGenerateView = async (kind: ReferenceViewKind) => {
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '资产正被其他成员编辑，无法生成多视图锚点' });
      return;
    }
    if (generatingViewKind || uploadingViewKind || viewBatch) return;
    const meta = REFERENCE_VIEW_META[kind];
    setGeneratingViewKind(kind);
    try {
      if (dirty) {
        const saved = await persistDraft();
        if (!saved) return;
        pushToast({ tone: 'info', message: '已先自动保存资产草稿，正在生成多视图锚点…' });
      }
      const response = await generateAssetView(asset.id, {
        kind,
        label: meta.label,
        ...(draft.appearancePrompt.trim() ? { prompt: draft.appearancePrompt.trim() } : {}),
      });
      rememberSyncedAsset(response.asset);
      const nextView: AssetReferenceView = {
        ...response.view,
        label: response.view.label || meta.label,
        imageUrl: response.imageUrl || response.view.imageUrl,
        stale: response.view.stale ?? false,
      };
      setDraft((current) => {
        const exists = current.referenceViews.some((view) => view.kind === kind);
        return {
          ...current,
          referenceViews: exists
            ? current.referenceViews.map((view) => (view.kind === kind ? nextView : view))
            : [...current.referenceViews, nextView],
        };
      });
      await refreshBundle();
      if (response.fallbackReason) {
        pushToast({
          tone: 'warning',
          title: `${meta.label}已生成（降级引擎）`,
          message: response.fallbackReason,
        });
      } else {
        pushToast({
          tone: 'success',
          title: `${meta.label}已生成`,
          message: '多视图锚点已写入资产，并会参与后续镜头一致性参考。',
        });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '多视图锚点生成失败',
        message: messageOf(err, '请稍后重试'),
      });
    } finally {
      setGeneratingViewKind(null);
    }
  };

  const handleGenerateMissingViews = async () => {
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '资产正被其他成员编辑，无法补齐多视图锚点' });
      return;
    }
    if (
      viewBatchRunningRef.current ||
      generatingViewKind ||
      uploadingViewKind ||
      uploadingWardrobeKey
    ) {
      return;
    }
    const targets = missingOrStaleViewKinds;
    if (targets.length === 0) return;
    viewBatchRunningRef.current = true;
    viewBatchStopRef.current = false;
    setViewBatch({ total: targets.length, current: 1 });
    let succeeded = 0;
    let stopped = false;
    const fallbackReasons: string[] = [];
    const failures: string[] = [];
    try {
      if (dirty) {
        const saved = await persistDraft();
        if (!saved) {
          viewBatchRunningRef.current = false;
          setViewBatch(null);
          return;
        }
        pushToast({ tone: 'info', message: '已先自动保存资产草稿，正在依次补齐多视图锚点…' });
      }
      for (let index = 0; index < targets.length; index += 1) {
        if (viewBatchStopRef.current) {
          stopped = true;
          break;
        }
        const kind = targets[index];
        const meta = REFERENCE_VIEW_META[kind];
        setViewBatch({ total: targets.length, current: index + 1 });
        setGeneratingViewKind(kind);
        try {
          const response = await generateAssetView(asset.id, {
            kind,
            label: meta.label,
            ...(draft.appearancePrompt.trim() ? { prompt: draft.appearancePrompt.trim() } : {}),
          });
          rememberSyncedAsset(response.asset);
          const nextView: AssetReferenceView = {
            ...response.view,
            label: response.view.label || meta.label,
            imageUrl: response.imageUrl || response.view.imageUrl,
            stale: response.view.stale ?? false,
          };
          setDraft((current) => {
            const exists = current.referenceViews.some((view) => view.kind === kind);
            return {
              ...current,
              referenceViews: exists
                ? current.referenceViews.map((view) => (view.kind === kind ? nextView : view))
                : [...current.referenceViews, nextView],
            };
          });
          succeeded += 1;
          if (response.fallbackReason) {
            fallbackReasons.push(`${meta.label}：${response.fallbackReason}`);
          }
        } catch (err) {
          failures.push(`${meta.label}：${messageOf(err, '请稍后重试')}`);
        } finally {
          setGeneratingViewKind(null);
        }
      }
      if (viewBatchStopRef.current) stopped = true;
      try {
        await refreshBundle();
      } catch {
        // Best-effort sync; generated views are already saved server-side.
      }
    } finally {
      viewBatchRunningRef.current = false;
      setViewBatch(null);
      setGeneratingViewKind(null);
    }

    const attempted = succeeded + failures.length;
    const skipped = targets.length - attempted;
    const stoppedEarly = (stopped || viewBatchStopRef.current) && skipped > 0;
    const detailParts: string[] = [];
    if (stoppedEarly) detailParts.push(`已停止，跳过 ${skipped} 个视角`);
    if (fallbackReasons.length > 0) {
      detailParts.push(`降级原因：${fallbackReasons.join('；')}`);
    }
    if (failures.length > 0) {
      detailParts.push(`失败：${failures.join('；')}`);
    }
    const detailSuffix = detailParts.length > 0 ? `；${detailParts.join('；')}` : '';
    if (stoppedEarly) {
      pushToast({
        tone: 'warning',
        title: '已停止补齐视角',
        message: `已完成 ${succeeded}/${targets.length} 个视角${detailSuffix}`,
      });
    } else if (failures.length > 0) {
      pushToast({
        tone: 'warning',
        title: '部分视角补齐失败',
        message: `已补齐 ${succeeded}/${targets.length} 个视角${detailSuffix}`,
      });
    } else if (fallbackReasons.length > 0) {
      pushToast({
        tone: 'warning',
        title: '视角补齐完成（含降级）',
        message: `已补齐 ${succeeded}/${targets.length} 个视角${detailSuffix}`,
      });
    } else {
      pushToast({
        tone: 'success',
        title: '视角补齐完成',
        message: `已补齐 ${succeeded}/${targets.length} 个视角，多视图锚点已写入资产。`,
      });
    }
  };

  const handleViewUpload = async (kind: ReferenceViewKind, file: File | undefined) => {
    if (!file) return;
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '资产正被其他成员编辑，无法上传多视图锚点' });
      return;
    }
    if (generatingViewKind || uploadingViewKind || viewBatch) return;
    const meta = REFERENCE_VIEW_META[kind];
    setUploadingViewKind(kind);
    try {
      const uploaded = await uploadFile(file);
      if (!uploaded) return;
      const existing = draft.referenceViews.find((view) => view.kind === kind);
      const nextView: AssetReferenceView = {
        id: existing?.id ?? makeId('view'),
        kind,
        label: existing?.label || meta.label,
        imageUrl: uploaded.url,
        ...(existing?.prompt ? { prompt: existing.prompt } : {}),
        stale: false,
        updatedAt: new Date().toISOString(),
      };
      const nextViews = existing
        ? draft.referenceViews.map((view) => (view.kind === kind ? nextView : view))
        : [...draft.referenceViews, nextView];
      const updated = await updateAsset(
        asset.id,
        { referenceViews: nextViews },
        { silent: true },
      );
      if (updated) {
        rememberSyncedAsset(updated);
        patchDraft({ referenceViews: nextViews });
        pushToast({
          tone: 'success',
          message: `${meta.label}已上传并保存到多视图锚点`,
        });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '视图上传失败',
        message: messageOf(err, '请稍后重试'),
      });
    } finally {
      setUploadingViewKind(null);
    }
  };

  const handleDeriveLockPhrase = () => {
    const source = draft.appearancePrompt.trim() || draft.summary.trim();
    if (!source) {
      pushToast({
        tone: 'info',
        message: '请先填写外观一致性提示词或简介，再一键提炼连戏锁定词。',
      });
      return;
    }
    const phrase = deriveLockPhraseFromAppearance(source);
    patchDraft({ lockPhrase: phrase });
    pushToast({
      tone: 'success',
      message: '已从外貌描述提炼连戏锁定词，可继续手动精简。',
    });
  };

  const addLightingVariant = (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    setDraft((current) =>
      current.lightingVariants.includes(value)
        ? current
        : { ...current, lightingVariants: [...current.lightingVariants, value] },
    );
    setVariantInput('');
  };

  const removeLightingVariant = (value: string) => {
    setDraft((current) => ({
      ...current,
      lightingVariants: current.lightingVariants.filter((item) => item !== value),
    }));
  };

  const handleTakeover = () => {
    if (identity.role !== 'director') {
      pushToast({ tone: 'warning', message: '仅导演角色可强制接管资产编辑权。' });
      return;
    }
    const sent = acquireLock('asset', asset.id, true);
    if (!sent) {
      pushToast({ tone: 'warning', message: '实时协作未连接，无法接管编辑锁。' });
    }
  };

  const addWardrobe = () => {
    setDraft((current) => ({
      ...current,
      wardrobes: [
        ...current.wardrobes,
        { key: makeId('wardrobe'), name: '', description: '', imageUrl: '' },
      ],
    }));
  };

  const patchWardrobe = (key: string, patch: Partial<WardrobeDraft>) => {
    setDraft((current) => ({
      ...current,
      wardrobes: current.wardrobes.map((item) =>
        item.key === key ? { ...item, ...patch } : item,
      ),
    }));
  };

  const removeWardrobe = (key: string) => {
    setDraft((current) => ({
      ...current,
      wardrobes: current.wardrobes.filter((item) => item.key !== key),
    }));
  };

  const persistDraft = async (): Promise<Asset | null> => {
    if (lockedByOther) {
      setFormError('该资产正被其他成员锁定，请等待释放或由导演强制接管。');
      return null;
    }
    const name = draft.name.trim();
    if (!name) {
      setFormError('必须填写资产名称');
      return null;
    }
    const wardrobes: WardrobeItemInput[] = [];
    if (draft.type === 'character') {
      for (let i = 0; i < draft.wardrobes.length; i += 1) {
        const item = draft.wardrobes[i];
        const itemName = item.name.trim();
        if (!itemName && !item.description.trim() && !item.imageUrl.trim()) continue;
        if (!itemName) {
          setFormError(`第 ${i + 1} 套衣橱造型缺少名称`);
          return null;
        }
        wardrobes.push({
          ...(item.id ? { id: item.id } : {}),
          name: itemName,
          description: item.description.trim(),
          ...(item.imageUrl.trim() ? { imageUrl: item.imageUrl.trim() } : {}),
        });
      }
    }
    const tags = Array.from(
      new Set(
        draft.tagsText
          .split(/[,，]/)
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    );
    const payload: UpdateAssetInput = {
      type: draft.type,
      name,
      summary: draft.summary.trim(),
      appearancePrompt: draft.appearancePrompt.trim(),
      consistencySeed: draft.consistencySeed.trim(),
      voiceProfile: draft.type === 'character' ? draft.voiceProfile.trim() : '',
      referenceImageUrl: draft.referenceImageUrl.trim(),
      lockPhrase: draft.lockPhrase.trim(),
      lightingVariants: draft.lightingVariants.map((item) => item.trim()).filter(Boolean),
      referenceViews: draft.referenceViews
        .filter((view) => Boolean(view.imageUrl.trim()))
        .map((view) => ({
          ...(view.id ? { id: view.id } : {}),
          kind: view.kind,
          label: view.label || REFERENCE_VIEW_META[view.kind].label,
          imageUrl: view.imageUrl.trim(),
          ...(view.prompt ? { prompt: view.prompt } : {}),
          ...(typeof view.stale === 'boolean' ? { stale: view.stale } : {}),
          updatedAt: view.updatedAt || new Date().toISOString(),
        })),
      wardrobes,
      tags,
    };
    setFormError('');
    setSaving(true);
    const updated = await updateAsset(asset.id, payload);
    setSaving(false);
    if (updated) {
      setDraft(makeDraft(updated));
      rememberSyncedAsset(updated);
      setExternalUpdateWhileDirty(false);
    }
    return updated ?? null;
  };

  const handleSave = async () => {
    await persistDraft();
  };

  const handleDelete = async () => {
    if (lockedByOther) {
      pushToast({
        tone: 'warning',
        title: '资产已被锁定',
        message: `${lock ? formatMemberTag(lock.holderRole, lock.holderName) : '其他成员'} 正在编辑此资产，无法删除。`,
      });
      setConfirmDelete(false);
      return;
    }
    setDeleting(true);
    const ok = await deleteAsset(asset.id);
    setDeleting(false);
    if (ok) onClose();
  };

  const preview = draft.referenceImageUrl || asset.referenceImageUrl;
  const showMobileCopilot = modalCopilotOpen && mobilePane === 'copilot';
  const readyViewCount = draft.referenceViews.filter((view) =>
    Boolean(view.imageUrl),
  ).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5 backdrop-blur-[4px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          requestClose();
        }
      }}
    >
      <aside
        className="flex h-[min(900px,94vh)] w-[min(1440px,96vw)] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#141416] shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={`编辑资产 ${asset.name}`}
      >
        {/* Workbench header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                style.badge,
              )}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#D99B38]">
                <span>Asset Studio</span>
                <span className="text-[#5B5B63]">·</span>
                <span>定妆工作台</span>
                <span className="timecode text-[9px] font-normal text-slate-600">
                  v{refCount} refs
                </span>
              </div>
              <div className="flex items-center gap-2">
                <h2 className="truncate text-[15px] font-bold text-[#F2F2EE]">
                  {draft.name || asset.name}
                </h2>
                {dirty ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/45 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                    未保存
                  </span>
                ) : null}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={toggleModalCopilot}
              title={modalCopilotOpen ? '收起 AI 讨论定妆' : '打开 AI 讨论定妆'}
              aria-pressed={modalCopilotOpen}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition',
                modalCopilotOpen
                  ? 'border-[#D99B38]/55 bg-[#D99B38]/15 text-[#E8B45E] shadow-[0_0_20px_-10px_rgba(217,155,56,0.9)]'
                  : 'border-white/[0.09] bg-[#1C1C1F] text-[#8E8E96] hover:border-[#D99B38]/35 hover:text-[#D99B38]',
              )}
            >
              {modalCopilotOpen ? (
                <PanelRightOpen className="h-3.5 w-3.5" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              AI 讨论定妆
            </button>
            <button
              type="button"
              onClick={requestClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1C1C1F] text-[#8E8E96] transition hover:border-white/[0.16] hover:text-white"
              aria-label="关闭资产详情"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {modalCopilotOpen ? (
          <div className="flex shrink-0 items-center gap-1 border-b border-white/[0.07] bg-[#111113] p-1.5 lg:hidden">
            <button
              type="button"
              onClick={() => setMobilePane('editor')}
              aria-pressed={mobilePane === 'editor'}
              className={cn(
                'inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[11px] font-semibold transition',
                mobilePane === 'editor'
                  ? 'bg-[#D99B38]/15 text-[#E8B45E]'
                  : 'text-[#8E8E96] hover:text-[#EAEAE6]',
              )}
            >
              <Wand2 className="h-3.5 w-3.5" />
              定妆设定
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('copilot')}
              aria-pressed={mobilePane === 'copilot'}
              className={cn(
                'inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[11px] font-semibold transition',
                mobilePane === 'copilot'
                  ? 'bg-[#D99B38]/15 text-[#E8B45E]'
                  : 'text-[#8E8E96] hover:text-[#EAEAE6]',
              )}
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI 讨论
            </button>
          </div>
        ) : null}

        {/* Workbench body: left preview / middle editor / right copilot */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
          {/* Left: preview & generation console */}
          <div
            className={cn(
              'flex flex-col gap-3 bg-[#111113] p-4 lg:w-[340px] xl:w-[400px] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-white/[0.07]',
              showMobileCopilot && 'hidden lg:flex',
            )}
          >
            <div className="relative flex min-h-[280px] w-full items-center justify-center overflow-hidden rounded-xl border border-white/[0.07] bg-black/45 lg:min-h-[380px] lg:flex-1">
              {preview ? (
                <img
                  src={mediaUrl(preview)}
                  alt={asset.name}
                  loading="eager"
                  className="max-h-[340px] w-full object-contain lg:max-h-[460px]"
                />
              ) : (
                <div
                  className={cn(
                    'relative flex h-[280px] w-full flex-col items-center justify-center gap-2 bg-gradient-to-br lg:h-[380px]',
                    style.gradient,
                  )}
                >
                  <div className="film-strip pointer-events-none absolute inset-0 opacity-40" />
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-black/35">
                    <Icon className={cn('h-7 w-7', style.accent)} />
                  </div>
                  <span className="px-4 text-center text-[11px] text-slate-400">
                    尚未生成定妆预览图，点击下方按钮生成或上传
                  </span>
                </div>
              )}
              <div className="absolute top-3 left-3 flex items-center gap-1.5">
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold backdrop-blur',
                    style.badge,
                  )}
                >
                  <Icon className="h-3 w-3" />
                  {assetTypeLabel(draft.type)}
                </span>
                {draft.referenceImageUrl ? (
                  <span className="rounded-full border border-emerald-400/35 bg-black/45 px-2 py-0.5 text-[10px] text-emerald-200 backdrop-blur">
                    参考图已就绪
                  </span>
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto] lg:grid-cols-1 xl:grid-cols-[1fr_auto]">
              <button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={generating || uploading || lockedByOther}
                className="btn btn-primary btn-sm justify-center"
                title="调用图像引擎生成定妆视觉卡"
              >
                {generating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" />
                )}
                {generating ? '定妆生成中…' : '生成定妆视觉卡'}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={generating || uploading || lockedByOther}
                className="btn btn-secondary btn-sm justify-center"
                title="上传本地参考图"
              >
                {uploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {uploading ? '上传中…' : '本地上传参考图'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  void handleUpload(file);
                }}
              />
            </div>

            {draft.type === 'character' ? (
              <section className="rounded-xl border border-[#D99B38]/25 bg-black/25 p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                  <Camera className="h-3.5 w-3.5 text-[#D99B38]" />
                  出图规格
                </div>
                <div
                  className="mt-2 grid grid-cols-3 gap-1 rounded-full border border-[#D99B38]/30 bg-black/30 p-1"
                  role="group"
                  aria-label="角色出图构图规格"
                >
                  {CHARACTER_SHEET_STYLE_OPTIONS.map((option) => {
                    const active = sheetStyle === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => {
                          setSheetStyle(option.value);
                          persistAssetSheetStyle(option.value);
                        }}
                        title={`${option.label}：${option.hint}`}
                        aria-pressed={active}
                        className={cn(
                          'rounded-full px-1.5 py-1 text-[10px] font-semibold transition sm:text-[11px]',
                          active
                            ? 'bg-[#D99B38] text-[#1A1408] shadow-[0_2px_10px_-4px_rgba(217,155,56,0.85)]'
                            : 'text-zinc-400 hover:bg-[#D99B38]/10 hover:text-amber-100',
                        )}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                {activeSheetStyleOption ? (
                  <p className="mt-2 text-[10px] leading-4 text-zinc-500">
                    {activeSheetStyleOption.hint}
                  </p>
                ) : null}
              </section>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-medium text-zinc-400">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-1',
                  refCount === 0
                    ? 'border-[#D99B38]/50 bg-[#D99B38]/10 text-[#E8B45E]'
                    : 'border-white/[0.07] bg-black/20',
                )}
              >
                <Clapperboard className="h-3 w-3" />
                引 {refCount} 镜
              </span>
              {draft.type === 'character' ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.07] bg-black/20 px-2 py-1">
                    <Camera className="h-3 w-3" />
                    {readyViewCount}/5 视角
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.07] bg-black/20 px-2 py-1">
                    <Shirt className="h-3 w-3" />
                    {draft.wardrobes.length} 套造型
                  </span>
                </>
              ) : null}
            </div>
          </div>

          {/* Middle: full asset setup form */}
          <div
            className={cn(
              'min-w-0 flex-1 space-y-4 p-4 sm:p-5 lg:overflow-y-auto',
              showMobileCopilot && 'hidden lg:block',
            )}
          >
          {externalUpdateWhileDirty && dirty ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D99B38]/45 bg-[#D99B38]/[0.09] px-3 py-2 text-[11px] leading-5 text-[#F0D19A]"
            >
              <span className="flex min-w-0 items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D99B38]" />
                AI 更新了该资产，但你还有未保存的手动修改。为避免覆盖，未自动同步表单。
              </span>
              <button
                type="button"
                onClick={handleRevertDraft}
                disabled={saving || lockedByOther}
                className="btn btn-secondary btn-xs !border-[#D99B38]/45 !text-[#E8B45E]"
              >
                载入最新版本
              </button>
            </div>
          ) : null}
          {lock ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
              style={{
                borderColor: `${lock.holderColor}66`,
                backgroundColor: `${lock.holderColor}14`,
              }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="live-dot" style={{ backgroundColor: lock.holderColor }} />
                <span
                  className="truncate text-xs font-semibold"
                  style={{ color: lock.holderColor }}
                >
                  {formatMemberTag(lock.holderRole, lock.holderName)} 正在编辑此资产
                </span>
                <span className="hidden text-[10px] text-slate-400 sm:inline">
                  · 字段已锁定为只读
                </span>
              </div>
              {identity.role === 'director' ? (
                <button type="button" onClick={handleTakeover} className="btn btn-secondary btn-xs">
                  <LockOpen className="h-3 w-3 text-amber-300" />
                  导演强制接管
                </button>
              ) : (
                <span className="rounded-full border border-studio-border bg-black/25 px-2 py-0.5 text-[10px] text-slate-400">
                  仅导演可强制接管
                </span>
              )}
            </div>
          ) : wsStatus !== 'connected' ? (
            <div className="flex items-center gap-2 rounded-xl border border-studio-border-soft bg-black/20 px-3 py-2 text-[11px] text-slate-400">
              <Lock className="h-3.5 w-3.5 text-slate-500" />
              离线编辑模式：保存将直接写入本机服务，但不会占用协作软锁。
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.05] px-3 py-2 text-[11px] text-emerald-200/90">
              <span className="flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" />
                已申请资产软锁，你的编辑会实时同步给剧组
              </span>
              {viewers.length > 0 ? (
                <span className="flex items-center gap-1 text-slate-400">
                  <Users className="h-3 w-3" />
                  {viewers.map((peer) => formatMemberTag(peer.role, peer.name)).join('、')} 正在查看
                </span>
              ) : null}
            </div>
          )}

          {hasShots && refCount === 0 ? (
            <div className="flex items-center gap-1.5 rounded-xl border border-[#D99B38]/35 bg-[#D99B38]/[0.07] px-3 py-2 text-[11px] text-[#F0D19A]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D99B38]" />
              <span>尚未被任何分镜引用，记得在分镜导演台绑定到对应镜头</span>
            </div>
          ) : null}

          {/* Basic fields */}
          <section className="panel-inset space-y-3 p-3.5">
            <div className="flex items-center justify-between">
              <h3 className="section-heading">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                基础定妆信息
              </h3>
              <span className="text-[10px] text-slate-600">
                更新于 {formatRelativeTime(asset.updatedAt)}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-[1fr_130px]">
              <label className="block">
                <span className="studio-label !text-[10px]">资产名称</span>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(event) => patchDraft({ name: event.target.value })}
                  disabled={lockedByOther}
                  className="studio-input text-sm"
                />
              </label>
              <label className="block">
                <span className="studio-label !text-[10px]">资产类型</span>
                <select
                  value={draft.type}
                  onChange={(event) => patchDraft({ type: event.target.value as AssetType })}
                  disabled={lockedByOther}
                  className="studio-input text-xs"
                >
                  {ASSET_TYPES.map((meta) => (
                    <option key={meta.value} value={meta.value}>
                      {meta.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block">
              <span className="studio-label !text-[10px]">简介 Summary</span>
              <textarea
                value={draft.summary}
                onChange={(event) => patchDraft({ summary: event.target.value })}
                disabled={lockedByOther}
                rows={2}
                className="studio-input resize-none text-xs leading-5"
              />
            </label>

            <label className="block">
              <span className="studio-label !text-[10px]">
                外观一致性提示词 appearancePrompt
              </span>
              <textarea
                value={draft.appearancePrompt}
                onChange={(event) => patchDraft({ appearancePrompt: event.target.value })}
                disabled={lockedByOther}
                rows={3}
                placeholder="描述演员/角色定妆细节、服装材质、光线与标志性特征…"
                className="studio-input resize-y text-xs leading-5"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="studio-label !text-[10px]">Consistency Seed</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={draft.consistencySeed}
                    onChange={(event) => patchDraft({ consistencySeed: event.target.value })}
                    disabled={lockedByOther}
                    className="studio-input timecode text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => patchDraft({ consistencySeed: generateConsistencySeed() })}
                    disabled={lockedByOther}
                    className="btn btn-secondary btn-sm !px-2"
                    title="随机生成新的 Consistency Seed"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </label>
              <label className="block">
                <span className="studio-label !text-[10px]">标签（逗号分隔）</span>
                <input
                  type="text"
                  value={draft.tagsText}
                  onChange={(event) => patchDraft({ tagsText: event.target.value })}
                  disabled={lockedByOther}
                  placeholder="主角，雨夜，黑伞"
                  className="studio-input text-xs"
                />
              </label>
            </div>

            {draft.type === 'character' ? (
              <label className="block">
                <span className="studio-label !text-[10px] flex items-center gap-1.5">
                  <Mic className="h-3 w-3 text-cyan-300" />
                  角色专属音色配置 voiceProfile
                </span>
                <input
                  type="text"
                  value={draft.voiceProfile}
                  onChange={(event) => patchDraft({ voiceProfile: event.target.value })}
                  disabled={lockedByOther}
                  placeholder="例：低沉克制女声，语速偏慢，尾音略带沙哑"
                  className="studio-input text-xs"
                />
                <p className="mt-1 text-[10px] text-slate-600">
                  用于镜头对白配音生成，自动匹配角色音色与情绪。
                </p>
              </label>
            ) : null}
          </section>

          {/* 跨镜连戏锁定词 */}
          <section className="panel-inset space-y-3 border-amber-400/30 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="section-heading">
                <Lock className="h-3.5 w-3.5 text-amber-300" />
                跨镜连戏锁定词 lockPhrase
              </h3>
              <button
                type="button"
                onClick={handleDeriveLockPhrase}
                disabled={lockedByOther}
                className="btn btn-secondary btn-xs"
                title="从外观一致性提示词中提炼稳定的外貌与服装特征"
              >
                <Sparkles className="h-3 w-3 text-amber-300" />
                从外貌描述提炼
              </button>
            </div>
            <input
              type="text"
              value={draft.lockPhrase}
              onChange={(event) => patchDraft({ lockPhrase: event.target.value })}
              disabled={lockedByOther}
              placeholder="例：黑色高马尾、左眉断眉、深蓝立领风衣、银色锁骨链"
              className="studio-input border-amber-400/35 text-xs"
            />
            <p className="text-[10px] leading-4 text-amber-200/70">
              原样锁入所有首帧 / 视频提示词，防止换衣、换脸与发型漂移。建议只写稳定可复现的外貌与服装特征，用顿号或逗号分隔。
            </p>
          </section>

          {/* 场景光照变体 */}
          {draft.type === 'scene' ? (
            <section className="panel-inset space-y-3 p-3.5">
              <h3 className="section-heading">
                <Sun className="h-3.5 w-3.5 text-cyan-300" />
                光照 / 时间变体 lightingVariants
                <span className="timecode rounded bg-black/30 px-1.5 text-[10px] font-normal text-slate-400">
                  {draft.lightingVariants.length}
                </span>
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {draft.lightingVariants.length === 0 ? (
                  <span className="text-[11px] text-slate-600">
                    还没有光照变体，可点击下方快捷标签，或输入自定义变体。
                  </span>
                ) : (
                  draft.lightingVariants.map((variant) => (
                    <span
                      key={variant}
                      className="inline-flex items-center gap-1 rounded-full border border-cyan-400/35 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-200"
                    >
                      {variant}
                      <button
                        type="button"
                        onClick={() => removeLightingVariant(variant)}
                        disabled={lockedByOther}
                        className="text-cyan-300/70 transition hover:text-white disabled:opacity-40"
                        aria-label={`移除光照变体 ${variant}`}
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SCENE_LIGHTING_PRESETS.filter(
                  (preset) => !draft.lightingVariants.includes(preset),
                ).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => addLightingVariant(preset)}
                    disabled={lockedByOther}
                    className="inline-flex items-center gap-1 rounded-full border border-studio-border bg-black/25 px-2 py-1 text-[10px] text-slate-300 transition hover:border-cyan-400/40 hover:text-cyan-200 disabled:opacity-40"
                  >
                    <Plus className="h-2.5 w-2.5" />
                    {preset}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={variantInput}
                  onChange={(event) => setVariantInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addLightingVariant(variantInput);
                    }
                  }}
                  disabled={lockedByOther}
                  placeholder="自定义变体，如：暴雨夜霓虹 / 停电烛光"
                  className="studio-input !h-8 min-w-0 flex-1 !py-1 text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => addLightingVariant(variantInput)}
                  disabled={lockedByOther || !variantInput.trim()}
                  className="btn btn-secondary btn-xs shrink-0"
                >
                  <Plus className="h-3 w-3" />
                  添加
                </button>
              </div>
            </section>
          ) : null}

          {/* 角色多视图锚点 */}
          {draft.type === 'character' ? (
            <section className="panel-inset space-y-3 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="section-heading">
                  <Camera className="h-3.5 w-3.5 text-amber-300" />
                  多视图锚点（5 视角）
                  <span className="timecode rounded bg-black/30 px-1.5 text-[10px] font-normal text-slate-400">
                    {draft.referenceViews.filter((view) => Boolean(view.imageUrl)).length}/5 已就绪
                  </span>
                </h3>
                {viewBatch ? (
                  <div className="flex items-center gap-1.5">
                    <button type="button" disabled className="btn btn-secondary btn-xs">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      补齐中 {viewBatch.current}/{viewBatch.total}…
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        viewBatchStopRef.current = true;
                      }}
                      className="btn btn-secondary btn-xs !border-rose-400/40 !text-rose-200 hover:!bg-rose-500/10"
                      title="停止后续视角生成，已完成的结果会保留"
                    >
                      停止
                    </button>
                  </div>
                ) : missingOrStaleViewKinds.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => void handleGenerateMissingViews()}
                    disabled={lockedByOther || Boolean(generatingViewKind || uploadingViewKind)}
                    className="btn btn-secondary btn-xs"
                    title="按顺序逐个补齐缺失或已过期的视角，避免并发限流与锁冲突"
                  >
                    <Wand2 className="h-3 w-3 text-amber-300" />
                    一键补齐视角 ({missingOrStaleViewKinds.length})
                  </button>
                ) : null}
              </div>
              <p className="text-[10px] leading-4 text-slate-500">
                每张视图可单独一键生成或上传本地图；主锚点更新后，未同步的衍生视图会显示橙色「已过期·建议重出」提醒。
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {REFERENCE_VIEW_KINDS.map(({ value: kind }) => {
                  const meta = REFERENCE_VIEW_META[kind];
                  const view = draft.referenceViews.find((item) => item.kind === kind);
                  const viewUrl = view?.imageUrl?.trim() ?? '';
                  const isGenerating = generatingViewKind === kind;
                  const isUploading = uploadingViewKind === kind;
                  const busy = Boolean(generatingViewKind || uploadingViewKind || viewBatch);
                  return (
                    <div
                      key={kind}
                      className={cn(
                        'rounded-xl border bg-black/25 p-2.5',
                        view?.stale
                          ? 'border-amber-400/60 shadow-[0_0_24px_-12px_rgba(251,191,36,0.75)]'
                          : viewUrl
                            ? 'border-studio-border-soft'
                            : 'border-dashed border-studio-border',
                      )}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-bold text-slate-200">
                          {meta.label}
                        </span>
                        {view?.stale ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/65 bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            已过期·建议重出
                          </span>
                        ) : viewUrl ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-400/10 px-1.5 py-0.5 text-[9px] font-bold text-emerald-200">
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            已就绪
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-[9px] leading-3.5 text-slate-600">
                        {meta.hint}
                      </p>
                      <div className="relative mt-2 flex h-28 items-center justify-center overflow-hidden rounded-lg border border-studio-border-soft bg-black/40">
                        {viewUrl ? (
                          <img
                            src={mediaUrl(viewUrl)}
                            alt={`${draft.name || asset.name} - ${meta.label}`}
                            loading="lazy"
                            className={cn(
                              'h-full w-full object-cover object-top',
                              view?.stale && 'opacity-65 saturate-50',
                            )}
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-1 text-slate-600">
                            <Camera className="h-5 w-5" />
                            <span className="text-[10px]">尚未生成</span>
                          </div>
                        )}
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleGenerateView(kind)}
                          disabled={lockedByOther || busy}
                          className="btn btn-primary btn-xs"
                        >
                          {isGenerating ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Wand2 className="h-3 w-3" />
                          )}
                          {isGenerating ? '生成中…' : viewUrl ? '重新生成' : '一键生成'}
                        </button>
                        <label
                          className={cn(
                            'btn btn-secondary btn-xs cursor-pointer',
                            (lockedByOther || busy) && 'pointer-events-none opacity-50',
                          )}
                        >
                          {isUploading ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Upload className="h-3 w-3" />
                          )}
                          {isUploading ? '上传中…' : '本地上传'}
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            disabled={lockedByOther || busy}
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              event.target.value = '';
                              void handleViewUpload(kind, file);
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* Wardrobes（仅角色展示衣橱） */}
          {draft.type === 'character' ? (
          <section className="panel-inset space-y-3 p-3.5">
            <div className="flex items-center justify-between">
              <h3 className="section-heading">
                <Shirt className="h-3.5 w-3.5 text-violet-300" />
                多套衣橱造型 Wardrobes
                <span className="timecode rounded bg-black/30 px-1.5 text-[10px] font-normal text-slate-400">
                  {draft.wardrobes.length}
                </span>
              </h3>
              <button
                type="button"
                onClick={addWardrobe}
                disabled={lockedByOther}
                className="btn btn-secondary btn-xs"
              >
                <Plus className="h-3 w-3" />
                添加造型
              </button>
            </div>
            {draft.wardrobes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-studio-border px-3 py-4 text-center text-[11px] text-slate-500">
                还没有衣橱造型。添加不同场次/情绪下的造型（如「雨夜黑风衣」「书店日常装」）。
              </div>
            ) : (
              <div className="space-y-2.5">
                {draft.wardrobes.map((item, index) => (
                  <div
                    key={item.key}
                    className="rounded-xl border border-studio-border-soft bg-black/25 p-2.5"
                  >
                    <div className="flex items-center gap-2">
                      <span className="timecode text-[10px] text-slate-500">
                        LOOK {String(index + 1).padStart(2, '0')}
                      </span>
                      <input
                        type="text"
                        value={item.name}
                        onChange={(event) => patchWardrobe(item.key, { name: event.target.value })}
                        disabled={lockedByOther}
                        placeholder="造型名称（如：雨夜黑风衣）"
                        className="studio-input !flex-1 !py-1 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => removeWardrobe(item.key)}
                        disabled={lockedByOther}
                        className="rounded-lg border border-studio-border p-1.5 text-slate-500 transition hover:border-rose-400/40 hover:text-rose-300 disabled:opacity-40"
                        title="删除该造型"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        value={item.description}
                        onChange={(event) =>
                          patchWardrobe(item.key, { description: event.target.value })
                        }
                        disabled={lockedByOther}
                        placeholder="造型描述（材质 / 配色 / 配饰）"
                        className="studio-input !py-1 text-xs"
                      />
                      <input
                        type="text"
                        value={item.imageUrl}
                        onChange={(event) =>
                          patchWardrobe(item.key, { imageUrl: event.target.value })
                        }
                        disabled={lockedByOther}
                        placeholder="造型图 URL（可选）"
                        className="studio-input !py-1 text-[11px]"
                      />
                    </div>
                    {item.imageUrl.trim() ? (
                      <img
                        src={mediaUrl(item.imageUrl.trim())}
                        alt={item.name || '造型图'}
                        loading="lazy"
                        className="mt-2 h-20 w-full rounded-lg border border-studio-border object-cover"
                      />
                    ) : null}
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[10px] text-slate-600">
                        造型参考图可直传本地图片，或填写上方 URL
                      </span>
                      <label
                        className={cn(
                          'btn btn-secondary btn-xs cursor-pointer',
                          (lockedByOther || uploadingWardrobeKey === item.key) &&
                            'pointer-events-none opacity-50',
                        )}
                      >
                        {uploadingWardrobeKey === item.key ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Upload className="h-3 w-3" />
                        )}
                        {uploadingWardrobeKey === item.key ? '上传中…' : '上传造型图'}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={lockedByOther || uploadingWardrobeKey === item.key}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            void handleWardrobeUpload(item.key, file);
                          }}
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
          ) : null}

          {formError ? (
            <div className="flex items-center gap-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {formError}
            </div>
          ) : null}

          <div className="flex items-center gap-2 rounded-xl border border-studio-border-soft bg-black/20 px-3 py-2 text-[10px] text-slate-500">
            <Clapperboard className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            被引用镜头：<span className="timecode font-semibold text-slate-300">{refCount}</span>
            <span className="mx-1">·</span>
            <ImageIcon className="h-3 w-3" />
            Consistency Seed 会随绑定关系写入每一镜编译提示词。
          </div>
          </div>

          {/* Right: AI copilot focused on this asset */}
          <StageCopilotPanel
            projectId={asset.projectId}
            stage="assets"
            focusAssetId={asset.id}
            focusBadge={`当前聚焦：${assetTypeLabel(draft.type)} · ${draft.name || asset.name}`}
            title="定妆 AI 讨论"
            subtitle="聊清造型与提示词后再一键出图"
            emptyHint="可以直接围绕当前资产聊外观细节、连戏锁定词、服装造型或画面氛围。AI 改完会同步到中间表单，满意后直接点左侧生成定妆图。"
            placeholder="例如「把气质改得更冷峻，补一段适合生图的外观提示词」"
            quickStarters={ASSET_MODAL_QUICK_STARTERS[draft.type]}
            onClose={() => setModalCopilotOpen(false)}
            resizeStorageKey="dramamesh.copilot_width.asset_modal"
            defaultWidth={364}
            desktopBreakpoint="lg"
            className={cn(
              'w-full border-t border-white/[0.07] lg:border-t-0 lg:border-l',
              modalCopilotOpen
                ? showMobileCopilot
                  ? 'flex min-h-0 flex-1'
                  : 'hidden lg:flex'
                : 'hidden',
            )}
          />
        </div>

        {/* Drawer footer */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-black/25 px-4 py-3 sm:px-5">
          {confirmDelete ? (
            <div className="flex items-center gap-1.5 rounded-lg border border-rose-400/35 bg-rose-500/10 px-2 py-1">
              <span className="text-[11px] font-semibold text-rose-200">确认删除该资产？</span>
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={deleting}
                className="rounded bg-rose-500/85 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-rose-500"
              >
                {deleting ? '删除中…' : '确认'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
                className="rounded bg-black/30 px-2 py-0.5 text-[10px] text-slate-300 hover:text-white"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              disabled={deleting || saving}
              className="btn btn-ghost btn-xs text-slate-500 hover:!text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除资产
            </button>
          )}

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handleRevertDraft}
              disabled={!dirty || saving || lockedByOther}
              className="btn btn-secondary btn-sm"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              还原
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || lockedByOther || !dirty}
              className="btn btn-primary btn-sm"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saving ? '保存中…' : '保存资产设定'}
            </button>
          </div>
        </footer>
      </aside>
      <ConfirmDialog
        open={confirmDiscardOpen}
        title="放弃未保存的修改？"
        description="资产设定有未保存的修改，关闭后将丢失这些内容。"
        confirmLabel="确认放弃"
        cancelLabel="继续编辑"
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </div>
  );
}
