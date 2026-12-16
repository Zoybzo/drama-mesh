import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Crosshair,
  ImageOff,
  Loader2,
  MapPin,
  MessageSquarePlus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { AspectRatio, FrameTarget, ReviewPin } from '@drama-mesh/shared';
import { mediaUrl } from '../lib/api';
import { useStudioStore } from '../store/useStudioStore';
import { cn, formatMemberTag, formatRelativeTime } from '../lib/ui';

interface FrameAnnotatorProps {
  shotId: string;
  frameTarget: FrameTarget;
  imageUrl?: string | null;
  pins: ReviewPin[];
  aspectRatio: AspectRatio;
  onGenerate?: () => void;
  generating?: boolean;
  generateDisabled?: boolean;
}

interface PendingPoint {
  xPercent: number;
  yPercent: number;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}

export default function FrameAnnotator({
  shotId,
  frameTarget,
  imageUrl,
  pins,
  aspectRatio,
  onGenerate,
  generating = false,
  generateDisabled = false,
}: FrameAnnotatorProps) {
  const identity = useStudioStore((state) => state.identity);
  const createPin = useStudioStore((state) => state.createPin);
  const updatePin = useStudioStore((state) => state.updatePin);
  const deletePin = useStudioStore((state) => state.deletePin);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [annotateMode, setAnnotateMode] = useState<boolean>(Boolean(imageUrl));
  const [pendingPoint, setPendingPoint] = useState<PendingPoint | null>(null);
  const [pendingText, setPendingText] = useState('');
  const [pendingError, setPendingError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [busyPinId, setBusyPinId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    setAnnotateMode(Boolean(imageUrl));
    setPendingPoint(null);
    setPendingText('');
    setPendingError('');
    setSelectedPinId(null);
    setConfirmDeleteId(null);
  }, [imageUrl, frameTarget]);

  const sortedPins = useMemo(
    () => [...pins].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [pins],
  );

  const pinNumber = (pinId: string): number => {
    const index = sortedPins.findIndex((pin) => pin.id === pinId);
    return index >= 0 ? index + 1 : 0;
  };

  const unresolvedCount = sortedPins.filter((pin) => !pin.resolved).length;

  const frameLabel = frameTarget === 'start' ? '首帧' : '尾帧';
  const frameClass =
    aspectRatio === '9:16'
      ? 'max-w-[236px]'
      : aspectRatio === '3:4'
        ? 'max-w-[310px]'
        : 'max-w-full';

  const handleFrameClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!imageUrl || !annotateMode) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const xPercent = clampPercent(((event.clientX - rect.left) / rect.width) * 100);
    const yPercent = clampPercent(((event.clientY - rect.top) / rect.height) * 100);
    setPendingPoint({ xPercent, yPercent });
    setPendingText('');
    setPendingError('');
    setSelectedPinId(null);
    setConfirmDeleteId(null);
  };

  const handleSubmitPending = async () => {
    if (!pendingPoint) return;
    const content = pendingText.trim();
    if (!content) {
      setPendingError('请输入审片批注内容');
      return;
    }
    setSubmitting(true);
    setPendingError('');
    const created = await createPin(shotId, {
      frameTarget,
      xPercent: pendingPoint.xPercent,
      yPercent: pendingPoint.yPercent,
      content,
    });
    setSubmitting(false);
    if (created) {
      setSelectedPinId(created.id);
      setPendingPoint(null);
      setPendingText('');
    }
  };

  const handleToggleResolve = async (pin: ReviewPin) => {
    setBusyPinId(pin.id);
    const updated = await updatePin(pin.id, { resolved: !pin.resolved });
    setBusyPinId(null);
    if (updated) {
      pushToast({
        tone: 'success',
        message: updated.resolved ? '批注已标记为解决' : '批注已重新打开',
      });
    }
  };

  const handleDelete = async (pin: ReviewPin) => {
    setBusyPinId(pin.id);
    const ok = await deletePin(pin.id);
    setBusyPinId(null);
    if (ok) {
      setConfirmDeleteId(null);
      if (selectedPinId === pin.id) setSelectedPinId(null);
    }
  };

  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      {/* Frame column */}
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!imageUrl) return;
                setAnnotateMode((value) => !value);
                if (annotateMode) setPendingPoint(null);
              }}
              disabled={!imageUrl}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40',
                annotateMode && imageUrl
                  ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                  : 'border-studio-border bg-studio-panel/60 text-slate-400 hover:text-slate-200',
              )}
            >
              <Crosshair className="h-3.5 w-3.5" />
              {annotateMode && imageUrl ? '打点批注已开启' : '点击画面打点批注'}
            </button>
            {onGenerate && imageUrl ? (
              <button
                type="button"
                onClick={onGenerate}
                disabled={generating || generateDisabled}
                className="btn btn-ghost btn-xs"
              >
                {generating ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                {generating ? '生成中…' : `重新生成${frameLabel}`}
              </button>
            ) : null}
          </div>
          <span className="flex items-center gap-1 text-[10px] text-slate-500">
            <MapPin className="h-3 w-3 text-amber-300/80" />
            {sortedPins.length} 条批注
            {unresolvedCount > 0 ? (
              <span className="ml-0.5 rounded-full border border-rose-400/40 bg-rose-500/15 px-1.5 py-px text-[9px] font-bold text-rose-200">
                {unresolvedCount} 未解决
              </span>
            ) : sortedPins.length > 0 ? (
              <span className="ml-0.5 text-emerald-300/80">· 全部已解决</span>
            ) : null}
          </span>
        </div>

        {imageUrl ? (
          <div className="flex justify-center rounded-xl border border-studio-border bg-black/50 p-2">
            <div
              className={cn(
                'relative w-full overflow-hidden rounded-lg bg-black select-none',
                frameClass,
                annotateMode ? 'cursor-crosshair' : 'cursor-default',
              )}
              style={{ aspectRatio: aspectRatio.replace(':', ' / ') }}
              onClick={handleFrameClick}
            >
              <img
                src={mediaUrl(imageUrl)}
                alt={`${frameLabel}画面`}
                draggable={false}
                className="pointer-events-none absolute inset-0 h-full w-full object-cover select-none"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/25 via-transparent to-transparent" />

              {/* HUD */}
              <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-1.5">
                <span className="rounded border border-white/15 bg-black/55 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-white/80 uppercase backdrop-blur">
                  {frameTarget === 'start' ? 'START FRAME' : 'END FRAME'}
                </span>
                <span className="timecode rounded border border-white/10 bg-black/45 px-1.5 py-0.5 text-[9px] text-white/65 backdrop-blur">
                  {aspectRatio}
                </span>
              </div>

              {/* Pin markers */}
              {sortedPins.map((pin) => {
                const number = pinNumber(pin.id);
                const isSelected = selectedPinId === pin.id;
                return (
                  <button
                    key={pin.id}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelectedPinId(isSelected ? null : pin.id);
                      setPendingPoint(null);
                    }}
                    className={cn(
                      'group absolute z-10 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-[10px] font-black shadow-[0_4px_14px_rgba(0,0,0,0.65)] transition',
                      isSelected ? 'z-20 scale-125 ring-2 ring-white/80' : 'hover:scale-110',
                      pin.resolved ? 'opacity-55' : 'opacity-100',
                    )}
                    style={{
                      left: `${pin.xPercent}%`,
                      top: `${pin.yPercent}%`,
                      backgroundColor: pin.authorColor,
                      color: '#0b0d12',
                      width: 24,
                      height: 24,
                      borderColor: isSelected ? '#ffffff' : 'rgba(255,255,255,0.82)',
                    }}
                    title={`#${number} ${formatMemberTag(pin.authorRole, pin.authorName)}：${pin.content}`}
                  >
                    {pin.resolved ? (
                      <Check className="h-3 w-3 stroke-[3]" />
                    ) : (
                      number
                    )}
                  </button>
                );
              })}

              {/* Pending draft marker */}
              {pendingPoint ? (
                <div
                  className="pointer-events-none absolute z-30 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-amber-300 bg-amber-400 text-[10px] font-black text-black shadow-[0_0_0_4px_rgba(245,158,11,0.3)]"
                  style={{ left: `${pendingPoint.xPercent}%`, top: `${pendingPoint.yPercent}%` }}
                >
                  +
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-studio-border bg-black/25 px-4 py-9 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-studio-border bg-studio-panel/70 text-slate-500">
              <ImageOff className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-300">尚未生成{frameLabel}关键帧</p>
              <p className="mt-0.5 text-[10px] text-slate-500">
                先生成关键帧或上传图片，即可在画面上点击打点审片批注。
              </p>
            </div>
            {onGenerate ? (
              <button
                type="button"
                onClick={onGenerate}
                disabled={generating || generateDisabled}
                className="btn btn-primary btn-xs mt-0.5"
              >
                {generating ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                {generating ? '生成中…' : `生成${frameLabel}关键帧`}
              </button>
            ) : null}
          </div>
        )}

        {imageUrl ? (
          <p className="mt-1.5 text-[10px] leading-4 text-slate-600">
            {annotateMode
              ? `点击画面任意位置放置批注点（当前${frameLabel}），点击已有编号大头针可选中对应批注。`
              : `已收起打点模式，点击上方「点击画面打点批注」可重新开启。`}
          </p>
        ) : null}
      </div>

      {/* Pins side panel */}
      <div className="flex min-h-[180px] min-w-0 flex-col overflow-hidden rounded-xl border border-studio-border bg-black/25">
        <div className="flex shrink-0 items-center justify-between border-b border-studio-border/70 px-3 py-2">
          <span className="flex items-center gap-1.5 text-[11px] font-bold text-white">
            <MapPin className="h-3.5 w-3.5 text-amber-300" />
            {frameLabel}审片批注
          </span>
          <span className="timecode rounded bg-black/35 px-1.5 py-0.5 text-[10px] text-slate-400">
            {sortedPins.length}
          </span>
        </div>

        {/* Pending composer */}
        {pendingPoint ? (
          <div className="shrink-0 space-y-2 border-b border-amber-400/30 bg-amber-400/[0.07] p-2.5">
            <div className="flex items-center justify-between gap-2 text-[10px] font-semibold text-amber-200">
              <span className="flex items-center gap-1">
                <MessageSquarePlus className="h-3 w-3" />
                新建{frameLabel}批注
              </span>
              <span className="timecode text-[9px] text-amber-200/70">
                {pendingPoint.xPercent.toFixed(1)}% , {pendingPoint.yPercent.toFixed(1)}%
              </span>
            </div>
            <textarea
              autoFocus
              value={pendingText}
              onChange={(event) => {
                setPendingText(event.target.value);
                if (pendingError) setPendingError('');
              }}
              rows={3}
              maxLength={2000}
              placeholder="输入审片意见，例如：这里眼神再狠一点、背景霓虹偏紫、构图给右侧留白…"
              className="studio-input resize-none text-xs leading-5"
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  void handleSubmitPending();
                }
              }}
            />
            {pendingError ? (
              <p className="text-[10px] text-rose-300">{pendingError}</p>
            ) : (
              <p className="text-[9px] text-slate-600">⌘/Ctrl + Enter 快速提交</p>
            )}
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1 text-[9px] text-slate-500">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: identity.color }}
                />
                {formatMemberTag(identity.role, identity.name)}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setPendingPoint(null);
                    setPendingText('');
                    setPendingError('');
                  }}
                  disabled={submitting}
                  className="btn btn-ghost btn-xs"
                >
                  <X className="h-3 w-3" />
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void handleSubmitPending()}
                  disabled={submitting || !pendingText.trim()}
                  className="btn btn-primary btn-xs"
                >
                  {submitting ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <MessageSquarePlus className="h-3 w-3" />
                  )}
                  {submitting ? '提交中…' : '提交批注'}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Pin list */}
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {sortedPins.length === 0 ? (
            <div className="flex h-full min-h-[120px] flex-col items-center justify-center gap-1.5 px-3 py-4 text-center">
              <Crosshair className="h-5 w-5 text-slate-600" />
              <p className="text-[11px] text-slate-500">
                {imageUrl
                  ? `还没有${frameLabel}批注，点击画面即可打点`
                  : '生成关键帧后可添加批注'}
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {sortedPins.map((pin) => {
                const number = pinNumber(pin.id);
                const isSelected = selectedPinId === pin.id;
                const busy = busyPinId === pin.id;
                return (
                  <div
                    key={pin.id}
                    onClick={() => setSelectedPinId(pin.id)}
                    className={cn(
                      'cursor-pointer rounded-lg border p-2 transition',
                      isSelected
                        ? 'border-amber-400/55 bg-amber-400/[0.07]'
                        : 'border-studio-border-soft bg-studio-panel/50 hover:border-studio-border',
                      pin.resolved && !isSelected && 'opacity-65',
                    )}
                    style={
                      isSelected
                        ? undefined
                        : { borderLeft: `2px solid ${pin.authorColor}` }
                    }
                  >
                    <div className="flex items-start gap-2">
                      <span
                        className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-black text-black"
                        style={{ backgroundColor: pin.authorColor }}
                      >
                        {pin.resolved ? <Check className="h-3 w-3 stroke-[3]" /> : number}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p
                          className={cn(
                            'text-[11px] leading-4 break-words whitespace-pre-wrap',
                            pin.resolved ? 'text-slate-500 line-through' : 'text-slate-200',
                          )}
                        >
                          {pin.content}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[9px] text-slate-500">
                          <span style={{ color: pin.authorColor }}>
                            {formatMemberTag(pin.authorRole, pin.authorName)}
                          </span>
                          <span>·</span>
                          <span>{formatRelativeTime(pin.createdAt)}</span>
                          {pin.resolved ? (
                            <>
                              <span>·</span>
                              <span className="inline-flex items-center gap-0.5 text-emerald-300/90">
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                已解决
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="mt-1.5 flex items-center justify-end gap-1">
                      {confirmDeleteId === pin.id ? (
                        <div className="flex items-center gap-1 rounded-md border border-rose-400/35 bg-rose-500/10 px-1.5 py-0.5">
                          <span className="text-[9px] font-semibold text-rose-200">删除？</span>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleDelete(pin);
                            }}
                            disabled={busy}
                            className="rounded bg-rose-500/85 px-1.5 py-0.5 text-[9px] font-bold text-white hover:bg-rose-500"
                          >
                            {busy ? '…' : '确认'}
                          </button>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setConfirmDeleteId(null);
                            }}
                            disabled={busy}
                            className="rounded bg-black/30 px-1.5 py-0.5 text-[9px] text-slate-300"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleToggleResolve(pin);
                            }}
                            disabled={busy}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9px] font-medium transition disabled:opacity-50',
                              pin.resolved
                                ? 'border-studio-border bg-black/25 text-slate-400 hover:text-amber-200'
                                : 'border-emerald-400/35 bg-emerald-400/10 text-emerald-200 hover:bg-emerald-400/20',
                            )}
                            title={pin.resolved ? '重新打开批注' : '标记为已解决'}
                          >
                            {busy ? (
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            ) : pin.resolved ? (
                              <RotateCcw className="h-2.5 w-2.5" />
                            ) : (
                              <CheckCircle2 className="h-2.5 w-2.5" />
                            )}
                            {pin.resolved ? '重新打开' : '标记已解决'}
                          </button>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setConfirmDeleteId(pin.id);
                            }}
                            disabled={busy}
                            className="rounded-md border border-transparent p-1 text-slate-600 transition hover:border-rose-400/30 hover:text-rose-300"
                            title="删除批注"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
