import { Suspense, lazy, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { QualityStage } from '@drama-mesh/shared';
import TopBar from './components/TopBar';
import ProjectHall from './components/ProjectHall';
import WorkflowRail from './components/WorkflowRail';
import PinGateModal from './components/PinGateModal';
import ToastContainer from './components/ToastContainer';
import LockConflictModal from './components/LockConflictModal';
import ErrorBoundary from './components/ErrorBoundary';
import { useStudioStore } from './store/useStudioStore';

const OutlineStudio = lazy(() => import('./components/OutlineStudio'));
const ScriptStudio = lazy(() => import('./components/ScriptStudio'));
const AssetBible = lazy(() => import('./components/AssetBible'));
const StoryboardDesk = lazy(() => import('./components/StoryboardDesk'));
const TimelineStudio = lazy(() => import('./components/TimelineStudio'));
const QualityGateDrawer = lazy(() => import('./components/QualityGateDrawer'));
const CollabDrawer = lazy(() => import('./components/CollabDrawer'));
const SettingsModal = lazy(() => import('./components/SettingsModal'));
const LanCollabModal = lazy(() => import('./components/LanCollabModal'));
const AgentCrewDrawer = lazy(() => import('./components/AgentCrewDrawer'));
const BenchmarkModal = lazy(() => import('./components/BenchmarkModal'));

function WorkspaceLoading() {
  return (
    <div
      className="flex h-full min-h-[220px] w-full flex-col items-center justify-center gap-2 bg-[#101012] text-[#A1A1AA]"
      role="status"
      aria-live="polite"
    >
      <Loader2 className="h-4 w-4 animate-spin text-[#D99B38]" />
      <span className="text-xs">正在加载工作区…</span>
    </div>
  );
}

function ModalLoading({ label }: { label: string }) {
  return (
    <div className="modal-backdrop !cursor-wait" role="status" aria-live="polite">
      <div className="panel flex items-center gap-2 border border-[#2A2A2F] px-4 py-3 text-xs text-[#EAEAE6]">
        <Loader2 className="h-4 w-4 animate-spin text-[#D99B38]" />
        <span>{label}</span>
      </div>
    </div>
  );
}

/** Mounts a lazy modal on first open, then keeps it mounted to preserve in-modal state. */
function useKeepMounted(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);
  return mounted || open;
}

export default function App() {
  const bootstrap = useStudioStore((state) => state.bootstrap);
  const loadProviders = useStudioStore((state) => state.loadProviders);
  const bundle = useStudioStore((state) => state.bundle);
  const activeStage = useStudioStore((state) => state.activeStage);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const setActiveStage = useStudioStore((state) => state.setActiveStage);
  const bundleLoading = useStudioStore((state) => state.bundleLoading);
  const settingsModalOpen = useStudioStore((state) => state.settingsModalOpen);
  const lanModalOpen = useStudioStore((state) => state.lanModalOpen);
  const chatDrawerOpen = useStudioStore((state) => state.chatDrawerOpen);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [qualityStage, setQualityStage] = useState<QualityStage | 'all'>('all');

  const showSettingsModal = useKeepMounted(settingsModalOpen);
  const showLanModal = useKeepMounted(lanModalOpen);
  const showCollabDrawer = useKeepMounted(chatDrawerOpen);
  const showQualityDrawer = useKeepMounted(qualityOpen);

  useEffect(() => {
    void bootstrap();
    void loadProviders();
  }, [bootstrap, loadProviders]);

  useEffect(() => {
    const handleOpenQualityGate = (event: Event) => {
      const detail = (event as CustomEvent<{ stage?: QualityStage }>).detail;
      setQualityStage(detail?.stage ?? 'all');
      setQualityOpen(true);
    };
    window.addEventListener('drama:open-quality-gate', handleOpenQualityGate);
    return () => window.removeEventListener('drama:open-quality-gate', handleOpenQualityGate);
  }, []);

  const qualityEpisodeId = activeEpisodeId ?? bundle?.episodes[0]?.id ?? null;

  const renderStage = () => {
    switch (activeStage) {
      case 'outline':
        return <OutlineStudio />;
      case 'assets':
        return <AssetBible />;
      case 'script':
        return <ScriptStudio />;
      case 'storyboard_design':
      case 'keyframes':
      case 'video': {
        const stageMode =
          activeStage === 'storyboard_design'
            ? 'design'
            : activeStage === 'keyframes'
              ? 'keyframes'
              : 'video';
        return <StoryboardDesk stageMode={stageMode} />;
      }
      case 'timeline':
        return <TimelineStudio />;
      default:
        return <OutlineStudio />;
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#101012] text-[#EAEAE6] antialiased selection:bg-[#D99B38]/25 selection:text-[#EAEAE6]">
      <TopBar />

      <ErrorBoundary className="min-h-0 flex-1" title="工作区渲染遇到异常">
        <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {bundleLoading ? (
            <div className="pointer-events-none absolute inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-[#D99B38]/15">
              <div className="h-full w-full animate-pulse bg-[#D99B38]" />
            </div>
          ) : null}
          {bundle ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
              <WorkflowRail />
              <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
                <Suspense fallback={<WorkspaceLoading />}>{renderStage()}</Suspense>
              </div>
            </div>
          ) : (
            <div className="relative min-h-0 flex-1 overflow-hidden">
              <ProjectHall />
            </div>
          )}
        </main>
      </ErrorBoundary>

      {showQualityDrawer ? (
        <Suspense fallback={<ModalLoading label="正在加载质量门体检…" />}>
          <QualityGateDrawer
            open={qualityOpen}
            episodeId={qualityEpisodeId}
            initialStage={qualityStage}
            onClose={() => setQualityOpen(false)}
          />
        </Suspense>
      ) : null}
      {showCollabDrawer ? (
        <Suspense fallback={<ModalLoading label="正在加载协作面板…" />}>
          <CollabDrawer />
        </Suspense>
      ) : null}
      {showSettingsModal ? (
        <Suspense fallback={<ModalLoading label="正在加载引擎设置…" />}>
          <SettingsModal />
        </Suspense>
      ) : null}
      {showLanModal ? (
        <Suspense fallback={<ModalLoading label="正在加载局域网协作…" />}>
          <LanCollabModal />
        </Suspense>
      ) : null}
      <PinGateModal />
      <LockConflictModal />
      <Suspense fallback={null}>
        <AgentCrewDrawer />
      </Suspense>
      <Suspense fallback={null}>
        <BenchmarkModal />
      </Suspense>
      <ToastContainer />
    </div>
  );
}
