import React from 'react';
import { useGlobalShortcuts } from '../palette/usePaletteShortcut';
import { ShellV2 } from '../shell/ShellV2';
import { useAgentsStore } from '../../stores/agents-store';
import { startupTour, useTourStore } from '../../stores/tour-store';

// Só entra na memória quando aparece.
const Tour = React.lazy(() => import('../onboarding/Tour').then((module) => ({ default: module.Tour })));

interface Props {
  appVersion: string | null;
  workspaceToast: string | null;
}

export function AppShell({ appVersion, workspaceToast }: Props) {
  // O palette é navegação estrutural do shell, não um extra opcional.
  // Preferências antigas não podem desativar o Ctrl+K prometido pela interface.
  useGlobalShortcuts();
  const tour = useTourStore((state) => state.mode);
  const finishTour = useTourStore((state) => state.finish);
  // Só decide depois de ler os agentes: é o que separa instalação nova de atualização.
  const ready = useAgentsStore((state) => state.loaded && !state.error);
  React.useEffect(() => {
    if (!ready) return;
    const mode = startupTour(useAgentsStore.getState().agents.length > 0);
    if (mode) useTourStore.getState().show(mode);
  }, [ready]);

  return (
    <>
      <ShellV2 appVersion={appVersion} />
      {tour && <React.Suspense fallback={null}><Tour key={tour} mode={tour} version={appVersion} onFinish={finishTour} /></React.Suspense>}
      {/* Aviso curto ao trocar de workspace por atalho (Ctrl+1–9, Ctrl+Tab). */}
      {workspaceToast && (
        <div className="cb-workspace-toast" role="status" aria-live="polite">
          {workspaceToast}
        </div>
      )}
    </>
  );
}
