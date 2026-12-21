import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Download,
  FileText,
  Film,
  ListChecks,
  Loader2,
  Lock,
  LockOpen,
  Mic,
  Music,
  Pause,
  Play,
  Printer,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Table2,
  Upload,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  formatTimecode,
  type Episode,
  type ExportMp4Options,
  type Shot,
} from '@drama-mesh/shared';
import { api, mediaUrl } from '../lib/api';
import { productionPackUrl } from '../lib/api-director';
import {
  getPlayhead,
  setPlayhead as setPlayheadValue,
  usePlayhead,
} from '../lib/playheadStore';
import { findEpisodeRenderJob, useStudioStore } from '../store/useStudioStore';
import {
  STATUS_UI,
  aspectShortLabel,
  cameraMoveLabel,
  cn,
  formatMemberTag,
  formatRulerTick,
  formatShortDuration,
  shotSizeLabel,
  shotStatusLabel,
} from '../lib/ui';
import { StageHeader } from './StageHeader';

function pad2(value: number): string {
  return String(Math.max(0, value)).padStart(2, '0');
}

function clampDuration(value: number): number {
  const safe = Number.isFinite(value) ? value : 4;
  return Math.round(Math.min(120, Math.max(0.5, safe)) * 10) / 10;
}

function shotEffectiveDuration(shot: Shot): number {
  const planned = Math.max(0.1, Number.isFinite(shot.durationSec) ? shot.durationSec : 0.5);
  const trimStart =
    typeof shot.trimStartSec === 'number' &&
    Number.isFinite(shot.trimStartSec) &&
    shot.trimStartSec > 0
      ? shot.trimStartSec
      : 0;
  const trimEnd =
    typeof shot.trimEndSec === 'number' && Number.isFinite(shot.trimEndSec)
      ? shot.trimEndSec
      : undefined;
  const trimmed =
    trimEnd !== undefined && trimEnd > trimStart
      ? Math.min(planned, trimEnd - trimStart)
      : planned;
  return Math.max(0.1, trimmed);
}

/** Deterministic decorative waveform heights (percent) for a given seed. */
function waveformBars(seed: string, count: number): number[] {
  let hash = 2166136261;
  for (const char of seed) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let index = 0; index < count; index += 1) {
    hash = (Math.imul(hash, 1664525) + 1013904223) >>> 0;
    const envelope = 0.55 + 0.45 * Math.sin((index / count) * Math.PI);
    const raw = 22 + ((hash >>> 16) % 78);
    bars.push(Math.round(raw * envelope));
  }
  return bars;
}

export default function TimelineStudio() {
  const bundle = useStudioStore((state) => state.bundle);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const identity = useStudioStore((state) => state.identity);
  const locks = useStudioStore((state) => state.locks);
  const renderJobs = useStudioStore((state) => state.renderJobs);
  const wsStatus = useStudioStore((state) => state.wsStatus);

  const setActiveEpisodeId = useStudioStore((state) => state.setActiveEpisodeId);
  const selectShot = useStudioStore((state) => state.selectShot);
  const setActiveTab = useStudioStore((state) => state.setActiveTab);
  const updateShot = useStudioStore((state) => state.updateShot);
  const updateEpisode = useStudioStore((state) => state.updateEpisode);
  const loadEpisodeJobs = useStudioStore((state) => state.loadEpisodeJobs);
  const uploadFile = useStudioStore((state) => state.uploadFile);
  const startEpisodeMp4Export = useStudioStore(
    (state) => state.startEpisodeMp4Export,
  );
  const refreshRenderJob = useStudioStore((state) => state.refreshRenderJob);
  const acquireLock = useStudioStore((state) => state.acquireLock);
  const releaseLock = useStudioStore((state) => state.releaseLock);
  const setActiveEntity = useStudioStore((state) => state.setActiveEntity);
  const clearActiveEntity = useStudioStore((state) => state.clearActiveEntity);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [seekNonce, setSeekNonce] = useState(0);
  const [bgmVolume, setBgmVolume] = useState(0.8);
  const [videoMuted, setVideoMuted] = useState(false);
  const [uploadingBgm, setUploadingBgm] = useState(false);
  const [durationDraft, setDurationDraft] = useState('');
  const [savingDuration, setSavingDuration] = useState(false);
  const [trimStartDraft, setTrimStartDraft] = useState('');
  const [trimEndDraft, setTrimEndDraft] = useState('');
  const [savingTrim, setSavingTrim] = useState(false);
  const [startingExport, setStartingExport] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportOptions, setExportOptions] = useState<Required<ExportMp4Options>>({
    resolution: '1080p',
    fps: 30,
    burnSubtitles: true,
    includeBgm: true,
    bgmDucking: true,
    audioOverflow: 'extend',
    normalizeLoudness: true,
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgmInputRef = useRef<HTMLInputElement | null>(null);
  const timelineContentRef = useRef<HTMLDivElement | null>(null);
  const scrubActiveRef = useRef(false);
  const heldShotLockRef = useRef<string | null>(null);
  const lastCommittedVolumeRef = useRef<number | null>(null);

  const episode = useMemo(() => {
    if (!bundle) return null;
    return (
      bundle.episodes.find((item) => item.id === activeEpisodeId) ??
      bundle.episodes[0] ??
      null
    );
  }, [bundle, activeEpisodeId]);

  const episodes = useMemo(() => {
    if (!bundle) return [];
    return [...bundle.episodes].sort(
      (a, b) => a.episodeNumber - b.episodeNumber || a.id.localeCompare(b.id),
    );
  }, [bundle]);

  const project = bundle?.project ?? null;

  const shots = useMemo(() => {
    if (!bundle || !episode) return [];
    return bundle.shots
      .filter((shot) => shot.episodeId === episode.id)
      .sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
  }, [bundle, episode]);

  const { starts, totalDuration } = useMemo(() => {
    let cursor = 0;
    const list: number[] = [];
    for (const shot of shots) {
      list.push(cursor);
      cursor += shotEffectiveDuration(shot);
    }
    return { starts: list, totalDuration: cursor };
  }, [shots]);

  const assetMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const asset of bundle?.assets ?? []) map.set(asset.id, asset.name);
    return map;
  }, [bundle]);

  const waveforms = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const shot of shots) map.set(shot.id, waveformBars(shot.id, 28));
    return map;
  }, [shots]);

  const locksByShotId = useMemo(() => {
    const map = new Map<string, string>();
    for (const lock of locks) {
      if (lock.entityType !== 'shot') continue;
      if (lock.clientId === identity.clientId) continue;
      map.set(lock.entityId, lock.holderColor);
    }
    return map;
  }, [locks, identity.clientId]);

  const indexAtTime = useCallback(
    (seconds: number) => {
      if (shots.length === 0) return -1;
      let found = 0;
      for (let index = 0; index < shots.length; index += 1) {
        if (seconds + 0.0001 >= (starts[index] ?? 0)) found = index;
      }
      return found;
    },
    [shots, starts],
  );

  const currentIndex =
    shots.length === 0
      ? -1
      : Math.min(Math.max(activeIndex, 0), shots.length - 1);
  const currentShot: Shot | null =
    currentIndex >= 0 ? shots[currentIndex] ?? null : null;
  const currentStart = currentIndex >= 0 ? starts[currentIndex] ?? 0 : 0;
  const speakerName = currentShot?.speakerAssetId
    ? assetMap.get(currentShot.speakerAssetId) ?? null
    : null;

  const mp4Job = findEpisodeRenderJob(renderJobs, episode?.id, 'episode_mp4');
  const exportCompleted = mp4Job?.status === 'completed';
  const canExport = shots.length > 0;
  const exportRunning = Boolean(
    mp4Job && (mp4Job.status === 'queued' || mp4Job.status === 'running'),
  );

  const otherLock =
    currentShot && heldShotLockRef.current !== currentShot.id
      ? locks.find(
          (lock) =>
            lock.entityType === 'shot' &&
            lock.entityId === currentShot.id &&
            lock.clientId !== identity.clientId,
        ) ?? null
      : null;

  const audioCount = useMemo(
    () => shots.filter((shot) => Boolean(shot.audioUrl)).length,
    [shots],
  );
  const dialogueCount = useMemo(
    () => shots.filter((shot) => shot.dialogue.trim().length > 0).length,
    [shots],
  );

  const tickStep = useMemo(() => {
    if (totalDuration <= 12) return 1;
    if (totalDuration <= 30) return 2;
    if (totalDuration <= 60) return 5;
    if (totalDuration <= 180) return 10;
    return 30;
  }, [totalDuration]);

  const ticks = useMemo(() => {
    if (totalDuration <= 0) return [];
    const list: number[] = [];
    for (let time = 0; time <= totalDuration + 0.0001; time += tickStep) {
      const clamped = Math.min(time, totalDuration);
      const previous = list[list.length - 1];
      if (previous === undefined || clamped - previous > 0.001) {
        list.push(clamped);
      }
    }
    if (list.length === 0 || (list[list.length - 1] ?? 0) < totalDuration - 0.001) {
      list.push(totalDuration);
    }
    return list;
  }, [totalDuration, tickStep]);

  const pxPerSecond =
    totalDuration > 0 ? Math.max(28, Math.min(84, 760 / totalDuration)) : 40;
  const timelineWidth = Math.max(760, Math.ceil(totalDuration * pxPerSecond));

  /* Keep active episode aligned with store */
  useEffect(() => {
    if (episode && episode.id !== activeEpisodeId) {
      setActiveEpisodeId(episode.id);
    }
  }, [episode, activeEpisodeId, setActiveEpisodeId]);

  /* Reset transport when switching episodes */
  useEffect(() => {
    setPlayheadValue(0);
    setActiveIndex(0);
    setIsPlaying(false);
    setSeekNonce((value) => value + 1);
  }, [episode?.id]);

  /* Load active episode render jobs on mount and episode switch */
  useEffect(() => {
    if (episode?.id) void loadEpisodeJobs(episode.id);
  }, [episode?.id, loadEpisodeJobs]);

  /* Reset pending BGM commit when switching episodes */
  useEffect(() => {
    lastCommittedVolumeRef.current = null;
  }, [episode?.id]);

  /* Sync BGM volume from episode */
  useEffect(() => {
    if (!episode) return;
    setBgmVolume(episode.bgmVolume);
    if (
      lastCommittedVolumeRef.current !== null &&
      Math.abs(lastCommittedVolumeRef.current - episode.bgmVolume) > 0.005
    ) {
      lastCommittedVolumeRef.current = null;
    }
  }, [episode?.id, episode?.bgmVolume]);

  /* Keep active shot index in sync with shots / duration changes */
  useEffect(() => {
    if (shots.length === 0) {
      setActiveIndex(-1);
      return;
    }
    const next = indexAtTime(getPlayhead());
    setActiveIndex((previous) => (previous === next ? previous : next));
  }, [shots, indexAtTime]);

  /* Sync duration draft with current shot */
  useEffect(() => {
    if (currentShot) {
      setDurationDraft(String(currentShot.durationSec));
    } else {
      setDurationDraft('');
    }
  }, [currentShot?.id, currentShot?.durationSec]);

  /* Sync trim in/out drafts with current shot */
  useEffect(() => {
    if (currentShot) {
      setTrimStartDraft(
        currentShot.trimStartSec != null ? String(currentShot.trimStartSec) : '',
      );
      setTrimEndDraft(
        currentShot.trimEndSec != null ? String(currentShot.trimEndSec) : '',
      );
    } else {
      setTrimStartDraft('');
      setTrimEndDraft('');
    }
  }, [currentShot?.id, currentShot?.trimStartSec, currentShot?.trimEndSec]);

  /* Clamp playhead / stop when timeline empties */
  useEffect(() => {
    if (totalDuration <= 0) {
      setPlayheadValue(0);
      setIsPlaying(false);
      setActiveIndex(-1);
      return;
    }
    const current = getPlayhead();
    if (current > totalDuration + 0.001) {
      setPlayheadValue(totalDuration);
      setActiveIndex(indexAtTime(totalDuration));
    }
  }, [totalDuration, indexAtTime]);

  /*
   * requestAnimationFrame previsualization playback. The playhead itself lives
   * in the lightweight playhead store; only the active shot index is lifted
   * into component state and it changes at most once per shot cut.
   */
  useEffect(() => {
    if (!isPlaying || totalDuration <= 0) return undefined;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = Math.min(0.25, Math.max(0, (now - last) / 1000));
      last = now;
      const next = Math.min(totalDuration, getPlayhead() + delta);
      setPlayheadValue(next);
      const nextIndex = indexAtTime(next);
      setActiveIndex((previous) =>
        previous === nextIndex ? previous : nextIndex,
      );
      if (next >= totalDuration - 0.001) {
        setIsPlaying(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, totalDuration, indexAtTime]);

  /* Sync HTMLMediaElement playback to playhead / current shot */
  useEffect(() => {
    const trimStart = Math.max(0, currentShot?.trimStartSec ?? 0);
    const rawTrimEnd = currentShot?.trimEndSec;
    const trimEnd =
      typeof rawTrimEnd === 'number' &&
      Number.isFinite(rawTrimEnd) &&
      rawTrimEnd > trimStart
        ? rawTrimEnd
        : undefined;
    const offset = Math.max(0, getPlayhead() - currentStart);
    let mediaTarget = trimStart + offset;
    if (trimEnd !== undefined) {
      mediaTarget = Math.min(mediaTarget, Math.max(trimStart, trimEnd - 0.05));
    }
    const applyMedia = (element: HTMLMediaElement | null) => {
      if (!element) return;
      try {
        const mediaDuration = Number.isFinite(element.duration) ? element.duration : null;
        const target =
          mediaDuration && mediaDuration > 0
            ? Math.min(mediaTarget, Math.max(0, mediaDuration - 0.05))
            : mediaTarget;
        if (Math.abs(element.currentTime - target) > 0.08) {
          element.currentTime = target;
        }
        if (isPlaying) {
          void element.play().catch(() => {
            /* autoplay may be blocked; preview timeline still runs */
          });
        } else {
          element.pause();
        }
      } catch {
        /* media metadata may not be ready yet */
      }
    };
    applyMedia(videoRef.current);
    applyMedia(audioRef.current);
    // The playhead is read imperatively so playback ticks do not re-run this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isPlaying,
    currentShot?.id,
    currentShot?.videoUrl,
    currentShot?.audioUrl,
    currentShot?.trimStartSec,
    currentShot?.trimEndSec,
    currentStart,
    seekNonce,
  ]);

  /* Keep BGM preview audio volume in sync with the slider */
  useEffect(() => {
    const element = bgmAudioRef.current;
    if (!element) return;
    element.volume = Math.min(1, Math.max(0, bgmVolume));
  }, [bgmVolume, episode?.bgmUrl, episode?.id]);

  /* Play / seek the real BGM <audio> element alongside preview playback */
  useEffect(() => {
    const element = bgmAudioRef.current;
    if (!element) return;
    try {
      const mediaDuration =
        Number.isFinite(element.duration) && element.duration > 0
          ? element.duration
          : null;
      const cur = getPlayhead();
      const target = mediaDuration ? cur % mediaDuration : 0;
      if (Math.abs(element.currentTime - target) > 0.35) {
        element.currentTime = target;
      }
      element.volume = Math.min(1, Math.max(0, bgmVolume));
      if (isPlaying) {
        void element.play().catch(() => {
          /* browser autoplay policy may block audio until user gesture */
        });
      } else {
        element.pause();
      }
    } catch {
      /* metadata may not be ready yet */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, episode?.bgmUrl, episode?.id, seekNonce]);

  /* Poll active MP4 render job only when WS is disconnected */
  useEffect(() => {
    if (wsStatus === 'connected') return undefined;
    const job = mp4Job;
    if (!job || (job.status !== 'queued' && job.status !== 'running')) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      void refreshRenderJob(job.id);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [wsStatus, mp4Job?.id, mp4Job?.status, refreshRenderJob]);

  /* Release any director-takeover lock on unmount / shot change */
  useEffect(
    () => () => {
      const held = heldShotLockRef.current;
      if (held) {
        heldShotLockRef.current = null;
        releaseLock('shot', held);
        clearActiveEntity('shot', held);
      }
    },
    [releaseLock, clearActiveEntity],
  );

  useEffect(() => {
    const held = heldShotLockRef.current;
    if (held && held !== currentShot?.id) {
      heldShotLockRef.current = null;
      releaseLock('shot', held);
      clearActiveEntity('shot', held);
    }
  }, [currentShot?.id, releaseLock, clearActiveEntity]);

  /* If a shot was deleted, keep lock ref clean */
  useEffect(() => {
    const held = heldShotLockRef.current;
    if (held && !shots.some((shot) => shot.id === held)) {
      heldShotLockRef.current = null;
      releaseLock('shot', held);
      clearActiveEntity('shot', held);
    }
  }, [shots, releaseLock, clearActiveEntity]);

  const seekTo = (seconds: number) => {
    if (totalDuration <= 0) {
      setPlayheadValue(0);
      setActiveIndex(-1);
      return;
    }
    const target = Math.max(0, Math.min(totalDuration, seconds));
    setPlayheadValue(target);
    setActiveIndex((previous) => {
      const next = indexAtTime(target);
      return previous === next ? previous : next;
    });
    setSeekNonce((value) => value + 1);
  };

  const togglePlay = () => {
    if (totalDuration <= 0 || !currentShot) return;
    if (!isPlaying && getPlayhead() >= totalDuration - 0.01) {
      seekTo(0);
    }
    setIsPlaying((value) => !value);
  };

  const goPrev = () => {
    if (!currentShot) return;
    const offset = getPlayhead() - currentStart;
    if (offset > 0.4 || currentIndex === 0) {
      seekTo(currentStart);
    } else {
      const target = Math.max(0, currentIndex - 1);
      seekTo(starts[target] ?? 0);
    }
  };

  const goNext = () => {
    if (!currentShot) return;
    if (currentIndex + 1 >= shots.length) {
      seekTo(totalDuration);
      setIsPlaying(false);
      return;
    }
    seekTo(starts[currentIndex + 1] ?? totalDuration);
  };

  const handleClipClick = (start: number) => {
    if (isPlaying) setIsPlaying(false);
    seekTo(start);
  };

  const scrubFromClientX = (clientX: number) => {
    const element = timelineContentRef.current;
    if (!element || totalDuration <= 0) return;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const target = ratio * totalDuration;
    setPlayheadValue(target);
    const next = indexAtTime(target);
    setActiveIndex((previous) => (previous === next ? previous : next));
    setSeekNonce((value) => value + 1);
  };

  const handleScrubDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || totalDuration <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (isPlaying) setIsPlaying(false);
    scrubActiveRef.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    scrubFromClientX(event.clientX);
  };

  const handleScrubMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!scrubActiveRef.current) return;
    scrubFromClientX(event.clientX);
  };

  const handleScrubUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!scrubActiveRef.current) return;
    scrubActiveRef.current = false;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  const handleTrackDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, input')) return;
    handleScrubDown(event);
  };

  const commitBgmVolume = async (value: number) => {
    if (!episode) return;
    const rounded = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
    if (Math.abs(rounded - episode.bgmVolume) < 0.005) return;
    if (lastCommittedVolumeRef.current === rounded) return;
    lastCommittedVolumeRef.current = rounded;
    let updated: Episode | null = null;
    try {
      updated = await updateEpisode(
        episode.id,
        { bgmVolume: rounded },
        { silent: true },
      );
    } catch {
      updated = null;
    }
    if (!updated) {
      if (lastCommittedVolumeRef.current === rounded) {
        lastCommittedVolumeRef.current = null;
      }
      return;
    }
    lastCommittedVolumeRef.current = updated.bgmVolume;
    pushToast({
      tone: 'success',
      message: `本集氛围音乐音量已调整为 ${Math.round(rounded * 100)}%`,
    });
  };

  const handleEpisodeChange = (nextEpisodeId: string) => {
    if (!episode || nextEpisodeId === episode.id) return;
    setIsPlaying(false);
    setPlayheadValue(0);
    setActiveIndex(0);
    setSeekNonce((value) => value + 1);
    setActiveEpisodeId(nextEpisodeId);
    selectShot(null);
  };

  const handleBgmFile = async (file: File | null | undefined) => {
    if (!episode || !file || uploadingBgm) return;
    if (
      !file.type.startsWith('audio/') &&
      !/\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(file.name)
    ) {
      pushToast({
        tone: 'warning',
        message: '请选择音频文件（支持 MP3 / WAV / M4A / OGG）。',
      });
      return;
    }
    setUploadingBgm(true);
    try {
      const uploaded = await uploadFile(file);
      if (!uploaded) return;
      const updated = await updateEpisode(
        episode.id,
        { bgmUrl: uploaded.url, bgmName: file.name },
        { silent: true },
      );
      if (updated) {
        pushToast({
          tone: 'success',
          message: `已挂载本集 BGM 音频：${file.name}`,
        });
      }
    } finally {
      setUploadingBgm(false);
      if (bgmInputRef.current) bgmInputRef.current.value = '';
    }
  };

  const handleBgmClear = async () => {
    if (!episode || uploadingBgm || !episode.bgmUrl) return;
    setUploadingBgm(true);
    try {
      const updated = await updateEpisode(
        episode.id,
        { bgmUrl: null, bgmName: null },
        { silent: true },
      );
      if (updated) {
        pushToast({ tone: 'info', message: '已清除本集 BGM 音频。' });
      }
    } finally {
      setUploadingBgm(false);
    }
  };

  const adjustDuration = (delta: number) => {
    if (!currentShot) return;
    const base = Number.parseFloat(durationDraft);
    const current = Number.isFinite(base) ? base : currentShot.durationSec;
    setDurationDraft(String(clampDuration(current + delta)));
  };

  const parsedDuration = Number.parseFloat(durationDraft);
  const clampedDraft = Number.isFinite(parsedDuration)
    ? clampDuration(parsedDuration)
    : currentShot?.durationSec ?? 0.5;
  const durationDirty = currentShot
    ? Math.abs(clampedDraft - currentShot.durationSec) > 0.01
    : false;
  const durationRangeMax = currentShot
    ? Math.max(
        15,
        Math.ceil((Math.max(currentShot.durationSec, clampedDraft) + 2) / 5) * 5,
      )
    : 15;

  const handleSaveDuration = async () => {
    if (!currentShot || savingDuration) return;
    if (otherLock) {
      pushToast({
        tone: 'warning',
        message: '镜头正被其他成员锁定，请等待释放或由导演强制接管。',
      });
      return;
    }
    if (!Number.isFinite(parsedDuration)) {
      pushToast({ tone: 'warning', message: '请输入有效的镜头时长（0.5 - 120 秒）。' });
      return;
    }
    if (!durationDirty) {
      setDurationDraft(String(currentShot.durationSec));
      return;
    }
    setSavingDuration(true);
    const updated = await updateShot(
      currentShot.id,
      { durationSec: clampedDraft },
      {
        successMessage: `镜头时长已调整为 ${clampedDraft.toFixed(1)}s，时间轴已实时同步`,
      },
    );
    setSavingDuration(false);
    if (updated) {
      setDurationDraft(String(updated.durationSec));
    }
  };

  const trimDirty = currentShot
    ? trimStartDraft.trim() !==
        (currentShot.trimStartSec != null ? String(currentShot.trimStartSec) : '') ||
      trimEndDraft.trim() !==
        (currentShot.trimEndSec != null ? String(currentShot.trimEndSec) : '')
    : false;

  const handleSaveTrim = async () => {
    if (!currentShot || savingTrim) return;
    if (otherLock) {
      pushToast({
        tone: 'warning',
        message: '镜头正被其他成员锁定，请等待释放或由导演强制接管。',
      });
      return;
    }
    const rawStart = trimStartDraft.trim();
    const rawEnd = trimEndDraft.trim();
    const start = rawStart === '' ? null : Number(rawStart);
    const end = rawEnd === '' ? null : Number(rawEnd);
    if (
      (start !== null && (!Number.isFinite(start) || start < 0 || start > 120)) ||
      (end !== null && (!Number.isFinite(end) || end < 0 || end > 120))
    ) {
      pushToast({
        tone: 'warning',
        message: '请输入 0 到 120 秒之间的有效入点 / 出点（留空表示不裁切）。',
      });
      return;
    }
    if (start !== null && end !== null && end <= start) {
      pushToast({ tone: 'warning', message: '视频出点必须大于入点。' });
      return;
    }
    if (!trimDirty) return;
    setSavingTrim(true);
    const updated = await updateShot(
      currentShot.id,
      { trimStartSec: start, trimEndSec: end },
      {
        successMessage:
          start === null && end === null
            ? '已清除视频裁切，使用完整片段'
            : `视频裁切已保存：入点 ${start ?? 0}s → 出点 ${end ?? '结尾'}${end !== null ? 's' : ''}`,
      },
    );
    setSavingTrim(false);
    if (updated) {
      setTrimStartDraft(
        updated.trimStartSec != null ? String(updated.trimStartSec) : '',
      );
      setTrimEndDraft(
        updated.trimEndSec != null ? String(updated.trimEndSec) : '',
      );
    }
  };

  const handleTakeover = () => {
    if (!currentShot) return;
    if (identity.role !== 'director') {
      pushToast({ tone: 'warning', message: '仅导演角色可强制接管镜头编辑权。' });
      return;
    }
    const sent = acquireLock('shot', currentShot.id, true);
    if (!sent) {
      pushToast({ tone: 'warning', message: '实时协作未连接，无法接管编辑锁。' });
      return;
    }
    const previous = heldShotLockRef.current;
    if (previous && previous !== currentShot.id) {
      releaseLock('shot', previous);
      clearActiveEntity('shot', previous);
    }
    heldShotLockRef.current = currentShot.id;
    setActiveEntity('shot', currentShot.id);
  };

  const handleStartExport = async () => {
    if (!episode || startingExport) return;
    setExportError('');
    setStartingExport(true);
    try {
      const job = await startEpisodeMp4Export(episode.id, exportOptions);
      if (!job) {
        setExportError(
          '无法启动 FFmpeg 导出任务，请确认服务端已安装 ffmpeg 且实时连接正常。',
        );
      }
    } finally {
      setStartingExport(false);
    }
  };

  if (!bundle || !project || !episode) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-[#101012]">
        <StageHeader
          step={7}
          title="合成导出"
          subtitle="多轨预演 · 单镜裁切 · FFmpeg 合成与成片交付"
          badge={
            <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#2A2A2F] bg-[#1C1C1F] px-2 py-0.5 text-[10px] font-medium text-[#A1A1AA]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#6E6E76]" />
              待补齐
            </span>
          }
        />
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="panel max-w-md p-8 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]">
              <Film className="h-6 w-6" />
            </div>
            <h2 className="text-base font-bold text-[#EAEAE6]">暂无可剪辑的剧集</h2>
            <p className="mt-1.5 text-xs leading-5 text-[#A1A1AA]">
              先到「剧本工坊」创建剧集并在「分镜导演台」添加镜头，即可在这里预演、剪辑并合成成片。
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('script')}
              className="btn btn-primary btn-sm mt-4"
            >
              前往剧本工坊
            </button>
          </div>
        </div>
      </div>
    );
  }

  const srtUrl = api.exportUrl(episode.id, 'srt');
  const csvUrl = api.exportUrl(episode.id, 'shotlist');
  const htmlUrl = api.exportUrl(episode.id, 'storyboard-html');

  const screenStyle: CSSProperties =
    project.aspectRatio === '16:9'
      ? { aspectRatio: '16 / 9', width: 'min(100%, 720px)' }
      : {
          aspectRatio: project.aspectRatio === '3:4' ? '3 / 4' : '9 / 16',
          height: 'clamp(240px, 38vh, 380px)',
          maxWidth: '100%',
        };

  const readinessItems = [
    {
      label: '镜头与总时长',
      ok: shots.length > 0,
      blocking: true,
      detail:
        shots.length > 0
          ? `${shots.length} 个镜头 · 总时长 ${formatTimecode(totalDuration)}`
          : '尚未添加镜头，无法合成成片',
    },
    {
      label: '镜头视频素材',
      ok: shots.every((shot) => Boolean(shot.videoUrl)),
      blocking: false,
      detail: shots.every((shot) => Boolean(shot.videoUrl))
        ? '全部镜头已有生成或上传的视频'
        : `${shots.filter((shot) => !shot.videoUrl).length} 个镜头缺失视频，导出时将用首帧运镜或占位画面补齐`,
    },
    {
      label: '角色配音',
      ok: shots.every((shot) => !shot.dialogue.trim() || Boolean(shot.audioUrl)),
      blocking: false,
      detail: shots.every((shot) => !shot.dialogue.trim() || Boolean(shot.audioUrl))
        ? '全部有台词镜头均已配置配音'
        : `${shots.filter((shot) => shot.dialogue.trim() && !shot.audioUrl).length} 个有台词镜头缺配音`,
    },
    {
      label: 'BGM 氛围音乐',
      ok: !exportOptions.includeBgm || Boolean(episode.bgmUrl),
      blocking: false,
      detail: episode.bgmUrl
        ? `已挂载：${episode.bgmName || '本集 BGM 音频'}`
        : exportOptions.includeBgm
          ? '未挂载 BGM 音频（可在 A2 轨上传）'
          : '已在导出参数中关闭 BGM 混音',
    },
    {
      label: '中文字幕轨',
      ok: dialogueCount > 0 || !exportOptions.burnSubtitles,
      blocking: false,
      detail:
        dialogueCount > 0
          ? `${dialogueCount} 条对白字幕`
          : exportOptions.burnSubtitles
            ? '本集暂无对白字幕'
            : '已关闭字幕烧录',
    },
  ];
  const readinessWarnings = readinessItems.filter(
    (item) => !item.ok && !item.blocking,
  ).length;

  const openExportQualityGate = () => {
    window.dispatchEvent(
      new CustomEvent('drama:open-quality-gate', {
        detail: { stage: 'timeline' },
      }),
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#101012]">
      <StageHeader
        step={7}
        title="合成导出"
        subtitle="多轨预演 · 单镜裁切 · FFmpeg 合成与成片交付"
        badge={
          exportCompleted ? (
            <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#4EA87E]/40 bg-[#4EA87E]/10 px-2 py-0.5 text-[10px] font-medium text-[#4EA87E]">
              <CheckCircle2 className="h-3 w-3" />
              已导出
            </span>
          ) : canExport ? (
            <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#D99B38]/35 bg-[#D99B38]/10 px-2 py-0.5 text-[10px] font-medium text-[#D99B38]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#D99B38]" />
              可导出
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#2A2A2F] bg-[#1C1C1F] px-2 py-0.5 text-[10px] font-medium text-[#A1A1AA]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#6E6E76]" />
              待补齐
            </span>
          )
        }
        secondaryActions={
          <button
            type="button"
            onClick={openExportQualityGate}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#2A2A2F] bg-[#1C1C1F] px-2.5 text-[11px] font-medium text-[#A1A1AA] transition hover:border-[#3A3A42] hover:text-[#EAEAE6]"
            title="打开导出阶段质量门检查"
          >
            <ShieldCheck className="h-3 w-3" />
            导出质检
          </button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1520px] space-y-4 px-4 py-4 lg:px-6">
        <input
          ref={bgmInputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac"
          className="hidden"
          onChange={(event) => void handleBgmFile(event.target.files?.[0])}
        />
        {/* Preview monitor */}
        <section className="panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-studio-border/70 bg-black/25 px-4 py-2.5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]">
                <Film className="h-4 w-4" />
              </span>
              <div>
                <div className="eyebrow">Preview Monitor</div>
                <div className="text-xs font-bold text-[#EAEAE6]">实时预演监视器</div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#A1A1AA]">
              <span className="rounded-md border border-studio-border bg-black/30 px-2 py-1">
                {aspectShortLabel(project.aspectRatio)}
              </span>
              <select
                value={episode.id}
                onChange={(event) => handleEpisodeChange(event.target.value)}
                className="studio-input max-w-[190px] !py-1 text-[10px]"
                aria-label="切换分集"
                title="切换当前剪辑分集"
              >
                {episodes.map((item) => (
                  <option key={item.id} value={item.id}>
                    第 {item.episodeNumber} 集 · {item.title}
                  </option>
                ))}
              </select>
              <span className="rounded-md border border-studio-border bg-black/30 px-2 py-1">
                第 {episode.episodeNumber} 集 · {shots.length} 镜 ·{' '}
                <span className="timecode text-[#D99B38]">
                  {formatTimecode(totalDuration)}
                </span>
              </span>
            </div>
          </div>

          <div className="cinema-grid relative flex min-h-[320px] items-center justify-center overflow-hidden bg-[#0B0B0D] px-4 py-5">
            <div
              className="relative overflow-hidden rounded-xl border border-[#D99B38]/25 bg-black shadow-[0_0_0_1px_rgba(0,0,0,0.75),0_30px_80px_-30px_rgba(0,0,0,1)]"
              style={screenStyle}
            >
              {currentShot ? (
                currentShot.videoUrl ? (
                  <video
                    ref={videoRef}
                    key={`${currentShot.id}:${currentShot.videoUrl}`}
                    src={mediaUrl(currentShot.videoUrl)}
                    poster={mediaUrl(currentShot.startFrameUrl) || undefined}
                    playsInline
                    muted={videoMuted}
                    preload="metadata"
                    className="h-full w-full object-cover"
                  />
                ) : currentShot.startFrameUrl ? (
                  <img
                    src={mediaUrl(currentShot.startFrameUrl)}
                    alt={currentShot.title}
                    loading="eager"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#101012] px-4 text-center text-[#6E6E76]">
                    <Clapperboard className="h-8 w-8 opacity-55" />
                    <span className="text-[10px] tracking-[0.22em] uppercase">
                      No Frame
                    </span>
                    <span className="line-clamp-2 max-w-[85%] text-[10px] leading-4 text-[#6E6E76]">
                      {currentShot.visualPrompt || currentShot.title}
                    </span>
                  </div>
                )
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[#6E6E76]">
                  <Film className="h-8 w-8 opacity-50" />
                  <span className="text-[11px] text-[#6E6E76]">
                    本集暂无镜头可预演
                  </span>
                </div>
              )}

              {currentShot ? (
                <>
                  {/* Top HUD: flex row keeps shot info and status pill from ever overlapping */}
                  <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/30 to-transparent px-2.5 py-2">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#D99B38]/35 bg-black/65 px-2 py-1 backdrop-blur-sm">
                        <span className="timecode text-[10px] font-bold whitespace-nowrap text-[#D99B38]">
                          SHOT #{pad2(currentIndex + 1)}
                        </span>
                      </span>
                      <span className="min-w-0 truncate rounded-md border border-white/10 bg-black/65 px-2 py-1 text-[10px] font-medium text-[#EAEAE6] backdrop-blur-sm">
                        {shotSizeLabel(currentShot.shotSize)}
                      </span>
                    </div>
                    {isPlaying ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#D16B7A]/40 bg-black/65 px-2 py-1 text-[9px] font-bold tracking-wider whitespace-nowrap text-[#D16B7A] backdrop-blur-sm">
                        <span className="live-dot bg-[#D16B7A]" />
                        PLAYING
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-md border border-white/10 bg-black/65 px-2 py-1 text-[9px] font-semibold whitespace-nowrap text-[#A1A1AA] backdrop-blur-sm">
                        PAUSED
                      </span>
                    )}
                  </div>

                  {/* Bottom HUD: subtitle and metadata bar stack in normal flow, so they cannot overlap */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2.5 pt-8 pb-2">
                    {currentShot.dialogue ? (
                      <div className="flex justify-center">
                        <div className="line-clamp-3 max-w-full rounded-lg border border-white/10 bg-black/70 px-2.5 py-1.5 text-center backdrop-blur-sm">
                          {speakerName ? (
                            <span className="mr-1 text-[10px] font-bold text-[#D99B38]">
                              {speakerName}：
                            </span>
                          ) : null}
                          <span className="text-[12px] leading-5 font-semibold break-words text-[#EAEAE6]">
                            {currentShot.dialogue}
                          </span>
                          {currentShot.emotion ? (
                            <span className="ml-1.5 text-[9px] text-[#A1A1AA]">
                              （{currentShot.emotion}）
                            </span>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate text-[10px] text-[#A1A1AA]/90">
                        {currentShot.title}
                      </span>
                      <span className="timecode shrink-0 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap tabular-nums text-[#EAEAE6]">
                        <PlayheadTimecode /> / {formatTimecode(totalDuration)}
                      </span>
                    </div>
                  </div>
                </>
              ) : null}

              {currentShot?.audioUrl ? (
                <audio
                  ref={audioRef}
                  key={`${currentShot.id}:${currentShot.audioUrl}`}
                  src={mediaUrl(currentShot.audioUrl)}
                  preload="auto"
                  className="hidden"
                />
              ) : null}

              {episode.bgmUrl ? (
                <audio
                  ref={bgmAudioRef}
                  key={episode.bgmUrl}
                  src={mediaUrl(episode.bgmUrl)}
                  loop
                  preload="auto"
                  className="hidden"
                />
              ) : null}
            </div>
          </div>

          {/* Transport controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-studio-border/70 bg-black/30 px-4 py-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={goPrev}
                disabled={!currentShot}
                className="btn btn-secondary btn-sm !px-2.5"
                title="上一镜"
                aria-label="上一镜"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                disabled={!currentShot || totalDuration <= 0}
                className="btn btn-primary btn-sm min-w-[104px] justify-center"
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                {isPlaying ? '暂停预演' : '播放本集'}
              </button>
              <button
                type="button"
                onClick={goNext}
                disabled={!currentShot}
                className="btn btn-secondary btn-sm !px-2.5"
                title="下一镜"
                aria-label="下一镜"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setVideoMuted((value) => !value)}
                className="btn btn-secondary btn-sm !px-2.5"
                aria-pressed={!videoMuted}
                title={videoMuted ? '开启视频原声' : '静音视频原声'}
              >
                {videoMuted ? (
                  <VolumeX className="h-3.5 w-3.5 text-[#A1A1AA]" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-[#4EA87E]" />
                )}
                <span className="hidden sm:inline">
                  原声{videoMuted ? '关' : '开'}
                </span>
              </button>
              {currentShot?.audioUrl && !videoMuted ? (
                <button
                  type="button"
                  onClick={() => setVideoMuted(true)}
                  className="hidden rounded-md border border-[#D99B38]/35 bg-[#D99B38]/10 px-2 py-1 text-[10px] text-[#D99B38] hover:border-[#D99B38]/60 md:inline-flex"
                  title="当前镜头已有独立配音，静音视频原声可避免串音"
                >
                  已有独立配音 · 建议静音原声
                </button>
              ) : null}
            </div>

            <div className="flex min-w-[220px] flex-1 items-center justify-center gap-3">
              <PlayheadTimecode className="timecode text-sm font-bold text-[#D99B38]" />
              <TimelineProgressSlider
                totalDuration={totalDuration}
                isPlaying={isPlaying}
                onSeek={seekTo}
                onPause={() => setIsPlaying(false)}
              />
              <span className="timecode text-xs text-[#6E6E76]">
                {formatTimecode(totalDuration)}
              </span>
            </div>

            <div className="flex items-center gap-2 text-[10px] text-[#6E6E76]">
              {currentShot ? (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                    STATUS_UI[currentShot.status].badge,
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      STATUS_UI[currentShot.status].dot,
                    )}
                  />
                  {shotStatusLabel(currentShot.status)}
                </span>
              ) : null}
              <span className="timecode">
                当前镜 #{currentShot ? pad2(currentIndex + 1) : '--'}
              </span>
            </div>
          </div>
        </section>

        {/* Timeline + clip adjust */}
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_280px]">
          <section className="panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-studio-border/70 bg-black/20 px-4 py-2.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#4EA87E]/25 bg-[#4EA87E]/10 text-[#4EA87E]">
                  <Clapperboard className="h-4 w-4" />
                </span>
                <div>
                  <div className="eyebrow">Non-Linear Editor</div>
                  <div className="text-xs font-bold text-[#EAEAE6]">
                    多轨非线性时间轴 NLE
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#6E6E76]">
                <span>点击 / 拖拽红色播放头定位</span>
                <span className="text-[#6E6E76]">·</span>
                <span>点击 V1 片段定位并微调时长</span>
              </div>
            </div>

            <div className="flex">
              {/* Track labels */}
              <div className="w-[108px] shrink-0 border-r border-studio-border/80 bg-black/30">
                <div className="h-7 border-b border-studio-border/70" />
                <TrackLabel
                  className="h-[92px]"
                  icon={<Film className="h-3.5 w-3.5 text-[#D99B38]" />}
                  title="V1 视频/分镜"
                  subtitle={`${shots.length} 个镜头`}
                />
                <TrackLabel
                  className="h-[68px]"
                  icon={<Mic className="h-3.5 w-3.5 text-[#4EA87E]" />}
                  title="A1 角色配音"
                  subtitle={`${audioCount} 段配音`}
                />
                <TrackLabel
                  className="h-[56px]"
                  icon={<Volume2 className="h-3.5 w-3.5 text-[#D99B38]" />}
                  title="A2 氛围音乐"
                  subtitle={`音量 ${Math.round(bgmVolume * 100)}%`}
                />
                <TrackLabel
                  className="h-[52px]"
                  icon={<FileText className="h-3.5 w-3.5 text-[#4EA87E]" />}
                  title="T1 字幕轨"
                  subtitle={`${dialogueCount} 段字幕`}
                />
              </div>

              {/* Scrollable timeline */}
              <div className="min-w-0 flex-1 overflow-x-auto">
                <div
                  ref={timelineContentRef}
                  className="relative select-none"
                  style={{ minWidth: `${timelineWidth}px` }}
                >
                  {/* Ruler */}
                  <div
                    className="relative h-7 cursor-ew-resize border-b border-studio-border/70 bg-black/30"
                    onPointerDown={handleScrubDown}
                    onPointerMove={handleScrubMove}
                    onPointerUp={handleScrubUp}
                    onPointerCancel={handleScrubUp}
                  >
                    {ticks.map((tick, index) => {
                      const left =
                        totalDuration > 0
                          ? Math.min(100, (tick / totalDuration) * 100)
                          : 0;
                      const isLast = index === ticks.length - 1;
                      return (
                        <div
                          key={`${tick}-${index}`}
                          className="pointer-events-none absolute top-0 bottom-0"
                          style={{ left: `${left}%` }}
                        >
                          <div className="h-2 w-px bg-[#3A3A42]" />
                          <span
                            className={cn(
                              'timecode absolute top-2 text-[9px] whitespace-nowrap text-[#6E6E76]',
                              isLast && left > 60 ? 'right-1' : 'left-1',
                            )}
                          >
                            {formatRulerTick(tick)}
                          </span>
                        </div>
                      );
                    })}
                    {ticks.length === 0 ? (
                      <span className="absolute top-1.5 left-2 text-[9px] text-[#6E6E76]">
                        00:00
                      </span>
                    ) : null}
                  </div>

                  {/* Vertical grid lines behind tracks */}
                  <div className="pointer-events-none absolute inset-0 top-7 z-0">
                    {ticks.map((tick, index) => (
                      <div
                        key={`grid-${tick}-${index}`}
                        className="absolute top-0 bottom-0 w-px bg-white/[0.035]"
                        style={{
                          left: `${
                            totalDuration > 0
                              ? Math.min(100, (tick / totalDuration) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    ))}
                  </div>

                  {/* V1 video / shot track */}
                  <div
                    className="relative z-10 h-[92px] border-b border-studio-border-soft/60 bg-black/20"
                    onPointerDown={handleTrackDown}
                    onPointerMove={handleScrubMove}
                    onPointerUp={handleScrubUp}
                    onPointerCancel={handleScrubUp}
                  >
                    {shots.map((shot, index) => {
                      const start = starts[index] ?? 0;
                      const left =
                        totalDuration > 0 ? (start / totalDuration) * 100 : 0;
                      const width =
                        totalDuration > 0
                          ? (shotEffectiveDuration(shot) / totalDuration) * 100
                          : 0;
                      const active = currentShot?.id === shot.id;
                      const lockColor = locksByShotId.get(shot.id);
                      return (
                        <button
                          key={shot.id}
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            handleClipClick(start);
                          }}
                          className={cn(
                            'group absolute top-1.5 bottom-1.5 overflow-hidden rounded-lg border text-left transition',
                            active
                              ? 'z-20 border-[#D99B38]/80 shadow-[0_0_0_1px_rgba(217,155,56,0.22)]'
                              : 'border-studio-border hover:border-[#D99B38]/50',
                          )}
                          style={{
                            left: `${left}%`,
                            width: `${width}%`,
                            ...(lockColor
                              ? {
                                  borderColor: `${lockColor}aa`,
                                  boxShadow: `inset 0 0 0 1px ${lockColor}44`,
                                }
                              : {}),
                          }}
                          title={`#${pad2(index + 1)} ${shot.title} · ${shotSizeLabel(shot.shotSize)} · ${shotEffectiveDuration(shot).toFixed(1)}s`}
                        >
                          {shot.startFrameUrl ? (
                            <img
                              src={mediaUrl(shot.startFrameUrl)}
                              alt={shot.title}
                              loading="eager"
                              draggable={false}
                              className="absolute inset-0 h-full w-full object-cover opacity-70 transition group-hover:opacity-90"
                            />
                          ) : (
                            <div className="absolute inset-0 bg-[#1C1C1F]" />
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-black/25" />
                          <div
                            className={cn(
                              'absolute inset-x-0 bottom-0 h-0.5',
                              STATUS_UI[shot.status].accentBar,
                            )}
                          />
                          <div className="relative flex h-full flex-col justify-between p-1.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="timecode text-[9px] font-bold text-[#D99B38]">
                                #{pad2(index + 1)}
                              </span>
                              {lockColor ? (
                                <Lock
                                  className="h-2.5 w-2.5 shrink-0"
                                  style={{ color: lockColor }}
                                />
                              ) : null}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-[10px] leading-3 font-semibold text-[#EAEAE6]">
                                {shot.title}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1 text-[8px] text-[#A1A1AA]">
                                <span className="timecode shrink-0">
                                  {formatShortDuration(shotEffectiveDuration(shot))}
                                </span>
                                <span className="truncate">
                                  {shotSizeLabel(shot.shotSize)}
                                </span>
                              </div>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                    {shots.length === 0 ? (
                      <div className="flex h-full w-full items-center justify-center text-[10px] text-[#6E6E76]">
                        暂无镜头片段 · 请先在分镜导演台添加镜头
                      </div>
                    ) : null}
                  </div>

                  {/* A1 voice track */}
                  <div
                    className="relative z-10 h-[68px] border-b border-studio-border-soft/60 bg-black/20"
                    onPointerDown={handleTrackDown}
                    onPointerMove={handleScrubMove}
                    onPointerUp={handleScrubUp}
                    onPointerCancel={handleScrubUp}
                  >
                    {shots.map((shot, index) => {
                      if (!shot.audioUrl) return null;
                      const start = starts[index] ?? 0;
                      const left =
                        totalDuration > 0 ? (start / totalDuration) * 100 : 0;
                      const width =
                        totalDuration > 0
                          ? (shotEffectiveDuration(shot) / totalDuration) * 100
                          : 0;
                      const bars = waveforms.get(shot.id) ?? [];
                      const speaker = shot.speakerAssetId
                        ? assetMap.get(shot.speakerAssetId) ?? '旁白'
                        : '旁白';
                      return (
                        <button
                          key={`audio-${shot.id}`}
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            handleClipClick(start);
                          }}
                          className="group absolute top-1.5 bottom-1.5 overflow-hidden rounded-lg border border-[#4EA87E]/35 bg-[#4EA87E]/[0.08] text-left transition hover:border-[#4EA87E]/70"
                          style={{ left: `${left}%`, width: `${width}%` }}
                          title={`配音 · ${speaker}：${shot.dialogue || shot.title}`}
                        >
                          <div className="absolute inset-0 flex items-center gap-[1.5px] px-2 opacity-55">
                            {bars.map((height, barIndex) => (
                              <span
                                key={barIndex}
                                className="min-w-[1px] flex-1 rounded-full bg-[#4EA87E]"
                                style={{ height: `${height}%` }}
                              />
                            ))}
                          </div>
                          <div className="relative flex h-full flex-col justify-center px-2">
                            <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-[#4EA87E]">
                              <Mic className="h-2.5 w-2.5 shrink-0" />
                              <span className="truncate">{speaker}</span>
                            </span>
                            <span className="truncate text-[9px] text-[#EAEAE6]">
                              {shot.dialogue || '（无台词）'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                    {audioCount === 0 ? (
                      <div className="flex h-full w-full items-center justify-center text-[10px] text-[#6E6E76]">
                        尚未生成角色配音 · 可在镜头详情抽屉中一键生成
                      </div>
                    ) : null}
                  </div>

                  {/* A2 BGM track (real uploaded audio) */}
                  <div
                    className="relative z-10 flex h-[56px] items-center border-b border-studio-border-soft/60 bg-black/20"
                    onPointerDown={handleTrackDown}
                    onPointerMove={handleScrubMove}
                    onPointerUp={handleScrubUp}
                    onPointerCancel={handleScrubUp}
                  >
                    <div className="absolute inset-x-0 top-1.5 bottom-1.5 overflow-hidden rounded-lg border border-[#D99B38]/30 bg-[#D99B38]/[0.06]">
                      {episode.bgmUrl ? (
                        <div className="relative flex h-full items-center justify-between gap-2 px-2.5">
                          <span className="inline-flex min-w-0 items-center gap-1.5 text-[10px] font-semibold text-[#D99B38]">
                            <Music className="h-3 w-3 shrink-0" />
                            <span className="truncate">
                              {episode.bgmName || '本集 BGM 音频'}
                            </span>
                          </span>
                          <div
                            className="flex shrink-0 items-center gap-1.5"
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.05}
                              value={bgmVolume}
                              onChange={(event) =>
                                setBgmVolume(Number(event.target.value))
                              }
                              onPointerUp={(event) =>
                                void commitBgmVolume(
                                  Number((event.target as HTMLInputElement).value),
                                )
                              }
                              onKeyUp={(event) =>
                                void commitBgmVolume(
                                  Number((event.target as HTMLInputElement).value),
                                )
                              }
                              onBlur={(event) =>
                                void commitBgmVolume(
                                  Number((event.target as HTMLInputElement).value),
                                )
                              }
                              className="studio-range w-20"
                              aria-label="A2 氛围音乐音量"
                            />
                            <span className="timecode w-8 text-right text-[9px] text-[#D99B38]">
                              {Math.round(bgmVolume * 100)}%
                            </span>
                            <button
                              type="button"
                              onClick={() => bgmInputRef.current?.click()}
                              disabled={uploadingBgm}
                              className="rounded-md border border-[#D99B38]/35 bg-black/30 p-1 text-[#D99B38] transition hover:border-[#D99B38]/70"
                              title="更换 BGM 音频"
                              aria-label="更换 BGM 音频"
                            >
                              {uploadingBgm ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Upload className="h-3 w-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleBgmClear()}
                              disabled={uploadingBgm}
                              className="rounded-md border border-[#D16B7A]/30 bg-black/30 p-1 text-[#DE95A0] transition hover:border-[#D16B7A]/70"
                              title="清除 BGM 音频"
                              aria-label="清除 BGM 音频"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex h-full items-center justify-between gap-2 px-2.5">
                          <span className="inline-flex min-w-0 items-center gap-1.5 text-[10px] text-[#A1A1AA]">
                            <Music className="h-3 w-3 shrink-0 text-[#D99B38]" />
                            <span className="truncate">
                              尚未上传本集 BGM 音频（MP3 / WAV / M4A）
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => bgmInputRef.current?.click()}
                            disabled={uploadingBgm}
                            className="btn btn-secondary btn-xs shrink-0"
                          >
                            {uploadingBgm ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Upload className="h-3 w-3 text-[#D99B38]" />
                            )}
                            上传 BGM
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* T1 subtitle track */}
                  <div
                    className="relative z-10 h-[52px] bg-black/20"
                    onPointerDown={handleTrackDown}
                    onPointerMove={handleScrubMove}
                    onPointerUp={handleScrubUp}
                    onPointerCancel={handleScrubUp}
                  >
                    {shots.map((shot, index) => {
                      if (!shot.dialogue.trim()) return null;
                      const start = starts[index] ?? 0;
                      const left =
                        totalDuration > 0 ? (start / totalDuration) * 100 : 0;
                      const width =
                        totalDuration > 0
                          ? (shotEffectiveDuration(shot) / totalDuration) * 100
                          : 0;
                      const speaker = shot.speakerAssetId
                        ? assetMap.get(shot.speakerAssetId) ?? ''
                        : '';
                      return (
                        <button
                          key={`sub-${shot.id}`}
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            handleClipClick(start);
                          }}
                          className="group absolute top-1.5 bottom-1.5 overflow-hidden rounded-lg border border-[#4EA87E]/30 bg-[#4EA87E]/[0.07] px-2 text-left transition hover:border-[#4EA87E]/60"
                          style={{ left: `${left}%`, width: `${width}%` }}
                          title={`${speaker ? `${speaker}：` : ''}${shot.dialogue}`}
                        >
                          <span className="block truncate text-[9px] leading-4 font-semibold text-[#4EA87E]">
                            {speaker ? `${speaker}：` : ''}
                            {shot.dialogue}
                          </span>
                          <span className="timecode block text-[8px] text-[#4EA87E]/65">
                            {formatTimecode(start)} →{' '}
                            {formatTimecode(start + shotEffectiveDuration(shot))}
                          </span>
                        </button>
                      );
                    })}
                    {dialogueCount === 0 ? (
                      <div className="flex h-full w-full items-center justify-center text-[10px] text-[#6E6E76]">
                        本集暂无对白字幕片段
                      </div>
                    ) : null}
                  </div>

                  {/* Playhead (isolated subscriber so 60fps playback never re-renders the timeline) */}
                  <TimelinePlayheadMarker
                    totalDuration={totalDuration}
                    onPointerDown={handleScrubDown}
                    onPointerMove={handleScrubMove}
                    onPointerUp={handleScrubUp}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Clip adjust panel */}
          <aside className="panel flex flex-col gap-3 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="eyebrow">Clip Adjust</div>
                <h3 className="text-sm font-bold text-[#EAEAE6]">当前镜头微调</h3>
              </div>
              <span className="timecode rounded-md border border-studio-border bg-black/30 px-1.5 py-0.5 text-[10px] text-[#D99B38]">
                #{currentShot ? pad2(currentIndex + 1) : '--'}
              </span>
            </div>

            {currentShot ? (
              <>
                <div className="rounded-xl border border-studio-border-soft bg-black/25 p-2.5">
                  <div className="line-clamp-1 text-xs font-bold text-[#EAEAE6]">
                    {currentShot.title}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold',
                        STATUS_UI[currentShot.status].badge,
                      )}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          STATUS_UI[currentShot.status].dot,
                        )}
                      />
                      {shotStatusLabel(currentShot.status)}
                    </span>
                    <span className="text-[10px] text-[#6E6E76]">
                      {shotSizeLabel(currentShot.shotSize)} ·{' '}
                      {cameraMoveLabel(currentShot.cameraMove)}
                    </span>
                  </div>
                  <div className="timecode mt-2 flex items-center justify-between text-[10px] text-[#A1A1AA]">
                    <span>{formatTimecode(currentStart)}</span>
                    <span className="text-[#6E6E76]">→</span>
                    <span>
                      {formatTimecode(currentStart + shotEffectiveDuration(currentShot))}
                    </span>
                  </div>
                  {currentShot.dialogue ? (
                    <div className="mt-2 line-clamp-2 border-t border-studio-border-soft pt-2 text-[10px] leading-4 text-[#A1A1AA]">
                      “{currentShot.dialogue}”
                    </div>
                  ) : null}
                </div>

                {otherLock ? (
                  <div
                    className="rounded-xl border px-2.5 py-2"
                    style={{
                      borderColor: `${otherLock.holderColor}55`,
                      backgroundColor: `${otherLock.holderColor}12`,
                    }}
                  >
                    <div
                      className="flex items-center gap-1.5 text-[10px] font-semibold"
                      style={{ color: otherLock.holderColor }}
                    >
                      <span
                        className="live-dot shrink-0"
                        style={{ backgroundColor: otherLock.holderColor }}
                      />
                      <span className="truncate">
                        {formatMemberTag(otherLock.holderRole, otherLock.holderName)} 正在编辑
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="text-[9px] text-[#A1A1AA]">
                        时长微调已被软锁保护
                      </span>
                      {identity.role === 'director' ? (
                        <button
                          type="button"
                          onClick={handleTakeover}
                          className="btn btn-secondary btn-xs"
                        >
                          <LockOpen className="h-3 w-3 text-[#D99B38]" />
                          强制接管
                        </button>
                      ) : (
                        <span className="text-[9px] text-[#6E6E76]">
                          仅导演可接管
                        </span>
                      )}
                    </div>
                  </div>
                ) : null}

                <div>
                  <span className="studio-label !text-[10px]">
                    镜头时长（秒）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => adjustDuration(-0.5)}
                      disabled={
                        Boolean(otherLock) ||
                        savingDuration ||
                        Number(durationDraft) <= 0.5
                      }
                      className="btn btn-secondary btn-xs !px-2"
                      aria-label="时长减少 0.5 秒"
                    >
                      −0.5
                    </button>
                    <input
                      type="number"
                      min={0.5}
                      max={120}
                      step={0.5}
                      value={durationDraft}
                      onChange={(event) => setDurationDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void handleSaveDuration();
                      }}
                      disabled={Boolean(otherLock) || savingDuration}
                      className="studio-input timecode !py-1.5 text-center text-xs"
                      aria-label="镜头时长秒数"
                    />
                    <button
                      type="button"
                      onClick={() => adjustDuration(0.5)}
                      disabled={
                        Boolean(otherLock) ||
                        savingDuration ||
                        Number(durationDraft) >= 120
                      }
                      className="btn btn-secondary btn-xs !px-2"
                      aria-label="时长增加 0.5 秒"
                    >
                      +0.5
                    </button>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={durationRangeMax}
                    step={0.5}
                    value={Math.min(durationRangeMax, clampedDraft)}
                    onChange={(event) =>
                      setDurationDraft(event.target.value)
                    }
                    disabled={Boolean(otherLock) || savingDuration}
                    className="studio-range mt-2 w-full"
                    aria-label="镜头时长滑块"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void handleSaveDuration()}
                  disabled={
                    !durationDirty || savingDuration || Boolean(otherLock)
                  }
                  className="btn btn-primary btn-sm w-full justify-center"
                >
                  {savingDuration ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {savingDuration ? '保存中…' : '保存时长并同步时间轴'}
                </button>

                <div className="rounded-xl border border-studio-border-soft bg-black/25 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="studio-label !mb-0 !text-[10px]">
                      视频入点 / 出点裁切（秒）
                    </span>
                    <span className="text-[9px] text-[#6E6E76]">
                      留空 = 不裁切
                    </span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    <label className="block">
                      <span className="mb-1 block text-[9px] text-[#6E6E76]">
                        入点 trimStartSec
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={120}
                        step={0.1}
                        value={trimStartDraft}
                        onChange={(event) =>
                          setTrimStartDraft(event.target.value)
                        }
                        disabled={Boolean(otherLock) || savingTrim}
                        placeholder="0"
                        className="studio-input timecode !py-1.5 text-center text-[11px]"
                        aria-label="视频入点秒数"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[9px] text-[#6E6E76]">
                        出点 trimEndSec
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={120}
                        step={0.1}
                        value={trimEndDraft}
                        onChange={(event) => setTrimEndDraft(event.target.value)}
                        disabled={Boolean(otherLock) || savingTrim}
                        placeholder={`${currentShot.durationSec}`}
                        className="studio-input timecode !py-1.5 text-center text-[11px]"
                        aria-label="视频出点秒数"
                      />
                    </label>
                  </div>
                  <p className="mt-1.5 text-[9px] leading-4 text-[#6E6E76]">
                    裁切将随镜头保存，并在 FFmpeg 成片合成时生效；出点需大于入点。
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleSaveTrim()}
                    disabled={
                      !trimDirty || savingTrim || Boolean(otherLock)
                    }
                    className="btn btn-secondary btn-xs mt-2 w-full justify-center"
                  >
                    {savingTrim ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3" />
                    )}
                    {savingTrim ? '保存裁切中…' : '保存视频裁切'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    selectShot(currentShot.id);
                    setActiveTab('storyboard');
                  }}
                  className="btn btn-secondary btn-sm w-full justify-center"
                >
                  <Clapperboard className="h-3.5 w-3.5" />
                  在分镜导演台查看详情
                </button>

                <div className="border-t border-studio-border-soft pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="studio-label !mb-0 !text-[10px]">
                      A2 氛围音乐音量
                    </span>
                    <span className="timecode text-[10px] text-[#D99B38]">
                      {Math.round(bgmVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={bgmVolume}
                    onChange={(event) => setBgmVolume(Number(event.target.value))}
                    onPointerUp={(event) =>
                      void commitBgmVolume(
                        Number((event.target as HTMLInputElement).value),
                      )
                    }
                    onKeyUp={(event) =>
                      void commitBgmVolume(
                        Number((event.target as HTMLInputElement).value),
                      )
                    }
                    onBlur={(event) =>
                      void commitBgmVolume(
                        Number((event.target as HTMLInputElement).value),
                      )
                    }
                    className="studio-range mt-2 w-full"
                    aria-label="本集氛围音乐音量"
                  />
                  {episode.bgmUrl ? (
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="truncate text-[10px] text-[#A1A1AA]">
                        {episode.bgmName || '已挂载 BGM 音频'}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => bgmInputRef.current?.click()}
                          disabled={uploadingBgm}
                          className="btn btn-secondary btn-xs"
                        >
                          <Upload className="h-3 w-3" />
                          更换
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleBgmClear()}
                          disabled={uploadingBgm}
                          className="btn btn-secondary btn-xs"
                        >
                          <X className="h-3 w-3" />
                          清除
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => bgmInputRef.current?.click()}
                      disabled={uploadingBgm}
                      className="btn btn-secondary btn-xs mt-2 w-full justify-center"
                    >
                      {uploadingBgm ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Upload className="h-3 w-3 text-[#D99B38]" />
                      )}
                      上传本集 BGM 音频
                    </button>
                  )}
                </div>
              </>
            ) : (
              <p className="rounded-xl border border-dashed border-studio-border px-3 py-5 text-center text-[11px] leading-5 text-[#6E6E76]">
                本集还没有镜头可微调，请先在分镜导演台新增镜头。
              </p>
            )}
          </aside>
        </div>

        {/* Export panel */}
        <section className="panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-studio-border/70 bg-black/20 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]">
                <Download className="h-4 w-4" />
              </span>
              <div>
                <div className="eyebrow">Export & Delivery</div>
                <h2 className="text-sm font-bold text-[#EAEAE6]">
                  成片合成与交付导出
                </h2>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={productionPackUrl(episode.id, 'md')}
                download={`dramamesh-ep${episode.episodeNumber}-production-pack.md`}
                className="btn btn-secondary btn-sm"
                title="下载外部投产包 Markdown（可用于即梦 / 可灵 / ComfyUI / 剪映等外部工具）"
              >
                <FileText className="h-3.5 w-3.5" />
                下载投产包 (.md)
              </a>
              <a
                href={productionPackUrl(episode.id, 'json')}
                download={`dramamesh-ep${episode.episodeNumber}-production-pack.json`}
                className="btn btn-secondary btn-sm"
                title="下载外部投产包 JSON（包含镜头提示词、参考图与剪辑参数）"
              >
                <Download className="h-3.5 w-3.5" />
                投产包 (.json)
              </a>
              <a
                href={mediaUrl(srtUrl)}
                download
                className="btn btn-secondary btn-sm"
                title="下载本集 SRT 字幕文件"
              >
                <FileText className="h-3.5 w-3.5" />
                下载 .srt 字幕
              </a>
              <a
                href={mediaUrl(csvUrl)}
                download
                className="btn btn-secondary btn-sm"
                title="下载本集 CSV 分镜表"
              >
                <Table2 className="h-3.5 w-3.5" />
                下载 .csv 分镜表
              </a>
              <a
                href={mediaUrl(htmlUrl)}
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary btn-sm"
                title="在新标签页打开可打印的可视化分镜板 HTML"
              >
                <Printer className="h-3.5 w-3.5" />
                打印分镜板 HTML
              </a>
              <button
                type="button"
                onClick={() => void handleStartExport()}
                disabled={
                  startingExport || exportRunning || shots.length === 0
                }
                className="btn btn-primary btn-sm"
                title={
                  shots.length === 0
                    ? '请先添加至少一个镜头'
                    : '调用服务端 FFmpeg 合成整集 MP4 成片'
                }
              >
                {startingExport || exportRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Film className="h-3.5 w-3.5" />
                )}
                {startingExport
                  ? '提交导出任务…'
                  : exportRunning
                    ? 'FFmpeg 合成中…'
                    : mp4Job?.status === 'completed'
                      ? '重新合成 MP4 成片'
                      : 'FFmpeg 合成整集 MP4'}
              </button>
            </div>
          </div>

          <div className="space-y-3 p-4">
            <div className="grid gap-3 lg:grid-cols-2">
              {/* Pre-export readiness checklist */}
              <div className="rounded-xl border border-studio-border-soft bg-black/25 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#EAEAE6]">
                    <ListChecks className="h-4 w-4 text-[#4EA87E]" />
                    成片就绪检查清单
                  </div>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                      !canExport
                        ? 'border-[#D16B7A]/35 bg-[#D16B7A]/10 text-[#DE95A0]'
                        : readinessWarnings > 0
                          ? 'border-[#D99B38]/35 bg-[#D99B38]/10 text-[#D99B38]'
                          : 'border-[#4EA87E]/35 bg-[#4EA87E]/10 text-[#4EA87E]',
                    )}
                  >
                    {!canExport
                      ? '暂不可导出'
                      : readinessWarnings > 0
                        ? `${readinessWarnings} 项建议补全`
                        : '全部就绪'}
                  </span>
                </div>
                <ul className="mt-3 space-y-2">
                  {readinessItems.map((item) => (
                    <li key={item.label} className="flex items-start gap-2">
                      {item.ok ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4EA87E]" />
                      ) : (
                        <AlertTriangle
                          className={cn(
                            'mt-0.5 h-3.5 w-3.5 shrink-0',
                            item.blocking ? 'text-[#D16B7A]' : 'text-[#D99B38]',
                          )}
                        />
                      )}
                      <div className="min-w-0">
                        <div
                          className={cn(
                            'text-[11px] font-semibold',
                            item.ok
                              ? 'text-[#EAEAE6]'
                              : item.blocking
                                ? 'text-[#DE95A0]'
                                : 'text-[#D99B38]',
                          )}
                        >
                          {item.label}
                        </div>
                        <div className="text-[10px] leading-4 text-[#6E6E76]">
                          {item.detail}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Export parameter controls */}
              <div className="rounded-xl border border-studio-border-soft bg-black/25 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#EAEAE6]">
                  <Settings2 className="h-4 w-4 text-[#D99B38]" />
                  导出参数配置
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <span className="studio-label !text-[10px]">分辨率</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['1080p', '720p'] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() =>
                            setExportOptions((prev) => ({
                              ...prev,
                              resolution: option,
                            }))
                          }
                          aria-pressed={exportOptions.resolution === option}
                          className={cn(
                            'btn btn-xs justify-center',
                            exportOptions.resolution === option
                              ? 'btn-primary'
                              : 'btn-secondary',
                          )}
                        >
                          {option}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <span className="studio-label !text-[10px]">帧率</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {([30, 25] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() =>
                            setExportOptions((prev) => ({
                              ...prev,
                              fps: option,
                            }))
                          }
                          aria-pressed={exportOptions.fps === option}
                          className={cn(
                            'btn btn-xs justify-center',
                            exportOptions.fps === option
                              ? 'btn-primary'
                              : 'btn-secondary',
                          )}
                        >
                          {option}fps
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() =>
                      setExportOptions((prev) => ({
                        ...prev,
                        burnSubtitles: !prev.burnSubtitles,
                      }))
                    }
                    aria-pressed={exportOptions.burnSubtitles}
                    className="flex items-center justify-between gap-2 rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2 text-left text-[11px] text-[#EAEAE6] transition hover:border-[#D99B38]/40"
                  >
                    <span>烧录中文字幕</span>
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[9px] font-semibold',
                        exportOptions.burnSubtitles
                          ? 'bg-[#4EA87E]/15 text-[#4EA87E]'
                          : 'bg-[#2A2A2F] text-[#A1A1AA]',
                      )}
                    >
                      {exportOptions.burnSubtitles ? '开启' : '关闭'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setExportOptions((prev) => ({
                        ...prev,
                        includeBgm: !prev.includeBgm,
                      }))
                    }
                    aria-pressed={exportOptions.includeBgm}
                    className="flex items-center justify-between gap-2 rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2 text-left text-[11px] text-[#EAEAE6] transition hover:border-[#D99B38]/40"
                  >
                    <span>混入 BGM 氛围音乐</span>
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[9px] font-semibold',
                        exportOptions.includeBgm
                          ? 'bg-[#4EA87E]/15 text-[#4EA87E]'
                          : 'bg-[#2A2A2F] text-[#A1A1AA]',
                      )}
                    >
                      {exportOptions.includeBgm ? '开启' : '关闭'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={!exportOptions.includeBgm}
                    onClick={() =>
                      setExportOptions((prev) => ({
                        ...prev,
                        bgmDucking: !prev.bgmDucking,
                      }))
                    }
                    aria-pressed={exportOptions.bgmDucking}
                    className="flex items-center justify-between gap-2 rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2 text-left text-[11px] text-[#EAEAE6] transition enabled:hover:border-[#D99B38]/40 disabled:opacity-40"
                  >
                    <span>人声闪避（BGM 自动压低）</span>
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[9px] font-semibold',
                        exportOptions.bgmDucking && exportOptions.includeBgm
                          ? 'bg-[#4EA87E]/15 text-[#4EA87E]'
                          : 'bg-[#2A2A2F] text-[#A1A1AA]',
                      )}
                    >
                      {exportOptions.bgmDucking ? '开启' : '关闭'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setExportOptions((prev) => ({
                        ...prev,
                        normalizeLoudness: !prev.normalizeLoudness,
                      }))
                    }
                    aria-pressed={exportOptions.normalizeLoudness}
                    className="flex items-center justify-between gap-2 rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2 text-left text-[11px] text-[#EAEAE6] transition hover:border-[#D99B38]/40 sm:col-span-2"
                  >
                    <span className="flex items-center gap-1.5">
                      <Volume2 className="h-3.5 w-3.5 text-[#4EA87E]" />
                      播音级响度统一 (-16 LUFS)
                    </span>
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[9px] font-semibold',
                        exportOptions.normalizeLoudness
                          ? 'bg-[#4EA87E]/15 text-[#4EA87E]'
                          : 'bg-[#2A2A2F] text-[#A1A1AA]',
                      )}
                    >
                      {exportOptions.normalizeLoudness ? '开启' : '关闭'}
                    </span>
                  </button>
                  <div className="rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2">
                    <div className="text-[10px] text-[#A1A1AA]">
                      配音超长处理
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-1">
                      {(
                        [
                          ['extend', '自动延展镜头'],
                          ['trim', '裁剪配音'],
                        ] as const
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() =>
                            setExportOptions((prev) => ({
                              ...prev,
                              audioOverflow: value,
                            }))
                          }
                          aria-pressed={exportOptions.audioOverflow === value}
                          className={cn(
                            'rounded-md border px-1.5 py-1 text-[10px] font-semibold transition',
                            exportOptions.audioOverflow === value
                              ? 'border-[#D99B38]/50 bg-[#D99B38]/15 text-[#D99B38]'
                              : 'border-studio-border-soft bg-black/30 text-[#A1A1AA] hover:text-[#EAEAE6]',
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <p className="mt-2.5 text-[10px] leading-4 text-[#6E6E76]">
                  当前将按 {exportOptions.resolution} · {exportOptions.fps}fps 输出
                  MP4，以上参数会随导出任务提交至服务端 FFmpeg。
                </p>
              </div>
            </div>

            {exportError ? (
              <div className="flex items-center gap-2 rounded-xl border border-[#D16B7A]/35 bg-[#D16B7A]/10 px-3 py-2 text-[11px] text-[#DE95A0]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {exportError}
              </div>
            ) : null}

            {mp4Job ? (
              <div className="rounded-xl border border-studio-border-soft bg-black/25 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {mp4Job.status === 'completed' ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4EA87E]" />
                    ) : mp4Job.status === 'failed' ? (
                      <AlertTriangle className="h-4 w-4 shrink-0 text-[#D16B7A]" />
                    ) : (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#D99B38]" />
                    )}
                    <span className="text-xs font-bold text-[#EAEAE6]">
                      {mp4Job.status === 'completed'
                        ? '整集成片已生成'
                        : mp4Job.status === 'failed'
                          ? 'FFmpeg 导出失败'
                          : mp4Job.status === 'queued'
                            ? '已进入渲染队列'
                            : 'FFmpeg 正在合成整集短剧…'}
                    </span>
                    {mp4Job.stage ? (
                      <span className="rounded-md border border-studio-border bg-black/30 px-1.5 py-0.5 text-[10px] text-[#A1A1AA]">
                        {mp4Job.stage}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="timecode text-sm font-bold text-[#D99B38]">
                      {Math.round(Math.min(100, Math.max(0, mp4Job.progress)))}%
                    </span>
                    {mp4Job.status === 'failed' ? (
                      <button
                        type="button"
                        onClick={() => void handleStartExport()}
                        disabled={startingExport}
                        className="btn btn-secondary btn-xs"
                      >
                        <RefreshCw className="h-3 w-3" />
                        重试
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-black/55">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-300',
                      mp4Job.status === 'failed'
                        ? 'bg-[#D16B7A]'
                        : mp4Job.status === 'completed'
                          ? 'bg-[#4EA87E]'
                          : 'bg-[#D99B38]',
                    )}
                    style={{
                      width: `${Math.min(100, Math.max(0, mp4Job.progress))}%`,
                    }}
                  />
                </div>

                {mp4Job.status === 'failed' ? (
                  <p className="mt-2 text-[11px] leading-4 text-[#DE95A0]">
                    {mp4Job.error ||
                      'FFmpeg 合成失败，请检查服务端 ffmpeg 安装与日志后重试。'}
                  </p>
                ) : null}

                {mp4Job.status === 'completed' && mp4Job.outputUrl ? (
                  <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_240px]">
                    <video
                      key={mp4Job.outputUrl}
                      controls
                      playsInline
                      preload="metadata"
                      src={mediaUrl(mp4Job.outputUrl)}
                      className="max-h-[360px] w-full rounded-xl border border-studio-border bg-black object-contain"
                    />
                    <div className="flex flex-col justify-center gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-[#4EA87E]">
                        <CheckCircle2 className="h-4 w-4" />
                        成片渲染完成，可在线预览与下载交付
                      </div>
                      <p className="text-[10px] leading-4 text-[#6E6E76]">
                        已合成第 {episode.episodeNumber} 集全部 {shots.length}{' '}
                        个镜头、配音、字幕与 BGM 音量设置（总时长{' '}
                        {formatTimecode(totalDuration)}）。
                      </p>
                      <a
                        href={mediaUrl(mp4Job.outputUrl)}
                        download={`dramamesh-ep${episode.episodeNumber}.mp4`}
                        className="btn btn-primary btn-sm justify-center"
                      >
                        <Download className="h-3.5 w-3.5" />
                        下载 MP4 成片
                      </a>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-studio-border bg-black/15 px-4 py-3">
                <div className="text-[11px] leading-5 text-[#A1A1AA]">
                  一键调用服务端 FFmpeg 将本集 {shots.length} 个镜头（总时长{' '}
                  <span className="timecode text-[#D99B38]">
                    {formatTimecode(totalDuration)}
                  </span>
                  ）合成 MP4 成片，并实时回传渲染进度与阶段说明。
                </div>
                <span className="text-[10px] text-[#6E6E76]">
                  同时支持 SRT 字幕 / CSV 分镜表 / 可打印 HTML 分镜板
                </span>
              </div>
            )}
          </div>
        </section>
        </div>
      </div>
    </div>
  );
}

function TrackLabel({
  className,
  icon,
  title,
  subtitle,
}: {
  className?: string;
  icon: ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col justify-center gap-0.5 border-b border-studio-border-soft/60 px-2.5 last:border-b-0',
        className,
      )}
    >
      <div className="flex items-center gap-1.5">
        {icon}
        <span className="text-[10px] font-bold text-[#EAEAE6]">{title}</span>
      </div>
      <span className="pl-[18px] text-[9px] text-[#6E6E76]">{subtitle}</span>
    </div>
  );
}

/** Isolated timecode display subscribing to the 60fps playhead store. */
function PlayheadTimecode({ className }: { className?: string }) {
  const playhead = usePlayhead();
  if (className) {
    return <span className={className}>{formatTimecode(playhead)}</span>;
  }
  return <>{formatTimecode(playhead)}</>;
}

/** Transport progress slider isolated from the main timeline tree. */
function TimelineProgressSlider({
  totalDuration,
  isPlaying,
  onSeek,
  onPause,
}: {
  totalDuration: number;
  isPlaying: boolean;
  onSeek: (seconds: number) => void;
  onPause: () => void;
}) {
  const playhead = usePlayhead();
  const progress =
    totalDuration > 0
      ? Math.min(100, Math.max(0, (playhead / totalDuration) * 100))
      : 0;
  return (
    <div
      className="relative h-2 max-w-[420px] flex-1 cursor-pointer overflow-hidden rounded-full bg-black/60 ring-1 ring-studio-border/80"
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width <= 0 || totalDuration <= 0) return;
        const ratio = Math.min(
          1,
          Math.max(0, (event.clientX - rect.left) / rect.width),
        );
        if (isPlaying) onPause();
        onSeek(ratio * totalDuration);
      }}
      role="slider"
      aria-label="预演进度"
      aria-valuemin={0}
      aria-valuemax={Math.round(totalDuration * 10) / 10}
      aria-valuenow={Math.round(playhead * 10) / 10}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          onSeek(playhead - 0.5);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          onSeek(playhead + 0.5);
        }
      }}
    >
      <div
        className="h-full rounded-full bg-[#D99B38] transition-[width] duration-75"
        style={{ width: `${progress}%` }}
      />
      <span
        className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#E5AA49] bg-[#D99B38]"
        style={{ left: `${progress}%` }}
      />
    </div>
  );
}

/** Red playhead line isolated from the main timeline tree. */
function TimelinePlayheadMarker({
  totalDuration,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  totalDuration: number;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
}) {
  const playhead = usePlayhead();
  const percent =
    totalDuration > 0
      ? Math.min(100, Math.max(0, (playhead / totalDuration) * 100))
      : 0;
  return (
    <div
      className="pointer-events-none absolute top-0 bottom-0 z-30"
      style={{ left: `${percent}%` }}
    >
      <div className="absolute top-0 bottom-0 -left-px w-0.5 bg-[#D16B7A] " />
      <button
        type="button"
        className="pointer-events-auto absolute -top-0.5 -left-[7px] flex h-4 w-3.5 cursor-ew-resize items-center justify-center rounded-b-md bg-[#D16B7A] text-black shadow-[0_1px_3px_rgba(0,0,0,0.5)]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        aria-label="拖拽时间轴播放头"
        title="拖拽播放头定位"
      >
        <span className="h-1.5 w-0.5 rounded bg-black/50" />
      </button>
    </div>
  );
}
