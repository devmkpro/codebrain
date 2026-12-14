import React from "react";
import { navigate } from "../../lib/router";
import { closeExclusivePanels } from "../../components/shell/use-shell-panels";
import { useModalsStore } from "../../stores/modals-store";
import { useNavStore } from "../../stores/nav-store";
import { PageHeader } from "../../views/layout/PageHeader";
import { findSquadDefinition } from "../catalog";
import { useText } from "../i18n";
import { viewOf } from "../views";
import { SquadLibrary } from "./SquadGallery";
import { SquadInstallDialog } from "./SquadInstallDialog";
import { useSquadUi } from "./squad-ui-store";

/** Abre a página Squads (rota /squads), como os outros destinos da rail. */
export function openSquadsPage(): void {
  closeExclusivePanels();
  useNavStore.getState().goHome();
  navigate("/squads");
}

function useSquadShortcuts(): void {
  const text = useText();
  const showSquad = useModalsStore((state) => state.showSquad);
  const showWizard = useModalsStore((state) => state.showSquadWizard);
  const preset = useModalsStore((state) => state.squadWizardPreset);
  React.useEffect(() => {
    const modals = useModalsStore.getState();
    if (showSquad) {
      modals.setShowSquad(false);
      openSquadsPage();
    }
    if (showWizard) {
      modals.closeSquadWizard();
      const fullstack = findSquadDefinition("fullstack");
      if (preset && fullstack) useSquadUi.getState().openInstall(viewOf(fullstack, text));
    }
  }, [showSquad, showWizard, preset, text]);
}

export function SquadDialogsHost() {
  useSquadShortcuts();
  const install = useSquadUi((state) => state.install);
  const closeInstall = useSquadUi((state) => state.closeInstall);
  return install && <SquadInstallDialog squad={install} onClose={closeInstall} />;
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
