import React, { useEffect, useRef } from 'react';
import { BidGuardProvider, useBidGuard } from './context/BidGuardContext';
import { Sidebar } from './components/Sidebar';
import { TopHeader } from './components/TopHeader';
import { AnalyzeModal } from './components/AnalyzeModal';
import { LlmConfigModal } from './components/LlmConfigModal';
import { PinUnlockModal } from './components/PinUnlockModal';
import { SovereignTelemetryDrawer } from './components/SovereignTelemetryDrawer';
import { RadarView } from './views/RadarView';
import { PersonnelProjectsView } from './views/PersonnelProjectsView';
import { DecisionCommandView } from './views/DecisionCommandView';
import { SplitAuditView } from './views/SplitAuditView';
import { DraftingStudioView } from './views/DraftingStudioView';
import { CapabilityVaultView } from './views/CapabilityVaultView';
import { TriageListView } from './views/TriageListView';

const AppShell: React.FC = () => {
  const { activeView } = useBidGuard();
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
  }, [activeView]);

  return (
    <div className="flex w-full h-screen overflow-hidden bg-[#F8FAFC] text-[#0F172A]">
      <Sidebar />

      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        <TopHeader />
        <main
          ref={mainRef}
          className={`flex-1 min-w-0 min-h-0 overflow-x-hidden ${
            activeView === 'audit' ? 'overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {activeView === 'radar' && <RadarView />}
          {activeView === 'personnel' && <PersonnelProjectsView />}
          {activeView === 'decision' && <DecisionCommandView />}
          {activeView === 'audit' && <SplitAuditView />}
          {activeView === 'drafting' && <DraftingStudioView />}
          {activeView === 'vault' && <CapabilityVaultView />}
          {activeView === 'triage' && <TriageListView />}
        </main>
      </div>

      <AnalyzeModal />
      <LlmConfigModal />
      <PinUnlockModal />
      <SovereignTelemetryDrawer />
    </div>
  );
};

export function App() {
  return (
    <BidGuardProvider>
      <AppShell />
    </BidGuardProvider>
  );
}

export default App;
