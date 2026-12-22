import { gaze, INK, Limb, type HeroProps } from "./rig";

/**
 * SPOOK: a glowing ghost in a backwards cap that floats instead of walking. A wavy tail that never
 * stops moving, deep black eye holes with neon pupils, a round mouth, little wisp arms. Cute and odd.
 */

const BODY = "#efeaff";
const SHADE = "#bcb2ff";
const CAP = "#ff4fa3";

export function Spook({ pose, talk, blink, accent, look = 0, face, frame }: HeroProps) {
  const g = gaze(face, look);
  const eye = Math.max(0.1, pose.eyes * (1 - blink));
  const open = Math.max(0, Math.min(1, talk));
  const float = Math.sin(frame / 16) * 18 - 70;
  const w = (k: number) => Math.sin(frame / 7 + k) * 18;
  const mw = face.shape === 1 ? 0.65 : face.shape === 2 ? 1.25 : 1;
  const mh = face.shape === 1 ? 1.1 : face.shape === 2 ? 0.55 : 1;
  const hem = `M -190 -330 C -200 -210, -150 -130, -150 ${-120 + w(0)} q 50 ${60 + w(1)} 100 ${-10 + w(2)} q 50 ${70 + w(3)} 100 ${0 + w(4)} q 50 ${70 + w(5)} 100 ${-10 + w(6)} C 200 -130, 200 -230, 190 -330`;
  const sx = 1 / Math.sqrt(face.squash);
  return (
    <g>
      <ellipse cx={0} cy={6} rx={170 - float * 0.6} ry={22} fill="#000" opacity={0.22} />
      <ellipse cx={0} cy={6} rx={260} ry={40} fill={accent} opacity={0.12} />
      <g transform={`translate(0 ${float}) scale(${sx} ${face.squash}) rotate(${pose.lean} 0 -400)`}>
        {/* glow */}
        <ellipse cx={0} cy={-560} rx={330} ry={480} fill={accent} opacity={0.1} />
        <Limb x={-170} y={-520} side={-1} arm={pose.rArm} elbow={pose.rElbow}
          upper={<path d="M -30 -10 Q -34 60 -22 118 L 22 118 Q 34 60 30 -10 z" fill={BODY} stroke={INK} strokeWidth={8} strokeLinejoin="round" />}
          lower={<path d="M -24 -6 Q -26 60 -16 112 L 16 112 Q 26 60 24 -6 z" fill={BODY} stroke={INK} strokeWidth={8} strokeLinejoin="round" />}
          hand={<circle r={28} fill={BODY} stroke={INK} strokeWidth={8} />} />
        {/* body: one teardrop from the head down to a wavy tail */}
        <path d={`${hem} C 230 -700, 170 -1000, 0 -1010 C -170 -1000, -230 -700, -190 -330 z`} fill={BODY} stroke={INK} strokeWidth={10} strokeLinejoin="round" />
        <path d="M 100 -940 C 190 -840, 210 -600, 180 -380 C 170 -260, 140 -200, 120 -170 C 150 -400, 150 -700, 60 -950 z" fill={SHADE} opacity={0.55} />
        <path d="M -176 -720 C -186 -600, -184 -460, -170 -360" stroke={face.rim} strokeWidth={10} fill="none" strokeLinecap="round" opacity={0.8} />
        {/* backwards cap */}
        <g transform={`translate(0 -930) rotate(${pose.tilt * 0.6 - 6})`}>
          <path d="M -150 30 q 0 -120 150 -124 q 150 4 150 124 z" fill={CAP} stroke={INK} strokeWidth={9} />
          <path d="M 60 -84 q 70 30 90 114 h -50 q -10 -70 -40 -114 z" fill="#000" opacity={0.18} />
          <path d="M -150 24 q -70 0 -110 26 q 40 20 110 10 z" fill={CAP} stroke={INK} strokeWidth={8} strokeLinejoin="round" />
          <circle cx={0} cy={-90} r={14} fill={CAP} stroke={INK} strokeWidth={6} />
          <rect x={-40} y={-10} width={80} height={24} rx={8} fill="#ffffff" stroke={INK} strokeWidth={5} />
        </g>
        {/* face */}
        <g transform={`translate(${g.fx} ${-700 + pose.tilt * 0.5})`}>
          {[-1, 1].map((s) => (
            <g key={s} transform={`translate(${s * 72} -40) rotate(${s * pose.tilt * 0.4})`}>
              <ellipse rx={44} ry={Math.max(6, 60 * eye)} fill={INK} />
              {eye > 0.25 ? <circle cx={g.x} cy={g.y + 6} r={16} fill={accent} /> : null}
              {eye > 0.25 ? <circle cx={g.x} cy={g.y + 6} r={28} fill={accent} opacity={0.25} /> : null}
              {eye > 0.25 ? <circle cx={g.x + 7} cy={g.y - 2} r={6} fill="#ffffff" /> : null}
              {/* lids for brows: drawn over the top of the eye */}
              <path d={`M -54 ${-64 - pose.raise * 10} L 54 ${-64 - pose.raise * 10}`} stroke={INK} strokeWidth={12} strokeLinecap="round" transform={`rotate(${s * pose.brow * 20} 0 ${-60 - pose.raise * 10})`} />
            </g>
          ))}
          <ellipse cx={-118} cy={40} rx={26} ry={14} fill="#ff8ab8" opacity={0.6} />
          <ellipse cx={118} cy={40} rx={26} ry={14} fill="#ff8ab8" opacity={0.6} />
          {open > 0.1 ? (
            <g transform={`translate(0 70) scale(${mw} ${mh})`}>
              <ellipse rx={40} ry={18 + 40 * open} fill={INK} />
              <ellipse cy={10 + 20 * open} rx={22} ry={8 + 10 * open} fill="#ff5c8a" />
            </g>
          ) : (
            <path d={`M -36 70 Q 0 ${70 + pose.smile * 26} 36 70`} stroke={INK} strokeWidth={9} fill="none" strokeLinecap="round" />
          )}
        </g>
        <Limb x={170} y={-520} side={1} arm={pose.lArm} elbow={pose.lElbow}
          upper={<path d="M -30 -10 Q -34 60 -22 118 L 22 118 Q 34 60 30 -10 z" fill={BODY} stroke={INK} strokeWidth={8} strokeLinejoin="round" />}
          lower={<path d="M -24 -6 Q -26 60 -16 112 L 16 112 Q 26 60 24 -6 z" fill={BODY} stroke={INK} strokeWidth={8} strokeLinejoin="round" />}
          hand={<circle r={28} fill={BODY} stroke={INK} strokeWidth={8} />} />
      </g>
    </g>
  );
}
