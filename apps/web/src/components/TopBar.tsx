import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  FileText,
  Film,
  FolderKanban,
  LayoutGrid,
  MessagesSquare,
  Palette,
  Radio,
  Scissors,
  Settings2,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  STUDIO_TABS,
  type PeerPresence,
  type StudioTab,
} from '@drama-mesh/shared';
import { useStudioStore } from '../store/useStudioStore';
import {
  cn,
  formatMemberTag,
  initialsOf,
  styleLabel,
  tabLabel,
} from '../lib/ui';

const WORK_TABS: Array<{
  value: Exclude<StudioTab, 'hall'>;
  label: string;
  icon: typeof FileText;
}> = [
  { value: 'script', label: '剧本工坊', icon: FileText },
  { value: 'assets', label: '资产定妆库', icon: Palette },
  { value: 'storyboard', label: '分镜导演台', icon: LayoutGrid },
  { value: 'timeline', label: '时间轴剪辑', icon: Scissors },
];

function PeerAvatar({
  peer,
  size = 'sm',
  showTooltip = true,
}: {
  peer: PeerPresence;
  size?: 'xs' | 'sm' | 'md';
  showTooltip?: boolean;
}) {
  const sizeClass =
    size === 'xs' ? 'h-5 w-5 text-[9px]' : size === 'md' ? 'h-9 w-9 text-xs' : 'h-7 w-7 text-[11px]';
  return (
    <div className="group/peer relative inline-flex">
      <div
        className={cn(
          'flex items-center justify-center rounded-full border-2 font-bold shadow-[0_2px_10px_rgba(0,0,0,0.55)] transition-transform group-hover/peer:-translate-y-0.5',
          sizeClass,
        )}
        style={{
          backgroundColor: `${peer.color}24`,
          borderColor: peer.color,
          color: peer.color,
        }}
        aria-label={formatMemberTag(peer.role, peer.name)}
      >
        {initialsOf(peer.name)}
      </div>
      {showTooltip ? (
        <div className="pointer-events-none absolute top-full left-1/2 z-50 mt-2 hidden -translate-x-1/2 whitespace-nowrap rounded-lg border border-studio-border bg-[#0d111b] px-2.5 py-1.5 text-[11px] leading-4 shadow-2xl group-hover/peer:block">
          <div className="font-semibold text-slate-100">
            {formatMemberTag(peer.role, peer.name)}
          </div>
          <div className="text-slate-400">
            正在查看：{tabLabel(peer.activeTab)}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function TopBar() {
  const bundle = useStudioStore((state) => state.bundle);
  const activeTab = useStudioStore((state) => state.activeTab);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const projects = useStudioStore((state) => state.projects);
  const peers = useStudioStore((state) => state.peers);
  const wsStatus = useStudioStore((state) => state.wsStatus);
  const rttMs = useStudioStore((state) => state.rttMs);
  const networkInfo = useStudioStore((state) => state.networkInfo);
  const identity = useStudioStore((state) => state.identity);
  const unreadChatCount = useStudioStore((state) => state.unreadChatCount);
  const chatDrawerOpen = useStudioStore((state) => state.chatDrawerOpen);
  const setActiveTab = useStudioStore((state) => state.setActiveTab);
  const openProject = useStudioStore((state) => state.openProject);
  const closeProject = useStudioStore((state) => state.closeProject);
  const setLanModalOpen = useStudioStore((state) => state.setLanModalOpen);
  const setSettingsModalOpen = useStudioStore((state) => state.setSettingsModalOpen);
  const toggleChatDrawer = useStudioStore((state) => state.toggleChatDrawer);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const allPeers = useMemo<PeerPresence[]>(() => {
    if (!bundle) return [];
    if (peers.some((peer) => peer.clientId === identity.clientId)) return peers;
    const self: PeerPresence = {
      clientId: identity.clientId,
      projectId: bundle.project.id,
      name: identity.name,
      role: identity.role,
      color: identity.color,
      activeTab: activeTab === 'hall' ? 'script' : activeTab,
      activeEpisodeId,
      activeEntityType: undefined,
      activeEntityId: undefined,
      ip: '127.0.0.1',
      joinedAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    };
    return [self, ...peers];
  }, [bundle, peers, identity, activeTab, activeEpisodeId]);

  const onlineCount = bundle ? allPeers.length : (networkInfo?.connectedClients ?? 0);
  const statusTone =
    wsStatus === 'connected'
      ? 'live'
      : wsStatus === 'connecting' || wsStatus === 'reconnecting'
        ? 'connecting'
        : 'idle';

  const stackPeers = allPeers.slice(0, 4);
  const hiddenPeers = Math.max(0, allPeers.length - stackPeers.length);

  return (
    <header className="glass-bar sticky top-0 z-40 flex h-[58px] shrink-0 items-center gap-3 px-3 sm:px-4">
      {/* Brand */}
      <button
        type="button"
        onClick={() => closeProject()}
        className="group flex shrink-0 items-center gap-2.5 rounded-xl px-1 py-1 text-left transition hover:bg-white/[0.03]"
        title="返回项目大厅"
      >
        <div className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-amber-400/45 bg-gradient-to-br from-amber-400/25 to-amber-500/5 text-amber-300 shadow-[0_0_26px_-8px_rgba(245,158,11,0.85)]">
          <Film className="h-[18px] w-[18px]" />
          <span className="absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full border border-[#0b0e16] bg-emerald-400" />
        </div>
        <div className="hidden leading-none sm:block">
          <div className="text-[13px] font-extrabold tracking-[0.2em] text-white">
            DRAMAMESH
          </div>
          <div className="mt-1 text-[9px] font-medium tracking-[0.24em] text-slate-500">
            LAN SHORT-DRAMA STUDIO
          </div>
        </div>
      </button>

      <div className="hidden h-7 w-px bg-studio-border/80 md:block" />

      {/* Project switcher */}
      <div className="relative min-w-0" ref={menuRef}>
        {bundle ? (
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            className="flex max-w-[190px] items-center gap-2 rounded-lg border border-studio-border bg-black/25 px-2.5 py-1.5 text-left transition hover:border-amber-400/40 hover:bg-studio-raised/70 sm:max-w-[240px]"
          >
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-slate-100">
                {bundle.project.title}
              </div>
              <div className="truncate text-[10px] text-slate-500">
                {bundle.project.aspectRatio} · {styleLabel(bundle.project.visualStyle)}
              </div>
            </div>
            <ChevronDown
              className={cn(
                'h-3.5 w-3.5 shrink-0 text-slate-500 transition',
                menuOpen && 'rotate-180 text-amber-300',
              )}
            />
          </button>
        ) : (
          <div className="flex items-center gap-2 rounded-lg border border-studio-border bg-black/25 px-2.5 py-1.5">
            <FolderKanban className="h-4 w-4 text-amber-300" />
            <div>
              <div className="text-[13px] font-semibold text-slate-100">项目大厅</div>
              <div className="text-[10px] text-slate-500">
                {projects.length > 0 ? `${projects.length} 个短剧项目` : '新建你的第一部短剧'}
              </div>
            </div>
          </div>
        )}

        {menuOpen && bundle ? (
          <div className="absolute top-full left-0 z-50 mt-2 w-72 overflow-hidden rounded-xl border border-studio-border bg-[#0f131e] shadow-[0_30px_70px_-20px_rgba(0,0,0,0.95)] animate-scale-in">
            <div className="border-b border-studio-border-soft px-3 py-2">
              <p className="eyebrow text-[9px]">切换短剧项目</p>
            </div>
            <div className="max-h-64 overflow-y-auto p-1.5">
              {projects.length === 0 ? (
                <p className="px-2 py-3 text-xs text-slate-500">暂无其他项目</p>
              ) : (
                projects.map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      if (project.id !== bundle.project.id) {
                        void openProject(project.id, activeTab === 'hall' ? 'script' : activeTab);
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-studio-raised"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-slate-100">
                        {project.title}
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-500">
                        {project.aspectRatio} · {project.episodeCount} 集 · {project.shotCount} 镜
                      </div>
                    </div>
                    {project.id === bundle.project.id ? (
                      <Check className="h-4 w-4 shrink-0 text-amber-300" />
                    ) : null}
                  </button>
                ))
              )}
            </div>
            <div className="border-t border-studio-border-soft p-1.5">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  closeProject();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-studio-raised hover:text-white"
              >
                <FolderKanban className="h-3.5 w-3.5 text-amber-300" />
                返回项目大厅
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Stage tabs */}
      <nav className="ml-1 hidden items-center gap-1 rounded-xl border border-studio-border-soft bg-black/25 p-1 lg:flex">
        {WORK_TABS.map((tab) => {
          const active = bundle ? activeTab === tab.value : false;
          const Icon = tab.icon;
          const tabPeers = allPeers.filter((peer) => peer.activeTab === tab.value);
          return (
            <button
              key={tab.value}
              type="button"
              disabled={!bundle}
              onClick={() => setActiveTab(tab.value)}
              title={bundle ? tab.label : '请先进入或新建一个短剧项目'}
              className={cn(
                'relative flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition',
                active
                  ? 'bg-gradient-to-b from-amber-400/20 to-amber-500/5 text-amber-200 shadow-[inset_0_0_0_1px_rgba(245,158,11,0.32)]'
                  : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100',
                !bundle && 'cursor-not-allowed opacity-40',
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
              {tabPeers.length > 0 ? (
                <span className="ml-0.5 flex items-center -space-x-1">
                  {tabPeers.slice(0, 3).map((peer) => (
                    <span
                      key={peer.clientId}
                      className="h-2 w-2 rounded-full ring-2 ring-[#0d111b]"
                      style={{ backgroundColor: peer.color }}
                      title={`${formatMemberTag(peer.role, peer.name)} 正在此模块`}
                    />
                  ))}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="ml-auto flex items-center gap-2">
        {/* LAN capsule */}
        <button
          type="button"
          onClick={() => setLanModalOpen(true)}
          className={cn(
            'group flex items-center gap-2.5 rounded-full border px-2.5 py-1.5 transition',
            statusTone === 'live'
              ? 'border-emerald-400/35 bg-emerald-500/[0.08] hover:border-emerald-400/60 hover:bg-emerald-500/[0.13]'
              : statusTone === 'connecting'
                ? 'border-amber-400/35 bg-amber-500/[0.08] hover:border-amber-400/60'
                : 'border-studio-border bg-studio-panel/70 hover:border-slate-500/60',
          )}
          title="局域网多人实时协作状态 · 点击查看联机详情"
        >
          <span className="flex items-center gap-1.5">
            {statusTone === 'live' ? (
              <>
                <span className="live-dot" />
                <span className="hidden text-[11px] font-bold tracking-wide text-emerald-300 sm:inline">
                  LAN 联机
                </span>
              </>
            ) : statusTone === 'connecting' ? (
              <>
                <Radio className="h-3.5 w-3.5 animate-pulse text-amber-300" />
                <span className="hidden text-[11px] font-bold tracking-wide text-amber-300 sm:inline">
                  {wsStatus === 'reconnecting' ? '重连中' : '联机中'}
                </span>
              </>
            ) : (
              <>
                {bundle ? (
                  <WifiOff className="h-3.5 w-3.5 text-slate-500" />
                ) : (
                  <Wifi className="h-3.5 w-3.5 text-slate-500" />
                )}
                <span className="hidden text-[11px] font-medium text-slate-400 sm:inline">
                  {bundle ? '未联机' : '局域网待命'}
                </span>
              </>
            )}
          </span>

          <span className="hidden h-3.5 w-px bg-white/10 sm:block" />

          <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-200">
            <Users className="h-3.5 w-3.5 text-slate-400" />
            <span className="timecode">{onlineCount}</span>
            <span className="hidden text-slate-400 md:inline">在线</span>
          </span>

          {statusTone === 'live' ? (
            <span className="timecode hidden rounded-md border border-emerald-400/25 bg-black/25 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 sm:inline">
              {rttMs !== null ? `${rttMs}ms` : '--ms'}
            </span>
          ) : null}

          {stackPeers.length > 0 ? (
            <span className="flex items-center -space-x-1.5 pl-0.5">
              {stackPeers.map((peer) => (
                <PeerAvatar key={peer.clientId} peer={peer} size="xs" />
              ))}
              {hiddenPeers > 0 ? (
                <span className="flex h-5 w-5 items-center justify-center rounded-full border border-studio-border bg-studio-raised text-[9px] font-bold text-slate-300">
                  +{hiddenPeers}
                </span>
              ) : null}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => setSettingsModalOpen(true)}
          className="btn btn-secondary !px-2.5 !py-2"
          title="AI 引擎与外部模型设置"
        >
          <Settings2 className="h-4 w-4 text-amber-300" />
          <span className="hidden text-xs xl:inline">AI 引擎</span>
        </button>

        <button
          type="button"
          onClick={toggleChatDrawer}
          className={cn(
            'btn relative !px-2.5 !py-2',
            chatDrawerOpen
              ? 'border-amber-400/50 bg-amber-400/10 text-amber-200'
              : 'btn-secondary',
          )}
          title="剧组实时聊天与协作动态"
        >
          <MessagesSquare className="h-4 w-4" />
          <span className="hidden text-xs xl:inline">协作</span>
          {unreadChatCount > 0 ? (
            <span className="absolute -top-1.5 -right-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-[#0d111b] bg-rose-500 px-1 text-[10px] font-bold text-white shadow-lg">
              {unreadChatCount > 99 ? '99+' : unreadChatCount}
            </span>
          ) : null}
        </button>
      </div>

      {/* Active tab label for medium screens where nav is hidden */}
      {bundle ? (
        <div className="pointer-events-none absolute right-3 bottom-0 left-3 flex justify-center lg:hidden">
          <span className="rounded-t-lg border border-b-0 border-studio-border bg-[#111520] px-3 py-0.5 text-[10px] font-semibold text-amber-300">
            {STUDIO_TABS.find((tab) => tab.value === activeTab)?.label ?? ''}
          </span>
        </div>
      ) : null}
    </header>
  );
}

