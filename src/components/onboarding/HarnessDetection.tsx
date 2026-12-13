/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
/* Marcação da lista de providers detectados do OpenBot (SetupProviderPicker,
   classes provider-picker-*), aplicada às CLIs locais do Codebrain. */
import React from "react";
import { RefreshCw, TerminalSquare } from "lucide-react";
import { obButton } from "../../views/layout/ob";
import "./first-run-flow.css";

type Harness = { id: string; label: string; found: boolean; version?: string; verified: boolean };

/** Detecta ao abrir o tour e ao voltar à janela, inclusive após instalar uma CLI fora do app. */
export function HarnessDetection() {
  const [entries, setEntries] = React.useState<Harness[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const refreshRef = React.useRef<() => void>(() => {});

  React.useEffect(() => {
    let disposed = false;
    let running = false;
    const refresh = async () => {
      if (running || disposed) return;
      running = true;
      setLoading(true);
      setError(null);
      try {
        const cli = window.codeBrainApp?.cli;
        if (!cli?.registry)
          throw new Error("A detecção de harnesses não está disponível nesta versão.");
        await cli.redetect?.();
        const registry = await cli.registry();
        if (!Array.isArray(registry))
          throw new Error("O registro de harnesses retornou uma resposta inválida.");
        if (!disposed) setEntries(registry);
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : String(err));
      } finally {
        running = false;
        if (!disposed) setLoading(false);
      }
    };
    refreshRef.current = () => {
      void refresh();
    };
    void refresh();
    window.addEventListener("focus", refreshRef.current);
    return () => {
      disposed = true;
      window.removeEventListener("focus", refreshRef.current);
    };
  }, []);

  const installed = entries.filter((entry) => entry.found);
  const ordered = [...installed, ...entries.filter((entry) => !entry.found)];
  return (
    <section className="provider-picker provider-picker-standalone cb-harness-picker" aria-label="Harnesses locais" aria-busy={loading}>
      <div className="provider-picker-heading">
        <span className="provider-picker-label">Harnesses locais</span>
        <span className="provider-picker-status" role="status">
          {loading
            ? "Detectando automaticamente…"
            : error
              ? "Não foi possível atualizar a detecção."
              : `${installed.length} de ${entries.length} detectados`}
        </span>
      </div>
      {ordered.length > 0 && (
        <div className="provider-picker-list">
          {ordered.map((entry) => (
            <div
              key={entry.id}
              className={`provider-picker-option${entry.found ? " provider-picker-option-runtime" : " provider-picker-option-unavailable"}`}
            >
              <div className="provider-picker-option-selection cb-harness-row">
                <span className="cb-harness-dot" data-state={entry.found ? (entry.verified ? "ok" : "warn") : "off"} aria-hidden="true" />
                <TerminalSquare className="provider-picker-logo cb-harness-logo" aria-hidden="true" />
                <span className="provider-picker-identity">
                  <span className="provider-picker-name">
                    {entry.label}
                    {entry.found && !entry.verified ? " · experimental" : ""}
                  </span>
                  {entry.found && entry.version && <span className="provider-picker-email">{entry.version}</span>}
                </span>
                <span className="provider-picker-state">
                  <span
                    className={`provider-picker-status ${entry.found ? (entry.verified ? "provider-picker-status-available" : "provider-picker-status-outdated") : ""}`}
                  >
                    {entry.found ? (entry.verified ? "Detectado" : "Experimental") : "Não instalado"}
                  </span>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
      {error ? (
        <div className="provider-picker-footer">
          <p className="provider-picker-hint cb-harness-error" role="alert">
            {error}
          </p>
          <button type="button" className={obButton("ghost", "xs", "provider-picker-refresh")} onClick={() => refreshRef.current()}>
            <RefreshCw aria-hidden="true" width="14" height="14" />
            tentar novamente
          </button>
        </div>
      ) : (
        !loading && (
          <p className="provider-picker-hint">
            {installed.length
              ? "Executável detectado; o login e os limites são conferidos pela própria CLI."
              : "Nenhum executável encontrado. Instale uma CLI e volte à janela; a detecção será refeita automaticamente."}
          </p>
        )
      )}
    </section>
  );
}
