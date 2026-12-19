/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import {
  ACTIVITY_FACE_LIFT,
  AVATAR_HOVER_EXPRESSIONS,
  FLAME_TONGUE_PATH,
  type AvatarColorId,
  type AvatarExpressionId,
  type AvatarFlames,
  type AvatarHeat,
  type AvatarMood,
  type AvatarSilhouetteId,
  type FlameLayer,
  EYE_STROKE,
  avatarAnimationPhase,
  avatarCrest,
  avatarFace,
  avatarFlames,
  avatarMoodPresentation,
  avatarProfile,
  avatarVisor,
  eyeLayout,
  furrowPath,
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
 * O desenho é do Codebrain (ver agent-avatar.ts): cabeça em dois hemisférios,
 * tela escura no rosto e olhos escritos em código.
 */

/** Meio lado do viewBox. A cabeça fica em torno do raio 100; a folga de 18
 *  acomoda antenas, orelhas e pinos. Os anéis de atividade são do CSS, então
 *  não precisam de espaço aqui. */
const VIEW = 118;
/** Atividades com o objeto na frente do corpo: o rosto sobe para não ficar tapado. */
const COVERING_ACTIVITIES: ReadonlySet<AvatarActivity> = new Set(["read", "run", "write", "web"]);
/** Abaixo disto a testa mostra só o sulco do meio: as dobras virariam ruído. */
const DETAIL_SIZE = 34;
/** A foto ocupa a caixa inteira, sem a folga: o fogo cresce junto com ela. */
const PHOTO_FIRE_VIEW = "-98 -98 196 196";
/** O SVG do desenho ocupa 128% da caixa (`.agent-avatar > svg` em app-shell.css); o fogo em HTML acompanha. */
const GENERATED_SVG_SCALE = 1.28;

/** Linhas de lista e abas cortam o que passa da caixa: nos tamanhos pequenos o
 *  corpo encolhe um pouco e desce, e a chama cabe no espaço que sobra. */
function fireView(size: number): string {
  if (size > 40) return `${-VIEW} ${-VIEW} ${VIEW * 2} ${VIEW * 2}`;
  return "-135 -166 270 270";
}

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

/** Caixa da língua de fogo (FLAME_TONGUE_PATH) em unidades da língua. */
const TONGUE_BOX = { x: -0.56, y: -1, w: 1.12, h: 1.18 } as const;

type ViewBox = { x: number; y: number; w: number };
function parseView(view: string): ViewBox {
  const [x = 0, y = 0, w = 1] = view.split(/\s+/).map(Number);
  return { x, y, w };
}
const pct = (value: number) => `${Math.round(value * 10000) / 100}%`;

/**
 * Fogo em HTML, por cima e por baixo do desenho. Cada língua e cada faísca é um
 * elemento próprio animado só com transform e opacity, que a GPU compõe sem
 * recalcular estilo nem layout da página. Dentro do SVG, as mesmas animações
 * refaziam a página inteira a cada frame e derrubavam a interface com muitos
 * agentes. As posições usam o mesmo viewBox do desenho, em porcentagem da caixa.
 */
function FireLayer({ flames, view, part, id, px }: { flames: AvatarFlames; view: string; part: "back" | "front"; id: string; px: number }): React.ReactElement {
  const box = parseView(view);
  const at = (x: number, y: number): React.CSSProperties => ({ left: pct((x - box.x) / box.w), top: pct((y - box.y) / box.w) });
  const size = (units: number) => pct(units / box.w);
  // A língua mora numa âncora de tamanho zero (o ponto de giro): medidas em px do avatar.
  const toPx = (units: number) => `${Math.round(((units * px) / box.w) * 100) / 100}px`;
  if (part === "front") {
    return (
      <span className="agent-avatar-fire agent-avatar-fire-html agent-avatar-fire-layer-front agent-avatar-fire-front" aria-hidden="true">
        {flames.sparks.map((spark, index) => (
          // Trilho do tamanho da subida (|dx| × |dy|), espelhado conforme o sinal:
          // o keyframe move translate(100%, 100%) sem var(), então roda na GPU.
          <span
            key={index}
            className="agent-avatar-spark-path"
            style={{
              ...at(spark.x, spark.y),
              width: size(Math.abs(spark.dx)),
              height: size(Math.abs(spark.dy)),
              transform: `scale(${spark.dx < 0 ? -1 : 1}, ${spark.dy < 0 ? -1 : 1})`,
            }}
          >
            <span className="agent-avatar-spark-track" style={{ animationDelay: `${spark.delay}s` }}>
              <span
                className="agent-avatar-spark"
                style={{
                  left: toPx(-spark.r),
                  top: toPx(-spark.r),
                  width: toPx(spark.r * 2),
                  height: toPx(spark.r * 2),
                  background: spark.hot ? "#ffe9b0" : flames.sparkColor,
                  animationDelay: `${spark.delay}s`,
                }}
              />
            </span>
          </span>
        ))}
      </span>
    );
  }
  const [glow, strength] = GLOW[flames.heat];
  return (
    <span className="agent-avatar-fire agent-avatar-fire-html agent-avatar-fire-layer-back agent-avatar-fire-back" aria-hidden="true">
      <span
        className="agent-avatar-fire-glow"
        style={{
          ...at(-flames.glow, -30 - flames.glow),
          width: size(flames.glow * 2),
          height: size(flames.glow * 2),
          background: `radial-gradient(closest-side, ${hexAlpha(glow, strength)} 35%, ${hexAlpha(glow, strength * 0.3)} 70%, ${hexAlpha(glow, 0)} 100%)`,
        }}
      />
      {flames.tongues.map((tongue, index) => {
        const gradient = `${id}-t${index}`;
        return (
          <span key={index} className="agent-avatar-flame-anchor" style={{ ...at(tongue.x, tongue.y), transform: `rotate(${tongue.rotate}deg)` }}>
            <span
              className="agent-avatar-flame"
              style={{
                left: toPx(TONGUE_BOX.x * tongue.width),
                top: toPx(TONGUE_BOX.y * tongue.height),
                width: toPx(TONGUE_BOX.w * tongue.width),
                height: toPx(TONGUE_BOX.h * tongue.height),
                animationDelay: `${tongue.delay}s`,
              }}
            >
              <svg viewBox={`${TONGUE_BOX.x} ${TONGUE_BOX.y} ${TONGUE_BOX.w} ${TONGUE_BOX.h}`} preserveAspectRatio="none" focusable="false" aria-hidden="true">
                <defs>
                  <linearGradient id={gradient} x1="0" y1="1" x2="0" y2="0">
                    {FLAME_STOPS[tongue.layer].map(([offset, color]) => (
                      <stop key={offset} offset={offset} stopColor={color} />
                    ))}
                  </linearGradient>
                </defs>
                <path d={FLAME_TONGUE_PATH} transform={tongue.flip ? "scale(-1 1)" : undefined} fill={`url(#${gradient})`} />
              </svg>
            </span>
          </span>
        );
      })}
    </span>
  );
}

function hexAlpha(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${Math.max(0, Math.min(1, Math.round(alpha * 1000) / 1000))})`;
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
function cachedEyes(shape: AvatarSilhouetteId, shown: AvatarExpressionId, closed: boolean): ReturnType<typeof eyeLayout> {
  const key = `${shape}|${shown}|${closed ? 1 : 0}`;
  let eyes = eyesCache.get(key);
  if (!eyes) eyesCache.set(key, eyes = eyeLayout(shown, avatarVisor(shape), { closed }));
  return eyes;
}
const headCache = new Map<string, { body: string; furrow: string }>();
function cachedHead(shape: AvatarSilhouetteId, detailed: boolean): { body: string; furrow: string } {
  const key = `${shape}|${detailed ? 1 : 0}`;
  let head = headCache.get(key);
  if (!head) headCache.set(key, head = { body: silhouettePath(shape), furrow: furrowPath(shape, detailed) });
  return head;
}

/** Mistura a cor do agente com outra. Hex fixo: o avatar é igual nos dois temas. */
function mix(hex: string, other: string, amount: number): string {
  const a = Number.parseInt(hex.slice(1), 16);
  const b = Number.parseInt(other.slice(1), 16);
  const channel = (shift: number) => Math.round(((a >> shift) & 255) * (1 - amount) + ((b >> shift) & 255) * amount);
  return `#${[16, 8, 0].map((shift) => channel(shift).toString(16).padStart(2, "0")).join("")}`;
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
        {flames ? <FireLayer flames={flames} view={PHOTO_FIRE_VIEW} part="back" id={fireId} px={size} /> : null}
        <img src={url} alt="" draggable={false} onError={() => setImageFailed(true)} />
        {flames ? <FireLayer flames={flames} view={PHOTO_FIRE_VIEW} part="front" id={fireId} px={size} /> : null}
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
  const asleep = Boolean(presentation.asleep);
  const visor = avatarVisor(shape);
  const eyes = cachedEyes(shape, shown, asleep);
  const mouth = asleep || activity === "done" ? "none" : avatarFace(shown).mouth;
  const plush = profile.style === "plush";
  const { body, furrow } = cachedHead(shape, size >= DETAIL_SIZE);
  // Cor fixa, não token: no OpenBot o avatar é igual nos dois temas, e as
  // ANSI do tema claro são escurecidas para texto, o que deixaria o corpo
  // barrento.
  const fill = profile.color.fallback;
  const deep = mix(fill, "#140a33", 0.42);
  const screen = mix(fill, "#0d0820", 0.88);
  const glow = mix(fill, "#ffffff", 0.72);
  const gradientId = `agent-avatar-${rawId.replace(/:/g, "")}`;
  const view = flames && flames.tongues.length > 0 ? fireView(size) : `${-VIEW} ${-VIEW} ${VIEW * 2} ${VIEW * 2}`;

  return (
    <span
      {...props}
      className={cx(classes, "agent-avatar-bloub")}
      // A respiração do desenho roda no próprio avatar (agent-avatar.css) e usa a mesma fase do SVG.
      style={breathe ? ({ ...withBreathe, ["--agent-avatar-phase" as string]: `-${avatarAnimationPhase(seed).toFixed(3)}s` } as React.CSSProperties) : withBreathe}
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
      {flames ? <FireLayer flames={flames} view={view} part="back" id={fireId} px={size * GENERATED_SVG_SCALE} /> : null}
      <svg
        className="bloub-avatar-svg"
        viewBox={view}
        width="100%"
        height="100%"
        focusable="false"
        aria-hidden="true"
        style={{ ["--agent-avatar-phase" as string]: `${-avatarAnimationPhase(seed).toFixed(3)}s` }}
      >
        <defs>
          <clipPath id={`${gradientId}-screen`}>
            <rect x={visor.x - visor.w / 2} y={visor.y - visor.h / 2} width={visor.w} height={visor.h} rx={visor.h * 0.42} />
          </clipPath>
          {plush ? (
            <>
            {/* Dois hemisférios: o direito fica na sombra, com corte seco no sulco. */}
            <linearGradient id={`${gradientId}-half`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0.5" stopColor="#140a33" stopOpacity="0" />
              <stop offset="0.5" stopColor="#140a33" stopOpacity="0.1" />
            </linearGradient>
            <linearGradient id={`${gradientId}-shade`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0.3" />
              <stop offset="0.42" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="0.6" stopColor="#140a33" stopOpacity="0" />
              <stop offset="1" stopColor="#140a33" stopOpacity="0.34" />
            </linearGradient>
            </>
          ) : null}
        </defs>
        <g className="agent-avatar-figure">
          <g className="agent-avatar-crest">
            {avatarCrest(shape).map((part, index) => {
              const tone = part.tip ? mix(fill, "#ffffff", 0.3) : deep;
              return part.stroke
                ? <path key={index} d={part.d} fill="none" stroke={tone} strokeWidth={part.stroke} strokeLinecap="round" />
                : <path key={index} d={part.d} fill={tone} stroke={tone} strokeWidth={4} strokeLinejoin="round" />;
            })}
          </g>
          <g className="bloub-avatar-body">
            <path d={body} fill={fill} />
            {plush ? (
              <>
                <path d={body} fill={`url(#${gradientId}-shade)`} />
                <path d={body} fill={`url(#${gradientId}-half)`} />
              </>
            ) : null}
            <path className="agent-avatar-furrow" d={furrow} fill="none" stroke={deep} strokeWidth={7} strokeLinecap="round" opacity={0.75} />
          </g>
          <g transform={activity && COVERING_ACTIVITIES.has(activity) ? `translate(0 ${-ACTIVITY_FACE_LIFT})` : undefined}>
          <rect
            className="agent-avatar-screen"
            x={visor.x - visor.w / 2}
            y={visor.y - visor.h / 2}
            width={visor.w}
            height={visor.h}
            rx={visor.h * 0.42}
            fill={screen}
            stroke={deep}
            strokeWidth={5}
          />
          {/* O recorte fica fora do olhar: o olho se mexe, a tela não. */}
          <g className="bloub-avatar-face" clipPath={`url(#${gradientId}-screen)`} fill={glow} stroke={glow} strokeWidth={EYE_STROKE} strokeLinecap="round" strokeLinejoin="round">
            <g className="agent-avatar-gaze">
              <g className="agent-avatar-blink">
                {(activity === "done" ? cachedEyes(shape, "heureux", false) : eyes).map((item, index) => (
                  <path key={index} d={item.path} transform={item.transform} fill={item.fill ? undefined : "none"} stroke={item.fill ? "none" : undefined} />
                ))}
              </g>
              {mouth === "cursor" ? (
                <rect className="agent-avatar-cursor" x={visor.x - 10} y={visor.y + visor.h * 0.2} width={20} height={8} rx={3} stroke="none" />
              ) : mouth === "open" ? (
                <ellipse className="agent-avatar-cursor" cx={visor.x} cy={visor.y + visor.h * 0.24} rx={6} ry={8} stroke="none" />
              ) : null}
            </g>
          </g>
          </g>
        </g>
        {activity ? <AvatarActivityScene activity={activity} color={fill} /> : null}
      </svg>
      {flames ? <FireLayer flames={flames} view={view} part="front" id={fireId} px={size * GENERATED_SVG_SCALE} /> : null}
      {indicator ? <AvatarIndicator kind={indicator} label={indicatorLabel} /> : null}
    </span>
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
