import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clapperboard,
  Image as ImageIcon,
  Loader2,
  Mic,
  ShieldCheck,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import type { BatchDryRunPreview } from '@drama-mesh/shared';
import { mediaUrl } from '../lib/api';
import { cn } from '../lib/ui';

interface BatchDryRunModalProps {
  preview: BatchDryRunPreview;
  busy?: boolean;
  onCancel: () => void;
  /** Receives the user-selected shotIds/assetIds when selectable IDs exist. */
  onConfirm: (selectedIds?: string[]) => void;
}

function targetLabel(target: string): string {
  switch (target) {
    case 'start_frame':
    case 'keyframe':
    case 'image':
      return '首帧 / 关键帧';
    case 'end_frame':
      return '尾帧';
    case 'video':
      return '视频';
    case 'audio':
      return '配音';
    case 'asset':
    case 'assets':
    case 'asset_card':
    case 'reference_card':
      return '定妆卡';
    default:
      return target;
  }
}

function TargetIcon({ target }: { target: string }) {
  if (target === 'video') return <Video className="h-3.5 w-3.5" />;
  if (target === 'audio') return <Mic className="h-3.5 w-3.5" />;
  return <ImageIcon className="h-3.5 w-3.5" />;
}

function engineLabel(mode: BatchDryRunPreview['engineMode']): string {
  return mode === 'hybrid' ? '混合模式（外部模型）' : '本地离线引擎';
}

function itemIdentity(
  item: BatchDryRunPreview['items'][number],
  index: number,
): string {
  return item.shotId ?? item.assetId ?? `${item.title}-${index}`;
}

export default function BatchDryRunModal({
  preview,
  busy = false,
  onCancel,
  onConfirm,
}: BatchDryRunModalProps) {
  const itemCount = preview.items.length;
  const totalCount = preview.totalCount || itemCount;
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () => new Set(preview.items.map((item, index) => itemIdentity(item, index))),
  );

  useEffect(() => {
    setSelectedKeys(new Set(preview.items.map((item, index) => itemIdentity(item, index))));
  }, [preview]);

  const selectedItems = useMemo(
    () =>
      preview.items.filter((item, index) => selectedKeys.has(itemIdentity(item, index))),
    [preview.items, selectedKeys],
  );
  const selectedCount = selectedItems.length;
  const selectedIds = useMemo(
    () =>
      selectedItems
        .map((item) => (preview.kind === 'assets' ? item.assetId : item.shotId))
        .filter((id): id is string => Boolean(id)),
    [preview.kind, selectedItems],
  );
  const hasSelectableIds =
    selectedIds.length === selectedCount &&
    preview.items.every((item) => Boolean(preview.kind === 'assets' ? item.assetId : item.shotId));
  const selectedUnits = useMemo(() => {
    if (selectedCount === itemCount) return preview.estimatedUnits;
    const sum = selectedItems.reduce((acc, item) => acc + (item.estimatedUnits || 0), 0);
    return Math.round(sum * 100) / 100;
  }, [itemCount, preview.estimatedUnits, selectedCount, selectedItems]);

  const toggleItem = (key: string) => {
    if (busy) return;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectAll = () => {
    if (busy) return;
    setSelectedKeys(new Set(preview.items.map((item, index) => itemIdentity(item, index))));
  };

  const selectNone = () => {
    if (busy) return;
    setSelectedKeys(new Set());
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [busy, onCancel]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="modal-card max-w-3xl"
        role="dialog"
        aria-modal="true"
        aria-label="批量生成预算确认单"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-studio-border/80 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-400/10 text-amber-300">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="eyebrow">Batch Dry-Run · 投产前预算确认</div>
              <h2 className="truncate text-base font-bold text-white">
                先看预算确认单，确认后再花钱
              </h2>
              <p className="mt-0.5 text-[11px] text-slate-400">
                以下为本次将实际执行的生成任务，确认前不会调用任何模型接口。
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-1.5 text-slate-400 hover:text-white disabled:opacity-40"
            aria-label="关闭预算确认单"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Overview */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="panel-inset px-3 py-2.5">
              <div className="text-[10px] text-slate-500">引擎模式</div>
              <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-white">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                {engineLabel(preview.engineMode)}
              </div>
              {preview.engineMode === 'hybrid' && !preview.providerEnabled ? (
                <div className="mt-1 text-[10px] text-amber-300/90">外部模型未启用，将回退本地</div>
              ) : null}
            </div>
            <div className="panel-inset px-3 py-2.5">
              <div className="text-[10px] text-slate-500">目标类型</div>
              <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-white">
                {preview.kind === 'assets' ? (
                  <Clapperboard className="h-3.5 w-3.5 text-cyan-300" />
                ) : (
                  <TargetIcon target={preview.target} />
                )}
                {preview.kind === 'assets' ? '资产定妆 · ' : ''}
                {targetLabel(preview.target)}
              </div>
            </div>
            <div className="panel-inset px-3 py-2.5">
              <div className="text-[10px] text-slate-500">将执行数量</div>
              <div className="mt-1 text-xs font-semibold tabular-nums text-amber-200">
                已选 {selectedCount} / {totalCount} 项
              </div>
            </div>
            <div className="panel-inset px-3 py-2.5">
              <div className="text-[10px] text-slate-500">使用模型</div>
              <div className="mt-1 truncate text-xs font-semibold text-slate-100" title={preview.model}>
                {preview.model || '未指定'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2 text-[11px] text-amber-100/90">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {preview.estimatedNote || '预估消耗仅供参考，实际以模型平台计费为准。'}
            </span>
            <span className="timecode shrink-0 rounded-full border border-amber-400/30 bg-black/25 px-2 py-0.5 text-[10px] tabular-nums text-amber-200">
              预估消耗 {selectedUnits} 单位
            </span>
          </div>

          {/* Item list */}
          {itemCount === 0 ? (
            <div className="rounded-xl border border-dashed border-studio-border px-4 py-10 text-center">
              <CheckCircle2 className="mx-auto mb-2 h-6 w-6 text-emerald-300" />
              <p className="text-sm font-semibold text-white">没有需要补齐的条目</p>
              <p className="mt-1 text-xs text-slate-400">
                当前所有目标均已存在素材，本次不会产生任何消耗。
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                <div className="flex items-center gap-2">
                  <span className="font-semibold tracking-wider text-slate-500 uppercase">
                    待执行清单（点选可剔除不需要的条目）
                  </span>
                  <span className="rounded-full border border-white/[0.08] bg-black/30 px-2 py-0.5 font-mono tabular-nums text-amber-200">
                    {selectedCount}/{itemCount}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy || selectedCount === itemCount}
                    onClick={selectAll}
                    className="rounded-md border border-white/[0.08] bg-[#1C1C1F] px-2 py-0.5 text-[10px] font-medium text-slate-300 transition hover:border-[#D99B38]/40 hover:text-[#D99B38] disabled:opacity-40"
                  >
                    全选
                  </button>
                  <button
                    type="button"
                    disabled={busy || selectedCount === 0}
                    onClick={selectNone}
                    className="rounded-md border border-white/[0.08] bg-[#1C1C1F] px-2 py-0.5 text-[10px] font-medium text-slate-300 transition hover:border-white/[0.2] hover:text-white disabled:opacity-40"
                  >
                    全不选
                  </button>
                </div>
              </div>
              <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
                {preview.items.map((item, index) => {
                  const key = itemIdentity(item, index);
                  const checked = selectedKeys.has(key);
                  return (
                  <div
                    key={key}
                    onClick={() => toggleItem(key)}
                    role="checkbox"
                    aria-checked={checked}
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === ' ' || event.key === 'Enter') {
                        event.preventDefault();
                        toggleItem(key);
                      }
                    }}
                    className={cn(
                      'cursor-pointer rounded-xl border px-3 py-2.5 transition',
                      checked
                        ? 'border-[#D99B38]/45 bg-[#D99B38]/[0.05]'
                        : 'border-studio-border-soft bg-black/20 opacity-60 hover:opacity-85',
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition',
                            checked
                              ? 'border-[#D99B38] bg-[#D99B38] text-[#141416]'
                              : 'border-white/[0.16] bg-black/30 text-transparent',
                          )}
                        >
                          <Check className="h-3.5 w-3.5" strokeWidth={2.75} />
                        </span>
                        <span className="timecode flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-studio-border bg-studio-panel/70 text-[10px] text-slate-400">
                          {index + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-white" title={item.title}>
                            {item.title}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                            <span className="inline-flex items-center gap-1 rounded-full border border-studio-border bg-studio-panel/60 px-1.5 py-0.5">
                              <TargetIcon target={item.target} />
                              {targetLabel(item.target)}
                            </span>
                            {item.alreadyHasMedia ? (
                              <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-emerald-200">
                                已有素材
                              </span>
                            ) : (
                              <span className="rounded-full border border-cyan-400/30 bg-cyan-400/10 px-1.5 py-0.5 text-cyan-200">
                                待生成
                              </span>
                            )}
                            <span className="truncate font-mono text-slate-500">{item.model}</span>
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-slate-400">
                        {item.durationSec ? (
                          <span className="timecode rounded border border-studio-border bg-black/30 px-1.5 py-0.5">
                            {item.durationSec}s
                          </span>
                        ) : null}
                        <span className="rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 font-semibold text-amber-200">
                          ≈ {item.estimatedUnits} 单位
                        </span>
                      </div>
                    </div>

                    <div className="mt-2 flex gap-3">
                      <div className="shrink-0">
                        <div className="mb-1 flex items-center gap-1 text-[10px] text-slate-500">
                          <ImageIcon className="h-3 w-3" />
                          挂载参考图
                          <span className="timecode text-slate-400">
                            {item.referenceImages.length}
                          </span>
                        </div>
                        {item.referenceImages.length === 0 ? (
                          <div className="flex h-12 w-20 items-center justify-center rounded-lg border border-dashed border-studio-border text-[9px] text-slate-600">
                            无参考图
                          </div>
                        ) : (
                          <div className="flex max-w-[180px] flex-wrap gap-1">
                            {item.referenceImages.slice(0, 4).map((url, refIndex) => (
                              <a
                                key={`${url}-${refIndex}`}
                                href={mediaUrl(url)}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(event) => event.stopPropagation()}
                                className="h-12 w-12 overflow-hidden rounded-lg border border-studio-border bg-black/40 transition hover:border-amber-400/60"
                                title={url}
                              >
                                <img
                                  src={mediaUrl(url)}
                                  alt={`参考图 ${refIndex + 1}`}
                                  className="h-full w-full object-cover"
                                  loading="lazy"
                                />
                              </a>
                            ))}
                            {item.referenceImages.length > 4 ? (
                              <span className="flex h-12 w-10 items-center justify-center rounded-lg border border-studio-border bg-black/40 text-[10px] text-slate-400">
                                +{item.referenceImages.length - 4}
                              </span>
                            ) : null}
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="mb-1 text-[10px] text-slate-500">提示词摘要</div>
                        <div
                          className={cn(
                            'rounded-lg border border-studio-border-soft bg-black/30 px-2 py-1.5 text-[11px] leading-4 text-slate-300',
                            item.promptPreview
                              ? 'line-clamp-3'
                              : 'text-slate-600 italic',
                          )}
                          title={item.promptPreview}
                        >
                          {item.promptPreview || '（未填写提示词，将使用默认生成策略）'}
                        </div>
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-studio-border/80 bg-black/25 px-5 py-3.5">
          <span className="text-[11px] text-slate-400">
            确认后将在后台创建批量任务，可在任务进度条查看状态。
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="btn btn-secondary btn-sm"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                if (selectedCount === 0) return;
                if (hasSelectableIds && selectedCount < itemCount) {
                  onConfirm(selectedIds);
                } else {
                  onConfirm();
                }
              }}
              disabled={busy || itemCount === 0 || selectedCount === 0}
              className="btn btn-primary btn-sm"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {busy ? '投产中…' : `确认投产（已选 ${selectedCount} 项）`}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
