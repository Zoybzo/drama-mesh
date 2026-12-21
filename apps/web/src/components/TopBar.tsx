import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Clapperboard,
  Film,
  FolderKanban,
  Layers,
  MessagesSquare,
  Radio,
  Settings2,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { cn, styleLabel } from '../lib/ui';

const iconButtonClass =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[7px] border border-white/[0.07] bg-[#1C1C1F] px-2 text-[11px] font-medium text-[#A1A1AA] transition hover:border-white/[0.12] hover:bg-[#242428] hover:text-[#EAEAE6]';

/**
 * 48px slim global bar. Stage navigation lives in WorkflowRail, not here.
 */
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
  const providers = useStudioStore((state) => state.providers);
  const unreadChatCount = useStudioStore((state) => state.unreadChatCount);
  const chatDrawerOpen = useStudioStore((state) => state.chatDrawerOpen);
  const openProject = useStudioStore((state) => state.openProject);
  const closeProject = useStudioStore((state) => state.closeProject);
  const setActiveEpisodeId = useStudioStore((state) => state.setActiveEpisodeId);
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

  const sortedEpisodes = useMemo(
    () =>
      bundle
        ? [...bundle.episodes].sort(
            (a, b) => a.orderIndex - b.orderIndex || a.episodeNumber - b.episodeNumber,
          )
        : [],
    [bundle],
  );

  const onlineCount = bundle
    ? peers.some((peer) => peer.clientId === identity.clientId)
      ? peers.length
      : peers.length + 1
    : (networkInfo?.connectedClients ?? 0);

  const statusTone =
    wsStatus === 'connected'
      ? 'live'
      : wsStatus === 'connecting' || wsStatus === 'reconnecting'
        ? 'connecting'
        : 'idle';

  const enabledEngineCount = providers
    ? [providers.llm, providers.image, providers.video, providers.tts].filter(
        (item) => item.enabled,
      ).length
    : 0;
  const engineConfigured = enabledEngineCount > 0;

  const handleSwitchProject = (projectId: string) => {
    setMenuOpen(false);
    if (!bundle || projectId !== bundle.project.id) {
      void openProject(projectId, activeTab === 'hall' ? 'script' : activeTab);
    }
  };

  return (
    <header className="sticky top-0 z-40 flex h-12 shrink-0 items-center gap-2 border-b border-[#26262B] bg-[#141416] px-2.5 sm:px-3">
      {/* Back to hall */}
      <button
        type="button"
        disabled={!bundle}
        onClick={() => closeProject()}
        className={cn(
          'inline-flex h-8 shrink-0 items-center gap-1 rounded-[7px] px-1.5 text-[#A1A1AA] transition',
          bundle
            ? 'hover:bg-white/[0.05] hover:text-[#EAEAE6]'
            : 'cursor-default text-[#6E6E76]',
        )}
        title={bundle ? '返回项目大厅' : 'DramaMesh · 局域网短剧工坊'}
      >
        {bundle ? (
          <ChevronLeft className="h-4 w-4" />
        ) : (
          <Film className="h-4 w-4 text-[#D99B38]" />
        )}
        <span className="hidden text-[11px] font-medium sm:inline">大厅</span>
      </button>

      <span className="h-4 w-px shrink-0 bg-white/[0.07]" />

      {/* Project switcher */}
      <div className="relative min-w-0 shrink-0" ref={menuRef}>
        {bundle ? (
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            className="flex h-8 max-w-[128px] items-center gap-1.5 rounded-[7px] border border-white/[0.07] bg-[#1C1C1F] px-2 text-left transition hover:border-white/[0.12] hover:bg-[#242428] sm:max-w-[210px]"
            title={`${bundle.project.title} · ${bundle.project.aspectRatio} · ${styleLabel(bundle.project.visualStyle)}`}
          >
            <FolderKanban className="hidden h-3.5 w-3.5 shrink-0 text-[#6E6E76] sm:block" />
            <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[#EAEAE6]">
              {bundle.project.title}
            </span>
            <ChevronDown
              className={cn(
                'h-3 w-3 shrink-0 text-[#6E6E76] transition',
                menuOpen && 'rotate-180 text-[#D99B38]',
              )}
            />
          </button>
        ) : (
          <div className="flex h-8 items-center gap-1.5 rounded-[7px] border border-white/[0.07] bg-[#1C1C1F] px-2">
            <FolderKanban className="h-3.5 w-3.5 text-[#6E6E76]" />
            <span className="text-[12px] font-medium text-[#EAEAE6]">项目大厅</span>
            <span className="font-mono text-[10px] tabular-nums text-[#6E6E76]">
              {projects.length}
            </span>
          </div>
        )}

        {menuOpen && bundle ? (
          <div className="absolute top-full left-0 z-50 mt-1.5 w-72 overflow-hidden rounded-lg border border-[#2A2A2F] bg-[#161618] shadow-[0_18px_40px_-16px_rgba(0,0,0,0.8)] animate-scale-in">
            <div className="border-b border-white/[0.07] px-3 py-2 text-[10px] font-medium tracking-wide text-[#6E6E76]">
              切换短剧项目
            </div>
            <div className="max-h-64 overflow-y-auto p-1">
              {projects.length === 0 ? (
                <p className="px-2 py-3 text-xs text-[#6E6E76]">暂无其他项目</p>
              ) : (
                projects.map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => handleSwitchProject(project.id)}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left transition hover:bg-white/[0.05]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-[#EAEAE6]">
                        {project.title}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-[#6E6E76]">
                        {project.aspectRatio} · {project.episodeCount} 集 · {project.shotCount} 镜
                      </div>
                    </div>
                    {project.id === bundle.project.id ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#D99B38]" />
                    ) : null}
                  </button>
                ))
              )}
            </div>
            <div className="border-t border-white/[0.07] p-1">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  closeProject();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-[#A1A1AA] transition hover:bg-white/[0.05] hover:text-[#EAEAE6]"
              >
                <ChevronLeft className="h-3.5 w-3.5 text-[#6E6E76]" />
                返回项目大厅
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Current episode switcher */}
      {bundle && sortedEpisodes.length > 0 ? (
        <div className="flex h-8 min-w-0 items-center gap-1 rounded-[7px] border border-white/[0.07] bg-[#1C1C1F] pl-2 pr-1 transition focus-within:border-[#D99B38]/45">
          <Layers className="h-3.5 w-3.5 shrink-0 text-[#6E6E76]" />
          <span className="hidden shrink-0 text-[10px] text-[#6E6E76] lg:inline">当前分集</span>
          <div className="relative flex min-w-0 items-center">
            <select
              aria-label="切换当前分集"
              value={activeEpisodeId ?? sortedEpisodes[0]?.id ?? ''}
              onChange={(event) => setActiveEpisodeId(event.target.value)}
              className="h-7 max-w-[118px] cursor-pointer appearance-none truncate bg-transparent pr-4 text-[12px] font-medium text-[#EAEAE6] outline-none sm:max-w-[190px]"
            >
              {sortedEpisodes.map((episode) => (
                <option key={episode.id} value={episode.id} className="bg-[#161618] text-[#EAEAE6]">
                  第{episode.episodeNumber}集 · {episode.title}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-0 h-3 w-3 text-[#6E6E76]" />
          </div>
        </div>
      ) : null}

      {/* Right tools */}
      <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-1.5">
        {/* LAN status capsule */}
        <button
          type="button"
          onClick={() => setLanModalOpen(true)}
          className={cn(
            iconButtonClass,
            'rounded-full px-2',
            statusTone === 'live' && 'text-[#A1A1AA]',
          )}
          title="局域网多人实时协作状态 · 点击查看联机详情"
        >
          {statusTone === 'live' ? (
            <>
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
              <span className="hidden text-[11px] text-[#EAEAE6] md:inline">LAN</span>
              <span className="font-mono text-[10px] tabular-nums text-[#A1A1AA]">
                {onlineCount}
              </span>
              <span className="hidden font-mono text-[10px] tabular-nums text-[#6E6E76] lg:inline">
                · {rttMs !== null ? `${rttMs}ms` : '--ms'}
              </span>
            </>
          ) : statusTone === 'connecting' ? (
            <>
              <Radio className="h-3.5 w-3.5 animate-pulse text-[#D99B38]" />
              <span className="hidden text-[11px] text-[#A1A1AA] md:inline">
                {wsStatus === 'reconnecting' ? '重连中' : '联机中'}
              </span>
            </>
          ) : (
            <>
              {bundle ? (
                <WifiOff className="h-3.5 w-3.5 text-[#6E6E76]" />
              ) : (
                <Wifi className="h-3.5 w-3.5 text-[#6E6E76]" />
              )}
              <span className="hidden text-[11px] text-[#6E6E76] md:inline">
                {bundle ? '未联机' : '待命'}
              </span>
              {!bundle && onlineCount > 0 ? (
                <span className="font-mono text-[10px] tabular-nums text-[#A1A1AA]">
                  {onlineCount}
                </span>
              ) : null}
            </>
          )}
        </button>

        {/* AI engine status / settings */}
        <button
          type="button"
          onClick={() => setSettingsModalOpen(true)}
          className={iconButtonClass}
          title={`AI 引擎与外部模型设置 · ${engineConfigured ? `${enabledEngineCount}/4 项已启用` : '尚未配置'}`}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 shrink-0 rounded-full',
              engineConfigured ? 'bg-emerald-400' : 'bg-[#6E6E76]',
            )}
          />
          <span className="hidden text-[11px] lg:inline">AI 引擎</span>
          <Settings2 className="h-3.5 w-3.5 text-[#6E6E76]" />
        </button>

        {/* AI crew */}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('drama:open-agent-crew'))}
          className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[7px] border border-[#D99B38]/30 bg-[#D99B38]/10 px-2 text-[11px] font-medium text-[#D99B38] transition hover:border-[#D99B38]/45 hover:bg-[#D99B38]/15"
          title="AI 剧组指挥台 · 四岗 Agent 协同规划与一键改片"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">AI 剧组</span>
        </button>

        {/* Benchmark */}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('drama:open-benchmark'))}
          className={iconButtonClass}
          title="对标爆款拉片拆解 · 上传对标视频诊断本集节奏"
          aria-label="对标爆款拉片拆解"
        >
          <Clapperboard className="h-3.5 w-3.5" />
          <span className="hidden text-[11px] xl:inline">拉片</span>
        </button>

        {/* Chat */}
        <button
          type="button"
          onClick={toggleChatDrawer}
          className={cn(
            iconButtonClass,
            'relative',
            chatDrawerOpen &&
              'border-[#D99B38]/35 bg-[#D99B38]/10 text-[#D99B38] hover:bg-[#D99B38]/15',
          )}
          title="剧组实时聊天与协作动态"
        >
          <MessagesSquare className="h-3.5 w-3.5" />
          <span className="hidden text-[11px] xl:inline">协作</span>
          {unreadChatCount > 0 ? (
            <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#D99B38] px-1 font-mono text-[9px] font-semibold text-[#111113]">
              {unreadChatCount > 99 ? '99+' : unreadChatCount}
            </span>
          ) : null}
        </button>
      </div>
    </header>
  );
}
