/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */

/**
 * Sistema de avatar de agente, no modelo do OpenBot.
 *
 * O que é portado do OpenBot (packages/brand/src/bloub-avatar.ts e
 * bloub-avatar-motion.ts): o vocabulário e as regras. Mesmos ids de silhueta
 * e de expressão, semente estável por agente decidindo silhueta e expressão,
 * os dois estilos (`plush` e `flat`), o seed codificando a face escolhida à
 * mão, a lista de candidatos do "sortear outro", e o mapa de humor → estado,
 * expressão, anéis e respiração.
 *
 * O que é do Codebrain: o desenho inteiro. O personagem nasce do logo `<|>`:
 * uma cabeça em dois hemisférios com sulcos de cérebro, uma tela escura no
 * rosto e olhos escritos em código (`< >`, `^_^`, `>_<`), com o cursor do
 * terminal no lugar da boca. Os ids de silhueta e expressão continuam os
 * mesmos porque estão salvos nos agentes; cada um ganhou uma forma daqui.
 *
 * A tela de cada cabeça é escolhida para caber nela, e os olhos são medidos
 * pela tela: nada do rosto sai do corpo (agent-avatar.test.tsx confere).
 *
 * A paleta é a do Codebrain: o roxo da marca e as cores ANSI do terminal.
 */

export type AvatarSilhouetteId =
  | "cercle"
  | "galet"
  | "squircle"
  | "capsule"
  | "triangle"
  | "hexagone"
  | "nuage"
  | "carre"
  | "losange"
  | "pentagone"
  | "fantome"
  | "meduse"
  | "poulpe";

export type AvatarExpressionId =
  | "neutre"
  | "attentif"
  | "surpris"
  | "excite"
  | "heureux"
  | "hilare"
  | "colere"
  | "triste"
  | "effraye"
  | "mefiant"
  | "confus"
  | "curieux"
  | "fier"
  | "timide"
  | "blase"
  | "somnolent";

export type AvatarStyle = "plush" | "flat";

export type AvatarMood = "idle" | "working" | "waiting" | "failed" | "responded" | "connecting" | "asleep";

/** Ângulos de amostragem da silhueta: o bastante para cantos e lóbulos nítidos. */
const SAMPLES = 96;

const ANGLES = Array.from({ length: SAMPLES }, (_, index) => (index / SAMPLES) * Math.PI * 2);
const COS = ANGLES.map(Math.cos);
const SIN = ANGLES.map(Math.sin);

type Radii = readonly number[];

/** Normaliza para que o raio máximo seja `peak`, mantendo a proporção. */
function normalize(radii: number[], peak = 1): number[] {
  const max = Math.max(...radii);
  if (max <= 0) return radii;
  return radii.map((value) => (value / max) * peak);
}

/** Média móvel circular: é o que arredonda os cantos dos polígonos. */
function smooth(radii: number[], passes = 1): number[] {
  let current = radii;
  for (let pass = 0; pass < passes; pass += 1) {
    const next = current.map((_, index) => {
      const before = current[(index - 1 + SAMPLES) % SAMPLES] ?? 0;
      const here = current[index] ?? 0;
      const after = current[(index + 1) % SAMPLES] ?? 0;
      return before * 0.25 + here * 0.5 + after * 0.25;
    });
    current = next;
  }
  return current;
}

/** Polígono regular de `sides` lados, girado e com os cantos amaciados. */
function polygon(sides: number, rotationDeg: number, rounding: number): number[] {
  const step = (Math.PI * 2) / sides;
  const apothem = Math.cos(step / 2);
  const rotation = (rotationDeg * Math.PI) / 180;
  const raw = ANGLES.map((angle) => {
    const local = (((angle - rotation) % step) + step) % step;
    return apothem / Math.cos(local - step / 2);
  });
  return normalize(smooth(raw, rounding));
}

/** Superelipse: `exponent` 2 é círculo, 4+ é squircle, 8+ é quase quadrado. */
function superellipse(exponent: number, scaleX = 1, scaleY = 1): number[] {
  return normalize(
    ANGLES.map((_, index) => {
      const x = Math.abs((COS[index] ?? 0) / scaleX) ** exponent;
      const y = Math.abs((SIN[index] ?? 0) / scaleY) ** exponent;
      return (x + y) ** (-1 / exponent);
    }),
  );
}

/** União de discos, pelo suporte radial. É o que desenha nuvem e fantasma. */
function disks(circles: ReadonlyArray<{ x: number; y: number; r: number }>): number[] {
  return ANGLES.map((_, index) => {
    const cos = COS[index] ?? 0;
    const sin = SIN[index] ?? 0;
    let far = 0;
    for (const circle of circles) {
      const along = cos * circle.x + sin * circle.y;
      const discriminant = along * along - (circle.x * circle.x + circle.y * circle.y - circle.r * circle.r);
      if (discriminant < 0) continue;
      const distance = along + Math.sqrt(discriminant);
      if (distance > far) far = distance;
    }
    return far;
  });
}

/** O maior de cada raio. Soma formas sem criar reentrância. */
function union(...shapes: number[][]): number[] {
  const [first = []] = shapes;
  return first.map((_, index) => Math.max(...shapes.map((shape) => shape[index] ?? 0)));
}

/** Retângulo, pelo suporte radial. Usado para achatar a base das silhuetas. */
function rectangle(halfWidth: number, top: number, bottom: number): number[] {
  return ANGLES.map((_, index) => {
    const cos = COS[index] ?? 0;
    const sin = SIN[index] ?? 0;
    const horizontal = cos === 0 ? Infinity : halfWidth / Math.abs(cos);
    const vertical = sin === 0 ? Infinity : (sin > 0 ? bottom : top) / Math.abs(sin);
    const limit = Math.min(horizontal, vertical);
    return Number.isFinite(limit) ? limit : 0;
  });
}

/** Mistura duas formas: 0 é só `a`, 1 é só `b`. Engorda polígonos finos. */
function blend(a: Radii, b: Radii, amount: number): number[] {
  return a.map((value, index) => value * (1 - amount) + (b[index] ?? 0) * amount);
}

const CIRCLE: Radii = Array.from({ length: SAMPLES }, () => 1);

/** Tela do rosto, em unidades de viewBox: centro, largura e altura. */
export interface AvatarVisor { x: number; y: number; w: number; h: number }

/** Peça atrás da cabeça (antena, pino, chifre): traço grosso ou forma cheia. */
export interface AvatarCrestPart { d: string; stroke?: number; tip?: boolean }

interface HeadSpec {
  radii: Radii;
  /** Meia largura e meia altura finais da cabeça, em unidades de viewBox. */
  half: readonly [number, number];
  /** Centro vertical da cabeça: desce quando há algo em cima. */
  cy: number;
  visor: AvatarVisor;
  crest?: readonly AvatarCrestPart[];
  /** Estreita o topo (positivo) ou a base (negativo). */
  taper?: number;
}

const mirror = (right: string, left: string, rest: Omit<AvatarCrestPart, "d"> = {}): AvatarCrestPart[] => [
  { d: left, ...rest },
  { d: right, ...rest },
];

const HEADS: Readonly<Record<AvatarSilhouetteId, HeadSpec>> = {
  // Cérebro: cinco lóbulos em cima, base lisa.
  cercle: {
    radii: smooth(disks([
      { x: -0.62, y: -0.22, r: 0.4 }, { x: -0.3, y: -0.56, r: 0.4 }, { x: 0.3, y: -0.56, r: 0.4 },
      { x: 0.62, y: -0.22, r: 0.4 }, { x: -0.5, y: 0.24, r: 0.5 }, { x: 0.5, y: 0.24, r: 0.5 }, { x: 0, y: 0.3, r: 0.6 },
    ]), 1),
    half: [100, 92], cy: 0, visor: { x: 0, y: 12, w: 148, h: 84 },
  },
  // Broto: seixo torto com uma folha.
  galet: {
    radii: ANGLES.map((angle) => 1 + 0.06 * Math.cos(2 * angle + 0.5) + 0.035 * Math.cos(3 * angle + 2.1)),
    half: [98, 82], cy: 14, visor: { x: 0, y: 20, w: 140, h: 80 },
    crest: [
      { d: "M0 -60Q-2 -84 4 -96", stroke: 11 },
      { d: "M4 -90C6 -111 28 -117 47 -108C42 -88 24 -79 4 -90Z", tip: true },
    ],
  },
  // Concha: o contorno do próprio logo, com antena.
  squircle: {
    radii: superellipse(3), half: [98, 82], cy: 14, taper: 0.14, visor: { x: 0, y: 20, w: 144, h: 82 },
    crest: [{ d: "M0 -58V-92", stroke: 11 }, { d: "M-15 -100a15 15 0 1 0 30 0a15 15 0 1 0 -30 0Z", tip: true }],
  },
  // Terminal: janela larga com duas antenas.
  capsule: {
    radii: superellipse(5.5, 1, 0.74), half: [102, 74], cy: 20, visor: { x: 0, y: 24, w: 156, h: 82 },
    crest: [
      ...mirror("M34 -44L58 -88", "M-34 -44L-58 -88", { stroke: 11 }),
      ...mirror("M47 -94a13 13 0 1 0 26 0a13 13 0 1 0 -26 0Z", "M-73 -94a13 13 0 1 0 26 0a13 13 0 1 0 -26 0Z", { tip: true }),
    ],
  },
  // Pico: montanha de base larga.
  triangle: {
    radii: blend(polygon(3, -90, 8), CIRCLE, 0.4), half: [104, 96], cy: -2, visor: { x: 0, y: 28, w: 132, h: 76 },
  },
  // Chip: hexágono com pinos dos lados.
  hexagone: {
    radii: polygon(6, 0, 4), half: [94, 88], cy: 0, visor: { x: 0, y: 8, w: 134, h: 80 },
    crest: [
      ...mirror("M60 -44H98", "M-60 -44H-98", { stroke: 15 }),
      ...mirror("M60 0H106", "M-60 0H-106", { stroke: 15 }),
      ...mirror("M60 44H98", "M-60 44H-98", { stroke: 15 }),
    ],
  },
  // Nuvem: deploy ambulante.
  nuage: {
    radii: smooth(disks([
      { x: -0.6, y: 0.2, r: 0.46 }, { x: 0.6, y: 0.22, r: 0.44 }, { x: 0, y: 0.26, r: 0.56 },
      { x: -0.26, y: -0.3, r: 0.52 }, { x: 0.38, y: -0.16, r: 0.44 },
    ]), 1),
    half: [106, 88], cy: 0, visor: { x: 0, y: 14, w: 146, h: 78 },
  },
  // Tecla: keycap com fones.
  carre: {
    radii: superellipse(6), half: [84, 84], cy: 8, taper: 0.12, visor: { x: 0, y: 14, w: 134, h: 82 },
    crest: [
      { d: "M-92 10C-92 -120 92 -120 92 10", stroke: 12 },
      ...mirror("M80 -14h14a14 14 0 0 1 14 14v28a14 14 0 0 1 -14 14h-14Z", "M-80 -14h-14a14 14 0 0 0 -14 14v28a14 14 0 0 0 14 14h14Z", { tip: true }),
    ],
  },
  // Gema: losango largo.
  losange: {
    radii: blend(polygon(4, -90, 5), CIRCLE, 0.45), half: [108, 98], cy: 0, visor: { x: 0, y: 6, w: 138, h: 76 },
  },
  // Gato: escudo com orelhas.
  pentagone: {
    radii: blend(polygon(5, 90, 5), CIRCLE, 0.35), half: [98, 88], cy: 12, visor: { x: 0, y: 8, w: 142, h: 78 },
    crest: mirror(
      "M26 -62L66 -108Q74 -116 78 -104L92 -34Z",
      "M-26 -62L-66 -108Q-74 -116 -78 -104L-92 -34Z",
    ),
  },
  // Daemon: processo de fundo, com chifres.
  fantome: {
    radii: smooth(union(
      disks([{ x: 0, y: -0.1, r: 0.8 }]), rectangle(0.8, 0.1, 0.62),
      disks([{ x: -0.54, y: 0.66, r: 0.27 }, { x: 0, y: 0.66, r: 0.27 }, { x: 0.54, y: 0.66, r: 0.27 }]),
    ), 1),
    half: [88, 92], cy: 12, visor: { x: 0, y: 4, w: 138, h: 80 },
    crest: mirror(
      "M30 -62C50 -70 62 -88 60 -114C86 -100 92 -68 76 -40Z",
      "M-30 -62C-50 -70 -62 -88 -60 -114C-86 -100 -92 -68 -76 -40Z", { tip: true },
    ),
  },
  // Sonda: cúpula com antena e jatos.
  meduse: {
    radii: smooth(union(
      disks([{ x: 0, y: -0.12, r: 0.84 }]), rectangle(0.84, 0, 0.36),
      disks([{ x: -0.6, y: 0.46, r: 0.2 }, { x: -0.2, y: 0.52, r: 0.2 }, { x: 0.2, y: 0.52, r: 0.2 }, { x: 0.6, y: 0.46, r: 0.2 }]),
    ), 1),
    half: [96, 82], cy: 16, visor: { x: 0, y: 12, w: 142, h: 78 },
    crest: [{ d: "M-26 -92Q0 -116 26 -92", stroke: 11, tip: true }, { d: "M0 -60V-84", stroke: 11 }],
  },
  // Polvo: muitos braços, muitas tarefas.
  poulpe: {
    radii: smooth(union(
      disks([{ x: 0, y: -0.16, r: 0.8 }]), rectangle(0.7, 0.1, 0.5),
      disks([{ x: -0.68, y: 0.52, r: 0.24 }, { x: -0.23, y: 0.64, r: 0.22 }, { x: 0.23, y: 0.64, r: 0.22 }, { x: 0.68, y: 0.52, r: 0.24 }]),
    ), 1),
    half: [98, 96], cy: 2, visor: { x: 0, y: -6, w: 138, h: 80 },
  },
};

export const avatarVisor = (silhouette: AvatarSilhouetteId): AvatarVisor => HEADS[silhouette].visor;
export const avatarCrest = (silhouette: AvatarSilhouetteId): readonly AvatarCrestPart[] => HEADS[silhouette].crest ?? [];

/** Quanto a tela sobe quando há um objeto na frente do corpo (livro, terminal). */
export const ACTIVITY_FACE_LIFT = 14;

/** Contorno da cabeça em unidades de viewBox, já centrado e na medida. */
export function silhouettePoints(silhouette: AvatarSilhouetteId): Array<{ x: number; y: number }> {
  const { radii, half, cy, taper = 0 } = HEADS[silhouette];
  const raw = radii.map((radius, index) => {
    const y = radius * (SIN[index] ?? 0);
    return { x: radius * (COS[index] ?? 0) * (1 + taper * y), y };
  });
  const xs = raw.map((point) => point.x);
  const ys = raw.map((point) => point.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return raw.map((point) => ({
    x: ((point.x - (left + right) / 2) / (right - left)) * 2 * half[0],
    y: ((point.y - (top + bottom) / 2) / (bottom - top)) * 2 * half[1] + cy,
  }));
}

/** Mesma ordem do OpenBot: é ela que a semente indexa. */
export const AVATAR_SILHOUETTES: readonly AvatarSilhouetteId[] = [
  "cercle",
  "galet",
  "squircle",
  "capsule",
  "triangle",
  "hexagone",
  "nuage",
  "carre",
  "losange",
  "pentagone",
];

/** Silhuetas que só saem por escolha explícita, nunca por sorteio. */
export const NAMED_AVATAR_SILHOUETTES: readonly AvatarSilhouetteId[] = ["fantome", "meduse", "poulpe"];

export const ALL_AVATAR_SILHOUETTES: readonly AvatarSilhouetteId[] = [
  ...AVATAR_SILHOUETTES,
  ...NAMED_AVATAR_SILHOUETTES,
];

export const AVATAR_EXPRESSIONS: readonly AvatarExpressionId[] = [
  "neutre",
  "attentif",
  "surpris",
  "excite",
  "heureux",
  "hilare",
  "colere",
  "triste",
  "effraye",
  "mefiant",
  "confus",
  "curieux",
  "fier",
  "timide",
  "blase",
  "somnolent",
];

export const AVATAR_STYLES: readonly AvatarStyle[] = ["plush", "flat"];

/**
 * Chave de tradução do nome de cada silhueta, expressão, estilo e cor. Os ids
 * vêm do vocabulário do OpenBot (em francês) e nunca aparecem para o
 * usuário; os textos estão em src/i18n/locales/*.json.
 *
 *   t(avatarSilhouetteKey("triangle"))  // "Triângulo" / "Triangle"
 */
export const avatarSilhouetteKey = (id: AvatarSilhouetteId): string => `avatar.silhouette.${id}`;
export const avatarExpressionKey = (id: AvatarExpressionId): string => `avatar.expression.${id}`;
export const avatarStyleKey = (id: AvatarStyle): string => `avatar.style.${id}`;
export const avatarColorKey = (id: AvatarColorId): string => `avatar.color.${id}`;

/* ── Rosto ────────────────────────────────────────────────────────────────
   Cada olho é um sinal de código desenhado numa célula de -1 a 1. O par vira
   um kaomoji com o cursor `_` no meio: é assim que o agente "fala" código.  */

/** Curvas dos sinais, na célula de -1 a 1. `fill` pinta; o resto é traço. */
const SIGNS = {
  lt: { d: "M.5 -.8L-.5 0L.5 .8" },
  gt: { d: "M-.5 -.8L.5 0L-.5 .8" },
  caret: { d: "M-.72 .42L0 -.5L.72 .42" },
  bar: { d: "M0 -.78V.78" },
  block: { d: "M-.3 -.8H.3Q.5 -.8 .5 -.6V.6Q.5 .8 .3 .8H-.3Q-.5 .8 -.5 .6V-.6Q-.5 -.8 -.3 -.8Z", fill: true },
  dash: { d: "M-.66 0H.66" },
  under: { d: "M-.66 .5H.66" },
  ring: { d: "M-.66 0A.66 .72 0 1 0 .66 0A.66 .72 0 1 0 -.66 0Z" },
  target: { d: "M-.8 0A.8 .9 0 1 0 .8 0A.8 .9 0 1 0 -.8 0ZM0 -.04V.04" },
  dot: { d: "M-.46 .1A.46 .4 0 1 0 .46 .1A.46 .4 0 1 0 -.46 .1Z", fill: true },
  slash: { d: "M.5 -.6L-.5 .6" },
  back: { d: "M-.5 -.6L.5 .6" },
  plus: { d: "M0 -.76V.76M-.76 0H.76" },
  smile: { d: "M-.68 -.2Q0 .72 .68 -.2" },
  tilde: { d: "M-.76 .18C-.4 -.6 .4 .6 .76 -.18" },
  open: { d: "M.36 -.84Q-.1 -.84 -.1 -.42Q-.1 0 -.46 0Q-.1 0 -.1 .42Q-.1 .84 .36 .84" },
  close: { d: "M-.36 -.84Q.1 -.84 .1 -.42Q.1 0 .46 0Q.1 0 .1 .42Q.1 .84 -.36 .84" },
  lens: { d: "M-.95 -.42H.95V0Q.95 .56 .4 .56H-.4Q-.95 .56 -.95 0Z", fill: true },
} as const satisfies Record<string, { d: string; fill?: boolean }>;

type SignId = keyof typeof SIGNS;

export interface AvatarFace {
  eyes: readonly [SignId, SignId];
  /** Boca: o cursor `_`, aberta (`o`), ou nenhuma. */
  mouth: "cursor" | "open" | "none";
}

const FACES: Readonly<Record<AvatarExpressionId, AvatarFace>> = {
  neutre: { eyes: ["lt", "gt"], mouth: "none" },
  attentif: { eyes: ["block", "block"], mouth: "none" },
  surpris: { eyes: ["ring", "ring"], mouth: "cursor" },
  excite: { eyes: ["plus", "plus"], mouth: "cursor" },
  heureux: { eyes: ["caret", "caret"], mouth: "cursor" },
  hilare: { eyes: ["gt", "lt"], mouth: "cursor" },
  colere: { eyes: ["back", "slash"], mouth: "cursor" },
  triste: { eyes: ["slash", "back"], mouth: "cursor" },
  effraye: { eyes: ["target", "target"], mouth: "open" },
  mefiant: { eyes: ["block", "dash"], mouth: "none" },
  confus: { eyes: ["ring", "tilde"], mouth: "cursor" },
  curieux: { eyes: ["open", "close"], mouth: "none" },
  fier: { eyes: ["lens", "lens"], mouth: "none" },
  timide: { eyes: ["dot", "dot"], mouth: "cursor" },
  blase: { eyes: ["dash", "dash"], mouth: "cursor" },
  somnolent: { eyes: ["under", "under"], mouth: "none" },
};

export function avatarFace(expression: AvatarExpressionId): AvatarFace {
  return FACES[expression];
}

/* ── Paleta ───────────────────────────────────────────────────────────────
   O OpenBot escolhe por matiz; aqui a paleta é a do Codebrain: o roxo da
   marca e as cores ANSI do terminal, que é a identidade do app. Cada opção
   tem id estável, porque é ele que vai no banco.                          */

export type AvatarColorId =
  | "brand"
  | "magenta"
  | "cyan"
  | "green"
  | "yellow"
  | "blue"
  | "red"
  | "violet"
  | "sand"
  | "grey";

export interface AvatarColorChoice {
  id: AvatarColorId;
  label: string;
  /** Token do tema; o avatar resolve para hex em runtime. */
  token: string;
  /** Hex de reserva, para quando não há CSS (teste, SSR, export). */
  fallback: string;
}

export const AVATAR_COLOR_CHOICES: readonly AvatarColorChoice[] = [
  { id: "brand", label: "Marca", token: "--cb-brand", fallback: "#5855e5" },
  { id: "magenta", label: "Magenta", token: "--cb-ansi-magenta", fallback: "#b78cff" },
  { id: "cyan", label: "Ciano", token: "--cb-ansi-cyan", fallback: "#58e6e6" },
  { id: "green", label: "Verde", token: "--cb-ansi-green", fallback: "#5ef2a0" },
  { id: "yellow", label: "Amarelo", token: "--cb-ansi-yellow", fallback: "#ffcc66" },
  { id: "blue", label: "Azul", token: "--cb-ansi-blue", fallback: "#6aa9ff" },
  { id: "red", label: "Vermelho", token: "--cb-ansi-red", fallback: "#ff5f6a" },
  { id: "violet", label: "Violeta", token: "--cb-ansi-bright-magenta", fallback: "#8b5cf6" },
  { id: "sand", label: "Areia", token: "--cb-ansi-bright-yellow", fallback: "#ffdd99" },
  { id: "grey", label: "Cinza", token: "--cb-fg-2", fallback: "#979797" },
];

const COLOR_BY_ID = new Map(AVATAR_COLOR_CHOICES.map((choice) => [choice.id, choice]));

/** Cores que o sorteio usa quando o agente não escolheu nenhuma. */
const AUTOMATIC_COLORS: readonly AvatarColorId[] = [
  "brand",
  "magenta",
  "cyan",
  "green",
  "yellow",
  "blue",
  "red",
  "violet",
];

export function avatarColorChoice(id: AvatarColorId): AvatarColorChoice | undefined {
  return COLOR_BY_ID.get(id);
}

/* ── Semente ──────────────────────────────────────────────────────────────
   Hash FNV-1a, como no OpenBot: a mesma semente dá sempre o mesmo avatar,
   em qualquer máquina, sem guardar nada além da string.                   */

/**
 * Hash FNV-1a, como no OpenBot, seguido do finalizador do MurmurHash3.
 *
 * Por que o finalizador: no FNV-1a puro o bit mais baixo do hash é só a
 * paridade dos caracteres, porque multiplicar por um primo ímpar preserva
 * paridade. Com 10 silhuetas e 16 expressões (dois módulos pares), os índices
 * de silhueta e de expressão de uma mesma semente ficavam com a paridade
 * presa um ao outro, e metade das combinações nunca aparecia — o editor de
 * avatar não conseguia montar, por exemplo, hexágono + feliz. A mistura
 * espalha todos os bits antes do módulo.
 */
function stableIndex(value: string, length: number): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) % length;
}

/** Fase inicial da animação, para dois avatares não respirarem juntos. */
export function avatarAnimationPhase(seed: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) / 0x100000000) * 1.4;
}

const NAMED_SEED_PATTERN = /:([a-z]+):(?:face|flat):\d+$/;
const FLAT_SEED_PATTERN = /:flat:\d+$/;
const STYLE_SEGMENT: Readonly<Record<AvatarStyle, string>> = { plush: "face", flat: "flat" };
const FACE_SEED_TRIES = 10_000;

function namedSilhouette(seed: string): AvatarSilhouetteId | null {
  const found = NAMED_SEED_PATTERN.exec(seed)?.[1];
  return found !== undefined && (NAMED_AVATAR_SILHOUETTES as readonly string[]).includes(found)
    ? (found as AvatarSilhouetteId)
    : null;
}

function seededSilhouette(seed: string): AvatarSilhouetteId {
  return AVATAR_SILHOUETTES[stableIndex(`${seed}:shape`, AVATAR_SILHOUETTES.length)] ?? "cercle";
}

function seededExpression(seed: string): AvatarExpressionId {
  return AVATAR_EXPRESSIONS[stableIndex(`${seed}:expression`, AVATAR_EXPRESSIONS.length)] ?? "neutre";
}

function automaticColor(seed: string): AvatarColorId {
  return AUTOMATIC_COLORS[stableIndex(`${seed}:color`, AUTOMATIC_COLORS.length)] ?? "brand";
}

export interface AvatarProfile {
  silhouette: AvatarSilhouetteId;
  expression: AvatarExpressionId;
  color: AvatarColorChoice;
  style: AvatarStyle;
}

/** O avatar de uma semente. `color` explícita vence o sorteio. */
export function avatarProfile(seed: string, color: AvatarColorId | null = null): AvatarProfile {
  return {
    silhouette: namedSilhouette(seed) ?? seededSilhouette(seed),
    expression: seededExpression(seed),
    color: COLOR_BY_ID.get(color ?? automaticColor(seed)) ?? AVATAR_COLOR_CHOICES[0]!,
    style: avatarStyleForSeed(seed),
  };
}

export function avatarStyleForSeed(seed: string): AvatarStyle {
  return FLAT_SEED_PATTERN.test(seed) ? "flat" : "plush";
}

export function avatarDefaultSeed(agentId: string, style: AvatarStyle): string {
  if (style === "plush") return agentId;
  const face = avatarProfile(agentId);
  return avatarSeedForFace(agentId, { silhouette: face.silhouette, expression: face.expression }, style);
}

/**
 * A semente que desenha exatamente esta face. É assim que o OpenBot guarda a
 * escolha do editor sem inventar outro campo: a face vira semente.
 */
export function avatarSeedForFace(
  agentId: string,
  face: { silhouette: AvatarSilhouetteId; expression: AvatarExpressionId },
  style: AvatarStyle = "plush",
): string {
  const named = (NAMED_AVATAR_SILHOUETTES as readonly string[]).includes(face.silhouette)
    ? face.silhouette
    : null;
  const prefix = named ? `${agentId}:${named}` : agentId;
  const target = named ? seededSilhouette(`${prefix}:${STYLE_SEGMENT[style]}:0`) : face.silhouette;
  for (let index = 0; index < FACE_SEED_TRIES; index += 1) {
    const candidate = `${prefix}:${STYLE_SEGMENT[style]}:${index}`;
    if (
      namedSilhouette(candidate) === named &&
      (named !== null || seededSilhouette(candidate) === target) &&
      seededExpression(candidate) === face.expression
    ) {
      return candidate;
    }
  }
  throw new Error("Nenhuma semente desenha esta face.");
}

/**
 * Os candidatos do "sortear outro": a semente atual primeiro, depois uma de
 * cada silhueta, e o resto completando até 12 sem repetir expressão — a mesma
 * regra do OpenBot, que é o que faz a galeria parecer variada.
 */
export function avatarCandidateSeeds(agentId: string, currentSeed: string, batch: number): string[] {
  const candidates = [currentSeed];
  const first = avatarProfile(currentSeed);
  const unseen = new Set<AvatarSilhouetteId>(AVATAR_SILHOUETTES);
  const expressions = new Set<AvatarExpressionId>([first.expression]);
  unseen.delete(first.silhouette);
  let index = 1;

  while (unseen.size > 0 && index < 4_000) {
    const candidate = `${agentId}:avatar:${batch}:${index}`;
    index += 1;
    if (candidates.includes(candidate)) continue;
    const profile = avatarProfile(candidate);
    if (!unseen.delete(profile.silhouette)) continue;
    candidates.push(candidate);
    expressions.add(profile.expression);
  }

  while (candidates.length < 12 && index < 8_000) {
    const candidate = `${agentId}:avatar:${batch}:${index}`;
    index += 1;
    if (candidates.includes(candidate)) continue;
    const profile = avatarProfile(candidate);
    if (expressions.has(profile.expression)) continue;
    candidates.push(candidate);
    expressions.add(profile.expression);
  }

  return candidates;
}

/* ── Humor ────────────────────────────────────────────────────────────────
   Mapa do OpenBot (bloub-avatar-motion.ts), com os mesmos efeitos: anéis em
   volta quando trabalha, respiração leve, expressão por estado.           */

export interface AvatarMoodPresentation {
  expression: AvatarExpressionId | null;
  rings: boolean;
  breathe: number;
  /** Olhos fechados: o avatar dorme. */
  asleep: boolean;
}

const MOODS: Readonly<Record<AvatarMood, AvatarMoodPresentation>> = {
  idle: { expression: null, rings: false, breathe: 0, asleep: false },
  working: { expression: "attentif", rings: true, breathe: 0.03, asleep: false },
  waiting: { expression: "curieux", rings: false, breathe: 0, asleep: false },
  failed: { expression: "triste", rings: false, breathe: 0, asleep: false },
  responded: { expression: "heureux", rings: false, breathe: 0, asleep: false },
  connecting: { expression: "attentif", rings: true, breathe: 0, asleep: false },
  asleep: { expression: "somnolent", rings: false, breathe: 0, asleep: true },
};

export function avatarMoodPresentation(mood: AvatarMood): AvatarMoodPresentation {
  return MOODS[mood];
}

export function avatarMoodIsBusy(mood: AvatarMood): boolean {
  const presentation = MOODS[mood];
  return presentation.rings || presentation.breathe > 0;
}

/* ── Calor (coroa de chamas) ──────────────────────────────────────────────
   Quanto mais o agente trabalha, mais ele pega fogo. Nível 0 é frio; cada
   nível acrescenta línguas de fogo atrás do corpo, altura, uma camada mais
   quente e velocidade. As cores vão do miolo âmbar às pontas rosa e violeta
   da marca. O desenho é estável por semente.                              */

export type AvatarHeat = 0 | 1 | 2 | 3 | 4;

export const AVATAR_HEATS: readonly AvatarHeat[] = [0, 1, 2, 3, 4];

export type FlameLayer = "outer" | "mid" | "core";

export interface FlameTongue {
  x: number;
  y: number;
  rotate: number;
  width: number;
  height: number;
  layer: FlameLayer;
  /** Espelha a língua, para a ponta curvar para o outro lado. */
  flip: boolean;
  /** Atraso negativo da animação, em segundos: cada língua tremula fora de fase. */
  delay: number;
}

export interface FlameSpark {
  x: number;
  y: number;
  r: number;
  /** Deslocamento da subida, em unidades de viewBox. */
  dx: number;
  dy: number;
  delay: number;
  /** Faísca branca (mais quente) no lugar da cor do nível. */
  hot: boolean;
}

export interface AvatarFlames {
  heat: AvatarHeat;
  /** Raio do halo atrás do corpo. */
  glow: number;
  tongues: FlameTongue[];
  sparks: FlameSpark[];
  sparkColor: string;
}

/** Língua de fogo de altura 1 e largura 1, com a base em y=0 e a ponta curva para a direita. */
export const FLAME_TONGUE_PATH =
  "M-.5 -.04C-.56 -.3 -.33 -.42 -.25 -.62C-.19 -.78 -.1 -.9 .12 -1C.06 -.86 .12 -.76 .24 -.6C.4 -.42 .56 -.28 .5 -.04C.46 .12 .25 .18 0 .18C-.25 .18 -.46 .12 -.5 -.04Z";

/** Faísca → cor por nível (índice = nível). */
const SPARK_COLORS = ["", "#ffb066", "#ff9d5c", "#ffb347", "#ffd166"] as const;

function seededRandom(seed: string): (index: number) => number {
  let hash = 0x811c9dc5;
  const value = `${seed}:flames`;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  const base = (hash >>> 0) / 0x100000000;
  return (index) => {
    const x = Math.sin((base * 1000 + index) * 999.7) * 43758.5453;
    return x - Math.floor(x);
  };
}

interface CrownSpec {
  count: number;
  height: number;
  width: number;
  layer: FlameLayer;
  spread: number;
  radius: number;
  salt: number;
}

function crown(spec: CrownSpec, random: (index: number) => number): FlameTongue[] {
  const tongues: FlameTongue[] = [];
  for (let index = 0; index < spec.count; index += 1) {
    const t = spec.count === 1 ? 0 : (index / (spec.count - 1)) * 2 - 1;
    const angle = (t * spec.spread * Math.PI) / 180;
    // Vizinhas alternam alta e baixa: fogo, não pétalas iguais.
    const short = (index + (spec.count - 1) / 2) % 2 === 1 ? 0.78 : 1;
    tongues.push({
      x: round(Math.sin(angle) * spec.radius),
      y: round(-Math.cos(angle) * spec.radius + 14),
      // O fogo sobe: as laterais abrem pouco e a ponta volta para o centro.
      rotate: round(t * spec.spread * 0.34),
      width: round(spec.width * (1 - 0.12 * Math.abs(t))),
      height: round(spec.height * short * (1 - 0.34 * Math.abs(t)) * (0.92 + random(spec.salt + index) * 0.16)),
      layer: spec.layer,
      flip: t === 0 ? random(spec.salt * 3) > 0.5 : t > 0,
      delay: round(-random(spec.salt * 7 + index) * 1.2),
    });
  }
  return tongues;
}

/** Nascem acima do corpo, para não virarem pontos sobre o rosto. */
function sparks(count: number, spread: number, rise: number, size: number, random: (index: number) => number): FlameSpark[] {
  return Array.from({ length: count }, (_, index) => {
    const side = count === 1 ? 0 : (index / (count - 1)) * 2 - 1;
    return {
      x: round(side * spread + (random(300 + index * 3) * 2 - 1) * 14),
      y: round(-122 + Math.abs(side) * 26 - random(300 + index) * 22),
      r: round((3 + random(300 + index * 13) * 2.5) * size),
      dx: round((random(300 + index * 5) * 2 - 1) * 24),
      dy: round(-(rise * 0.6 + random(300 + index * 11) * rise * 0.6)),
      delay: round(-random(300 + index * 17) * 3),
      hot: index % 3 === 0,
    };
  });
}

type CrownSize = Pick<CrownSpec, "count" | "height" | "width" | "spread">;

/** Coroa por nível (2 a 4) e camada, de fora para dentro. */
const CROWNS: Record<2 | 3 | 4, Partial<Record<FlameLayer, CrownSize>>> = {
  2: { outer: { count: 3, height: 106, width: 74, spread: 34 }, mid: { count: 1, height: 74, width: 54, spread: 0 } },
  3: { outer: { count: 5, height: 134, width: 72, spread: 62 }, mid: { count: 3, height: 100, width: 58, spread: 38 } },
  4: { outer: { count: 7, height: 164, width: 72, spread: 82 }, mid: { count: 5, height: 128, width: 56, spread: 60 }, core: { count: 3, height: 94, width: 44, spread: 32 } },
};

/** Até 40 px: menos línguas e mais largas, para a chama ainda ser lida como chama. */
const COMPACT_CROWNS: typeof CROWNS = {
  2: { outer: { count: 3, height: 86, width: 84, spread: 36 }, mid: { count: 1, height: 70, width: 62, spread: 0 } },
  3: { outer: { count: 3, height: 92, width: 84, spread: 42 }, mid: { count: 3, height: 74, width: 62, spread: 34 } },
  4: { outer: { count: 5, height: 93, width: 80, spread: 62 }, mid: { count: 3, height: 78, width: 70, spread: 42 }, core: { count: 1, height: 64, width: 54, spread: 0 } },
};

const CROWN_LAYERS: ReadonlyArray<{ layer: FlameLayer; radius: number; salt: number }> = [
  { layer: "outer", radius: 66, salt: 1 },
  { layer: "mid", radius: 62, salt: 50 },
  { layer: "core", radius: 58, salt: 90 },
];

/**
 * O fogo de um nível. `compact` (avatares de até 40 px) baixa e simplifica as
 * chamas para não invadirem a linha de cima numa lista.
 */
export function avatarFlames(heat: AvatarHeat, seed: string, compact = false): AvatarFlames | null {
  if (heat <= 0) return null;
  const random = seededRandom(seed);
  const crowns = heat >= 2 ? (compact ? COMPACT_CROWNS : CROWNS)[heat as 2 | 3 | 4] : {};
  const tongues = CROWN_LAYERS.flatMap(({ layer, radius, salt }) => {
    const size = crowns[layer];
    return size ? crown({ ...size, layer, radius, salt }, random) : [];
  });
  const sparkCount = (compact ? [0, 3, 2, 2, 3] : [0, 4, 3, 5, 7])[heat] ?? 0;
  const sparkSpread = [0, 46, 56, 72, 88][heat] ?? 0;
  const sparkRise = ([0, 70, 80, 100, 120][heat] ?? 0) * (compact ? 0.45 : 1);
  return {
    heat,
    glow: heat >= 3 ? 158 : 142,
    tongues,
    sparks: sparks(sparkCount, sparkSpread, sparkRise, compact ? 2 : 1, random),
    sparkColor: SPARK_COLORS[heat] ?? SPARK_COLORS[1],
  };
}

/** Faces do hover, como no OpenBot: o avatar reage ao ponteiro. */
export const AVATAR_HOVER_EXPRESSIONS: readonly AvatarExpressionId[] = [
  "surpris",
  "excite",
  "attentif",
  "curieux",
  "heureux",
];

/* ── Desenho ──────────────────────────────────────────────────────────── */

const round = (value: number) => Math.round(value * 100) / 100;

/** Caminho fechado e suave pelo contorno (Catmull-Rom em segmentos cúbicos). */
export function silhouettePath(silhouette: AvatarSilhouetteId): string {
  const points = silhouettePoints(silhouette);
  const tension = 1 / 6;
  const at = (index: number) => points[(index + points.length) % points.length]!;
  let path = `M${round(at(0).x)} ${round(at(0).y)}`;
  for (let index = 0; index < points.length; index += 1) {
    const before = at(index - 1);
    const here = at(index);
    const next = at(index + 1);
    const after = at(index + 2);
    const c1x = here.x + (next.x - before.x) * tension;
    const c1y = here.y + (next.y - before.y) * tension;
    const c2x = next.x - (after.x - here.x) * tension;
    const c2y = next.y - (after.y - here.y) * tension;
    path += `C${round(c1x)} ${round(c1y)} ${round(c2x)} ${round(c2y)} ${round(next.x)} ${round(next.y)}`;
  }
  return `${path}Z`;
}

/** Sulcos do cérebro na testa: o do meio separa os hemisférios, como no logo. */
export function furrowPath(silhouette: AvatarSilhouetteId, detailed: boolean): string {
  const points = silhouettePoints(silhouette);
  // Começa na borda de dentro: o contorno fica em x=0, que nem sempre é o ponto mais alto.
  const top = Math.min(...points.filter((point) => Math.abs(point.x) < 8).map((point) => point.y)) + 4;
  const { y, h } = HEADS[silhouette].visor;
  const room = y - h / 2 - top;
  const middle = `M0 ${round(top)}V${round(top + room)}`;
  if (!detailed || room < 24) return middle;
  const fold = top + room * 0.56;
  const bend = Math.min(room * 0.3, 14);
  return `${middle}M20 ${round(fold)}q10 ${round(-bend)} 20 0t18 ${round(bend * 0.4)}M-20 ${round(fold)}q-10 ${round(-bend)} -20 0t-18 ${round(bend * 0.4)}`;
}

/** Traço dos olhos, em unidades de viewBox. Grosso para ler em 28 px. */
export const EYE_STROKE = 13;

export interface AvatarEyeShape {
  path: string;
  transform: string;
  fill: boolean;
  /** Meia largura e meia altura ocupadas, com o traço. */
  reach: readonly [number, number];
  x: number;
  y: number;
}

/** Escala um caminho da célula de -1 a 1 (coordenadas absolutas, com arcos). */
function scaleSign(d: string, w: number, h: number): string {
  return d.replace(/([MLHVQCAZ])([^MLHVQCAZ]*)/g, (_, command: string, rest: string) => {
    const values = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const scaled = values.map((value, index) => {
      if (command === "H") return value * w;
      if (command === "V") return value * h;
      if (command === "A") {
        const slot = index % 7;
        return slot === 0 || slot === 5 ? value * w : slot === 1 || slot === 6 ? value * h : value;
      }
      return index % 2 === 0 ? value * w : value * h;
    });
    return command + scaled.map(round).join(" ");
  });
}

/** Os dois olhos da expressão, medidos pela tela da cabeça. */
export function eyeLayout(
  expression: AvatarExpressionId,
  visor: AvatarVisor,
  options: { closed?: boolean } = {},
): AvatarEyeShape[] {
  const halfWidth = visor.w * 0.145;
  const halfHeight = visor.h * 0.29;
  return FACES[expression].eyes.map((id, index) => {
    const sign: { d: string; fill?: boolean } = SIGNS[options.closed ? "smile" : id];
    const x = round(visor.x + (index === 0 ? -1 : 1) * visor.w * 0.25);
    const y = round(visor.y);
    const edge = sign.fill ? 0 : EYE_STROKE / 2;
    return {
      path: scaleSign(sign.d, halfWidth, halfHeight),
      transform: `translate(${x} ${y})`,
      fill: Boolean(sign.fill),
      reach: [halfWidth + edge, halfHeight + edge],
      x,
      y,
    };
  });
}
