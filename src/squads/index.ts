/* Squads prontos e personalizados do Codebrain v2 (dono: FAZ TUDO 2).

   Para a tela inicial vazia: <SquadGallery onSeeAll={…} />.
   Para o shell: <SquadDialogsHost /> uma vez, e a rota /squads com <SquadsPage />.
   Para abrir de qualquer lugar: useSquadUi.getState().openInstall(squad). */

export { SquadGallery, SquadLibrary, type SquadGalleryProps } from "./ui/SquadGallery";
export { SquadDialogsHost, SquadsPage } from "./ui/SquadsHost";
export { SquadInstallDialog } from "./ui/SquadInstallDialog";
export { useSquadUi } from "./ui/squad-ui-store";
export { SQUAD_CATALOG, findSquadDefinition } from "./catalog";
export { catalogViews } from "./views";
export { installSquad, planSquadInstall } from "./install";
export type { SquadDefinition, SquadView, SquadAgentView } from "./types";
