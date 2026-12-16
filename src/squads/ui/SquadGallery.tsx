/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Galeria e página no padrão de packages/ui/src/features/marketplace/MarketplaceAgents.tsx
   (cabeçalho, busca, "Seus …", vitrine em cartões e grupos por categoria). */
import React from "react";
import { ChevronRight, Plus, Search, Users } from "lucide-react";
import { useActiveProject } from "../use-squad-installer";
import { blankSquad } from "../custom";
import { useText } from "../i18n";
import type { SquadCategory, SquadView } from "../types";
import { useSquadUi } from "./squad-ui-store";
import { SquadCard, useLivePaneIds, useSquadCatalog } from "./parts";

export interface SquadGalleryProps {
  /** Quantos squads mostrar. Padrão: os seis prontos. */
  limit?: number;
  /** "Ver todos". Sem ele, o botão não aparece. */
  onSeeAll?: () => void;
  /** Mostra os squads personalizados antes dos prontos. Padrão: true. */
  includeCustom?: boolean;
  className?: string;
}

/**
 * Galeria compacta para o estado vazio do chat (FirstAgentSetup). Cada
 * cartão abre o diálogo de instalação; "Instalar" instala no projeto ativo
 * depois da confirmação no diálogo.
 */
export function SquadGallery({ limit = 6, onSeeAll, includeCustom = true, className }: SquadGalleryProps) {
  const { t } = useText();
  const { ready, custom } = useSquadCatalog();
  const { workspace } = useActiveProject();
  const live = useLivePaneIds();
  const squads = [...(includeCustom ? custom : []), ...ready].slice(0, limit);
  return (
    <section className={className ? `squad-gallery ${className}` : "squad-gallery"} aria-labelledby="squad-gallery-title">
      <div className="squad-gallery-head">
        <div>
          <h3 id="squad-gallery-title">{t("squads.gallery.title")}</h3>
          <p>{t("squads.gallery.description")}</p>
        </div>
        {onSeeAll && (
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-sm" aria-label={t("squads.gallery.seeAllNamed")} onClick={onSeeAll}>
            {t("squads.gallery.seeAll")}
            <ChevronRight aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="squad-card-grid">
        {squads.map((squad) => (
          <SquadCard key={squad.id} squad={squad} workspace={workspace} live={live} />
        ))}
      </div>
    </section>
  );
}

const CATEGORY_ORDER: SquadCategory[] = ["build", "fix", "review", "research", "release", "design"];

function matches(squad: SquadView, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  return [squad.name, squad.tagline, squad.description, ...squad.agents.flatMap((agent) => [agent.name, agent.title])]
    .join(" ")
    .toLocaleLowerCase()
    .includes(q);
}

/** Conteúdo da página Squads (rota /squads), dentro do PageHeader. */
export function SquadLibrary() {
  const text = useText();
  const { t, formatNumber } = text;
  const create = () => useSquadUi.getState().openInstall(blankSquad(text));
  const { ready, custom } = useSquadCatalog();
  const { workspace } = useActiveProject();
  const live = useLivePaneIds();
  const [query, setQuery] = React.useState("");
  const mine = custom.filter((squad) => matches(squad, query));
  const found = ready.filter((squad) => matches(squad, query));
  const groups = CATEGORY_ORDER.map((category) => ({ category, squads: found.filter((squad) => squad.category === category) })).filter((group) => group.squads.length > 0);
  const nothing = mine.length === 0 && found.length === 0;
  return (
    <div className="marketplace-frame">
      <div className="marketplace-view marketplace-browse">
        <header className="marketplace-browse-head">
          <div className="marketplace-browse-copy">
            <p className="squad-install-tagline">{t("squads.page.description")}</p>
          </div>
          <div className="marketplace-toolbar">
            <label className="search-field marketplace-search">
              <Search aria-hidden="true" />
              <input
                type="search"
                className="ui-input"
                aria-label={t("squads.page.search")}
                placeholder={t("squads.page.search")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <button type="button" className="ui-button ui-button-variant-default ui-button-size-default" onClick={create}>
              <Plus aria-hidden="true" />
              {t("squads.page.create")}
            </button>
          </div>
        </header>
        <div className="marketplace-stack">
          {nothing ? (
            <div className="marketplace-empty">
              <Users aria-hidden="true" />
              <p>{t("squads.page.noMatch")}</p>
              <div className="marketplace-empty-actions">
                <button type="button" className="ui-button ui-button-variant-outline ui-button-size-sm" onClick={() => setQuery("")}>
                  {t("squads.common.retry")}
                </button>
              </div>
            </div>
          ) : (
            <>
              {mine.length > 0 && (
                <section className="marketplace-app-group" aria-labelledby="squads-yours">
                  <div className="marketplace-skill-group-head">
                    <h4 id="squads-yours" className="marketplace-app-group-title">
                      {t("squads.page.yours")}
                      <span className="marketplace-app-group-count">{formatNumber(mine.length)}</span>
                    </h4>
                  </div>
                  <div className="squad-card-grid">
                    {mine.map((squad) => (
                      <SquadCard key={squad.id} squad={squad} workspace={workspace} live={live} />
                    ))}
                  </div>
                </section>
              )}
              {!query.trim() && found.length > 0 ? (
                <section className="marketplace-app-group" aria-labelledby="squads-ready">
                  <div className="marketplace-skill-group-head">
                    <h4 id="squads-ready" className="marketplace-app-group-title">
                      {t("squads.page.ready")}
                      <span className="marketplace-app-group-count">{formatNumber(found.length)}</span>
                    </h4>
                  </div>
                  <div className="squad-card-grid">
                    <button type="button" className="squad-create-card" aria-label={t("squads.page.createCard")} onClick={create}>
                      <span aria-hidden="true"><Plus /></span>
                      <strong>{t("squads.page.createCard")}</strong>
                      <small>{t("squads.page.createHint")}</small>
                    </button>
                    {found.map((squad) => (
                      <SquadCard key={squad.id} squad={squad} workspace={workspace} live={live} />
                    ))}
                  </div>
                </section>
              ) : (
                groups.map((group) => (
                  <section key={group.category} className="marketplace-app-group" aria-labelledby={`squads-${group.category}`}>
                    <div className="marketplace-skill-group-head">
                      <h4 id={`squads-${group.category}`} className="marketplace-app-group-title">
                        {t(`squads.category.${group.category}`)}
                      </h4>
                    </div>
                    <div className="squad-card-grid">
                      {group.squads.map((squad) => (
                        <SquadCard key={squad.id} squad={squad} workspace={workspace} live={live} />
                      ))}
                    </div>
                  </section>
                ))
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
