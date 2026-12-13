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
 * O que é do Codebrain: a geometria. No OpenBot as silhuetas e os olhos vêm
 * do pacote de terceiros `@norbert_bodziony/bloub`, que é Solid e não está
 * disponível aqui; as curvas abaixo são implementação própria sobre o mesmo
 * vocabulário, então a troca do desenho por aquele pacote, se um dia ele
 * entrar, não muda a API nem os dados salvos.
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

/** Ângulos de amostragem da silhueta. 64 pontos, como no OpenBot. */
const SAMPLES = 64;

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

const SILHOUETTE_RADII: Readonly<Record<AvatarSilhouetteId, Radii>> = {
  cercle: Array.from({ length: SAMPLES }, () => 1),
  galet: normalize(
    ANGLES.map((angle) => 1 + 0.075 * Math.cos(2 * angle + 0.5) + 0.035 * Math.cos(3 * angle + 2.1)),
  ),
  squircle: superellipse(4.2),
  capsule: superellipse(5.5, 1, 0.72),
  triangle: polygon(3, -90, 4),
  hexagone: polygon(6, 0, 2),
  nuage: normalize(
    disks([
      { x: -0.44, y: 0.2, r: 0.54 },
      { x: 0.46, y: 0.2, r: 0.5 },
      { x: 0.02, y: 0.3, r: 0.6 },
      { x: -0.24, y: -0.3, r: 0.48 },
      { x: 0.3, y: -0.24, r: 0.44 },
    ]),
  ),
  carre: polygon(4, 45, 3),
  losange: polygon(4, -90, 3),
  pentagone: polygon(5, -90, 3),
  fantome: normalize(
    smooth(
      union(
        disks([{ x: 0, y: -0.12, r: 0.8 }]),
        rectangle(0.8, 0.12, 0.62),
        disks([
          { x: -0.54, y: 0.66, r: 0.27 },
          { x: 0, y: 0.66, r: 0.27 },
          { x: 0.54, y: 0.66, r: 0.27 },
        ]),
      ),
      1,
    ),
  ),
  meduse: normalize(
    smooth(
      union(
        disks([{ x: 0, y: -0.18, r: 0.82 }]),
        rectangle(0.82, 0, 0.3),
        disks([
          { x: -0.62, y: 0.4, r: 0.18 },
          { x: -0.21, y: 0.46, r: 0.18 },
          { x: 0.21, y: 0.46, r: 0.18 },
          { x: 0.62, y: 0.4, r: 0.18 },
        ]),
      ),
      1,
    ),
  ),
  poulpe: normalize(
    smooth(
      union(
        disks([{ x: 0, y: -0.2, r: 0.78 }]),
        rectangle(0.66, 0.1, 0.5),
        disks([
          { x: -0.56, y: 0.56, r: 0.22 },
          { x: -0.19, y: 0.62, r: 0.22 },
          { x: 0.19, y: 0.62, r: 0.22 },
          { x: 0.56, y: 0.56, r: 0.22 },
        ]),
      ),
      1,
    ),
  ),
};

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

/** Um olho: largura, altura, inclinação em graus e quanto está aberto. */
export interface AvatarEye {
  w: number;
  h: number;
  tilt: number;
  open: number;
}

export interface AvatarFace {
  /** Deslocamento horizontal do par de olhos, em unidades de raio. */
  shift: number;
  /** Deslocamento vertical do par de olhos. */
  lift: number;
  /** Distância entre os olhos. */
  split: number;
  eyes: readonly [AvatarEye, AvatarEye];
}

const eye = (w: number, h: number, tilt = 0, open = 1): AvatarEye => ({ w, h, tilt, open });
const pair = (w: number, h: number, tilt = 0, open = 1): readonly [AvatarEye, AvatarEye] => [
  eye(w, h, tilt, open),
  eye(w, h, -tilt, open),
];

const FACES: Readonly<Record<AvatarExpressionId, AvatarFace>> = {
  neutre: { shift: 0.04, lift: 0.06, split: 0.31, eyes: pair(0.186, 0.412) },
  attentif: { shift: 0.02, lift: 0.04, split: 0.32, eyes: pair(0.21, 0.44) },
  surpris: { shift: 0.01, lift: 0.0, split: 0.34, eyes: pair(0.45, 0.47) },
  excite: { shift: 0.02, lift: -0.04, split: 0.35, eyes: pair(0.4, 0.56, -10) },
  heureux: { shift: 0.02, lift: 0.05, split: 0.33, eyes: pair(0.27, 0.17, 14) },
  hilare: { shift: 0.01, lift: 0.07, split: 0.34, eyes: pair(0.34, 0.13, 20) },
  colere: { shift: 0.01, lift: 0.04, split: 0.33, eyes: pair(0.34, 0.15, 30) },
  triste: { shift: 0.01, lift: -0.06, split: 0.32, eyes: pair(0.22, 0.4, -28) },
  effraye: { shift: 0.0, lift: -0.08, split: 0.36, eyes: pair(0.4, 0.6) },
  mefiant: { shift: 0.07, lift: 0.03, split: 0.31, eyes: [eye(0.21, 0.4), eye(0.22, 0.15)] },
  confus: { shift: -0.08, lift: 0.02, split: 0.32, eyes: [eye(0.2, 0.44, -18), eye(0.28, 0.17, 14)] },
  curieux: { shift: 0.09, lift: -0.05, split: 0.32, eyes: [eye(0.24, 0.46, -8), eye(0.2, 0.38, -8)] },
  fier: { shift: 0.02, lift: 0.08, split: 0.33, eyes: pair(0.3, 0.15, 18) },
  timide: { shift: -0.1, lift: -0.07, split: 0.28, eyes: pair(0.17, 0.3) },
  blase: { shift: -0.12, lift: 0.01, split: 0.31, eyes: pair(0.3, 0.12) },
  somnolent: { shift: 0.03, lift: -0.05, split: 0.31, eyes: pair(0.2, 0.42, 0, 0.42) },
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

/**
 * Caminho fechado e suave pelos 64 pontos da silhueta (Catmull-Rom em
 * segmentos cúbicos). `scale` é o raio em unidades de viewBox.
 */
export function silhouettePath(silhouette: AvatarSilhouetteId, scale: number, squash = 1): string {
  const radii = SILHOUETTE_RADII[silhouette];
  const points = radii.map((radius, index) => ({
    x: radius * (COS[index] ?? 0) * scale,
    y: radius * (SIN[index] ?? 0) * scale * squash,
  }));
  const tension = 1 / 6;
  const first = points[0];
  if (!first) return "";
  let path = `M${round(first.x)} ${round(first.y)}`;
  for (let index = 0; index < points.length; index += 1) {
    const before = points[(index - 1 + points.length) % points.length]!;
    const here = points[index]!;
    const next = points[(index + 1) % points.length]!;
    const after = points[(index + 2) % points.length]!;
    const c1x = here.x + (next.x - before.x) * tension;
    const c1y = here.y + (next.y - before.y) * tension;
    const c2x = next.x - (after.x - here.x) * tension;
    const c2y = next.y - (after.y - here.y) * tension;
    path += `C${round(c1x)} ${round(c1y)} ${round(c2x)} ${round(c2y)} ${round(next.x)} ${round(next.y)}`;
  }
  return `${path}Z`;
}

/** Olho em cápsula: retângulo de cantos totalmente arredondados. */
export function eyePath(width: number, height: number): string {
  const halfWidth = Math.max(width, 0.01) / 2;
  const halfHeight = Math.max(height, 0.01) / 2;
  const radius = Math.min(halfWidth, halfHeight);
  const w = round(halfWidth);
  const h = round(halfHeight);
  const r = round(radius);
  return (
    `M${-w} ${round(-halfHeight + radius)}` +
    `A${r} ${r} 0 0 1 ${round(-halfWidth + radius)} ${-h}` +
    `L${round(halfWidth - radius)} ${-h}` +
    `A${r} ${r} 0 0 1 ${w} ${round(-halfHeight + radius)}` +
    `L${w} ${round(halfHeight - radius)}` +
    `A${r} ${r} 0 0 1 ${round(halfWidth - radius)} ${h}` +
    `L${round(-halfWidth + radius)} ${h}` +
    `A${r} ${r} 0 0 1 ${-w} ${round(halfHeight - radius)}Z`
  );
}

/** Posição e matriz de cada olho da expressão, em unidades de viewBox. */
export function eyeLayout(
  expression: AvatarExpressionId,
  scale: number,
  options: { eyeScale?: number; closed?: boolean } = {},
): Array<{ path: string; transform: string }> {
  const face = FACES[expression];
  const eyeScale = options.eyeScale ?? 1;
  return face.eyes.map((item, index) => {
    const side = index === 0 ? -1 : 1;
    const x = (face.shift + side * face.split) * scale;
    const y = -face.lift * scale;
    const open = options.closed ? 0.08 : item.open;
    const width = item.w * scale * eyeScale;
    const height = item.h * scale * eyeScale * open;
    return {
      path: eyePath(width, height),
      transform: `translate(${round(x)} ${round(y)}) rotate(${round(item.tilt)})`,
    };
  });
}
