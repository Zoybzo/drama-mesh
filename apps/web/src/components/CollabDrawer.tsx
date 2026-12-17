import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  AtSign,
  Clapperboard,
  MessageSquare,
  Send,
  WifiOff,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import {
  cn,
  formatClock,
  formatMemberTag,
  formatRelativeTime,
  initialsOf,
} from '../lib/ui';

type DrawerTab = 'chat' | 'activity';

export default function CollabDrawer() {
  const chatDrawerOpen = useStudioStore((state) => state.chatDrawerOpen);
  const setChatDrawerOpen = useStudioStore((state) => state.setChatDrawerOpen);
  const bundle = useStudioStore((state) => state.bundle);
  const identity = useStudioStore((state) => state.identity);
  const wsStatus = useStudioStore((state) => state.wsStatus);
  const selectedShotId = useStudioStore((state) => state.selectedShotId);
  const sendChatMessage = useStudioStore((state) => state.sendChatMessage);
  const jumpToShot = useStudioStore((state) => state.jumpToShot);
  const setActiveTab = useStudioStore((state) => state.setActiveTab);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);

  const [tab, setTab] = useState<DrawerTab>('chat');
  const [draft, setDraft] = useState('');
  const [attachShot, setAttachShot] = useState(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const messages = bundle?.chatMessages ?? [];
  const activities = bundle?.activities ?? [];
  const connected = wsStatus === 'connected';

  const selectedShot = useMemo(() => {
    if (!selectedShotId || !bundle) return null;
    return bundle.shots.find((shot) => shot.id === selectedShotId) ?? null;
  }, [selectedShotId, bundle]);

  const shotsInEpisode = useMemo(() => {
    if (!bundle) return [];
    return bundle.shots
      .filter((shot) => shot.episodeId === activeEpisodeId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [bundle, activeEpisodeId]);

  const shotNumberOf = (shotId: string): string => {
    const index = shotsInEpisode.findIndex((shot) => shot.id === shotId);
    if (index >= 0) return `#${String(index + 1).padStart(2, '0')}`;
    const any = bundle?.shots.find((shot) => shot.id === shotId);
    return any ? `#${String(any.orderIndex + 1).padStart(2, '0')}` : '#--';
  };

  useEffect(() => {
    if (!chatDrawerOpen || tab !== 'chat') return;
    const node = scrollRef.current;
    if (node) {
      node.scrollTop = node.scrollHeight;
    }
  }, [chatDrawerOpen, tab, messages.length]);

  useEffect(() => {
    if (!chatDrawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setChatDrawerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [chatDrawerOpen, setChatDrawerOpen]);

  useEffect(() => {
    if (!selectedShot) setAttachShot(false);
    else setAttachShot(true);
  }, [selectedShot]);

  if (!chatDrawerOpen) return null;

  const handleSend = (event?: FormEvent) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    const ok = sendChatMessage(text, attachShot && selectedShot ? selectedShot.id : null);
    if (ok) setDraft('');
  };

  return (
    <aside
      className="drawer-panel fixed top-[58px] right-0 bottom-0 z-40 flex w-[min(400px,calc(100vw-0.25rem))] flex-col"
      aria-label="剧组协作抽屉"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-studio-border/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-400/35 bg-amber-400/10 text-amber-300">
            <MessageSquare className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">剧组协作室</h3>
            <p className="text-[10px] text-slate-500">
              {connected ? (
                <span className="text-emerald-300">● 实时同步中</span>
              ) : (
                <span className="text-amber-300">○ 等待实时连接</span>
              )}
              <span className="mx-1 text-slate-600">·</span>
              {identity.name}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setChatDrawerOpen(false)}
          className="rounded-lg border border-studio-border bg-studio-panel/70 p-1.5 text-slate-400 transition hover:text-white"
          aria-label="关闭协作抽屉"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex shrink-0 gap-1 border-b border-studio-border/70 bg-black/20 p-1.5">
        <button
          type="button"
          onClick={() => setTab('chat')}
          className={cn(
            'flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition',
            tab === 'chat'
              ? 'bg-amber-400/15 text-amber-200 shadow-[inset_0_0_0_1px_rgba(245,158,11,0.3)]'
              : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
          )}
        >
          <MessageSquare className="h-3.5 w-3.5" />
          剧组实时聊天
          {messages.length > 0 ? (
            <span className="timecode rounded bg-black/30 px-1 text-[10px] text-slate-400">
              {messages.length}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          onClick={() => setTab('activity')}
          className={cn(
            'flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition',
            tab === 'activity'
              ? 'bg-amber-400/15 text-amber-200 shadow-[inset_0_0_0_1px_rgba(245,158,11,0.3)]'
              : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
          )}
        >
          <Activity className="h-3.5 w-3.5" />
          协作变更动态
          {activities.length > 0 ? (
            <span className="timecode rounded bg-black/30 px-1 text-[10px] text-slate-400">
              {activities.length}
            </span>
          ) : null}
        </button>
      </div>

      {/* Chat */}
      {tab === 'chat' ? (
        <>
          <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
            {!bundle ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-slate-500">
                <MessageSquare className="h-8 w-8 opacity-40" />
                <p className="text-xs">进入短剧项目后即可与在线剧组实时聊天。</p>
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-slate-500">
                <MessageSquare className="h-9 w-9 opacity-30" />
                <p className="text-xs font-medium text-slate-400">还没有聊天消息</p>
                <p className="max-w-[220px] text-[11px] leading-5">
                  发一条消息打个招呼，或 @ 当前镜头与伙伴对齐审片意见。
                </p>
              </div>
            ) : (
              messages.map((message) => {
                const isSelf = message.clientId
                  ? message.clientId === identity.clientId
                  : message.actorName === identity.name &&
                    message.actorColor === identity.color;
                const refShot = message.shotRefId
                  ? bundle.shots.find((shot) => shot.id === message.shotRefId)
                  : undefined;
                return (
                  <div
                    key={message.id}
                    className={cn('flex items-start gap-2.5', isSelf && 'flex-row-reverse')}
                  >
                    <div
                      className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-[10px] font-bold"
                      style={{
                        backgroundColor: `${message.actorColor}22`,
                        borderColor: message.actorColor,
                        color: message.actorColor,
                      }}
                    >
                      {initialsOf(message.actorName)}
                    </div>
                    <div className={cn('min-w-0 max-w-[82%]', isSelf && 'items-end text-right')}>
                      <div
                        className={cn(
                          'flex items-center gap-1.5 text-[10px] text-slate-500',
                          isSelf && 'flex-row-reverse',
                        )}
                      >
                        <span style={{ color: message.actorColor }} className="font-semibold">
                          {formatMemberTag(message.actorRole, message.actorName)}
                        </span>
                        <span className="timecode">{formatClock(message.createdAt)}</span>
                      </div>
                      <div
                        className={cn(
                          'mt-1 inline-block rounded-xl border px-3 py-2 text-left text-xs leading-5 break-words whitespace-pre-wrap',
                          isSelf
                            ? 'border-amber-400/30 bg-amber-400/10 text-amber-50'
                            : 'border-studio-border bg-studio-raised/70 text-slate-200',
                        )}
                      >
                        {message.content}
                        {message.shotRefId ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (refShot) {
                                jumpToShot(refShot.id);
                              }
                            }}
                            disabled={!refShot}
                            className={cn(
                              'mt-1.5 flex w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-left text-[10px] font-semibold transition',
                              refShot
                                ? 'border-cyan-400/30 bg-cyan-400/10 text-cyan-200 hover:border-cyan-400/60 hover:bg-cyan-400/15'
                                : 'cursor-not-allowed border-studio-border bg-black/20 text-slate-500',
                            )}
                            title={refShot ? '点击跳转到该镜头详情' : '引用的镜头已删除'}
                          >
                            <Clapperboard className="h-3 w-3 shrink-0" />
                            <span className="timecode shrink-0">
                              @镜头 {shotNumberOf(message.shotRefId)}
                            </span>
                            <span className="truncate">
                              {refShot ? refShot.title : '镜头已删除'}
                            </span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Composer */}
          <form
            onSubmit={handleSend}
            className="shrink-0 space-y-2 border-t border-studio-border/80 bg-black/25 p-3"
          >
            {selectedShot ? (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setAttachShot((value) => !value)}
                  className={cn(
                    'flex min-w-0 items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-semibold transition',
                    attachShot
                      ? 'border-cyan-400/45 bg-cyan-400/10 text-cyan-200'
                      : 'border-studio-border bg-studio-panel text-slate-400 hover:text-slate-200',
                  )}
                >
                  <AtSign className="h-3 w-3 shrink-0" />
                  <span className="timecode shrink-0">镜头 {shotNumberOf(selectedShot.id)}</span>
                  <span className="max-w-[170px] truncate">{selectedShot.title}</span>
                  <span
                    className={cn(
                      'ml-0.5 rounded px-1 text-[9px]',
                      attachShot ? 'bg-cyan-400/20 text-cyan-100' : 'bg-black/30 text-slate-500',
                    )}
                  >
                    {attachShot ? '已附带' : '不附带'}
                  </span>
                </button>
              </div>
            ) : (
              <p className="text-[10px] text-slate-600">
                打开某个镜头详情后，可附带 @镜头 引用并一键跳转审片。
              </p>
            )}

            <div className="flex items-end gap-2">
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    handleSend();
                  }
                }}
                rows={2}
                placeholder={connected ? '发送给在线剧组成员…（Enter 发送，Shift+Enter 换行）' : '实时协作未连接，消息暂不可发送'}
                disabled={!bundle}
                className="studio-input max-h-28 min-h-[44px] flex-1 resize-none !py-2 text-xs"
              />
              <button
                type="submit"
                disabled={!draft.trim() || !bundle || !connected}
                className="btn btn-primary !h-[44px] !w-[44px] shrink-0 !p-0"
                title={connected ? '发送消息' : '等待实时连接'}
              >
                {connected ? (
                  <Send className="h-4 w-4" />
                ) : (
                  <WifiOff className="h-4 w-4" />
                )}
              </button>
            </div>
          </form>
        </>
      ) : (
        /* Activity feed */
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {!bundle ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-slate-500">
              <Activity className="h-8 w-8 opacity-40" />
              <p className="text-xs">进入项目后可查看剧组成员的全部协作变更。</p>
            </div>
          ) : activities.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-slate-500">
              <Activity className="h-9 w-9 opacity-30" />
              <p className="text-xs font-medium text-slate-400">暂无协作动态</p>
              <p className="max-w-[230px] text-[11px] leading-5">
                编辑剧本、更新资产、认领镜头、审片批注与生成画面都会实时记录在这里。
              </p>
            </div>
          ) : (
            <ol className="relative space-y-2.5 before:absolute before:top-2 before:bottom-2 before:left-[13px] before:w-px before:bg-studio-border/70">
              {activities.map((activity) => {
                const canJumpShot =
                  activity.entityType === 'shot' &&
                  activity.entityId &&
                  bundle.shots.some((shot) => shot.id === activity.entityId);
                return (
                  <li key={activity.id} className="relative flex items-start gap-2.5 pl-0.5">
                    <div
                      className="relative z-10 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-[9px] font-bold"
                      style={{
                        backgroundColor: '#111520',
                        borderColor: activity.actorColor,
                        color: activity.actorColor,
                      }}
                    >
                      {initialsOf(activity.actorName)}
                    </div>
                    <div className="min-w-0 flex-1 rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2 transition hover:border-studio-border">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="truncate text-[11px] font-semibold"
                          style={{ color: activity.actorColor }}
                        >
                          {formatMemberTag(activity.actorRole, activity.actorName)}
                        </span>
                        <span className="timecode shrink-0 text-[10px] text-slate-500">
                          {formatRelativeTime(activity.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-5 text-slate-300">{activity.summary}</p>
                      {canJumpShot && activity.entityId ? (
                        <button
                          type="button"
                          onClick={() => {
                            jumpToShot(activity.entityId!);
                            setActiveTab('storyboard');
                          }}
                          className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-cyan-400/30 bg-cyan-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200 transition hover:bg-cyan-400/20"
                        >
                          <Clapperboard className="h-3 w-3" />
                          定位镜头 {shotNumberOf(activity.entityId)}
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </aside>
  );
}
