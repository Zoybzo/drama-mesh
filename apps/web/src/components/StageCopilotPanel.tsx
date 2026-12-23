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
  Loader2,
  PanelRightClose,
  Send,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import type {
  ActionCardSubmission,
  StageChatMessage,
  StageChatStage,
} from '@drama-mesh/shared';
import {
  getStageChat,
  sendStageChatMessage,
  undoStageChat,
} from '../lib/api-preprod';
import { cn, messageOf } from '../lib/ui';
import { useStudioStore } from '../store/useStudioStore';
import { ActionCardView } from './ActionCard';
import { PanelResizeHandle, useResizableRightPaneWidth } from './PanelResizeHandle';

export interface StageCopilotPanelProps {
  projectId: string;
  stage: StageChatStage;
  episodeId?: string | null;
  focusAssetId?: string | null;
  focusBadge?: string | null;
  title: string;
  subtitle?: string;
  emptyHint: string;
  placeholder: string;
  quickStarters?: string[];
  onClose?: () => void;
  className?: string;
  resizeStorageKey?: string;
  defaultWidth?: number;
  desktopBreakpoint?: 'md' | 'lg';
}

const STAGE_UPDATE_LABEL: Record<StageChatStage, string> = {
  assets: '已更新资产',
  script: '已更新场次',
  storyboard: '已更新分镜',
};

/**
 * Reusable darkroom AI copilot panel for Assets, Script, and Storyboard stages.
 * Persists messages per (projectId, stage, episodeId), renders interactive
 * ActionCard decision cards, applies incremental patches, and supports undo.
 */
export function StageCopilotPanel({
  projectId,
  stage,
  episodeId = null,
  focusAssetId = null,
  focusBadge,
  title,
  subtitle,
  emptyHint,
  placeholder,
  quickStarters = [],
  onClose,
  className,
  resizeStorageKey,
  defaultWidth = 372,
  desktopBreakpoint = 'md',
}: StageCopilotPanelProps) {
  const refreshBundle = useStudioStore((state) => state.refreshBundle);
  const pushToast = useStudioStore((state) => state.pushToast);
  const {
    width: copilotWidth,
    isDragging,
    startResize,
    resetWidth,
    stepWidth,
  } = useResizableRightPaneWidth({
    storageKey: resizeStorageKey ?? `dramamesh.copilot_width.${stage}`,
    defaultWidth,
  });

  const normalizedEpisodeId = stage === 'assets' ? null : (episodeId ?? null);
  const scopeKey = `${projectId}:${stage}:${normalizedEpisodeId ?? 'project'}`;

  const [messages, setMessages] = useState<StageChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [undoBusy, setUndoBusy] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [fallbackWarning, setFallbackWarning] = useState('');

  const reqSeqRef = useRef(0);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;

  const loadHistory = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    const expectedScope = `${projectId}:${stage}:${normalizedEpisodeId ?? 'project'}`;
    setLoading(true);
    setError('');
    try {
      const history = await getStageChat(projectId, stage, normalizedEpisodeId);
      if (seq !== reqSeqRef.current || scopeRef.current !== expectedScope) return;
      setMessages(history.messages);
      setCanUndo(history.canUndo);
    } catch (err) {
      if (seq !== reqSeqRef.current || scopeRef.current !== expectedScope) return;
      setError(messageOf(err, '加载 AI 助手对话失败'));
    } finally {
      if (seq === reqSeqRef.current && scopeRef.current === expectedScope) {
        setLoading(false);
      }
    }
  }, [projectId, stage, normalizedEpisodeId]);

  useEffect(() => {
    setMessages([]);
    setCanUndo(false);
    setInput('');
    setError('');
    setFallbackWarning('');
    setSending(false);
    setUndoBusy(false);
    void loadHistory();
  }, [scopeKey, loadHistory]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  const latestAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'assistant') return messages[i].id;
    }
    return null;
  }, [messages]);

  const hasPendingActionCard = useMemo(() => {
    const latest = latestAssistantId
      ? messages.find((item) => item.id === latestAssistantId)
      : null;
    return Boolean(latest?.actionCard && !latest.actionCardSubmission);
  }, [messages, latestAssistantId]);

  const handleSend = async (
    overrideText?: string,
    cardAction?: { messageId: string; submission: ActionCardSubmission },
  ) => {
    if (sending || undoBusy) return;
    const text = (overrideText ?? input).trim();
    if (!text) return;

    const expectedScope = scopeKey;
    const tempUserId = `tmp-user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimisticUser: StageChatMessage = {
      id: tempUserId,
      stage,
      episodeId: normalizedEpisodeId,
      role: 'user',
      content: text,
      engine: null,
      changesSummary: null,
      suggestedQuestions: [],
      createdAt: new Date().toISOString(),
    };

    const prevInput = input;
    setError('');
    setSending(true);
    if (overrideText === undefined) setInput('');
    setMessages((prev) => {
      const next = cardAction
        ? prev.map((item) =>
            item.id === cardAction.messageId
              ? { ...item, actionCardSubmission: cardAction.submission }
              : item,
          )
        : prev;
      return [...next, optimisticUser];
    });

    try {
      const res = await sendStageChatMessage(projectId, {
        stage,
        ...(normalizedEpisodeId ? { episodeId: normalizedEpisodeId } : {}),
        ...(stage === 'assets' && focusAssetId ? { focusAssetId } : {}),
        message: text,
        ...(cardAction
          ? {
              submittedCardMessageId: cardAction.messageId,
              actionCardSubmission: cardAction.submission,
            }
          : {}),
      });
      if (scopeRef.current !== expectedScope) return;
      setMessages((prev) => {
        const withoutTemp = prev.filter((item) => item.id !== tempUserId);
        return [...withoutTemp, res.userMessage, res.assistantMessage];
      });
      setCanUndo(res.canUndo);
      if (res.fallbackReason) {
        setFallbackWarning(res.fallbackReason);
        pushToast({
          tone: 'warning',
          title: 'AI 助手已回退本地引导',
          message: res.fallbackReason,
        });
      } else {
        setFallbackWarning('');
      }
      if (res.updated) {
        await refreshBundle();
        pushToast({
          tone: 'success',
          title: STAGE_UPDATE_LABEL[stage],
          message:
            res.assistantMessage.changesSummary ||
            `已同步修改 ${res.updatedCount} 项`,
        });
      }
    } catch (err) {
      if (scopeRef.current !== expectedScope) return;
      setMessages((prev) =>
        prev
          .filter((item) => item.id !== tempUserId)
          .map((item) =>
            cardAction && item.id === cardAction.messageId
              ? { ...item, actionCardSubmission: null }
              : item,
          ),
      );
      if (overrideText === undefined) setInput(prevInput);
      setError(messageOf(err, '发送失败，请稍后重试'));
    } finally {
      if (scopeRef.current === expectedScope) setSending(false);
    }
  };

  const handleUndo = async () => {
    if (!canUndo || sending || undoBusy) return;
    const expectedScope = scopeKey;
    setUndoBusy(true);
    setError('');
    try {
      const res = await undoStageChat(projectId, {
        stage,
        ...(normalizedEpisodeId ? { episodeId: normalizedEpisodeId } : {}),
      });
      if (scopeRef.current !== expectedScope) return;
      setCanUndo(res.canUndo);
      await refreshBundle();
      pushToast({
        tone: 'info',
        title: '已撤销上一版 AI 修改',
        message: `已恢复 ${res.restoredCount} 项内容`,
      });
    } catch (err) {
      if (scopeRef.current !== expectedScope) return;
      setError(messageOf(err, '撤销失败，请稍后重试'));
    } finally {
      if (scopeRef.current === expectedScope) setUndoBusy(false);
    }
  };

  return (
    <aside
      aria-label={title}
      style={{ '--copilot-width': `${copilotWidth}px` } as CSSProperties}
      className={cn(
        'relative flex h-full min-h-0 w-full shrink-0 flex-col border-l border-white/[0.07] bg-[#141416]',
        desktopBreakpoint === 'lg'
          ? 'lg:w-[var(--copilot-width)]'
          : 'md:w-[var(--copilot-width)]',
        className,
      )}
    >
      <PanelResizeHandle
        width={copilotWidth}
        isDragging={isDragging}
        onResizeStart={startResize}
        onReset={resetWidth}
        onStep={stepWidth}
        className={desktopBreakpoint === 'lg' ? 'hidden lg:flex' : 'hidden md:flex'}
      />
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#D99B38]" />
            <h3 className="truncate text-[12px] font-semibold text-[#EAEAE6]">{title}</h3>
          </div>
          {subtitle ? (
            <p className="mt-0.5 truncate text-[10px] text-[#6E6E76]">{subtitle}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {canUndo ? (
            <button
              type="button"
              onClick={() => void handleUndo()}
              disabled={sending || undoBusy}
              title="撤销最近一次 AI 修改"
              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-white/[0.08] bg-[#1C1C1F] px-2 text-[10px] font-medium text-[#A1A1AA] transition hover:border-[#D99B38]/40 hover:text-[#D99B38] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {undoBusy ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Undo2 className="h-3 w-3" />
              )}
              撤销上一版
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="收起 AI 助手"
              title="收起 AI 助手"
              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-white/[0.07] bg-[#1C1C1F] text-[#8E8E96] transition hover:border-white/[0.15] hover:text-[#EAEAE6]"
            >
              <PanelRightClose className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Focus badge */}
      {focusBadge ? (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-[#D99B38]/25 bg-[rgba(217,155,56,0.08)] px-3.5 py-1.5 text-[11px] font-medium text-[#E8B45E]">
          <Sparkles className="h-3 w-3 shrink-0" />
          <span className="min-w-0 truncate">{focusBadge}</span>
        </div>
      ) : null}

      {/* Fallback warning */}
      {fallbackWarning ? (
        <div
          role="alert"
          className="flex shrink-0 items-start gap-2 border-b border-[#D99B38]/30 bg-[rgba(217,155,56,0.09)] px-3.5 py-2 text-[11px] leading-5 text-amber-100"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D99B38]" />
          <div className="max-h-28 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-all select-text">
            {fallbackWarning}
          </div>
          <button
            type="button"
            onClick={() => setFallbackWarning('')}
            aria-label="关闭降级提示"
            className="shrink-0 rounded p-0.5 text-amber-200/70 transition hover:text-amber-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* Messages */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3.5">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[11px] text-[#6E6E76]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D99B38]" />
            正在加载对话记录…
          </div>
        ) : error && messages.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-rose-400/25 bg-rose-500/[0.08] px-3 py-3 text-center text-[11px] leading-4 text-rose-200">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span className="whitespace-pre-wrap break-all select-text">{error}</span>
            <button
              type="button"
              onClick={() => void loadHistory()}
              className="rounded-md border border-white/[0.1] bg-[#161618] px-2 py-1 text-[10px] text-[#EAEAE6] hover:bg-[#242428]"
            >
              重新加载
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="space-y-3">
            <div className="rounded-lg border border-white/[0.07] bg-[#161618] px-3 py-3 text-[11px] leading-5 text-[#A1A1AA]">
              {emptyHint}
            </div>
            {quickStarters.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[10px] font-medium text-[#6E6E76]">快捷开始</div>
                <div className="flex flex-wrap gap-1.5">
                  {quickStarters.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      disabled={sending}
                      onClick={() => void handleSend(starter)}
                      className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#111113] px-2.5 py-1 text-left text-[11px] leading-4 text-[#A1A1AA] transition hover:border-[#D99B38]/40 hover:text-[#D99B38] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ArrowRight className="h-3 w-3 shrink-0 text-[#D99B38]" />
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          messages.map((message) => {
            const isLatestAssistant =
              message.role === 'assistant' && message.id === latestAssistantId;
            const suggestions = message.suggestedQuestions ?? [];
            const actionCard = message.actionCard ?? null;
            return (
              <div key={message.id} className="space-y-2">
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
                          disabled={sending || undoBusy}
                          onSubmit={(submission, summary) =>
                            void handleSend(summary, {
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
                            {STAGE_UPDATE_LABEL[stage]} · {message.changesSummary}
                          </span>
                        </span>
                      ) : null}
                      {message.engine === 'local' ? (
                        <span className="inline-flex items-center rounded-full border border-white/[0.07] bg-[#1C1C1F] px-2 py-0.5 text-[10px] text-[#6E6E76]">
                          本地引导 · 未配置或未连上模型
                        </span>
                      ) : null}
                      {isLatestAssistant && suggestions.length > 0 && !hasPendingActionCard ? (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {suggestions.map((question, qIdx) => (
                            <button
                              key={`${message.id}-s-${qIdx}`}
                              type="button"
                              disabled={sending}
                              onClick={() => void handleSend(question)}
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

        {sending ? (
          <div className="flex items-center gap-2 text-[11px] text-[#6E6E76]">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/[0.07] bg-[#161618] text-[#D99B38]">
              <Loader2 className="h-3 w-3 animate-spin" />
            </div>
            <span>AI 正在分析并应用增量调整…</span>
          </div>
        ) : null}
        <div ref={scrollEndRef} />
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-white/[0.07] bg-[#111113] p-3">
        {error && messages.length > 0 ? (
          <div className="mb-2 flex items-start gap-2 rounded-lg border border-rose-400/25 bg-rose-500/[0.08] px-3 py-2 text-[11px] leading-4 text-rose-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="whitespace-pre-wrap break-all select-text">{error}</span>
          </div>
        ) : null}
        <textarea
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            if (error) setError('');
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void handleSend();
            }
          }}
          rows={2}
          maxLength={4000}
          disabled={sending || undoBusy}
          placeholder={placeholder}
          aria-label={`${title}输入框`}
          className="min-h-[58px] w-full resize-none rounded-lg border border-white/[0.07] bg-[#161618] px-2.5 py-2 text-[12px] leading-5 text-[#EAEAE6] placeholder:text-[#5E5E66] outline-none transition focus:border-[#D99B38]/45 disabled:opacity-55"
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[10px] leading-4 text-[#6E6E76]">
            Enter 发送 · Shift+Enter 换行 · 支持撤销
          </span>
          <button
            type="button"
            onClick={() => void handleSend()}
            disabled={sending || undoBusy || !input.trim()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] bg-[#D99B38] px-3 text-[11px] font-medium text-[#111113] transition hover:bg-[#E5AA4A] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {sending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {sending ? '处理中' : '发送'}
          </button>
        </div>
      </div>
    </aside>
  );
}
