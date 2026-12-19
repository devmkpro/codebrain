import React from "react";

/**
 * O que o agente está fazendo, desenhado: as mãos e o objeto na frente do
 * corpo. Coordenadas do avatar (corpo com raio 100 no centro).
 *
 * Só existe no DOM enquanto há atividade, e o movimento é todo CSS com
 * transform e opacity (src/styles/agent-activity-motion.css): nada de timer,
 * canvas ou biblioteca, para não custar memória com muitos agentes abertos.
 */
export type AvatarActivity =
  | "think"
  | "read"
  | "search"
  | "run"
  | "write"
  | "web"
  | "delegate"
  | "wait"
  | "done";

const INK = "#1e1a38";
const PAPER = "#f4f1ff";
const LILAC = "#a594ff";
const DEEP = "#6f5bd6";

function Hand({ x, y, color, className }: { x: number; y: number; color: string; className?: string }): React.ReactElement {
  return (
    <g className={className}>
      <circle cx={x} cy={y} r={17} fill={color} stroke="#000" strokeOpacity={0.22} strokeWidth={3} />
    </g>
  );
}

function Scene({ activity, color }: { activity: AvatarActivity; color: string }): React.ReactElement {
  switch (activity) {
    case "think":
      return (
        <>
          <g fill={LILAC}>
            <circle className="aa-dot" cx={84} cy={-72} r={8} />
            <circle className="aa-dot aa-d1" cx={106} cy={-96} r={12} />
            <circle className="aa-dot aa-d2" cx={138} cy={-122} r={17} />
          </g>
          <Hand x={34} y={72} color={color} className="aa-chin" />
        </>
      );
    case "read":
      return (
        <>
          <path d="M0 50Q-40 30-88 42V112Q-40 100 0 118Q40 100 88 112V42Q40 30 0 50Z" fill={PAPER} stroke={DEEP} strokeWidth={5} strokeLinejoin="round" />
          <path d="M-72 62q26-5 54 5M-72 80q26-5 54 5M18 67q28-10 54-5M18 85q28-10 54-5" fill="none" stroke={LILAC} strokeWidth={6} strokeLinecap="round" />
          <path className="aa-page" d="M0 50Q40 30 88 42V112Q40 100 0 118Z" fill="#dcd4ff" />
          <path d="M0 50V118" stroke={DEEP} strokeWidth={5} />
          <Hand x={-90} y={84} color={color} />
          <Hand x={90} y={84} color={color} className="aa-flip" />
        </>
      );
    case "search":
      return (
        <g className="aa-lens">
          <path d="M34 42L66 82" stroke={INK} strokeWidth={17} strokeLinecap="round" />
          <circle cx={10} cy={8} r={42} fill="#dff3ff" fillOpacity={0.34} stroke={PAPER} strokeWidth={10} />
          <path d="M-14-8Q-6-22 10-23" fill="none" stroke="#fff" strokeWidth={7} strokeLinecap="round" />
          <Hand x={70} y={88} color={color} />
        </g>
      );
    case "run":
      return (
        <>
          <rect x={-86} y={40} width={172} height={76} rx={14} fill={INK} stroke={DEEP} strokeWidth={5} />
          <circle cx={-70} cy={54} r={4} fill="#ff7a7a" />
          <circle cx={-57} cy={54} r={4} fill="#ffcf5c" />
          <circle cx={-44} cy={54} r={4} fill="#5fd19a" />
          <path d="M-70 70l10 8-10 8" fill="none" stroke={LILAC} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
          <g fill={PAPER}>
            <rect className="aa-type" x={-50} y={75} width={78} height={7} rx={3.5} />
            <rect className="aa-type aa-d1" x={-70} y={95} width={58} height={7} rx={3.5} fill="#5fd19a" />
          </g>
          <rect className="aa-caret" x={36} y={71} width={7} height={15} rx={2} fill={LILAC} />
          <Hand x={-48} y={120} color={color} className="aa-tap" />
          <Hand x={48} y={120} color={color} className="aa-tap aa-tap-b" />
        </>
      );
    case "write":
      return (
        <>
          <rect x={-74} y={40} width={128} height={78} rx={11} fill={PAPER} stroke={DEEP} strokeWidth={5} />
          <g fill={LILAC}>
            <rect x={-58} y={56} width={72} height={7} rx={3.5} />
            <rect className="aa-type" x={-58} y={75} width={88} height={7} rx={3.5} fill={DEEP} />
            <rect className="aa-type aa-d1" x={-58} y={94} width={62} height={7} rx={3.5} />
          </g>
          <g className="aa-pencil">
            <path d="M-54 78L-44 60L10 6L26 22L-28 76Z" fill="#ffcf5c" stroke={INK} strokeWidth={5} strokeLinejoin="round" />
            <path d="M-54 78L-49 69L-45 73Z" fill={INK} />
            <Hand x={4} y={48} color={color} />
          </g>
          <Hand x={-76} y={96} color={color} />
        </>
      );
    case "web":
      return (
        <>
          <g className="aa-globe">
            <circle cx={0} cy={76} r={44} fill="#2b6fd6" stroke={PAPER} strokeWidth={5} />
            <path d="M-42 64H42M-42 90H42" stroke="#a9d0ff" strokeWidth={4} />
            <ellipse className="aa-meridian" cx={0} cy={76} rx={42} ry={42} fill="none" stroke="#a9d0ff" strokeWidth={4} />
            <ellipse className="aa-meridian aa-d1" cx={0} cy={76} rx={42} ry={42} fill="none" stroke="#a9d0ff" strokeWidth={4} />
          </g>
          <Hand x={-54} y={92} color={color} />
          <Hand x={54} y={92} color={color} />
        </>
      );
    case "delegate":
      return (
        <>
          {[-1, 1].map((side) => (
            <g key={side} className={side < 0 ? "aa-mini" : "aa-mini aa-d1"}>
              <circle cx={side * 96} cy={70} r={32} fill={side < 0 ? "#58cfe6" : "#ff8fb4"} stroke="#000" strokeOpacity={0.18} strokeWidth={3} />
              <rect x={side * 96 - 23} y={59} width={46} height={25} rx={10} fill={INK} />
              <path d={`M${side * 96 - 7} 66l-6 5.5l6 5.5M${side * 96 + 7} 66l6 5.5l-6 5.5`} fill="none" stroke={PAPER} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" />
            </g>
          ))}
          <g className="aa-pass">
            <rect x={-20} y={62} width={40} height={30} rx={6} fill={PAPER} stroke={DEEP} strokeWidth={5} />
            <path d="M-16 67L0 79L16 67" fill="none" stroke={DEEP} strokeWidth={5} strokeLinejoin="round" />
          </g>
        </>
      );
    case "wait":
      return (
        <>
          <g className="aa-wave">
            <path d="M72 40Q108 24 104-28" fill="none" stroke={color} strokeWidth={24} strokeLinecap="round" />
            <circle cx={104} cy={-36} r={21} fill={color} stroke="#000" strokeOpacity={0.22} strokeWidth={3} />
          </g>
          <g className="aa-alert">
            <circle cx={-92} cy={-82} r={30} fill={LILAC} />
            <path d="M-92-98V-80M-92-66V-65" stroke={INK} strokeWidth={10} strokeLinecap="round" />
          </g>
        </>
      );
    case "done":
      return (
        <>
          <g className="aa-burst">
            {CONFETTI.map(([x, y, fill], index) => (
              <rect key={index} className="aa-confetti" x={-6} y={-60} width={12} height={17} rx={3} fill={fill} style={{ ["--aa-x" as string]: `${x}px`, ["--aa-y" as string]: `${y}px` }} />
            ))}
          </g>
          <g className="aa-check">
            <circle cx={76} cy={72} r={31} fill="#5fd19a" />
            <path d="M62 72L72 83L91 61" fill="none" stroke="#0d3322" strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </>
      );
  }
}

const CONFETTI: ReadonlyArray<readonly [number, number, string]> = [
  [-128, -44, LILAC], [-84, -92, "#ff8fb4"], [-30, -112, "#ffcf5c"], [34, -114, "#5fd19a"],
  [88, -90, "#58cfe6"], [130, -40, "#ff8fb4"], [-112, 34, "#ffcf5c"], [116, 30, LILAC],
];

export function AvatarActivityScene({ activity, color }: { activity: AvatarActivity; color: string }): React.ReactElement {
  return (
    <g key={activity} className="agent-avatar-scene">
      <Scene activity={activity} color={color} />
    </g>
  );
}
