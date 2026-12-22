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
  write: { lArm: 20, lElbow: -110, rArm: 26, rElbow: -96, lean: 3, tilt: 9, brow: 0.3, raise: 0, smile: 0.2, eyes: 0.8 },
  breathe: { lArm: 42, lElbow: 38, rArm: 42, rElbow: 38, lean: -1, tilt: -4, brow: -0.1, raise: 0.4, smile: 0.4, eyes: 0.35 },
  calm: { lArm: 26, lElbow: 28, rArm: 26, rElbow: 28, lean: 0, tilt: 3, brow: -0.1, raise: 0.1, smile: 0.6, eyes: 0.8 },
  stop: { lArm: 82, lElbow: 88, rArm: 10, rElbow: -18, lean: 4, tilt: -2, brow: 1, raise: 0, smile: -0.3, eyes: 1.05 },
  facepalm: { lArm: 40, lElbow: -150, rArm: 8, rElbow: -10, lean: -2, tilt: 12, brow: -0.9, raise: 0.3, smile: -0.7, eyes: 0.4 },
  count: { lArm: 58, lElbow: 84, rArm: 12, rElbow: -20, lean: 2, tilt: -3, brow: 0.2, raise: 0.6, smile: 0.5, eyes: 1.05 },
};

export function blend(a: Pose, b: Pose, k: number): Pose {
  const out = { ...a };
  for (const key of Object.keys(a) as Array<keyof Pose>) out[key] = a[key] + (b[key] - a[key]) * k;
  return out;
}

const INK = "#16142b";
const SKIN = "#f6c6a0";
const SKIN_SHADE = "#e0a07a";
const HAIR = "#2a1d3a";
const HAIR_HI = "#4a3766";
const PANTS = "#232a52";
const PANTS_SHADE = "#1a1f40";

/** A darker copy of a #rrggbb colour, for shading. */
export function shade(hex: string, k = 0.78): string {
  const n = (i: number) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0");
  return `#${n(1)}${n(3)}${n(5)}`;
}

/** A mitten hand with a thumb; open = fingers spread a little. */
function Hand({ side, open }: { side: 1 | -1; open: number }) {
  return (
    <g transform="translate(0 126)">
      <path d={`M -26 -16 Q -34 26 0 34 Q 34 26 26 -16 Q 0 -30 -26 -16 Z`} fill={SKIN} stroke={INK} strokeWidth={7} strokeLinejoin="round" />
      <path d={`M ${side * -22} -6 q ${side * -26} ${-6 - open * 10} ${side * -24} ${-26 - open * 6}`} stroke={INK} strokeWidth={7} fill={SKIN} strokeLinecap="round" />
      <path d="M -12 18 v 10 M 0 20 v 12 M 12 18 v 10" stroke={SKIN_SHADE} strokeWidth={4} strokeLinecap="round" />
    </g>
  );
}

function Arm({ x, y, side, arm, elbow, sleeve, open }: { x: number; y: number; side: 1 | -1; arm: number; elbow: number; sleeve: string; open: number }) {
  // side 1 = character's left (screen right). Angles swing outward for each side.
  const dark = shade(sleeve);
  return (
    <g transform={`translate(${x} ${y}) rotate(${-side * arm})`}>
      <rect x={-27} y={-10} width={54} height={132} rx={27} fill={sleeve} stroke={INK} strokeWidth={8} />
      <rect x={side * 4} y={0} width={18} height={110} rx={9} fill={dark} opacity={0.55} />
      <g transform={`translate(0 112) rotate(${-side * elbow})`}>
        <rect x={-24} y={-12} width={48} height={118} rx={24} fill={sleeve} stroke={INK} strokeWidth={8} />
        <rect x={side * 3} y={-2} width={16} height={92} rx={8} fill={dark} opacity={0.55} />
        <rect x={-26} y={86} width={52} height={20} rx={7} fill={dark} stroke={INK} strokeWidth={6} />
        <Hand side={side} open={open} />
      </g>
    </g>
  );
}

export interface Face {
  /** -1..1: the face turns toward screen left/right (three-quarter view). */
  turn: number;
  /** Pupil offset -1..1 on both axes. */
  gazeX: number; gazeY: number;
  /** 0 = "ah", 1 = "oo", 2 = "ee": the mouth's shape while open. */
  shape: number;
  /** Squash (<1) and stretch (>1) of the whole body. */
  squash: number;
  /** Rim light colour from the set. */
  rim: string;
  /** Hoodie strings swing (deg). */
  swing: number;
}
const FACE: Face = { turn: 0, gazeX: 0, gazeY: 0, shape: 0, squash: 1, rim: "#7c8cff", swing: 0 };

/** The mascot standing with feet at (0,0), about 900 units tall. `talk` is mouth openness 0..1. */
export function Character({ pose, talk, blink, hoodie, accent, look = 0, face = FACE }: { pose: Pose; talk: number; blink: number; hoodie: string; accent: string; look?: number; face?: Face }) {
  const eye = Math.max(0.08, pose.eyes * (1 - blink));
  const browY = -12 * pose.raise;
  const browRot = 14 * pose.brow;
  const open = Math.max(0, Math.min(1, talk));
  const smileY = 22 * pose.smile;
  const turn = Math.max(-1, Math.min(1, face.turn));
  const fx = turn * 26; // facial features slide with the turn
  const gx = (face.gazeX + look * 0.8) * 11;
  const gy = face.gazeY * 8;
  const mw = face.shape === 1 ? 0.62 : face.shape === 2 ? 1.18 : 1; // mouth width per shape
  const mh = face.shape === 1 ? 1.1 : face.shape === 2 ? 0.6 : 1;
  const dark = shade(hoodie);
  const handOpen = Math.min(1, Math.abs(pose.lElbow) / 90);
  return (
    <g transform={`scale(${1 / Math.sqrt(face.squash)} ${face.squash})`}>
      <ellipse cx={0} cy={6} rx={200} ry={28} fill="#000" opacity={0.32} />
      <g transform={`rotate(${pose.lean} 0 -300)`}>
        {/* legs */}
        <rect x={-92} y={-300} width={78} height={290} rx={30} fill={PANTS} stroke={INK} strokeWidth={8} />
        <rect x={14} y={-300} width={78} height={290} rx={30} fill={PANTS} stroke={INK} strokeWidth={8} />
        <rect x={-88} y={-290} width={26} height={260} rx={13} fill={PANTS_SHADE} />
        <rect x={18} y={-290} width={26} height={260} rx={13} fill={PANTS_SHADE} />
        <path d="M -116 -8 q 0 -46 46 -46 h 32 q 22 0 24 46 z" fill="#ffffff" stroke={INK} strokeWidth={8} />
        <path d="M 116 -8 q 0 -46 -46 -46 h -32 q -22 0 -24 46 z" fill="#ffffff" stroke={INK} strokeWidth={8} />
        <rect x={-122} y={-14} width={110} height={18} rx={7} fill={accent} stroke={INK} strokeWidth={6} />
        <rect x={12} y={-14} width={110} height={18} rx={7} fill={accent} stroke={INK} strokeWidth={6} />
        <path d="M -96 -44 l 20 -6 M 96 -44 l -20 -6" stroke={accent} strokeWidth={6} strokeLinecap="round" />
        {/* back arm (character's right, screen left) */}
        <Arm x={-118} y={-560} side={-1} arm={pose.rArm} elbow={pose.rElbow} sleeve={hoodie} open={handOpen} />
        {/* hoodie body, with a shaded side, a rim light and a hood behind the neck */}
        <path d="M -110 -630 q 110 -60 220 0 l -20 40 h -180 z" fill={dark} stroke={INK} strokeWidth={8} />
        <path d="M -150 -560 q 0 -50 60 -62 h 180 q 60 12 60 62 l 16 270 q 2 30 -30 30 h -272 q -32 0 -30 -30 z" fill={hoodie} stroke={INK} strokeWidth={9} />
        <path d="M 60 -620 q 86 10 90 60 l 16 270 q 2 30 -30 30 h -60 q 40 -140 -16 -360 z" fill={dark} opacity={0.6} />
        <path d="M -142 -540 l 12 250" stroke={face.rim} strokeWidth={10} strokeLinecap="round" opacity={0.8} />
        <path d="M -150 -300 h 300" stroke={INK} strokeWidth={8} />
        <rect x={-150} y={-300} width={300} height={36} fill={dark} stroke={INK} strokeWidth={8} rx={8} />
        <path d="M -76 -405 h 152 q 14 0 14 14 v 66 h -180 v -66 q 0 -14 14 -14 z" fill={dark} stroke={INK} strokeWidth={6} />
        <g transform={`rotate(${face.swing} -30 -600)`}><path d="M -30 -600 l -4 92" stroke="#ffffff" strokeWidth={8} strokeLinecap="round" /><circle cx={-34} cy={-505} r={9} fill={accent} stroke={INK} strokeWidth={4} /></g>
        <g transform={`rotate(${face.swing * 1.2} 30 -600)`}><path d="M 30 -600 l 4 92" stroke="#ffffff" strokeWidth={8} strokeLinecap="round" /><circle cx={34} cy={-505} r={9} fill={accent} stroke={INK} strokeWidth={4} /></g>
        <text x={0} y={-440} textAnchor="middle" fontFamily="RowjowAnton" fontSize={70} fill={accent} stroke={INK} strokeWidth={3}>RJ</text>
        {/* neck + head */}
        <rect x={-34} y={-660} width={68} height={70} rx={20} fill={SKIN_SHADE} stroke={INK} strokeWidth={8} />
        <g transform={`translate(0 -770) rotate(${pose.tilt})`}>
          <ellipse cx={-128 + fx * 0.6} cy={10} rx={26} ry={34} fill={SKIN} stroke={INK} strokeWidth={8} />
          <ellipse cx={128 + fx * 0.6} cy={10} rx={26} ry={34} fill={SKIN} stroke={INK} strokeWidth={8} />
          <ellipse cx={0} cy={0} rx={130} ry={140} fill={SKIN} stroke={INK} strokeWidth={9} />
          {/* face shade on the side away from the light, rim light on the other */}
          <path d={`M ${70 + fx * 0.4} -110 q 70 60 40 190 q -30 50 -80 58 q 60 -100 40 -248 z`} fill={SKIN_SHADE} opacity={0.55} />
          <path d="M -122 -40 q -12 60 10 110" stroke={face.rim} strokeWidth={8} fill="none" strokeLinecap="round" opacity={0.7} />
          {/* hair, with a highlight */}
          <path d="M -132 -20 q -10 -120 90 -138 q 70 -14 120 30 q 40 30 50 100 q -40 -50 -100 -56 q 10 30 -10 50 q -20 -40 -70 -44 q -30 0 -60 40 z" fill={HAIR} stroke={INK} strokeWidth={8} strokeLinejoin="round" />
          <path d="M -60 -120 q 50 -30 110 -6" stroke={HAIR_HI} strokeWidth={12} fill="none" strokeLinecap="round" />
          <g transform={`translate(${fx} 0)`}>
            {/* cheeks */}
            <ellipse cx={-78} cy={52} rx={24} ry={14} fill="#ff8a8a" opacity={0.5} />
            <ellipse cx={78} cy={52} rx={24} ry={14} fill="#ff8a8a" opacity={0.5} />
            {/* eyes */}
            {[-1, 1].map((s) => (
              <g key={s} transform={`translate(${s * 52 * (1 - Math.abs(turn) * 0.12) } 0)`}>
                <ellipse cx={0} cy={0} rx={30} ry={36 * eye} fill="#ffffff" stroke={INK} strokeWidth={7} />
                {eye > 0.25 ? <circle cx={gx + s * 2} cy={4 + gy} r={Math.min(16, 16 * eye)} fill={INK} /> : null}
                {eye > 0.25 ? <circle cx={gx + s * 2 + 6} cy={-3 + gy} r={5.5} fill="#ffffff" /> : null}
                {eye > 0.25 ? <circle cx={gx + s * 2 - 5} cy={9 + gy} r={2.5} fill="#ffffff" opacity={0.8} /> : null}
                <rect x={-30} y={-62 + browY} width={60} height={14} rx={7} fill={HAIR} transform={`rotate(${s * browRot} 0 ${-56 + browY})`} />
              </g>
            ))}
            {/* nose */}
            <path d={`M ${-4 + turn * 8} 22 q 14 14 0 26`} stroke={INK} strokeWidth={6} fill="none" strokeLinecap="round" />
            {/* mouth */}
            {open > 0.1 ? (
              <g transform={`translate(0 84) scale(${mw} ${mh})`}>
                <path d={`M -44 ${-smileY * 0.3} Q 0 ${-8 - smileY * 0.6} 44 ${-smileY * 0.3} Q 40 ${18 + 46 * open} 0 ${24 + 50 * open} Q -40 ${18 + 46 * open} -44 ${-smileY * 0.3} z`} fill="#5b1426" stroke={INK} strokeWidth={7} strokeLinejoin="round" />
                <ellipse cx={0} cy={14 + 38 * open} rx={22} ry={8 + 10 * open} fill="#ff6b81" />
                {face.shape !== 1 ? <path d={`M -34 ${-smileY * 0.3 + 2} Q 0 ${-2 - smileY * 0.6} 34 ${-smileY * 0.3 + 2} L 30 8 Q 0 10 -30 8 z`} fill="#ffffff" /> : null}
              </g>
            ) : (
              <path d={`M -40 84 Q 0 ${84 + smileY * 1.4} 40 84`} stroke={INK} strokeWidth={8} fill="none" strokeLinecap="round" />
            )}
          </g>
        </g>
        {/* front arm (character's left, screen right) */}
        <Arm x={118} y={-560} side={1} arm={pose.lArm} elbow={pose.lElbow} sleeve={hoodie} open={handOpen} />
      </g>
    </g>
  );
}
