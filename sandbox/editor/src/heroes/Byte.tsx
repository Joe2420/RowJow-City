import { Body, gaze, INK, Limb, tone, type HeroProps } from "./rig";

/**
 * BYTE: a chunky street robot with an old CRT screen for a face. The eyes and mouth are glowing pixels
 * on the screen (the mouth is a little equalizer that dances with the voice), the chest core pulses as
 * it talks, the antenna light blinks. Brushed metal with cyan and magenta neon.
 */

const METAL = "#d5dceb";
const METAL_D = "#9aa6bf";
const CASE = "#262a36";
const MAG = "#ff3fd2";

function Claw({ side, open }: { side: 1 | -1; open: number }) {
  return (
    <g>
      <circle r={30} fill={CASE} stroke={INK} strokeWidth={7} />
      {[-1, 0, 1].map((k) => (
        <g key={k} transform={`rotate(${k * (22 + open * 14)})`}>
          <rect x={-9} y={18} width={18} height={40} rx={9} fill={METAL} stroke={INK} strokeWidth={6} />
        </g>
      ))}
      <rect x={side * 18 - 9} y={-14} width={18} height={36} rx={9} fill={METAL} stroke={INK} strokeWidth={6} transform={`rotate(${side * -40} ${side * 18} 0)`} />
    </g>
  );
}

function Tube({ len, w }: { len: number; w: number }) {
  return (
    <g>
      <rect x={-w / 2} y={-8} width={w} height={len} rx={w / 2} fill={METAL} stroke={INK} strokeWidth={8} />
      <rect x={4} y={0} width={w / 2 - 8} height={len - 18} rx={6} fill={METAL_D} opacity={0.7} />
      <rect x={-w / 2 + 6} y={len * 0.45} width={w - 12} height={10} rx={4} fill={CASE} opacity={0.6} />
    </g>
  );
}

export function Byte({ pose, talk, blink, accent, look = 0, face, frame }: HeroProps) {
  const neon = accent;
  const g = gaze(face, look);
  const eye = Math.max(0.1, pose.eyes * (1 - blink));
  const open = Math.max(0, Math.min(1, talk));
  const handOpen = Math.min(1, Math.abs(pose.lElbow) / 90);
  const bars = [...Array(9)].map((_, i) => {
    const mid = 1 - Math.abs(i - 4) / 4.5;
    const shape = face.shape === 1 ? mid ** 2.2 : face.shape === 2 ? 0.55 + mid * 0.25 : 0.35 + mid * 0.65;
    const jitter = 0.75 + 0.25 * Math.abs(Math.sin(frame * 0.9 + i * 1.7));
    return 6 + open * 64 * shape * jitter;
  });
  const smileCurve = (i: number) => -pose.smile * 14 * ((i - 4) / 4) ** 2;
  const antenna = face.swing * 0.8;
  const light = Math.floor(frame / 12) % 2 === 0;
  return (
    <Body face={face}>
      <g transform={`rotate(${pose.lean} 0 -300)`}>
        {/* legs: pistons with knee joints and heavy boots */}
        {[-1, 1].map((s) => (
          <g key={s} transform={`translate(${s * 56} 0)`}>
            <rect x={-30} y={-310} width={60} height={150} rx={22} fill={METAL} stroke={INK} strokeWidth={8} />
            <rect x={-24} y={-170} width={48} height={140} rx={18} fill={METAL_D} stroke={INK} strokeWidth={8} />
            <circle cx={0} cy={-168} r={26} fill={CASE} stroke={INK} strokeWidth={7} />
            <circle cx={0} cy={-168} r={9} fill={neon} />
            <path d={`M ${-62 + (s < 0 ? -10 : 0)} -6 q 0 -50 50 -50 h 26 q 46 0 46 50 z`} fill={CASE} stroke={INK} strokeWidth={8} />
            <rect x={-66} y={-14} width={130} height={16} rx={6} fill={s < 0 ? MAG : neon} stroke={INK} strokeWidth={5} />
          </g>
        ))}
        <rect x={-120} y={-338} width={240} height={46} rx={16} fill={CASE} stroke={INK} strokeWidth={8} />
        {/* back arm */}
        <Limb x={-150} y={-575} side={-1} arm={pose.rArm} elbow={pose.rElbow} upper={<Tube len={124} w={50} />} lower={<><circle r={30} fill={CASE} stroke={INK} strokeWidth={7} /><Tube len={110} w={44} /></>} hand={<Claw side={-1} open={handOpen} />} />
        {/* torso: a rounded metal chest with a glowing core */}
        <path d="M -160 -600 q 0 -40 50 -44 h 220 q 50 4 50 44 l -20 270 q -4 30 -36 30 h -208 q -32 0 -36 -30 z" fill={METAL} stroke={INK} strokeWidth={9} />
        <path d="M 70 -640 q 86 6 90 40 l -20 270 q -4 30 -36 30 h -50 q 40 -150 16 -340 z" fill={METAL_D} opacity={0.75} />
        <path d="M -150 -560 l 16 240" stroke={face.rim} strokeWidth={10} strokeLinecap="round" opacity={0.85} />
        <rect x={-100} y={-610} width={200} height={20} rx={8} fill={CASE} opacity={0.8} />
        {[0, 1, 2].map((k) => <rect key={k} x={-118} y={-400 + k * 26} width={60} height={12} rx={6} fill={CASE} opacity={0.75} />)}
        <path d="M 60 -400 h 60 M 60 -374 h 46" stroke={MAG} strokeWidth={10} strokeLinecap="round" />
        <circle cx={0} cy={-485} r={62} fill={CASE} stroke={INK} strokeWidth={8} />
        <circle cx={0} cy={-485} r={40 + open * 8} fill={neon} opacity={0.9} />
        <circle cx={0} cy={-485} r={16 + open * 6} fill="#ffffff" />
        <circle cx={0} cy={-485} r={70 + open * 20} fill={neon} opacity={0.12 + open * 0.15} />
        {/* shoulder pads */}
        {[-1, 1].map((s) => <circle key={s} cx={s * 150} cy={-578} r={44} fill={CASE} stroke={INK} strokeWidth={8} />)}
        {/* neck */}
        <rect x={-30} y={-672} width={60} height={50} rx={10} fill={CASE} stroke={INK} strokeWidth={7} />
        {/* head: a CRT with a pixel face */}
        <g transform={`translate(0 -800) rotate(${pose.tilt})`}>
          <g transform={`rotate(${antenna} 0 -140)`}>
            <path d="M 0 -140 L 0 -214" stroke={INK} strokeWidth={10} strokeLinecap="round" />
            <circle cx={0} cy={-226} r={20} fill={light ? MAG : tone(MAG, 0.5)} stroke={INK} strokeWidth={6} />
            {light ? <circle cx={0} cy={-226} r={40} fill={MAG} opacity={0.25} /> : null}
          </g>
          {[-1, 1].map((s) => <rect key={s} x={s * 188 - 22} y={-60} width={44} height={110} rx={18} fill={CASE} stroke={INK} strokeWidth={7} />)}
          <rect x={-190} y={-150} width={380} height={290} rx={62} fill={CASE} stroke={INK} strokeWidth={10} />
          <path d="M -160 -128 q 20 -14 60 -14 h 120" stroke="#ffffff" strokeWidth={10} opacity={0.18} strokeLinecap="round" fill="none" />
          <rect x={-160} y={-122} width={320} height={232} rx={44} fill="#06101f" stroke={INK} strokeWidth={6} />
          <rect x={-160} y={-122} width={320} height={232} rx={44} fill={neon} opacity={0.08} />
          <g transform={`translate(${g.fx} 0)`}>
            {/* eyes: pixel blocks, brows as tilted bars */}
            {[-1, 1].map((s) => (
              <g key={s} transform={`translate(${s * 66} -26)`}>
                <rect x={-30} y={-38 * eye} width={60} height={Math.max(8, 76 * eye)} rx={10} fill={neon} />
                {eye > 0.3 ? <rect x={-11 + g.x} y={-11 + g.y} width={22} height={22} rx={4} fill="#06101f" /> : null}
                <rect x={-34} y={-74 - pose.raise * 10} width={68} height={12} rx={4} fill={neon} transform={`rotate(${s * pose.brow * 16} 0 ${-68 - pose.raise * 10})`} />
              </g>
            ))}
            {/* mouth: an equalizer while talking, a pixel curve when quiet */}
            {bars.map((h, i) => (
              <rect key={i} x={-81 + i * 18} y={56 + smileCurve(i) - (open > 0.08 ? h / 2 : 4)} width={12} height={open > 0.08 ? h : 8} rx={4} fill={open > 0.08 ? neon : tone(neon, 0.85)} />
            ))}
          </g>
          {/* scanlines and glare */}
          {[...Array(23)].map((_, i) => <rect key={i} x={-160} y={-120 + i * 10} width={320} height={3} fill="#000" opacity={0.18} />)}
          <path d="M -130 -100 l 70 0 l -120 200 l -40 0 z" fill="#ffffff" opacity={0.06} />
          <path d="M -186 -40 q -6 80 14 140" stroke={face.rim} strokeWidth={9} fill="none" strokeLinecap="round" opacity={0.8} />
        </g>
        {/* front arm */}
        <Limb x={150} y={-575} side={1} arm={pose.lArm} elbow={pose.lElbow} upper={<Tube len={124} w={50} />} lower={<><circle r={30} fill={CASE} stroke={INK} strokeWidth={7} /><Tube len={110} w={44} /></>} hand={<Claw side={1} open={handOpen} />} />
      </g>
    </Body>
  );
}
