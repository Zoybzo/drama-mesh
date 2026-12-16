import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  LockOpen,
  Network,
  QrCode,
  Radio,
  RefreshCw,
  Save,
  Shield,
  UserRound,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { COLLAB_COLORS, STUDIO_ROLES, type StudioRole } from '@drama-mesh/shared';
import { useStudioStore } from '../store/useStudioStore';
import {
  cn,
  copyToClipboard,
  initialsOf,
  roleLabel,
  tabLabel,
} from '../lib/ui';

export default function LanCollabModal() {
  const lanModalOpen = useStudioStore((state) => state.lanModalOpen);
  const setLanModalOpen = useStudioStore((state) => state.setLanModalOpen);
  const networkInfo = useStudioStore((state) => state.networkInfo);
  const loadNetworkInfo = useStudioStore((state) => state.loadNetworkInfo);
  const identity = useStudioStore((state) => state.identity);
  const updateIdentity = useStudioStore((state) => state.updateIdentity);
  const roomPin = useStudioStore((state) => state.roomPin);
  const setRoomPin = useStudioStore((state) => state.setRoomPin);
  const bundle = useStudioStore((state) => state.bundle);
  const activeTab = useStudioStore((state) => state.activeTab);
  const peers = useStudioStore((state) => state.peers);
  const locks = useStudioStore((state) => state.locks);
  const wsStatus = useStudioStore((state) => state.wsStatus);

  const [draftName, setDraftName] = useState(identity.name);
  const [draftRole, setDraftRole] = useState<StudioRole>(identity.role);
  const [draftColor, setDraftColor] = useState(identity.color);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinFeedback, setPinFeedback] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!lanModalOpen) return;
    setDraftName(identity.name);
    setDraftRole(identity.role);
    setDraftColor(identity.color);
    setPinInput('');
    setPinFeedback(null);
  }, [lanModalOpen, identity.name, identity.role, identity.color]);

  useEffect(() => {
    if (!lanModalOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLanModalOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [lanModalOpen, setLanModalOpen]);

  const memberRows = useMemo(() => {
    const selfRow = {
      clientId: identity.clientId,
      name: identity.name,
      role: identity.role,
      color: identity.color,
      activeTab: bundle ? activeTab : ('hall' as const),
      ip: '本机',
      isSelf: true,
    };
    const others = peers
      .filter((peer) => peer.clientId !== identity.clientId)
      .map((peer) => ({
        clientId: peer.clientId,
        name: peer.name,
        role: peer.role,
        color: peer.color,
        activeTab: peer.activeTab,
        ip: peer.ip || '局域网',
        isSelf: false,
      }));
    return [selfRow, ...others];
  }, [identity, peers, bundle, activeTab]);

  if (!lanModalOpen) return null;

  const preferredUrl = networkInfo?.preferredUrl ?? window.location.origin;
  const pinEnabled = Boolean(networkInfo?.roomPinEnabled);
  const dirty =
    draftName.trim() !== identity.name ||
    draftRole !== identity.role ||
    draftColor !== identity.color;
  const pinValid = /^\d{4,8}$/.test(pinInput);

  const handleCopy = async (url: string) => {
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopiedUrl(url);
      window.setTimeout(() => setCopiedUrl((current) => (current === url ? null : current)), 1800);
    }
  };

  const handleSaveIdentity = () => {
    const trimmed = draftName.trim();
    if (!trimmed) return;
    updateIdentity({ name: trimmed, role: draftRole, color: draftColor });
  };

  const handleRolePick = (role: StudioRole) => {
    const previousDefault = STUDIO_ROLES.find((item) => item.role === draftRole)?.color;
    const nextDefault = STUDIO_ROLES.find((item) => item.role === role)?.color;
    setDraftRole(role);
    if (nextDefault && draftColor === previousDefault) {
      setDraftColor(nextDefault);
    }
  };

  const handleApplyPin = async () => {
    if (!pinValid) {
      setPinFeedback('请输入 4–8 位纯数字 PIN 码');
      return;
    }
    setPinBusy(true);
    setPinFeedback(null);
    const ok = await setRoomPin(pinInput);
    setPinBusy(false);
    if (ok) {
      setPinInput('');
      setPinFeedback(pinEnabled ? 'PIN 码已更新' : '房间 PIN 门禁已开启');
    }
  };

  const handleClearPin = async () => {
    setPinBusy(true);
    setPinFeedback(null);
    const ok = await setRoomPin(null);
    setPinBusy(false);
    if (ok) {
      setPinInput('');
      setPinFeedback('房间 PIN 门禁已关闭');
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadNetworkInfo();
    window.setTimeout(() => setRefreshing(false), 450);
  };

  const statusConnected = wsStatus === 'connected';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="局域网联机与剧组身份"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setLanModalOpen(false);
      }}
    >
      <div className="modal-card max-w-5xl overflow-hidden">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-studio-border/80 bg-gradient-to-r from-emerald-500/[0.06] via-transparent to-amber-500/[0.05] px-5 py-4 sm:px-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-400/40 bg-emerald-400/10 text-emerald-300 shadow-[0_0_26px_-8px_rgba(16,185,129,0.7)]">
              <Radio className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold tracking-tight text-white sm:text-lg">
                  局域网联机与剧组身份
                </h2>
                <span
                  className={cn(
                    'chip',
                    statusConnected
                      ? '!border-emerald-400/40 !bg-emerald-500/10 !text-emerald-300'
                      : '!border-amber-400/40 !bg-amber-500/10 !text-amber-300',
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      statusConnected ? 'bg-emerald-400' : 'bg-amber-400',
                    )}
                  />
                  {statusConnected
                    ? '实时协作已连接'
                    : wsStatus === 'connecting' || wsStatus === 'reconnecting'
                      ? '正在连接协作频道…'
                      : '未进入协作频道'}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                同一局域网内的手机、平板与电脑打开下方链接即可加入剧组，零安装实时同步。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLanModalOpen(false)}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-2 text-slate-400 transition hover:border-slate-500/60 hover:text-white"
            aria-label="关闭联机弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto p-5 lg:grid-cols-[1.02fr_1fr] sm:p-6">
          {/* Left column: join room */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wifi className="h-4 w-4 text-emerald-300" />
                <h3 className="section-heading">局域网加入房间</h3>
              </div>
              <button
                type="button"
                onClick={() => void handleRefresh()}
                className="btn btn-ghost btn-xs text-slate-400"
                title="刷新局域网地址"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
                刷新
              </button>
            </div>

            <div className="panel-inset space-y-3 p-4">
              <div>
                <p className="eyebrow text-[9px] text-emerald-300/80">Preferred LAN URL</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <code className="timecode min-w-0 flex-1 truncate rounded-lg border border-emerald-400/25 bg-emerald-500/[0.06] px-3 py-2.5 text-[13px] font-semibold text-emerald-200">
                    {preferredUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopy(preferredUrl)}
                    className={cn('btn btn-sm shrink-0', copiedUrl === preferredUrl ? 'btn-live' : 'btn-secondary')}
                  >
                    {copiedUrl === preferredUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        复制链接
                      </>
                    )}
                  </button>
                </div>
                <p className="mt-2 text-[11px] leading-5 text-slate-500">
                  其他设备连接同一 Wi-Fi 后打开该地址；若开启了房间 PIN，需输入导演设置的 PIN 码解锁。
                </p>
              </div>

              <div className="flex flex-col items-center gap-3 rounded-xl border border-studio-border-soft bg-[#0a0d15]/80 p-4 sm:flex-row sm:items-start">
                <div className="flex h-[148px] w-[148px] shrink-0 items-center justify-center rounded-xl bg-white p-2.5 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9)]">
                  {networkInfo?.qrSvgDataUrl ? (
                    <img
                      src={networkInfo.qrSvgDataUrl}
                      alt="局域网加入房间二维码"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-slate-400">
                      <QrCode className="h-10 w-10" />
                      <span className="text-[10px]">正在生成二维码…</span>
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-2 text-xs text-slate-400">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-200">
                    <QrCode className="h-3.5 w-3.5 text-amber-300" />
                    手机扫码直接入组
                  </div>
                  <p className="leading-5">
                    离线 SVG 二维码由本机服务实时生成，不依赖外部网络。手机相机扫码即可在浏览器打开联机地址。
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <span className="chip">
                      <Users className="h-3 w-3" />
                      已连设备 {networkInfo?.connectedClients ?? memberRows.length}
                    </span>
                    <span className="chip">
                      <Network className="h-3 w-3" />
                      端口 {networkInfo?.port ?? (window.location.port || '3456')}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Addresses */}
            <div className="panel-inset p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <p className="eyebrow text-[9px]">Detected LAN Interfaces · 网卡地址</p>
                <span className="text-[10px] text-slate-500">
                  {networkInfo?.addresses.length ?? 0} 个地址
                </span>
              </div>
              {networkInfo && networkInfo.addresses.length > 0 ? (
                <div className="space-y-1.5">
                  {networkInfo.addresses.map((addr) => {
                    const isPreferred = addr.url === preferredUrl;
                    return (
                      <div
                        key={`${addr.name}-${addr.address}`}
                        className={cn(
                          'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition',
                          isPreferred
                            ? 'border-emerald-400/30 bg-emerald-500/[0.05]'
                            : 'border-studio-border-soft bg-black/20',
                        )}
                      >
                        <span className="w-12 shrink-0 truncate font-mono text-[10px] text-slate-500">
                          {addr.name}
                        </span>
                        <span className="timecode min-w-0 flex-1 truncate text-slate-200">
                          {addr.url}
                        </span>
                        {isPreferred ? (
                          <span className="hidden shrink-0 rounded border border-emerald-400/30 px-1 py-0.5 text-[9px] font-bold text-emerald-300 sm:inline">
                            推荐
                          </span>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void handleCopy(addr.url)}
                          className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-white"
                          title="复制此地址"
                        >
                          {copiedUrl === addr.url ? (
                            <Check className="h-3.5 w-3.5 text-emerald-300" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-studio-border px-3 py-4 text-center text-[11px] text-slate-500">
                  未探测到局域网网卡地址，可先通过本机 {window.location.origin} 进行联机。
                </p>
              )}
            </div>

            {/* Room PIN */}
            <div className="panel-inset p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {pinEnabled ? (
                    <Lock className="h-4 w-4 text-amber-300" />
                  ) : (
                    <LockOpen className="h-4 w-4 text-slate-500" />
                  )}
                  <div>
                    <h4 className="text-xs font-semibold text-slate-100">房间 PIN 门禁</h4>
                    <p className="mt-0.5 text-[10px] text-slate-500">
                      开启后新成员需输入 4–8 位数字 PIN 才能进入房间
                    </p>
                  </div>
                </div>
                <span
                  className={cn(
                    'chip shrink-0',
                    pinEnabled
                      ? '!border-amber-400/40 !bg-amber-500/10 !text-amber-300'
                      : '!border-studio-border !text-slate-400',
                  )}
                >
                  {pinEnabled ? '已开启' : '未开启'}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <div className="relative min-w-[140px] flex-1">
                  <KeyRound className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={8}
                    value={pinInput}
                    onChange={(event) => {
                      setPinInput(event.target.value.replace(/\D/g, '').slice(0, 8));
                      setPinFeedback(null);
                    }}
                    placeholder={pinEnabled ? '输入新 PIN 以更新' : '设置 4–8 位数字 PIN'}
                    className="studio-input timecode !pl-8"
                    aria-label="房间 PIN 码"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleApplyPin()}
                  disabled={!pinValid || pinBusy}
                  className="btn btn-outline btn-sm"
                >
                  {pinBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Shield className="h-3.5 w-3.5" />}
                  {pinEnabled ? '更新 PIN' : '开启门禁'}
                </button>
                {pinEnabled ? (
                  <button
                    type="button"
                    onClick={() => void handleClearPin()}
                    disabled={pinBusy}
                    className="btn btn-danger btn-sm"
                  >
                    关闭门禁
                  </button>
                ) : null}
              </div>
              {pinFeedback ? (
                <p className="mt-2 text-[11px] text-emerald-300">{pinFeedback}</p>
              ) : (
                <p className="mt-2 text-[10px] leading-4 text-slate-500">
                  {pinEnabled && roomPin
                    ? `本设备已保存房间 PIN（${roomPin.replace(/./g, '•')}），重连与导出会自动携带。`
                    : '开启后本设备会自动记住 PIN，并重新建立带鉴权的协作连接。'}
                </p>
              )}
            </div>
          </section>

          {/* Right column: identity & members */}
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <UserRound className="h-4 w-4 text-amber-300" />
              <h3 className="section-heading">我的剧组身份</h3>
              <span className="chip ml-auto !border-amber-400/30 !bg-amber-400/[0.07] !text-amber-300">
                本标签页独立身份
              </span>
            </div>

            <div className="panel-inset space-y-4 p-4">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border-2 text-xl font-extrabold shadow-[0_10px_30px_-10px_rgba(0,0,0,0.8)] transition"
                  style={{
                    backgroundColor: `${draftColor}22`,
                    borderColor: draftColor,
                    color: draftColor,
                  }}
                >
                  {initialsOf(draftName || '?')}
                </div>
                <div className="min-w-0 flex-1">
                  <label className="studio-label" htmlFor="collab-name">
                    剧组昵称（本标签页）
                  </label>
                  <input
                    id="collab-name"
                    type="text"
                    value={draftName}
                    maxLength={24}
                    onChange={(event) => setDraftName(event.target.value)}
                    placeholder="例如：导演·林"
                    className="studio-input"
                  />
                </div>
              </div>

              <div>
                <p className="studio-label">剧组角色</p>
                <div className="grid grid-cols-5 gap-1.5">
                  {STUDIO_ROLES.map((role) => {
                    const active = draftRole === role.role;
                    return (
                      <button
                        key={role.role}
                        type="button"
                        onClick={() => handleRolePick(role.role)}
                        className={cn(
                          'flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[11px] font-semibold transition',
                          active
                            ? 'border-transparent text-white shadow-[0_6px_18px_-8px_rgba(0,0,0,0.8)]'
                            : 'border-studio-border-soft bg-black/20 text-slate-400 hover:border-studio-border hover:text-slate-200',
                        )}
                        style={
                          active
                            ? {
                                backgroundColor: `${role.color}22`,
                                boxShadow: `inset 0 0 0 1px ${role.color}88`,
                                color: role.color,
                              }
                            : undefined
                        }
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: active ? role.color : '#475569' }}
                        />
                        {role.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="studio-label">专属协作色</p>
                <div className="flex flex-wrap items-center gap-2">
                  {COLLAB_COLORS.map((color) => {
                    const active = draftColor === color;
                    return (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setDraftColor(color)}
                        className={cn(
                          'relative flex h-8 w-8 items-center justify-center rounded-full border-2 transition',
                          active ? 'scale-110' : 'border-transparent opacity-75 hover:opacity-100',
                        )}
                        style={{
                          backgroundColor: `${color}2b`,
                          borderColor: active ? color : 'transparent',
                          boxShadow: active ? `0 0 16px -2px ${color}aa` : undefined,
                        }}
                        aria-label={`选择协作色 ${color}`}
                        title={color}
                      >
                        <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: color }} />
                        {active ? (
                          <Check className="absolute h-4 w-4 text-white drop-shadow" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-studio-border-soft pt-3">
                <p className="text-[11px] text-slate-500">
                  {dirty
                    ? '身份有改动，保存后立即广播 presence:join'
                    : '保存后所有在线成员立刻看到你的新身份与配色'}
                </p>
                <button
                  type="button"
                  onClick={handleSaveIdentity}
                  disabled={!dirty || !draftName.trim()}
                  className="btn btn-primary btn-sm shrink-0"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存身份
                </button>
              </div>
            </div>

            {/* Online members */}
            <div className="panel-inset p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-emerald-300" />
                  <h3 className="section-heading">当前在线剧组成员</h3>
                </div>
                <span className="timecode rounded-md border border-studio-border bg-black/30 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                  {memberRows.length} 人在线
                </span>
              </div>

              <div className="overflow-hidden rounded-lg border border-studio-border-soft">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-black/30 text-[10px] tracking-wider text-slate-500 uppercase">
                    <tr>
                      <th className="px-2.5 py-2 font-semibold">成员</th>
                      <th className="px-2 py-2 font-semibold">角色</th>
                      <th className="px-2 py-2 font-semibold">所在页面</th>
                      <th className="hidden px-2 py-2 font-semibold sm:table-cell">IP</th>
                      <th className="px-2.5 py-2 text-right font-semibold">锁</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-studio-border-soft/70">
                    {memberRows.map((row) => {
                      const lockCount = locks.filter((lock) => lock.clientId === row.clientId).length;
                      return (
                        <tr key={row.clientId} className="bg-black/10 transition hover:bg-white/[0.025]">
                          <td className="px-2.5 py-2">
                            <div className="flex items-center gap-2">
                              <span
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold"
                                style={{
                                  backgroundColor: `${row.color}22`,
                                  borderColor: row.color,
                                  color: row.color,
                                }}
                              >
                                {initialsOf(row.name)}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1 truncate font-semibold text-slate-100">
                                  {row.name}
                                  {row.isSelf ? (
                                    <span className="rounded border border-emerald-400/30 px-1 text-[9px] font-bold text-emerald-300">
                                      本机
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-2 py-2">
                            <span
                              className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor: `${row.color}16`,
                                color: row.color,
                              }}
                            >
                              {roleLabel(row.role)}
                            </span>
                          </td>
                          <td className="px-2 py-2 text-slate-300">{tabLabel(row.activeTab)}</td>
                          <td className="timecode hidden px-2 py-2 text-[10px] text-slate-500 sm:table-cell">
                            {row.ip}
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            {lockCount > 0 ? (
                              <span className="timecode inline-flex items-center gap-0.5 rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                <Lock className="h-2.5 w-2.5" />
                                {lockCount}
                              </span>
                            ) : (
                              <span className="text-slate-600">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <p className="mt-2.5 flex items-start gap-1.5 text-[10px] leading-4 text-slate-500">
                <Radio className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                同一台电脑可再开一个浏览器标签页，它会自动成为独立协作者（独立 clientId），可在此切换昵称与角色模拟多人联机。
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
