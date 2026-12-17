/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import {
  AVATAR_HOVER_EXPRESSIONS,
  FLAME_TONGUE_PATH,
  type AvatarColorId,
  type AvatarExpressionId,
  type AvatarFlames,
  type AvatarHeat,
  type AvatarMood,
  type AvatarSilhouetteId,
  type FlameLayer,
  avatarAnimationPhase,
  avatarFlames,
  avatarMoodPresentation,
  avatarProfile,
  eyeLayout,
  silhouettePath,
} from "./agent-avatar";
import { AvatarActivityScene, type AvatarActivity } from "./AvatarActivity";
import { cx } from "./utils";
import { useT } from "../../../i18n/runtime";

/**
 * Avatar de agente, no sistema do OpenBot
 * (packages/ui/src/features/agents/AgentAvatar.tsx), reescrito em React.
 *
 * Mantido do original: as classes e os dados que o CSS do shell lê
 * (`agent-avatar`, `agent-avatar-motion-*`, `agent-avatar-custom`,
 * `agent-avatar-bloub`, `bloub-avatar-svg`, `data-avatar`, `data-mood`,
 * `data-breathe`), a foto do agente vencendo o avatar gerado, a volta para o
 * desenho quando a imagem falha, a expressão por humor, a reação ao ponteiro
 * e ao foco, os anéis de "trabalhando" e a fase de animação por semente, para
 * dois avatares não respirarem no mesmo compasso.
 *
 * O desenho é do Codebrain (ver agent-avatar.ts): silhueta de 64 pontos,
 * olhos em cápsula e, opcionalmente, o glifo `<|>` da marca.
 */

/** Meio lado do viewBox. O corpo tem raio 100; a folga de 18 acomoda as
 *  silhuetas que passam do círculo (triângulo, fantasma). Os anéis de
 *  atividade são do CSS, então não precisam de espaço aqui. */
const VIEW = 118;
const BODY_RADIUS = 100;
/** A foto ocupa a caixa inteira, sem a folga: o fogo cresce junto com ela. */
const PHOTO_FIRE_VIEW = "-98 -98 196 196";

/** Linhas de lista e abas cortam o que passa da caixa: nos tamanhos pequenos o
 *  corpo encolhe um pouco e desce, e a chama cabe no espaço que sobra. */
function fireView(size: number): string {
  if (size > 40) return `${-VIEW} ${-VIEW} ${VIEW * 2} ${VIEW * 2}`;
  return "-135 -166 270 270";
}
/** Olhos um pouco maiores que no vocabulário base: em 28–40 px é o olho que
 *  carrega a expressão, como no OpenBot. */
const EYE_SCALE = 1.22;

export type AvatarMotion = "hover" | "always" | "idle";

export interface AgentAvatarProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, "children"> {
  /** Semente do agente: decide silhueta e expressão. */
  seed: string;
  /** Cor escolhida; sem ela, a semente sorteia na paleta do Codebrain. */
  color?: AvatarColorId | null;
  /** Foto do agente. Vence o desenho enquanto carregar. */
  url?: string | null;
  mood?: AvatarMood;
  motion?: AvatarMotion;
  /** Força a silhueta (editor de avatar). */
  silhouette?: AvatarSilhouetteId;
  /** Força a expressão (editor de avatar). */
  expression?: AvatarExpressionId;
  /** Tamanho em px. A sidebar do OpenBot usa 40; o cabeçalho, 28. */
  size?: number;
  /** Marca d'água `<|>` do Codebrain sobre o corpo. */
  glyph?: boolean;
  /** Para a animação (lista longa, captura, movimento reduzido). */
  paused?: boolean;
  /**
   * Selo de estado no canto do avatar, como o indicador da sidebar do
   * OpenBot: três pontos animados trabalhando, ponto âmbar aguardando você,
   * ponto vermelho com erro. Sem ele, o avatar não mostra selo.
   */
  indicator?: AgentAvatarIndicator | null;
  /** Nome acessível do selo, quando o estado não está escrito ao lado. */
  indicatorLabel?: string;
  /**
   * Calor de uso (0–4): quanto mais o agente trabalhou nos últimos dias, mais
   * fogo atrás do corpo. Vale para o desenho e para a foto.
   */
  heat?: AvatarHeat;
  /** O que o agente está fazendo agora: mãos, objeto e olhar animados. Só no desenho, não na foto. */
  activity?: AvatarActivity | null;
}

/* Gradientes do fogo. Hex fixo pelo mesmo motivo do corpo: o avatar é igual
   nos dois temas. Base quente (âmbar) e pontas frias (rosa e violeta). */
const FLAME_STOPS: Record<FlameLayer, Array<[number, string]>> = {
  outer: [[0, "#ff7a59"], [0.45, "#f0559f"], [1, "#8f6bff"]],
  mid: [[0, "#ffb347"], [0.5, "#ff7d52"], [1, "#f9549a"]],
  core: [[0, "#fff4cf"], [0.5, "#ffd55c"], [1, "#ff9a3d"]],
};

const GLOW: Record<AvatarHeat, [string, number]> = {
  0: ["#ff9d5c", 0],
  1: ["#ff9d5c", 0.16],
  2: ["#f0559f", 0.22],
  3: ["#ff6f61", 0.32],
  4: ["#ff9a3d", 0.42],
};

function FireDefs({ id, heat }: { id: string; heat: AvatarHeat }): React.ReactElement {
  const [glow, strength] = GLOW[heat];
  return (
    <defs>
      {(Object.keys(FLAME_STOPS) as FlameLayer[]).map((layer) => (
        <linearGradient key={layer} id={`${id}-${layer}`} x1="0" y1="1" x2="0" y2="0">
          {FLAME_STOPS[layer].map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </linearGradient>
      ))}
      <radialGradient id={`${id}-glow`}>
        <stop offset="0.35" stopColor={glow} stopOpacity={strength} />
        <stop offset="0.7" stopColor={glow} stopOpacity={strength * 0.3} />
        <stop offset="1" stopColor={glow} stopOpacity={0} />
      </radialGradient>
    </defs>
  );
}

/** Halo e línguas de fogo: vai atrás do corpo, que esconde a base delas. */
function FireBack({ flames, id }: { flames: AvatarFlames; id: string }): React.ReactElement {
  return (
    <g className="agent-avatar-fire-back">
      <circle className="agent-avatar-fire-glow" cy={-30} r={flames.glow} fill={`url(#${id}-glow)`} />
      {flames.tongues.map((tongue, index) => (
        <g key={index} transform={`translate(${tongue.x} ${tongue.y}) rotate(${tongue.rotate})`}>
          <g className="agent-avatar-flame" style={{ animationDelay: `${tongue.delay}s` }}>
            <path d={FLAME_TONGUE_PATH} transform={`scale(${tongue.flip ? -tongue.width : tongue.width} ${tongue.height})`} fill={`url(#${id}-${tongue.layer})`} />
          </g>
        </g>
      ))}
    </g>
  );
}

/** Faíscas que sobem, na frente do corpo. */
function FireFront({ flames }: { flames: AvatarFlames }): React.ReactElement {
  return (
    <g className="agent-avatar-fire-front">
      {flames.sparks.map((spark, index) => (
        <circle
          key={index}
          className="agent-avatar-spark"
          cx={spark.x}
          cy={spark.y}
          r={spark.r}
          fill={spark.hot ? "#ffe9b0" : flames.sparkColor}
          style={{ ["--spark-dx" as string]: `${spark.dx}px`, ["--spark-dy" as string]: `${spark.dy}px`, animationDelay: `${spark.delay}s` }}
        />
      ))}
    </g>
  );
}

export type AgentAvatarIndicator = "working" | "waiting" | "failed";

function AvatarIndicator({ kind, label }: { kind: AgentAvatarIndicator; label?: string }): React.ReactElement {
  return (
    <span
      className="agent-avatar-indicator"
      data-indicator={kind}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : "true"}
    >
      {kind === "working" ? (
        <>
          <span />
          <span />
          <span />
        </>
      ) : null}
    </span>
  );
}

/* A geometria só depende da forma e da expressão, que têm poucos valores.
   Calcular uma vez por combinação evita refazer os caminhos SVG a cada
   renderização de cada avatar da lista. */
const eyesCache = new Map<string, ReturnType<typeof eyeLayout>>();
function cachedEyes(shown: AvatarExpressionId, closed: boolean): ReturnType<typeof eyeLayout> {
  const key = `${shown}|${closed ? 1 : 0}`;
  let eyes = eyesCache.get(key);
  if (!eyes) eyesCache.set(key, eyes = eyeLayout(shown, BODY_RADIUS, { closed, eyeScale: EYE_SCALE }));
  return eyes;
}
const silhouetteCache = new Map<string, string>();
function cachedSilhouette(shape: Parameters<typeof silhouettePath>[0], scale: number): string {
  const key = `${String(shape)}|${scale}`;
  let body = silhouetteCache.get(key);
  if (body === undefined) silhouetteCache.set(key, body = silhouettePath(shape, BODY_RADIUS, scale));
  return body;
}

function shallowEqualStyle(a: React.CSSProperties | undefined, b: React.CSSProperties | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key]);
}

/** Só renderiza de novo quando alguma prop muda de verdade (style comparado por valor). */
function sameAvatarProps(prev: AgentAvatarProps, next: AgentAvatarProps): boolean {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<keyof AgentAvatarProps>;
  for (const key of keys) {
    if (key === "style") { if (!shallowEqualStyle(prev.style, next.style)) return false; }
    else if (prev[key] !== next[key]) return false;
  }
  return true;
}

function AgentAvatarView({
  seed,
  color = null,
  url = null,
  mood = "idle",
  motion = "hover",
  silhouette,
  expression,
  size = 40,
  glyph = false,
  paused = false,
  indicator = null,
  indicatorLabel,
  heat = 0,
  activity = null,
  className,
  style,
  ...props
}: AgentAvatarProps): React.ReactElement {
  const [imageFailed, setImageFailed] = React.useState(false);
  const [hovered, setHovered] = React.useState(false);
  const rawId = React.useId();
  React.useEffect(() => setImageFailed(false), [url]);
  const flames = React.useMemo(() => avatarFlames(heat, seed, size <= 40), [heat, seed, size]);
  const fireId = `agent-avatar-fire-${rawId.replace(/:/g, "")}`;
  const heatAttrs = flames ? { "data-heat": String(flames.heat), "data-fire-paused": paused ? "" : undefined } : {};

  const presentation = avatarMoodPresentation(mood);
  const profile = React.useMemo(() => avatarProfile(seed, color), [seed, color]);
  const breathe = presentation.breathe > 0 && !paused ? String(presentation.breathe) : undefined;
  const classes = cx("agent-avatar", `agent-avatar-motion-${motion}`, className);
  const sizing = { ...style, width: `${size}px`, height: `${size}px` } as React.CSSProperties;
  const withBreathe = breathe
    ? ({ ...sizing, ["--agent-avatar-breathe" as string]: breathe } as React.CSSProperties)
    : sizing;

  if (url && !imageFailed) {
    return (
      <span
        {...props}
        className={cx(classes, "agent-avatar-custom")}
        style={withBreathe}
        data-avatar="image"
        data-mood={mood}
        data-breathe={breathe}
        {...heatAttrs}
        aria-hidden={indicatorLabel ? undefined : "true"}
      >
        {flames ? (
          <svg className="agent-avatar-fire agent-avatar-fire-layer-back" viewBox={PHOTO_FIRE_VIEW} focusable="false" aria-hidden="true">
            <FireDefs id={fireId} heat={flames.heat} />
            <FireBack flames={flames} id={fireId} />
          </svg>
        ) : null}
        <img src={url} alt="" draggable={false} onError={() => setImageFailed(true)} />
        {flames ? (
          <svg className="agent-avatar-fire agent-avatar-fire-layer-front" viewBox={PHOTO_FIRE_VIEW} focusable="false" aria-hidden="true">
            <FireFront flames={flames} />
          </svg>
        ) : null}
        {indicator ? <AvatarIndicator kind={indicator} label={indicatorLabel} /> : null}
      </span>
    );
  }

  const hoverExpression = hoverFace(seed, profile.expression);
  const shown: AvatarExpressionId =
    expression ??
    (activity === "done" ? "heureux" : activity === "wait" ? "attentif" : null) ??
    (hovered && motion !== "idle" && mood === "idle" ? hoverExpression : null) ??
    presentation.expression ??
    profile.expression;
  const shape = silhouette ?? profile.silhouette;
  const eyes = cachedEyes(shown, Boolean(presentation.asleep));
  const plush = profile.style === "plush";
  const body = cachedSilhouette(shape, plush ? 0.98 : 1);
  // Cor fixa, não token: no OpenBot o avatar é igual nos dois temas, e as
  // ANSI do tema claro são escurecidas para texto, o que deixaria o corpo
  // barrento. Os olhos usam a tinta do logo, que também não muda de tema.
  const fill = profile.color.fallback;
  const gradientId = `agent-avatar-${rawId.replace(/:/g, "")}`;

  return (
    <span
      {...props}
      className={cx(classes, "agent-avatar-bloub")}
      style={withBreathe}
      data-avatar="generated"
      data-mood={mood}
      data-style={profile.style}
      data-breathe={breathe}
      data-rings={presentation.rings && !paused && !activity ? "" : undefined}
      data-activity={activity ?? undefined}
      {...heatAttrs}
      aria-hidden={indicatorLabel ? undefined : "true"}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    >
      <svg
        className="bloub-avatar-svg"
        viewBox={flames && flames.tongues.length > 0 ? fireView(size) : `${-VIEW} ${-VIEW} ${VIEW * 2} ${VIEW * 2}`}
        width="100%"
        height="100%"
        focusable="false"
        aria-hidden="true"
        style={{ ["--agent-avatar-phase" as string]: `${-avatarAnimationPhase(seed).toFixed(3)}s` }}
      >
        {plush ? (
          <defs>
            {/* Volume de pelúcia: luz no alto à esquerda, sombra embaixo.
                Brancos e pretos translúcidos sobre a cor do agente, para
                funcionar com qualquer cor da paleta e nos dois temas. */}
            <radialGradient id={`${gradientId}-light`} cx="34%" cy="26%" r="72%">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0.42" />
              <stop offset="0.45" stopColor="#ffffff" stopOpacity="0.1" />
              <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`${gradientId}-shade`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0.5" stopColor="#000000" stopOpacity="0" />
              <stop offset="1" stopColor="#000000" stopOpacity="0.26" />
            </linearGradient>
          </defs>
        ) : null}
        <g className="agent-avatar-figure">
        {flames ? (
          <>
            <FireDefs id={fireId} heat={flames.heat} />
            <FireBack flames={flames} id={fireId} />
          </>
        ) : null}
        <g className="bloub-avatar-body">
          <path d={body} fill={fill} />
          {plush ? (
            <>
              <path d={body} fill={`url(#${gradientId}-shade)`} />
              <path d={body} fill={`url(#${gradientId}-light)`} />
            </>
          ) : null}
        </g>
        <g className="bloub-avatar-face" fill="var(--openbot-logo-eye, #040007)">
          <g className="agent-avatar-gaze">
            <g className="agent-avatar-blink">
              {activity === "done" ? (
                /* Olhos sorrindo: nenhuma expressão de olho aberto lê como comemoração. */
                <path d="M-46 4Q-30-28-14 4M14 4Q30-28 46 4" fill="none" stroke="var(--openbot-logo-eye, #040007)" strokeWidth={12} strokeLinecap="round" />
              ) : eyes.map((item, index) => (
                <path key={index} d={item.path} transform={item.transform} />
              ))}
            </g>
          </g>
        </g>
        {glyph ? <CodebrainGlyph /> : null}
        </g>
        {activity ? <AvatarActivityScene activity={activity} color={fill} /> : null}
        {flames ? <FireFront flames={flames} /> : null}
      </svg>
      {indicator ? <AvatarIndicator kind={indicator} label={indicatorLabel} /> : null}
    </span>
  );
}

/**
 * Glifo da marca: o cérebro `<|>` do logo do Codebrain
 * (src/assets/codebrain-logo.svg), reduzido e posto como marca d'água sobre o
 * corpo. É a parte Codebrain do avatar: a silhueta e a expressão são o
 * vocabulário do OpenBot, o glifo é a assinatura daqui.
 */
function CodebrainGlyph(): React.ReactElement {
  return (
    <g
      className="bloub-avatar-glyph"
      fill="none"
      stroke="var(--openbot-logo-eye, #040007)"
      strokeWidth={7}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={0.32}
      transform="translate(0 54) scale(0.42)"
    >
      <path d="M-30 -40 C -50 -40, -60 -20, -60 0 C -60 30, -40 50, 0 50 C 40 50, 60 30, 60 0 C 60 -20, 50 -40, 30 -40 Z" />
      <path d="M0 -40 L0 50" />
      <path d="M-25 -10 L-35 0 L-25 10" />
      <path d="M25 -10 L35 0 L25 10" />
    </g>
  );
}

/** Face do hover, estável por semente: o mesmo agente sempre reage igual. */
function hoverFace(seed: string, resting: AvatarExpressionId): AvatarExpressionId {
  const choices = AVATAR_HOVER_EXPRESSIONS.filter((face) => face !== resting);
  let hash = 0x811c9dc5;
  const value = `${seed}:hover`;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return choices[(hash >>> 0) % choices.length] ?? "attentif";
}

export interface AgentAvatarChoiceProps {
  seed: string;
  color?: AvatarColorId | null;
  selected?: boolean;
  label?: string;
  size?: number;
  onSelect: (seed: string) => void;
}

/** Um avatar da galeria de escolha ("sortear outro" do OpenBot). */
export function AgentAvatarChoice({
  seed,
  color = null,
  selected = false,
  label,
  size = 56,
  onSelect,
}: AgentAvatarChoiceProps): React.ReactElement {
  const t = useT();
  return (
    <button
      type="button"
      className="agent-avatar-choice"
      aria-label={label ?? t("avatar.choice.use")}
      aria-pressed={selected}
      data-selected={selected ? "" : undefined}
      onClick={() => onSelect(seed)}
    >
      <AgentAvatar seed={seed} color={color} size={size} motion="hover" />
    </button>
  );
}

export const AgentAvatar = React.memo(AgentAvatarView, sameAvatarProps);
