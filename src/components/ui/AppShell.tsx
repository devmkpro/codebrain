import React from 'react';
import { WhatsNewModal } from '../navigation/WhatsNewModal';
import { useGlobalShortcuts } from '../palette/usePaletteShortcut';
import { ShellV2 } from '../shell/ShellV2';

interface Props {
  whatsNewOpen: boolean;
  closeWhatsNew: () => void;
  appVersion: string | null;
  workspaceToast: string | null;
}

export function AppShell({ whatsNewOpen, closeWhatsNew, appVersion, workspaceToast }: Props) {
  // O palette é navegação estrutural do shell, não um extra opcional.
  // Preferências antigas não podem desativar o Ctrl+K prometido pela interface.
  useGlobalShortcuts();

  return (
    <>
      <ShellV2 appVersion={appVersion} />
      <WhatsNewModal open={whatsNewOpen} onClose={closeWhatsNew} currentVersion={appVersion} />
      {/* Aviso curto ao trocar de workspace por atalho (Ctrl+1–9, Ctrl+Tab). */}
      {workspaceToast && (
        <div className="cb-workspace-toast" role="status" aria-live="polite">
          {workspaceToast}
        </div>
      )}
    </>
  );
}
