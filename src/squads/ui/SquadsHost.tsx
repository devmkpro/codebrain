import React from "react";
import { navigate } from "../../lib/router";
import { closeExclusivePanels } from "../../components/shell/use-shell-panels";
import { useModalsStore } from "../../stores/modals-store";
import { useNavStore } from "../../stores/nav-store";
import { PageHeader } from "../../views/layout/PageHeader";
import { findSquadDefinition } from "../catalog";
import { useText } from "../i18n";
import { viewOf } from "../views";
import { SquadBuilderDialog } from "./SquadBuilderDialog";
import { SquadLibrary } from "./SquadGallery";
import { SquadInstallDialog } from "./SquadInstallDialog";
import { useSquadUi } from "./squad-ui-store";

/** Abre a página Squads (rota /squads), como os outros destinos da rail. */
export function openSquadsPage(): void {
  closeExclusivePanels();
  (useNavStore.getState() as any).goHome?.();
  navigate("/squads");
}

/* Ponte com o modals-store: quem ainda chama `setShowSquad`,
   `setShowSquadWizard`, `openSquadWizardWithPreset` ou `setShowLibreWizard`
   (palette, Missões, grade de terminais) cai nas telas novas. As telas
   antigas (SquadModal, SquadWizard, LibreWizard) foram removidas. */
function useLegacySquadRedirect(): void {
  const text = useText();
  const showSquad = useModalsStore((state: any) => state.showSquad) as boolean;
  const showWizard = useModalsStore((state: any) => state.showSquadWizard) as boolean;
  const preset = useModalsStore((state: any) => state.squadWizardPreset) as unknown;
  const showLibre = useModalsStore((state: any) => state.showLibreWizard) as boolean;
  React.useEffect(() => {
    const modals = useModalsStore.getState() as any;
    if (showSquad) {
      modals.setShowSquad(false);
      openSquadsPage();
    }
    if (showWizard) {
      modals.setShowSquadWizard(false);
      const fullstack = findSquadDefinition("fullstack");
      if (preset && fullstack) useSquadUi.getState().openInstall(viewOf(fullstack, text));
      else useSquadUi.getState().openBuilder();
    }
    if (showLibre) {
      modals.setShowLibreWizard(false);
      useSquadUi.getState().openBuilder();
    }
  }, [showSquad, showWizard, preset, showLibre, text]);
}

/** Monte uma vez no shell: desenha o diálogo de instalação e o assistente. */
export function SquadDialogsHost() {
  useLegacySquadRedirect();
  const install = useSquadUi((state) => state.install);
  const builder = useSquadUi((state) => state.builder);
  const closeInstall = useSquadUi((state) => state.closeInstall);
  const closeBuilder = useSquadUi((state) => state.closeBuilder);
  return (
    <>
      {install && <SquadInstallDialog squad={install} onClose={closeInstall} />}
      {builder && <SquadBuilderDialog initial={builder} onClose={closeBuilder} />}
    </>
  );
}

/** Página Squads (rota /squads), no padrão PageHeader + Marketplace. */
export function SquadsPage() {
  const { t } = useText();
  return (
    <section className="squads-page" aria-labelledby="squads-page-title">
      <PageHeader title={t("squads.page.title")} headingId="squads-page-title" className="cb-wco-safe" />
      <div className="squads-page-body">
        <SquadLibrary />
      </div>
    </section>
  );
}
