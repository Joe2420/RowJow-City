import { Body, gaze, INK, Limb, tone, type HeroProps } from "./rig";

/**
 * BULL: a market bull with attitude. Gold-tipped horns, shades pushed up on the forehead, a gold
 * nose ring, a black track jacket with gold stripes and a gold chain with a dollar pendant. The
 * nostrils flare and the brows do the acting.
 */

const FUR = "#7a4527";
const FUR_D = "#56301b";
const MUZZLE = "#e4a97c";
const JACKET = "#17161c";
const GOLD = "#ffc83d";

function Fist({ side, open }: { side: 1 | -1; open: number }) {
  return (
    <g>
      <rect x={-34} y={-10} width={68} height={60} rx={26} fill={FUR} stroke={INK} strokeWidth={7} />
      <path d={`M ${side * -30} 8 q ${side * -24} ${-4 - open * 10} ${side * -20} ${-26 - open * 6}`} stroke={INK} strokeWidth={7} fill={FUR} strokeLinecap="round" />
      <path d="M -16 34 v 12 M 0 36 v 12 M 16 34 v 12" stroke={FUR_D} strokeWidth={5} strokeLinecap="round" />
    </g>
  );
}

function Sleeve({ len, w, stripe }: { len: number; w: number; stripe: number }) {
  return (
    <g>
      <rect x={-w / 2} y={-12} width={w} height={len} rx={w / 2} fill={JACKET} stroke={INK} strokeWidth={8} />
      <rect x={stripe * (w / 2 - 14) - 5} y={-4} width={10} height={len - 20} rx={5} fill={GOLD} />
    </g>
  );
}

export function Bull({ pose, talk, blink, accent, look = 0, face }: HeroProps) {
  void accent;
  const g = gaze(face, look);
  const eye = Math.max(0.08, pose.eyes * (1 - blink));
  const open = Math.max(0, Math.min(1, talk));
  const handOpen = Math.min(1, Math.abs(pose.lElbow) / 90);
  const mw = face.shape === 1 ? 0.6 : face.shape === 2 ? 1.15 : 1;
  const flare = 1 + open * 0.35;
  return (
    <Body face={face} shadow={1.1}>
      <g transform={`rotate(${pose.lean} 0 -300)`}>
        {/* legs: track pants with a gold stripe and chunky sneakers */}
        {[-1, 1].map((s) => (
          <g key={s} transform={`translate(${s * 58} 0)`}>
            <rect x={-42} y={-318} width={84} height={300} rx={32} fill={JACKET} stroke={INK} strokeWidth={8} />
            <rect x={s * 26 - 5} y={-300} width={10} height={270} rx={5} fill={GOLD} />
            <path d="M -66 -4 q 0 -52 50 -52 h 34 q 48 0 50 52 z" fill="#ffffff" stroke={INK} strokeWidth={8} />
            <rect x={-70} y={-14} width={140} height={20} rx={8} fill={GOLD} stroke={INK} strokeWidth={6} />
          </g>
        ))}
        <Limb x={-160} y={-570} side={-1} arm={pose.rArm} elbow={pose.rElbow} upper={<Sleeve len={130} w={66} stripe={-1} />} lower={<Sleeve len={118} w={58} stripe={-1} />} hand={<Fist side={-1} open={handOpen} />} />
        {/* torso: broad track jacket, open collar with chest fur, gold chain */}
        <path d="M -190 -560 q 0 -70 80 -76 h 220 q 80 6 80 76 l -40 250 q -4 30 -36 30 h -192 q -32 0 -36 -30 z" fill={JACKET} stroke={INK} strokeWidth={9} />
        <path d="M -70 -636 L 0 -470 L 70 -636 z" fill={FUR} stroke={INK} strokeWidth={7} strokeLinejoin="round" />
        <path d="M -40 -610 l 10 16 M 0 -600 l 6 18 M 30 -612 l -6 16" stroke={FUR_D} strokeWidth={5} strokeLinecap="round" />
        <path d="M -70 -636 L 0 -470 L 0 -300" stroke={GOLD} strokeWidth={6} fill="none" opacity={0.85} />
        <path d="M 96 -630 q 84 10 84 70 l -40 250 q -4 30 -36 30 h -40 q 50 -170 32 -350 z" fill="#000" opacity={0.35} />
        <path d="M -182 -540 l 30 230" stroke={face.rim} strokeWidth={10} strokeLinecap="round" opacity={0.8} />
        <path d="M -78 -632 q 78 140 156 0" stroke={GOLD} strokeWidth={12} fill="none" strokeLinecap="round" />
        <circle cx={0} cy={-500} r={34} fill={GOLD} stroke={INK} strokeWidth={6} />
        <text x={0} y={-486} textAnchor="middle" fontFamily="RowjowAnton" fontSize={44} fill={INK}>$</text>
        {/* neck + head */}
        <rect x={-62} y={-680} width={124} height={70} rx={26} fill={FUR_D} stroke={INK} strokeWidth={8} />
        <g transform={`translate(0 -800) rotate(${pose.tilt})`}>
          {/* horns */}
          {[-1, 1].map((s) => (
            <g key={s}>
              <path d={`M ${s * 110} -70 C ${s * 200} -90, ${s * 250} -150, ${s * 236} -230 C ${s * 214} -170, ${s * 170} -130, ${s * 106} -116 z`} fill="#f4e6c4" stroke={INK} strokeWidth={8} strokeLinejoin="round" />
              <path d={`M ${s * 236} -230 C ${s * 232} -200, ${s * 222} -184, ${s * 206} -170 L ${s * 220} -150 C ${s * 236} -170, ${s * 244} -200, ${s * 236} -230 z`} fill={GOLD} stroke={INK} strokeWidth={6} />
            </g>
          ))}
          {/* ears */}
          {[-1, 1].map((s) => <path key={s} d={`M ${s * 140} -40 q ${s * 90} -40 ${s * 120} 10 q ${s * -60} 40 ${s * -120} 20 z`} fill={FUR} stroke={INK} strokeWidth={8} strokeLinejoin="round" />)}
          {/* head */}
          <path d="M -150 -60 q 0 -120 150 -124 q 150 4 150 124 l -14 120 q -10 60 -60 70 h -152 q -50 -10 -60 -70 z" fill={FUR} stroke={INK} strokeWidth={9} />
          <path d="M 70 -170 q 80 30 80 110 l -14 120 q -10 60 -60 70 h -30 q 70 -110 24 -300 z" fill={FUR_D} opacity={0.6} />
          <path d="M -40 -180 q 40 -40 80 0 q -20 -10 -40 10 q -20 -20 -40 -10 z" fill={FUR_D} stroke={INK} strokeWidth={6} />
          {/* shades pushed up on the forehead */}
          <g transform="translate(0 -128)">
            <rect x={-122} y={-26} width={104} height={50} rx={20} fill="#0b0b12" stroke={INK} strokeWidth={6} />
            <rect x={18} y={-26} width={104} height={50} rx={20} fill="#0b0b12" stroke={INK} strokeWidth={6} />
            <path d="M -18 -6 h 36" stroke={INK} strokeWidth={8} />
            <path d="M -104 -12 l 26 0 M 36 -12 l 26 0" stroke={GOLD} strokeWidth={6} strokeLinecap="round" opacity={0.8} />
          </g>
          <g transform={`translate(${g.fx} 0)`}>
            {/* eyes and heavy brows */}
            {[-1, 1].map((s) => (
              <g key={s} transform={`translate(${s * 66} -40)`}>
                <ellipse rx={30} ry={32 * eye} fill="#ffffff" stroke={INK} strokeWidth={7} />
                {eye > 0.25 ? <circle cx={g.x} cy={4 + g.y} r={Math.min(15, 15 * eye)} fill={INK} /> : null}
                {eye > 0.25 ? <circle cx={g.x + 6} cy={-2 + g.y} r={5} fill="#ffffff" /> : null}
                <path d={`M -38 ${-42 - pose.raise * 12} L 38 ${-42 - pose.raise * 12}`} stroke={INK} strokeWidth={16} strokeLinecap="round" transform={`rotate(${s * pose.brow * 18} 0 ${-42 - pose.raise * 12})`} />
              </g>
            ))}
            {/* muzzle, nostrils that flare, nose ring, mouth */}
            <ellipse cx={0} cy={66} rx={120} ry={78} fill={MUZZLE} stroke={INK} strokeWidth={8} />
            <ellipse cx={30} cy={74} rx={80} ry={50} fill={tone(MUZZLE, 0.88)} opacity={0.5} />
            {[-1, 1].map((s) => <ellipse key={s} cx={s * 44} cy={40} rx={16 * flare} ry={11 * flare} fill={FUR_D} stroke={INK} strokeWidth={5} />)}
            <path d="M -26 58 q 26 44 52 0" stroke={GOLD} strokeWidth={10} fill="none" strokeLinecap="round" />
            {open > 0.1 ? (
              <g transform={`translate(0 112) scale(${mw} 1)`}>
                <path d={`M -56 0 Q 0 ${-6 - pose.smile * 8} 56 0 Q 50 ${16 + 40 * open} 0 ${22 + 44 * open} Q -50 ${16 + 40 * open} -56 0 z`} fill="#4a1020" stroke={INK} strokeWidth={6} />
                <path d="M -44 2 Q 0 -4 44 2 L 40 12 Q 0 14 -40 12 z" fill="#ffffff" />
              </g>
            ) : (
              <path d={`M -54 112 Q 0 ${112 + pose.smile * 26} 54 112`} stroke={INK} strokeWidth={8} fill="none" strokeLinecap="round" />
            )}
          </g>
          <path d="M -146 -40 q -10 70 10 120" stroke={face.rim} strokeWidth={8} fill="none" strokeLinecap="round" opacity={0.7} />
        </g>
        <Limb x={160} y={-570} side={1} arm={pose.lArm} elbow={pose.lElbow} upper={<Sleeve len={130} w={66} stripe={1} />} lower={<Sleeve len={118} w={58} stripe={1} />} hand={<Fist side={1} open={handOpen} />} />
      </g>
    </Body>
  );
}
