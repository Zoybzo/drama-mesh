import { Suspense, lazy, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import TopBar from './components/TopBar';
import ProjectHall from './components/ProjectHall';
import PinGateModal from './components/PinGateModal';
import ToastContainer from './components/ToastContainer';
import WorkflowGuideBar from './components/WorkflowGuideBar';
import LockConflictModal from './components/LockConflictModal';
import ErrorBoundary from './components/ErrorBoundary';
import { useStudioStore } from './store/useStudioStore';

const ScriptStudio = lazy(() => import('./components/ScriptStudio'));
const AssetBible = lazy(() => import('./components/AssetBible'));
const StoryboardDesk = lazy(() => import('./components/StoryboardDesk'));
const TimelineStudio = lazy(() => import('./components/TimelineStudio'));
const CollabDrawer = lazy(() => import('./components/CollabDrawer'));
const SettingsModal = lazy(() => import('./components/SettingsModal'));
const LanCollabModal = lazy(() => import('./components/LanCollabModal'));
const AgentCrewDrawer = lazy(() => import('./components/AgentCrewDrawer'));
const BenchmarkModal = lazy(() => import('./components/BenchmarkModal'));

function WorkspaceLoading() {
  return (
    <div
      className="flex h-full min-h-[220px] w-full flex-col items-center justify-center gap-2 bg-studio-bg text-slate-400"
      role="status"
      aria-live="polite"
    >
      <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
      <span className="text-xs">正在加载工作区…</span>
    </div>
  );
}

function ModalLoading({ label }: { label: string }) {
  return (
    <div className="modal-backdrop !cursor-wait" role="status" aria-live="polite">
      <div className="panel flex items-center gap-2 border border-studio-border px-4 py-3 text-xs text-slate-300 shadow-2xl">
        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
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
  const activeTab = useStudioStore((state) => state.activeTab);
  const bundleLoading = useStudioStore((state) => state.bundleLoading);
  const settingsModalOpen = useStudioStore((state) => state.settingsModalOpen);
  const lanModalOpen = useStudioStore((state) => state.lanModalOpen);
  const chatDrawerOpen = useStudioStore((state) => state.chatDrawerOpen);
  const showSettingsModal = useKeepMounted(settingsModalOpen);
  const showLanModal = useKeepMounted(lanModalOpen);
  const showCollabDrawer = useKeepMounted(chatDrawerOpen);

  useEffect(() => {
    void bootstrap();
    void loadProviders();
  }, [bootstrap, loadProviders]);

  let workspace = <ProjectHall />;
  if (bundle) {
    switch (activeTab) {
      case 'script':
        workspace = <ScriptStudio />;
        break;
      case 'assets':
        workspace = <AssetBible />;
        break;
      case 'storyboard':
        workspace = <StoryboardDesk />;
        break;
      case 'timeline':
        workspace = <TimelineStudio />;
        break;
      default:
        workspace = <ProjectHall />;
        break;
    }
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-studio-bg text-slate-100 antialiased selection:bg-amber-400/30 selection:text-amber-50">
      <TopBar />

      <ErrorBoundary className="min-h-0 flex-1" title="工作区渲染遇到异常">
        <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {bundleLoading ? (
            <div className="pointer-events-none absolute inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-amber-400/10">
              <div className="h-full w-full animate-pulse bg-gradient-to-r from-amber-500/10 via-amber-400 to-amber-500/10" />
            </div>
          ) : null}
          {bundle ? <WorkflowGuideBar /> : null}
          <div className="relative min-h-0 flex-1 overflow-hidden">
            <Suspense fallback={<WorkspaceLoading />}>{workspace}</Suspense>
          </div>
        </main>
      </ErrorBoundary>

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
