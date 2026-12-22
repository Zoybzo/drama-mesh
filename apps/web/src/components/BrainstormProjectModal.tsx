import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Check,
  CircleDashed,
  Eraser,
  Lightbulb,
  Loader2,
  MessageSquareText,
  RotateCcw,
  Send,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import type {
  ActionCard,
  ActionCardSubmission,
  AspectRatio,
  BrainstormDraft,
  BrainstormMessage,
  BrainstormProjectInput,
  CreateProjectInput,
  SeedOutlineChatMessageInput,
} from '@drama-mesh/shared';
import {
  ASPECT_RATIOS,
  DEFAULT_VISUAL_STYLE,
  VISUAL_STYLES,
  actionCardSchema,
  actionCardSubmissionSchema,
} from '@drama-mesh/shared';
import { brainstormProject, generateOutline, seedOutlineChat } from '../lib/api-preprod';
import { cn, messageOf } from '../lib/ui';
import { useStudioStore } from '../store/useStudioStore';
import { ActionCardView } from './ActionCard';

interface BrainstormProjectModalProps {
  open: boolean;
  onClose: () => void;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestions?: string[];
  actionCard?: ActionCard | null;
  actionCardSubmission?: ActionCardSubmission | null;
}

interface DraftFormState {
  title: string;
  logline: string;
  genre: string;
  aspectRatio: AspectRatio | '';
  visualStyle: string;
  targetEpisodesInput: string;
  outlineSourceText: string;
}

type SubmitStage = 'idle' | 'creating' | 'outlining';

interface PersistedBrainstormState {
  messages: ChatEntry[];
  draft: DraftFormState;
  engine: 'llm' | 'local' | null;
  autoOutline: boolean;
  autoOutlineTouched: boolean;
}

const DRAFT_STORAGE_KEY = 'dramamesh.brainstorm_draft.v1';
const PERSISTED_MESSAGES_LIMIT = 200;
const PERSISTED_MESSAGE_CONTENT_LIMIT = 12000;

const EMPTY_DRAFT: DraftFormState = {
  title: '',
  logline: '',
  genre: '',
  aspectRatio: '',
  visualStyle: '',
  targetEpisodesInput: '',
  outlineSourceText: '',
};

const GREETING =
  '你好，我是 DramaMesh 的策划助手。有想法直接发给我，我们边聊边整理，右侧提案随时可改。';

const IDEA_STARTERS = [
  '我想做一部港风悬疑短剧，还没想好剧名',
  '竖屏甜宠：被催婚的女主和冷面院长闪婚',
  '古风武侠，女主是被灭门的剑客后人',
  '赛博朋克：AI 觉醒后决定反抗造物主',
];

const GENRE_PRESETS = ['都市异能', '悬疑罪案', '古装权谋', '甜宠逆袭', '科幻末日', '玄幻修仙'];

const SUGGESTED_TITLE = '霓虹回响';

const MAX_REQUEST_MESSAGES = 32;
const MAX_MESSAGE_CONTENT = 4000;

let messageSeq = 0;
function nextMessageId(): string {
  messageSeq += 1;
  return `brainstorm-${Date.now()}-${messageSeq}`;
}

function isAspectRatio(value: string): value is AspectRatio {
  return ASPECT_RATIOS.some((item) => item.value === value);
}

function isVisualStyle(value: string): boolean {
  return VISUAL_STYLES.some((item) => item.value === value);
}

function normalizeEpisodes(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) return undefined;
  return Math.min(120, Math.max(1, Math.round(numeric)));
}

function toDraftPayload(draft: DraftFormState): BrainstormDraft {
  const payload: BrainstormDraft = {};
  const title = draft.title.trim();
  if (title) payload.title = title;
  const logline = draft.logline.trim();
  if (logline) payload.logline = logline;
  const genre = draft.genre.trim();
  if (genre) payload.genre = genre;
  if (isAspectRatio(draft.aspectRatio)) payload.aspectRatio = draft.aspectRatio;
  if (isVisualStyle(draft.visualStyle)) payload.visualStyle = draft.visualStyle;
  const episodes = normalizeEpisodes(draft.targetEpisodesInput);
  if (episodes !== undefined) payload.targetEpisodes = episodes;
  const outlineSourceText = draft.outlineSourceText.trim();
  if (outlineSourceText) payload.outlineSourceText = outlineSourceText;
  return payload;
}

/**
 * Applies the server's merged draft onto the live form while preserving any
 * field the user edited after the request snapshot was taken.
 */
function mergeServerDraft(
  current: DraftFormState,
  sent: DraftFormState,
  incoming: BrainstormDraft,
): DraftFormState {
  const pickText = (currentValue: string, sentValue: string, serverValue: string | undefined): string => {
    if (currentValue !== sentValue) return currentValue;
    return serverValue !== undefined ? serverValue : sentValue;
  };

  let aspectRatio: AspectRatio | '' = current.aspectRatio;
  if (current.aspectRatio === sent.aspectRatio) {
    aspectRatio =
      incoming.aspectRatio && isAspectRatio(incoming.aspectRatio) ? incoming.aspectRatio : '';
  }

  let visualStyle = current.visualStyle;
  if (current.visualStyle === sent.visualStyle) {
    visualStyle =
      incoming.visualStyle && isVisualStyle(incoming.visualStyle) ? incoming.visualStyle : '';
  }

  let targetEpisodesInput = current.targetEpisodesInput;
  if (current.targetEpisodesInput === sent.targetEpisodesInput) {
    targetEpisodesInput =
      typeof incoming.targetEpisodes === 'number' && Number.isFinite(incoming.targetEpisodes)
        ? String(Math.min(120, Math.max(1, Math.round(incoming.targetEpisodes))))
        : '';
  }

  return {
    title: pickText(current.title, sent.title, incoming.title),
    logline: pickText(current.logline, sent.logline, incoming.logline),
    genre: pickText(current.genre, sent.genre, incoming.genre),
    aspectRatio,
    visualStyle,
    targetEpisodesInput,
    outlineSourceText: pickText(
      current.outlineSourceText,
      sent.outlineSourceText,
      incoming.outlineSourceText,
    ),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasMeaningfulDraft(draft: DraftFormState): boolean {
  return (
    draft.title.trim().length > 0 ||
    draft.logline.trim().length > 0 ||
    draft.genre.trim().length > 0 ||
    draft.aspectRatio.length > 0 ||
    draft.visualStyle.length > 0 ||
    draft.targetEpisodesInput.trim().length > 0 ||
    draft.outlineSourceText.trim().length > 0
  );
}

function sanitizeDraft(raw: unknown): DraftFormState {
  if (!isRecord(raw)) return EMPTY_DRAFT;
  const text = (key: keyof DraftFormState, maxLength: number): string => {
    const value = raw[key];
    return typeof value === 'string' ? value.slice(0, maxLength) : '';
  };
  const aspectRatioRaw = raw.aspectRatio;
  const visualStyleRaw = raw.visualStyle;
  return {
    title: text('title', 80),
    logline: text('logline', 500),
    genre: text('genre', 60),
    aspectRatio:
      typeof aspectRatioRaw === 'string' && isAspectRatio(aspectRatioRaw) ? aspectRatioRaw : '',
    visualStyle:
      typeof visualStyleRaw === 'string' && isVisualStyle(visualStyleRaw) ? visualStyleRaw : '',
    targetEpisodesInput: text('targetEpisodesInput', 16),
    outlineSourceText: text('outlineSourceText', 12000),
  };
}

function sanitizeActionCard(raw: unknown): ActionCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = actionCardSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function sanitizeActionCardSubmission(raw: unknown): ActionCardSubmission | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = actionCardSubmissionSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function sanitizeMessages(raw: unknown): ChatEntry[] {
  if (!Array.isArray(raw)) return [];
  const sanitized: ChatEntry[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== 'string' || item.id.length === 0) continue;
    if (item.role !== 'user' && item.role !== 'assistant') continue;
    if (typeof item.content !== 'string') continue;
    const suggestions = Array.isArray(item.suggestions)
      ? item.suggestions
          .filter((suggestion): suggestion is string => typeof suggestion === 'string')
          .map((suggestion) => suggestion.slice(0, 500))
          .slice(0, 4)
      : [];
    const actionCard = sanitizeActionCard(item.actionCard);
    const actionCardSubmission = sanitizeActionCardSubmission(item.actionCardSubmission);
    sanitized.push({
      id: item.id.slice(0, 120),
      role: item.role,
      content: item.content.slice(0, PERSISTED_MESSAGE_CONTENT_LIMIT),
      ...(suggestions.length > 0 ? { suggestions } : {}),
      ...(actionCard ? { actionCard } : {}),
      ...(actionCardSubmission ? { actionCardSubmission } : {}),
    });
  }
  return sanitized.slice(-PERSISTED_MESSAGES_LIMIT);
}

function loadPersistedState(): PersistedBrainstormState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const messages = sanitizeMessages(parsed.messages);
    const draft = sanitizeDraft(parsed.draft);
    const engine =
      parsed.engine === 'llm' || parsed.engine === 'local' ? parsed.engine : null;
    const autoOutline = parsed.autoOutline === true;
    const autoOutlineTouched = parsed.autoOutlineTouched === true;
    const hasContent =
      messages.length > 0 || hasMeaningfulDraft(draft) || engine !== null;
    if (!hasContent) return null;
    return { messages, draft, engine, autoOutline, autoOutlineTouched };
  } catch {
    return null;
  }
}

function FieldStatus({ filled }: { filled: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] leading-none',
        filled
          ? 'border-[#D99B38]/45 bg-[rgba(217,155,56,0.1)] text-studio-accent'
          : 'border-studio-border-soft bg-studio-bg text-studio-text-muted',
      )}
    >
      {filled ? <Check className="h-2.5 w-2.5" /> : <CircleDashed className="h-2.5 w-2.5" />}
      {filled ? '已填' : '待定'}
    </span>
  );
}

function FieldHeader({ label, filled }: { label: string; filled: boolean }) {
  return (
    <div className="mb-1 flex items-center justify-between gap-2">
      <span className="studio-label !mb-0">{label}</span>
      <FieldStatus filled={filled} />
    </div>
  );
}

function BrainstormDialog({ onClose }: { onClose: () => void }) {
  const createProject = useStudioStore((state) => state.createProject);
  const refreshBundle = useStudioStore((state) => state.refreshBundle);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [initialPersisted] = useState<PersistedBrainstormState | null>(() =>
    loadPersistedState(),
  );
  const [messages, setMessages] = useState<ChatEntry[]>(() => initialPersisted?.messages ?? []);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [inputError, setInputError] = useState('');
  const [fallbackWarning, setFallbackWarning] = useState('');
  const [engine, setEngine] = useState<'llm' | 'local' | null>(
    () => initialPersisted?.engine ?? null,
  );
  const [draft, setDraft] = useState<DraftFormState>(
    () => initialPersisted?.draft ?? EMPTY_DRAFT,
  );
  const [autoOutline, setAutoOutline] = useState(() => initialPersisted?.autoOutline ?? false);
  const [autoOutlineTouched, setAutoOutlineTouched] = useState(
    () => initialPersisted?.autoOutlineTouched ?? false,
  );
  const [restored, setRestored] = useState(() => initialPersisted !== null);
  const [submitStage, setSubmitStage] = useState<SubmitStage>('idle');
  const [createError, setCreateError] = useState('');

  const chatScrollRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const skipPersistRef = useRef(false);

  const submitting = submitStage !== 'idle';
  const hasOutline = draft.outlineSourceText.trim().length > 0;
  const shouldGenerateOutline = autoOutline && hasOutline;
  const selectedStyle = useMemo(
    () => VISUAL_STYLES.find((style) => style.value === draft.visualStyle),
    [draft.visualStyle],
  );
  const filledFieldCount = useMemo(() => {
    let count = 0;
    if (draft.title.trim()) count += 1;
    if (draft.logline.trim()) count += 1;
    if (draft.genre.trim()) count += 1;
    if (isAspectRatio(draft.aspectRatio)) count += 1;
    if (isVisualStyle(draft.visualStyle)) count += 1;
    if (normalizeEpisodes(draft.targetEpisodesInput) !== undefined) count += 1;
    if (draft.outlineSourceText.trim()) count += 1;
    return count;
  }, [draft]);
  const defaultStyle = useMemo(
    () => VISUAL_STYLES.find((style) => style.value === DEFAULT_VISUAL_STYLE) ?? VISUAL_STYLES[0],
    [],
  );

  useEffect(() => {
    if (autoOutlineTouched) return;
    setAutoOutline(draft.outlineSourceText.trim().length > 0);
  }, [autoOutlineTouched, draft.outlineSourceText]);

  useEffect(() => {
    if (skipPersistRef.current || typeof window === 'undefined') return;
    try {
      const hasContent =
        messages.length > 0 || hasMeaningfulDraft(draft) || engine !== null;
      if (hasContent) {
        const payload: PersistedBrainstormState = {
          messages,
          draft,
          engine,
          autoOutline,
          autoOutlineTouched,
        };
        window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
      } else {
        window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      }
    } catch {
      /* localStorage unavailable (private mode / quota) — keep state in memory */
    }
  }, [messages, draft, engine, autoOutline, autoOutlineTouched]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, submitting]);

  const resetChat = () => {
    if (sending) return;
    setMessages([]);
    setInput('');
    setInputError('');
    setEngine(null);
    setFallbackWarning('');
    inputRef.current?.focus();
  };

  const restartDraft = () => {
    if (sending || submitting) return;
    skipPersistRef.current = false;
    setMessages([]);
    setInput('');
    setInputError('');
    setEngine(null);
    setDraft(EMPTY_DRAFT);
    setAutoOutline(false);
    setAutoOutlineTouched(false);
    setCreateError('');
    setFallbackWarning('');
    setRestored(false);
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    inputRef.current?.focus();
  };

  const sendMessage = async (
    preset?: string,
    cardSubmission?: { messageId: string; submission: ActionCardSubmission },
  ) => {
    if (sending) return;
    const content = (preset ?? input).trim();
    if (!content) return;

    const previousSubmission = cardSubmission
      ? (messages.find((message) => message.id === cardSubmission.messageId)
          ?.actionCardSubmission ?? null)
      : null;

    const userMessage: ChatEntry = { id: nextMessageId(), role: 'user', content };
    const history: BrainstormMessage[] = messages
      .filter((message) => message.content.trim().length > 0)
      .slice(-(MAX_REQUEST_MESSAGES - 1))
      .map((message) => ({
        role: message.role,
        content: message.content.trim().slice(0, MAX_MESSAGE_CONTENT),
      }));
    const outgoing: BrainstormMessage[] = [
      ...history,
      { role: 'user', content: content.slice(0, MAX_MESSAGE_CONTENT) },
    ];
    const snapshot = draft;

    setMessages((prev) => {
      const marked = cardSubmission
        ? prev.map((message) =>
            message.id === cardSubmission.messageId
              ? { ...message, actionCardSubmission: cardSubmission.submission }
              : message,
          )
        : prev;
      return [...marked, userMessage];
    });
    setInput('');
    setInputError('');
    setSending(true);

    try {
      const payload: BrainstormProjectInput = {
        messages: outgoing,
        draft: toDraftPayload(snapshot),
      };
      const response = await brainstormProject(payload);
      const reply = response.reply.trim() || '我先记下了，继续说说你的想法？';
      const suggestions = (response.suggestedQuestions ?? [])
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 4);
      const actionCard = response.actionCard ?? null;
      setMessages((prev) => [
        ...prev,
        {
          id: nextMessageId(),
          role: 'assistant',
          content: reply,
          suggestions,
          ...(actionCard ? { actionCard } : {}),
        },
      ]);
      setEngine(response.engine);
      setFallbackWarning(response.fallbackReason?.trim() ?? '');
      setDraft((prev) => mergeServerDraft(prev, snapshot, response.draft));
    } catch (error) {
      setMessages((prev) => {
        const withoutOptimisticUser = prev.filter((message) => message.id !== userMessage.id);
        if (!cardSubmission) return withoutOptimisticUser;
        return withoutOptimisticUser.map((message) =>
          message.id === cardSubmission.messageId
            ? { ...message, actionCardSubmission: previousSubmission }
            : message,
        );
      });
      setInputError(messageOf(error, '发送失败，请检查网络或稍后重试'));
      setInput((prev) => prev || content);
    } finally {
      setSending(false);
    }
  };

  const handleCreate = async () => {
    if (submitting) return;
    const trimmedTitle = draft.title.trim();
    if (!trimmedTitle) {
      setCreateError(
        `请先敲定剧名：在右侧「剧名」填写，或直接告诉 AI「就叫《${SUGGESTED_TITLE}》」。`,
      );
      titleInputRef.current?.focus();
      return;
    }
    setCreateError('');

    const sourceText = draft.outlineSourceText.trim();
    const generate = autoOutline && sourceText.length > 0;
    const targetEpisodes = normalizeEpisodes(draft.targetEpisodesInput) ?? 10;
    const visualStyle = isVisualStyle(draft.visualStyle)
      ? draft.visualStyle
      : DEFAULT_VISUAL_STYLE;
    const aspectRatio: AspectRatio = isAspectRatio(draft.aspectRatio) ? draft.aspectRatio : '9:16';
    const genre = draft.genre.trim() || '短剧';

    const projectInput: CreateProjectInput = {
      title: trimmedTitle,
      logline: draft.logline.trim(),
      genre,
      aspectRatio,
      visualStyle,
    };

    try {
      window.sessionStorage.setItem('dramamesh.entry_stage', 'outline');
    } catch {
      /* sessionStorage unavailable — the shell falls back to the default stage */
    }

    setSubmitStage('creating');
    const project = await createProject(projectInput);
    if (!project) {
      setSubmitStage('idle');
      return;
    }

    // Best-effort hand-off: persist the brainstorm conversation to SQLite so
    // 「1 故事大纲」 can keep chatting from it. Never blocks or rolls back creation.
    try {
      const messagesToSeed: SeedOutlineChatMessageInput[] = messages
        .map((entry) => {
          const actionCard = sanitizeActionCard(entry.actionCard);
          const actionCardSubmission = sanitizeActionCardSubmission(entry.actionCardSubmission);
          return {
            role: entry.role,
            content: entry.content.trim().slice(0, 4000),
            ...(actionCard ? { actionCard } : {}),
            ...(actionCardSubmission ? { actionCardSubmission } : {}),
          };
        })
        .filter((entry) => entry.content.length > 0)
        .slice(-40);
      if (messagesToSeed.length > 0) {
        const seeded = await seedOutlineChat(project.id, { messages: messagesToSeed });
        if (seeded.seeded && typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('drama:outline-chat-updated', { detail: { projectId: project.id } }),
          );
        }
      }
    } catch {
      /* ignore seed failure — project is already created */
    }

    skipPersistRef.current = true;
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      /* ignore */
    }

    if (generate) {
      setSubmitStage('outlining');
      let outlineError: unknown = null;
      try {
        await generateOutline(project.id, {
          sourceText,
          targetEpisodes,
          genre,
          visualStyle,
        });
      } catch (error) {
        outlineError = error;
      }
      try {
        await refreshBundle();
      } catch {
        /* keep going; the shell will resync the bundle on its next poll */
      }
      if (outlineError) {
        pushToast({
          tone: 'warning',
          title: '项目已创建，但初版大纲生成失败',
          message: `《${project.title}》已创建并停在「1 故事大纲」，可稍后重新生成大纲：${messageOf(outlineError, '未知错误')}`,
        });
      } else {
        pushToast({
          tone: 'success',
          title: '初版大纲已生成',
          message: `《${project.title}》已创建，正在「1 故事大纲」继续完善。`,
        });
      }
    }

    setSubmitStage('idle');
    onClose();
  };

  const applySuggestedTitle = () => {
    setDraft((prev) => ({ ...prev, title: SUGGESTED_TITLE }));
    setCreateError('');
  };

  const submitLabel =
    submitStage === 'creating'
      ? '创建项目中…'
      : submitStage === 'outlining'
        ? '生成大纲中…'
        : shouldGenerateOutline
          ? '创建并生成大纲'
          : '确认创建项目';

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="modal-card max-w-6xl overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="边聊边构思"
      >
        <div className="flex h-[min(88vh,860px)] min-h-0 flex-col lg:flex-row">
          {/* Left: multi-turn conversation */}
          <section className="flex min-h-0 flex-1 flex-col lg:flex-[1.15]">
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-studio-border-soft px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-studio-border bg-studio-raised text-studio-accent">
                  <MessageSquareText className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-sm font-semibold text-studio-text">边聊边构思</h2>
                    {engine && (
                      <span
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none',
                          engine === 'llm'
                            ? 'border-[#D99B38]/45 bg-[rgba(217,155,56,0.1)] text-studio-accent'
                            : 'border-studio-border bg-studio-raised text-studio-text-secondary',
                        )}
                      >
                        {engine === 'llm' ? (
                          <Sparkles className="h-2.5 w-2.5" />
                        ) : (
                          <Bot className="h-2.5 w-2.5" />
                        )}
                        {engine === 'llm' ? '真实模型' : '本地引导'}
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-studio-text-secondary">
                    边聊边定提案，右侧可随时手改
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={restartDraft}
                  disabled={sending || submitting}
                  className="btn btn-ghost btn-sm"
                  title="清空对话、右侧提案与本地草稿，重新开始"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">重新开始</span>
                </button>
                <button
                  type="button"
                  onClick={resetChat}
                  disabled={sending || (messages.length === 0 && !input)}
                  className="btn btn-ghost btn-sm"
                  title="清空对话（保留右侧提案）"
                >
                  <Eraser className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">清空重聊</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  disabled={submitting}
                  className="btn btn-ghost !p-1.5"
                  aria-label="关闭边聊边构思"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            {restored && (
              <div className="flex shrink-0 items-center gap-1.5 border-b border-studio-border-soft bg-[rgba(217,155,56,0.06)] px-4 py-1.5 text-[11px] text-studio-text-secondary">
                <RotateCcw className="h-3 w-3 shrink-0 text-studio-accent" />
                <span>已恢复上次构思</span>
                <span className="text-studio-text-muted">· 对话与右侧提案已自动保存</span>
              </div>
            )}

            {fallbackWarning && (
              <div
                role="alert"
                className="flex shrink-0 items-start gap-2 border-b border-[#D99B38]/35 bg-[rgba(217,155,56,0.1)] px-4 py-2 text-[11px] leading-5 text-amber-100"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-studio-accent" />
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

            <div ref={chatScrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
              {/* Greeting + inspiration starters */}
              <div className="flex items-start gap-2.5">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-studio-border bg-studio-bg text-studio-accent">
                  <Sparkles className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="rounded-[8px] rounded-tl-[2px] border border-studio-border bg-studio-raised px-3 py-2.5 text-[12px] leading-5 text-studio-text-secondary">
                    {GREETING}
                  </div>
                  {messages.length === 0 && (
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {IDEA_STARTERS.map((idea) => (
                        <button
                          key={idea}
                          type="button"
                          disabled={sending}
                          onClick={() => void sendMessage(idea)}
                          className="flex items-start gap-1.5 rounded-[6px] border border-studio-border-soft bg-studio-bg px-2.5 py-2 text-left text-[11px] leading-4 text-studio-text-secondary transition-colors hover:border-studio-border-strong hover:text-studio-text disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Lightbulb className="mt-0.5 h-3 w-3 shrink-0 text-studio-accent" />
                          <span>{idea}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {messages.map((message) =>
                message.role === 'user' ? (
                  <div key={message.id} className="flex justify-end">
                    <div className="max-w-[86%] whitespace-pre-wrap break-words rounded-[8px] rounded-tr-[2px] border border-studio-accent/30 bg-[rgba(217,155,56,0.1)] px-3 py-2 text-[12px] leading-5 text-studio-text">
                      {message.content}
                    </div>
                  </div>
                ) : (
                  <div key={message.id} className="flex items-start gap-2.5">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-studio-border bg-studio-bg text-studio-accent">
                      <Sparkles className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="whitespace-pre-wrap break-words rounded-[8px] rounded-tl-[2px] border border-studio-border bg-studio-raised px-3 py-2.5 text-[12px] leading-5 text-studio-text">
                        {message.content}
                      </div>
                      {message.actionCard && (
                        <ActionCardView
                          card={message.actionCard}
                          submission={message.actionCardSubmission}
                          disabled={sending || submitting}
                          onSubmit={(submission, summary) =>
                            void sendMessage(summary, { messageId: message.id, submission })
                          }
                        />
                      )}
                      {(!message.actionCard || message.actionCardSubmission) &&
                        message.suggestions &&
                        message.suggestions.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {message.suggestions.map((question) => (
                              <button
                                key={question}
                                type="button"
                                disabled={sending}
                                onClick={() => void sendMessage(question)}
                                className="inline-flex items-center gap-1 rounded-full border border-studio-border bg-studio-bg px-2.5 py-1 text-left text-[11px] text-studio-text-secondary transition-colors hover:border-[#D99B38] hover:text-studio-text disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <ArrowRight className="h-3 w-3 shrink-0 text-studio-accent" />
                                {question}
                              </button>
                            ))}
                          </div>
                        )}
                    </div>
                  </div>
                ),
              )}

              {sending && (
                <div className="flex items-center gap-2.5 text-[11px] text-studio-text-muted">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-studio-border bg-studio-bg text-studio-accent">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  </div>
                  <span>正在边聊边整理提案…</span>
                </div>
              )}
            </div>

            <div className="shrink-0 border-t border-studio-border-soft bg-studio-panel/60 px-4 py-3">
              {inputError && (
                <div
                  role="alert"
                  className="mb-2 flex items-center gap-1.5 rounded-[6px] border border-studio-danger/40 bg-studio-danger/10 px-2.5 py-1.5 text-[11px] text-studio-danger"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{inputError}</span>
                </div>
              )}
              <div className="flex items-end gap-2">
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      void sendMessage();
                    }
                  }}
                  rows={2}
                  maxLength={2000}
                  disabled={sending}
                  placeholder="说说你的想法… 例如「港风悬疑，女主是失忆侦探」"
                  className="studio-input min-h-[60px] flex-1 resize-none text-[12px]"
                  aria-label="聊天输入框"
                />
                <button
                  type="button"
                  onClick={() => void sendMessage()}
                  disabled={sending || !input.trim()}
                  className="btn btn-primary btn-sm h-[60px] shrink-0 px-3"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  <span>{sending ? '思考中' : '发送'}</span>
                </button>
              </div>
              <p className="mt-1.5 text-[10px] leading-4 text-studio-text-muted">
                对话不会直接建项，只有点击右侧「确认创建项目」才会落地。Enter 发送，Shift+Enter 换行。
              </p>
            </div>
          </section>

          {/* Right: live editable proposal */}
          <section className="flex max-h-[47%] min-h-0 flex-col border-t border-studio-border-soft bg-studio-raised/40 lg:max-h-none lg:flex-[0.85] lg:border-l lg:border-t-0">
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-studio-border-soft px-4 py-3">
              <div className="flex items-center gap-2">
                <Wand2 className="h-3.5 w-3.5 text-studio-accent" />
                <h2 className="text-[13px] font-semibold text-studio-text">实时提案卡</h2>
                <span
                  title="已敲定的提案字段数量"
                  className={cn(
                    'inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none',
                    filledFieldCount === 7
                      ? 'border-[#D99B38]/45 bg-[rgba(217,155,56,0.1)] text-studio-accent'
                      : 'border-studio-border-soft bg-studio-bg text-studio-text-muted',
                  )}
                >
                  已定 {filledFieldCount}/7
                </span>
              </div>
              <span className="text-[10px] text-studio-text-muted">可随时手改</span>
            </header>

            <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 py-4">
              <div>
                <FieldHeader label="剧名" filled={draft.title.trim().length > 0} />
                <input
                  ref={titleInputRef}
                  type="text"
                  value={draft.title}
                  maxLength={80}
                  onChange={(event) => {
                    setDraft((prev) => ({ ...prev, title: event.target.value }));
                    if (createError) setCreateError('');
                  }}
                  placeholder="待定：还没想好？聊聊或直接写一个"
                  className="studio-input"
                  aria-label="剧名"
                />
              </div>

              <div>
                <FieldHeader label="一句话梗概" filled={draft.logline.trim().length > 0} />
                <textarea
                  value={draft.logline}
                  rows={2}
                  maxLength={500}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, logline: event.target.value }))
                  }
                  placeholder="待定：主角是谁、想要什么、遇到什么阻碍？"
                  className="studio-input"
                  aria-label="一句话梗概"
                />
              </div>

              <div>
                <FieldHeader label="题材标签" filled={draft.genre.trim().length > 0} />
                <input
                  type="text"
                  value={draft.genre}
                  maxLength={60}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, genre: event.target.value }))
                  }
                  placeholder="待定：如 港风悬疑 / 甜宠逆袭"
                  className="studio-input"
                  aria-label="题材标签"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {GENRE_PRESETS.map((genre) => {
                    const selected = draft.genre.trim() === genre;
                    return (
                      <button
                        key={genre}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setDraft((prev) => ({ ...prev, genre }))}
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-[10px] transition-colors',
                          selected
                            ? 'border-[#D99B38] bg-[rgba(217,155,56,0.1)] text-studio-text'
                            : 'border-studio-border bg-studio-bg text-studio-text-secondary hover:border-studio-border-strong hover:text-studio-text',
                        )}
                      >
                        {genre}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <FieldHeader label="成片画幅" filled={isAspectRatio(draft.aspectRatio)} />
                <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="成片画幅">
                  {ASPECT_RATIOS.map((item) => {
                    const selected = draft.aspectRatio === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            aspectRatio: prev.aspectRatio === item.value ? '' : item.value,
                          }))
                        }
                        className={cn(
                          'rounded-[6px] border px-2 py-2 text-center transition-colors',
                          selected
                            ? 'border-[#D99B38] bg-[rgba(217,155,56,0.08)] text-studio-text'
                            : 'border-studio-border bg-studio-bg text-studio-text-secondary hover:border-studio-border-strong hover:text-studio-text',
                        )}
                      >
                        <span className="block text-[12px] font-semibold">{item.value}</span>
                        <span className="mt-0.5 block truncate text-[10px] text-studio-text-muted">
                          {item.label.replace(/\s*\d+:\d+$/, '')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <FieldHeader label="视觉风格" filled={isVisualStyle(draft.visualStyle)} />
                <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="视觉风格">
                  {VISUAL_STYLES.map((style) => {
                    const selected = draft.visualStyle === style.value;
                    return (
                      <button
                        key={style.value}
                        type="button"
                        aria-pressed={selected}
                        title={style.description}
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            visualStyle: prev.visualStyle === style.value ? '' : style.value,
                          }))
                        }
                        className={cn(
                          'rounded-[6px] border px-2 py-1.5 text-left transition-colors',
                          selected
                            ? 'border-[#D99B38] bg-[rgba(217,155,56,0.08)] text-studio-text'
                            : 'border-studio-border bg-studio-bg text-studio-text-secondary hover:border-studio-border-strong hover:text-studio-text',
                        )}
                      >
                        <span className="flex items-center gap-1 text-[11px] font-semibold">
                          {selected && <Check className="h-3 w-3 shrink-0 text-studio-accent" />}
                          <span className="truncate">{style.label}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-[10px] text-studio-text-muted">
                          {style.labelEn}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[10px] leading-4 text-studio-text-muted">
                  {selectedStyle
                    ? selectedStyle.description
                    : `待定：未选择时建项默认使用「${defaultStyle?.label ?? '赛博霓虹黑色电影'}」。`}
                </p>
              </div>

              <div>
                <FieldHeader
                  label="目标集数"
                  filled={normalizeEpisodes(draft.targetEpisodesInput) !== undefined}
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={120}
                    step={1}
                    inputMode="numeric"
                    value={draft.targetEpisodesInput}
                    onChange={(event) =>
                      setDraft((prev) => ({
                        ...prev,
                        targetEpisodesInput: event.target.value,
                      }))
                    }
                    onBlur={() =>
                      setDraft((prev) => {
                        const raw = prev.targetEpisodesInput.trim();
                        if (!raw) return prev;
                        const parsed = normalizeEpisodes(raw);
                        const next = parsed !== undefined ? String(parsed) : '';
                        return next === prev.targetEpisodesInput
                          ? prev
                          : { ...prev, targetEpisodesInput: next };
                      })
                    }
                    placeholder="待定（1–120）"
                    className="studio-input w-32"
                    aria-label="目标集数"
                  />
                  <span className="text-[11px] text-studio-text-muted">
                    集，范围 1–120；勾选生成大纲时生效
                  </span>
                </div>
              </div>

              <div>
                <FieldHeader label="大纲素材草稿" filled={hasOutline} />
                <textarea
                  value={draft.outlineSourceText}
                  rows={4}
                  maxLength={12000}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, outlineSourceText: event.target.value }))
                  }
                  placeholder="待定：聊出的核心设定会沉淀在这里，也可以直接补充人物、冲突、世界观…"
                  className="studio-input min-h-[96px]"
                  aria-label="大纲素材草稿"
                />
                <p className="mt-1 text-[10px] text-studio-text-muted">
                  已沉淀 {draft.outlineSourceText.trim().length} 字 · 建项后可用它生成初版大纲
                </p>
              </div>
            </div>

            <footer className="shrink-0 space-y-2.5 border-t border-studio-border-soft bg-studio-panel/70 px-4 py-3">
              <label
                className={cn(
                  'flex items-start gap-2 rounded-[6px] border px-2.5 py-2 transition-colors',
                  hasOutline
                    ? 'cursor-pointer border-studio-border-soft bg-studio-bg'
                    : 'cursor-not-allowed border-studio-border-soft/60 bg-studio-bg/60',
                )}
              >
                <input
                  type="checkbox"
                  checked={shouldGenerateOutline}
                  disabled={!hasOutline || submitting}
                  onChange={(event) => {
                    setAutoOutlineTouched(true);
                    setAutoOutline(event.target.checked);
                  }}
                  className="mt-0.5 h-3.5 w-3.5 accent-[#D99B38]"
                />
                <span className="min-w-0">
                  <span
                    className={cn(
                      'block text-[11px] font-medium',
                      hasOutline ? 'text-studio-text' : 'text-studio-text-muted',
                    )}
                  >
                    同时用聊出的设定生成初版大纲
                  </span>
                  <span className="mt-0.5 block text-[10px] leading-4 text-studio-text-muted">
                    {hasOutline
                      ? '建项后自动调用大纲模型；即使失败也不会影响项目创建。'
                      : '先在对话里聊出设定，或在右侧填写「大纲素材草稿」，即可勾选。'}
                  </span>
                </span>
              </label>

              {createError && (
                <div
                  role="alert"
                  className="flex items-start justify-between gap-2 rounded-[6px] border border-studio-danger/40 bg-studio-danger/10 px-2.5 py-1.5 text-[11px] text-studio-danger"
                >
                  <span className="flex items-start gap-1.5">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {createError}
                  </span>
                  {!draft.title.trim() && (
                    <button
                      type="button"
                      onClick={applySuggestedTitle}
                      className="shrink-0 font-medium underline underline-offset-2 hover:text-studio-text"
                    >
                      用《{SUGGESTED_TITLE}》
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleCreate()}
                disabled={submitting}
                className="btn btn-primary w-full justify-center"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Wand2 className="h-4 w-4" />
                )}
                {submitLabel}
              </button>
              <p className="text-center text-[10px] text-studio-text-muted">
                建项后将直接进入「1 故事大纲」
              </p>
            </footer>
          </section>
        </div>
      </div>
    </div>
  );
}

export function BrainstormProjectModal({ open, onClose }: BrainstormProjectModalProps) {
  if (!open) return null;
  return <BrainstormDialog onClose={onClose} />;
}
