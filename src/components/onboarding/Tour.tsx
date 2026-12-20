import React from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Check, MessageSquare, Moon, Sun, Trash2 } from "lucide-react";
import { useT } from "../../i18n";
import { useAgentsStore } from "../../stores/agents-store";
import { useTerminalSettings } from "../../stores/terminal-settings-store";
import type { TourMode } from "../../stores/tour-store";
import { AGENT_TEMPLATES, templateKey } from "../agents/agent-templates";
import { useAgentsUi } from "../agents/use-agents";
import { useLocalImports } from "../../stores/local-imports-store";
import { ImportPicker } from "../settings/LocalImports";
import { DensityPicker } from "../shell/DensityPicker";
import { goPage } from "../shell/WorkspacePageRail";
import { AgentAvatar, Button } from "../ui/ob";
import type { AvatarActivity } from "../ui/ob/AvatarActivity";
import type { AvatarHeat } from "../ui/ob/agent-avatar";
import "./tour.css";

/* Apresentação do Codebrain: um palco só, com os mesmos cinco agentes do
   começo ao fim. Trocar de cena muda o lugar, o tamanho e a atividade de cada
   um; o CSS faz o caminho. Só transform e opacity. */

type Scene = "hello" | "news" | "work" | "team" | "talks" | "levels" | "import" | "setup";
/** x e y em % do palco a partir do centro; s é a escala. */
type Mark = [x: number, y: number, s: number, activity?: AvatarActivity, heat?: AvatarHeat];

const CAST = AGENT_TEMPLATES.slice(0, 5);

const SCENES: Record<TourMode, Scene[]> = {
  welcome: ["hello", "work", "team", "talks", "levels", "import", "setup"],
  news: ["news", "talks", "team", "levels", "setup"],
};

const MARKS: Record<Scene, Mark[]> = {
  hello: [[0, 0, 2.4], [-21, 12, 1.5], [21, 12, 1.5], [-37, 24, 1.05], [37, 24, 1.05]],
  news: [[0, 2, 1.8, "done"], [-18, -12, 1], [18, -12, 1], [-32, 14, 1.2], [32, 14, 1.2]],
  work: [[-24, 4, 2.1, "read"], [-44, 34, 0.5], [-38, 37, 0.5], [40, 37, 0.5], [45, 34, 0.5]],
  team: [[0, -24, 1.35, "delegate"], [-34, 18, 1.1, "write"], [-12, 18, 1.1, "search"], [12, 18, 1.1, "run"], [34, 18, 1.1, "read"]],
  talks: [[-24, 2, 1.7], [-60, 30, 0.7], [-64, -20, 0.7], [62, 34, 0.7], [64, -24, 0.7]],
  levels: [[0, -8, 1.45, undefined, 4], [-18, 2, 1.15, undefined, 3], [18, 2, 1.15, undefined, 2], [-35, 12, 0.9, undefined, 1], [35, 12, 0.9]],
  import: [[0, -40, 0.62], [-9, -39.5, 0.55], [9, -39.5, 0.55], [-17, -39, 0.48], [17, -39, 0.48]],
  setup: [[0, -35, 0.9], [-12, -34, 0.8], [12, -34, 0.8], [-23, -33, 0.7], [23, -33, 0.7]],
};

const STEPS: AvatarActivity[] = ["read", "write", "run", "done"];
const LEVELS = [12, 8, 6, 4, 2];

function WorkProps({ step }: { step: number }) {
  const t = useT();
  return (
    <ol className="cb-tour-steps">
      {STEPS.slice(0, step + 1).map((id, index) => (
        <li key={id} data-now={index === step && id !== "done" ? "" : undefined} data-done={id === "done" ? "" : undefined}>
          <i aria-hidden>{index < step || id === "done" ? <Check /> : null}</i>
          <b>{t(`tour.step.${id}`)}</b>
          <small>{t(`tour.step.${id}.detail`)}</small>
        </li>
      ))}
    </ol>
  );
}

function TeamProps() {
  const [[fromX, fromY], ...helpers] = MARKS.team;
  return (
    <>
      <svg className="cb-tour-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {helpers.map(([x, y], index) => <path key={index} vectorEffect="non-scaling-stroke" style={{ animationDelay: `${300 + index * 90}ms` }} d={`M${50 + fromX} ${50 + fromY + 12}Q${50 + x} ${50 + fromY + 14} ${50 + x} ${50 + y - 12}`} />)}
      </svg>
      {helpers.map(([x, y], index) => (
        <span key={index} className="cb-tour-packet" aria-hidden style={{ "--fx": fromX, "--fy": fromY + 12, "--tx": x, "--ty": y - 12, animationDelay: `${900 + index * 420}ms` } as React.CSSProperties} />
      ))}
    </>
  );
}

function TalksProps() {
  const t = useT();
  return (
    <ul className="cb-tour-talks">
      {["a", "b", "c"].map((id) => (
        <li key={id} data-talk={id}>
          <MessageSquare aria-hidden />
          <span>{t(`tour.talk.${id}`)}</span>
          {id === "c" ? <Trash2 aria-hidden /> : <small>{t(`tour.talk.${id}.when`)}</small>}
        </li>
      ))}
      <li className="cb-tour-undo" aria-hidden><span>{t("agents.conversations.deleted")}</span><b>{t("agents.undo.action")}</b></li>
    </ul>
  );
}

function LevelProps() {
  const t = useT();
  return (
    <>
      {MARKS.levels.map(([x, y, s], index) => (
        <span key={index} className="cb-tour-level" style={{ "--x": x, "--y": y, "--s": s, "--fill": [0.82, 0.6, 0.45, 0.7, 0.35][index], animationDelay: `${420 + index * 90}ms` } as React.CSSProperties}>
          <b>{t("agents.level.name", { level: LEVELS[index] })}</b>
          <i aria-hidden><i /></i>
        </span>
      ))}
    </>
  );
}

const IMPORT_KINDS = ["skill", "agent"] as const;

/** Primeira abertura: traz o que a pessoa já tem nos harness instalados. Servidores MCP ficam nas Configurações. */
function ImportProps() {
  const dismiss = useLocalImports((state) => state.dismiss);
  const scanned = useLocalImports((state) => state.scanned);
  React.useEffect(() => { if (scanned) dismiss(IMPORT_KINDS); }, [scanned, dismiss]);
  return <div className="cb-tour-import"><ImportPicker kinds={IMPORT_KINDS} preselect /></div>;
}

type Cli = { id: string; label: string; found: boolean };

function SetupProps() {
  const t = useT();
  const theme = useTerminalSettings((state) => state.theme);
  const setTheme = useTerminalSettings((state) => state.setTheme);
  const [clis, setClis] = React.useState<Cli[] | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    const read = async () => {
      const list = await window.codeBrainApp?.cli?.registry?.().catch(() => []);
      if (!cancelled) setClis(Array.isArray(list) ? list : []);
    };
    void read();
    return () => { cancelled = true; };
  }, []);
  const found = (clis ?? []).filter((cli) => cli.found);
  return (
    <div className="cb-tour-setup">
      <section>
        <h3>{t("tour.setup.theme")}</h3>
        <div className="cb-tour-themes">
          {(["dark", "light"] as const).map((value) => (
            <button key={value} type="button" data-value={value} aria-pressed={(theme === "light" ? "light" : "dark") === value} onClick={() => setTheme(value)}>
              {value === "dark" ? <Moon aria-hidden /> : <Sun aria-hidden />}{t(`tour.setup.${value}`)}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3>{t("shell.density.label")}</h3>
        <DensityPicker />
      </section>
      <section>
        <h3>{t("tour.setup.clis")}</h3>
        {clis === null
          ? <p>{t("common.loading")}</p>
          : found.length > 0
            ? <ul>{found.map((cli, index) => <li key={cli.id} style={{ animationDelay: `${index * 60}ms` }}><Check aria-hidden />{cli.label}</li>)}</ul>
            : <p>{t("tour.setup.noClis")}</p>}
      </section>
    </div>
  );
}

export function Tour({ mode, version, onFinish }: { mode: TourMode; version?: string | null; onFinish: () => void }): React.ReactElement {
  const t = useT();
  const scenes = SCENES[mode];
  const [index, setIndex] = React.useState(0);
  const [step, setStep] = React.useState(0);
  const [leaving, setLeaving] = React.useState(false);
  const next = React.useRef<HTMLButtonElement | null>(null);
  const hasAgents = useAgentsStore((state) => state.agents.length > 0);
  const scene = scenes[index];
  const last = index === scenes.length - 1;

  const leave = React.useCallback((after?: () => void) => {
    setLeaving(true);
    after?.();
    // O tempo da saída no CSS.
    window.setTimeout(onFinish, document.documentElement.classList.contains("reduced-motion") ? 0 : 280);
  }, [onFinish]);

  // O app fica atrás, fora do alcance do teclado e do leitor de tela.
  React.useEffect(() => {
    const root = document.getElementById("root");
    const before = document.activeElement;
    root?.setAttribute("inert", "");
    next.current?.focus({ preventScroll: true });
    return () => {
      root?.removeAttribute("inert");
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); leave(); }
      // As setas dentro de um campo ou das abas são do campo.
      else if (event.target instanceof Element && event.target.closest("input, [role='tablist']")) return;
      else if (event.key === "ArrowRight") setIndex((value) => Math.min(value + 1, scenes.length - 1));
      else if (event.key === "ArrowLeft") setIndex((value) => Math.max(value - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leave, scenes.length]);

  React.useEffect(() => {
    if (scene !== "work") return;
    setStep(0);
    const timer = window.setInterval(() => setStep((value) => (value + 1) % STEPS.length), 1900);
    return () => window.clearInterval(timer);
  }, [scene]);

  return createPortal(
    <div className="cb-tour" role="dialog" aria-modal="true" aria-labelledby="cb-tour-title" aria-describedby="cb-tour-text" data-scene={scene} data-leaving={leaving || undefined}>
      <div className="cb-tour-stage">
        <div className="cb-tour-floor" aria-hidden />
        <div className="cb-tour-props" key={scene}>
          {scene === "work" && <WorkProps step={step} />}
          {scene === "team" && <TeamProps />}
          {scene === "talks" && <TalksProps />}
          {scene === "levels" && <LevelProps />}
          {scene === "import" && <ImportProps />}
          {scene === "setup" && <SetupProps />}
        </div>
        {CAST.map((agent, actor) => {
          const [x, y, s, activity, heat] = MARKS[scene][actor];
          const acting = scene === "work" && actor === 0 ? STEPS[step] : activity;
          return (
            <span key={agent.id} className="cb-tour-actor" data-actor={actor} aria-hidden style={{ "--x": x, "--y": y, "--s": s, "--i": actor } as React.CSSProperties}>
              <span className="cb-tour-actor-in">
                <AgentAvatar seed={agent.avatarSeed} color={agent.color} size={120} motion="idle" activity={acting ?? null} heat={heat ?? 0} />
                {scene === "team" && <b>{t(templateKey(agent, "name"))}</b>}
              </span>
            </span>
          );
        })}
      </div>
      <footer className="cb-tour-foot">
        <div className="cb-tour-copy" key={scene} aria-live="polite">
          <h2 id="cb-tour-title">{t(`tour.${scene}.title`)}</h2>
          <p id="cb-tour-text">{t(mode === "news" && scene === "team" ? "tour.team.news" : `tour.${scene}.text`, { version: version ?? "" })}</p>
        </div>
        <div className="cb-tour-nav">
          <div className="cb-tour-dots">
            {scenes.map((id, dot) => <button key={id} type="button" aria-label={t("tour.goTo", { number: dot + 1, total: scenes.length })} aria-current={dot === index ? "step" : undefined} data-past={dot < index || undefined} onClick={() => setIndex(dot)} />)}
          </div>
          <div className="cb-tour-actions">
            {!last && <Button variant="ghost" onClick={() => leave()}>{t("tour.skip")}</Button>}
            {index > 0 && <Button variant="ghost" size="icon" aria-label={t("tour.back")} title={t("tour.back")} onClick={() => setIndex(index - 1)}><ArrowLeft aria-hidden /></Button>}
            {last && <Button variant="ghost" onClick={() => leave(() => goPage("/squads"))}>{t("tour.squads")}</Button>}
            <Button ref={next} className="cb-tour-next" onClick={() => { if (!last) setIndex(index + 1); else leave(hasAgents ? undefined : () => useAgentsUi.getState().openNewAgent()); }}>
              {last ? t(hasAgents ? "tour.done" : "tour.firstAgent") : t(index === 0 ? "tour.start" : "tour.next")}
              {!last && <ArrowRight aria-hidden />}
            </Button>
          </div>
        </div>
      </footer>
    </div>,
    document.body,
  );
}
