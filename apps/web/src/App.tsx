import { useEffect } from 'react';
import TopBar from './components/TopBar';
import ProjectHall from './components/ProjectHall';
import ScriptStudio from './components/ScriptStudio';
import AssetBible from './components/AssetBible';
import StoryboardDesk from './components/StoryboardDesk';
import TimelineStudio from './components/TimelineStudio';
import CollabDrawer from './components/CollabDrawer';
import SettingsModal from './components/SettingsModal';
import LanCollabModal from './components/LanCollabModal';
import PinGateModal from './components/PinGateModal';
import ToastContainer from './components/ToastContainer';
import WorkflowGuideBar from './components/WorkflowGuideBar';
import LockConflictModal from './components/LockConflictModal';
import AgentCrewDrawer from './components/AgentCrewDrawer';
import BenchmarkModal from './components/BenchmarkModal';
import { useStudioStore } from './store/useStudioStore';

export default function App() {
  const bootstrap = useStudioStore((state) => state.bootstrap);
  const loadProviders = useStudioStore((state) => state.loadProviders);
  const bundle = useStudioStore((state) => state.bundle);
  const activeTab = useStudioStore((state) => state.activeTab);
  const bundleLoading = useStudioStore((state) => state.bundleLoading);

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

      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {bundleLoading ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-amber-400/10">
            <div className="h-full w-full animate-pulse bg-gradient-to-r from-amber-500/10 via-amber-400 to-amber-500/10" />
          </div>
        ) : null}
        {bundle ? <WorkflowGuideBar /> : null}
        <div className="relative min-h-0 flex-1 overflow-hidden">{workspace}</div>
      </main>

      <CollabDrawer />
      <SettingsModal />
      <LanCollabModal />
      <PinGateModal />
      <LockConflictModal />
      <AgentCrewDrawer />
      <BenchmarkModal />
      <ToastContainer />
    </div>
  );
}
