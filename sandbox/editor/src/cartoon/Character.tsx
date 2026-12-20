/**
 * Rowjow, the Town's mascot: a young trader in a hoodie, drawn as one SVG rig.
 * Every joint is a number, so poses blend smoothly and the mouth follows the
 * voice. Flat colours with a thick ink outline, like a studio explainer.
 */

export interface Pose {
  /** Upper arm angle from hanging down, degrees; positive swings the arm out to its own side. */
  lArm: number; lElbow: number; rArm: number; rElbow: number;
  /** Body lean (deg), head tilt (deg). */
  lean: number; tilt: number;
  /** Eyebrows: -1 worried/sad .. 0 calm .. 1 angry/serious; raise lifts both. */
  brow: number; raise: number;
  /** Mouth curve when closed: -1 frown .. 1 big smile. */
  smile: number;
  /** Eye openness 0..1.2 (1.2 = wide, shocked). */
  eyes: number;
}

export const POSES: Record<string, Pose> = {
  talk: { lArm: 10, lElbow: -30, rArm: 12, rElbow: -20, lean: 0, tilt: 0, brow: 0, raise: 0.2, smile: 0.4, eyes: 1 },
  point: { lArm: 8, lElbow: -25, rArm: 95, rElbow: 8, lean: 4, tilt: 4, brow: 0.5, raise: 0, smile: 0.2, eyes: 1 },
  explain: { lArm: 28, lElbow: 62, rArm: 30, rElbow: 66, lean: 0, tilt: -3, brow: 0, raise: 0.5, smile: 0.5, eyes: 1 },
  panic: { lArm: 150, lElbow: 125, rArm: 150, rElbow: 125, lean: -3, tilt: 0, brow: -1, raise: 1, smile: -1, eyes: 1.25 },
  sad: { lArm: 4, lElbow: -6, rArm: 4, rElbow: -6, lean: -2, tilt: 8, brow: -1, raise: 0.3, smile: -0.8, eyes: 0.7 },
  win: { lArm: 160, lElbow: -15, rArm: 160, rElbow: -15, lean: 0, tilt: -4, brow: 0, raise: 1, smile: 1, eyes: 1.1 },
  serious: { lArm: 22, lElbow: -105, rArm: 100, rElbow: 15, lean: 3, tilt: 0, brow: 1, raise: 0, smile: -0.1, eyes: 0.95 },
  think: { lArm: 12, lElbow: -158, rArm: 6, rElbow: -10, lean: 0, tilt: 10, brow: 0.2, raise: 0.6, smile: 0, eyes: 0.9 },
  shrug: { lArm: 50, lElbow: 95, rArm: 50, rElbow: 95, lean: 0, tilt: 6, brow: -0.3, raise: 1, smile: -0.3, eyes: 1 },
};

export function blend(a: Pose, b: Pose, k: number): Pose {
  const out = { ...a };
  for (const key of Object.keys(a) as Array<keyof Pose>) out[key] = a[key] + (b[key] - a[key]) * k;
  return out;
}

const INK = "#16142b";
const SKIN = "#f4c29d";
const SKIN_SHADE = "#e3a47d";
const HAIR = "#2a1d3a";
const PANTS = "#232a52";

function Arm({ x, y, side, arm, elbow, sleeve }: { x: number; y: number; side: 1 | -1; arm: number; elbow: number; sleeve: string }) {
  // side 1 = character's left (screen right). Angles swing outward for each side.
  return (
    <g transform={`translate(${x} ${y}) rotate(${-side * arm})`}>
      <rect x={-26} y={-10} width={52} height={130} rx={26} fill={sleeve} stroke={INK} strokeWidth={8} />
      <g transform={`translate(0 112) rotate(${-side * elbow})`}>
        <rect x={-23} y={-12} width={46} height={118} rx={23} fill={sleeve} stroke={INK} strokeWidth={8} />
        <rect x={-25} y={86} width={50} height={18} rx={6} fill="#ffffff" stroke={INK} strokeWidth={6} />
        <circle cx={0} cy={124} r={29} fill={SKIN} stroke={INK} strokeWidth={8} />
        <ellipse cx={side * -10} cy={118} rx={9} ry={15} fill={SKIN_SHADE} opacity={0.6} />
      </g>
    </g>
  );
}

/** The mascot standing with feet at (0,0), about 900 units tall. `talk` is mouth openness 0..1. */
export function Character({ pose, talk, blink, hoodie, accent, look = 0 }: { pose: Pose; talk: number; blink: number; hoodie: string; accent: string; look?: number }) {
  const eye = Math.max(0.08, pose.eyes * (1 - blink));
  const browY = -12 * pose.raise;
  const browRot = 14 * pose.brow;
  const open = Math.max(0, Math.min(1, talk));
  const smileY = 22 * pose.smile;
  return (
    <g>
      {/* shadow */}
      <ellipse cx={0} cy={6} rx={190} ry={26} fill="#000" opacity={0.28} />
      <g transform={`rotate(${pose.lean} 0 -300)`}>
        {/* legs */}
        <rect x={-92} y={-300} width={78} height={290} rx={30} fill={PANTS} stroke={INK} strokeWidth={8} />
        <rect x={14} y={-300} width={78} height={290} rx={30} fill={PANTS} stroke={INK} strokeWidth={8} />
        <path d="M -112 -10 q 0 -40 44 -40 h 30 q 20 0 22 40 z" fill="#ffffff" stroke={INK} strokeWidth={8} />
        <path d="M 112 -10 q 0 -40 -44 -40 h -30 q -20 0 -22 40 z" fill="#ffffff" stroke={INK} strokeWidth={8} />
        <rect x={-118} y={-14} width={104} height={16} rx={6} fill={accent} stroke={INK} strokeWidth={6} />
        <rect x={14} y={-14} width={104} height={16} rx={6} fill={accent} stroke={INK} strokeWidth={6} />
        {/* back arm (character's right, screen left) */}
        <Arm x={-118} y={-560} side={-1} arm={pose.rArm} elbow={pose.rElbow} sleeve={hoodie} />
        {/* hoodie body */}
        <path d="M -150 -560 q 0 -50 60 -62 h 180 q 60 12 60 62 l 16 270 q 2 30 -30 30 h -272 q -32 0 -30 -30 z" fill={hoodie} stroke={INK} strokeWidth={9} />
        <path d="M -70 -400 h 140 q 14 0 14 14 v 60 h -168 v -60 q 0 -14 14 -14 z" fill="#000" opacity={0.14} />
        <path d="M -30 -600 l -6 90 M 30 -600 l 6 90" stroke="#ffffff" strokeWidth={8} strokeLinecap="round" />
        <circle cx={-36} cy={-505} r={8} fill="#ffffff" stroke={INK} strokeWidth={4} />
        <circle cx={36} cy={-505} r={8} fill="#ffffff" stroke={INK} strokeWidth={4} />
        <text x={0} y={-440} textAnchor="middle" fontFamily="RowjowAnton" fontSize={70} fill={accent} stroke={INK} strokeWidth={3}>RJ</text>
        {/* neck + head */}
        <rect x={-34} y={-660} width={68} height={70} rx={20} fill={SKIN_SHADE} stroke={INK} strokeWidth={8} />
        <g transform={`translate(0 -770) rotate(${pose.tilt})`}>
          <ellipse cx={-128} cy={10} rx={26} ry={34} fill={SKIN} stroke={INK} strokeWidth={8} />
          <ellipse cx={128} cy={10} rx={26} ry={34} fill={SKIN} stroke={INK} strokeWidth={8} />
          <ellipse cx={0} cy={0} rx={130} ry={140} fill={SKIN} stroke={INK} strokeWidth={9} />
          {/* hair */}
          <path d="M -132 -20 q -10 -120 90 -138 q 70 -14 120 30 q 40 30 50 100 q -40 -50 -100 -56 q 10 30 -10 50 q -20 -40 -70 -44 q -30 0 -60 40 z" fill={HAIR} stroke={INK} strokeWidth={8} strokeLinejoin="round" />
          {/* cheeks */}
          <ellipse cx={-78} cy={52} rx={24} ry={14} fill="#ff8a8a" opacity={0.45} />
          <ellipse cx={78} cy={52} rx={24} ry={14} fill="#ff8a8a" opacity={0.45} />
          {/* eyes */}
          {[-1, 1].map((s) => (
            <g key={s} transform={`translate(${s * 52} 0)`}>
              <ellipse cx={0} cy={0} rx={30} ry={36 * eye} fill="#ffffff" stroke={INK} strokeWidth={7} />
              {eye > 0.25 ? <circle cx={look * 10 + s * 2} cy={4} r={Math.min(15, 15 * eye)} fill={INK} /> : null}
              {eye > 0.25 ? <circle cx={look * 10 + s * 2 + 6} cy={-3} r={5} fill="#ffffff" /> : null}
              <rect x={-30} y={-62 + browY} width={60} height={13} rx={6} fill={HAIR} transform={`rotate(${s * browRot} 0 ${-56 + browY})`} />
            </g>
          ))}
          {/* nose */}
          <path d="M -4 22 q 14 14 0 26" stroke={INK} strokeWidth={6} fill="none" strokeLinecap="round" />
          {/* mouth */}
          {open > 0.12 ? (
            <g transform="translate(0 84)">
              <path d={`M -44 ${-smileY * 0.3} Q 0 ${-8 - smileY * 0.6} 44 ${-smileY * 0.3} Q 40 ${18 + 46 * open} 0 ${24 + 50 * open} Q -40 ${18 + 46 * open} -44 ${-smileY * 0.3} z`} fill="#5b1426" stroke={INK} strokeWidth={7} strokeLinejoin="round" />
              <ellipse cx={0} cy={14 + 38 * open} rx={22} ry={8 + 10 * open} fill="#ff6b81" />
              <path d={`M -34 ${-smileY * 0.3 + 2} Q 0 ${-2 - smileY * 0.6} 34 ${-smileY * 0.3 + 2} L 30 ${8} Q 0 ${10} -30 ${8} z`} fill="#ffffff" />
            </g>
          ) : (
            <path d={`M -40 ${84} Q 0 ${84 + smileY * 1.4} 40 ${84}`} stroke={INK} strokeWidth={8} fill="none" strokeLinecap="round" />
          )}
        </g>
        {/* front arm (character's left, screen right) */}
        <Arm x={118} y={-560} side={1} arm={pose.lArm} elbow={pose.lElbow} sleeve={hoodie} />
      </g>
    </g>
  );
}
