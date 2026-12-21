/**
 * Big props that show what the voice says: charts, money, a warning sign...
 * Each is drawn in a 400x400 box, centred on (0,0), flat colours with ink outlines.
 * `t` is seconds since the prop appeared, for its own little animation.
 */

const INK = "#16142b";
const S = { stroke: INK, strokeWidth: 10, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };

function Candles({ t, up }: { t: number; up: boolean }) {
  const n = 7;
  const grow = Math.min(1, t / 1.2);
  return (
    <g>
      <rect x={-190} y={-170} width={380} height={330} rx={26} fill="#101633" {...S} />
      {[...Array(4)].map((_, i) => <line key={i} x1={-160} x2={160} y1={-110 + i * 70} y2={-110 + i * 70} stroke="#ffffff22" strokeWidth={3} />)}
      {[...Array(n)].map((_, i) => {
        if (i / n > grow) return null;
        const base = up ? 90 - i * 30 : -90 + i * 30;
        const green = up ? i % 3 !== 1 : i % 3 === 1;
        const h = 40 + ((i * 37) % 30);
        const x = -150 + i * 48;
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={base - h / 2 - 22} y2={base + h / 2 + 22} stroke={green ? "#2ee6a0" : "#ff4d6d"} strokeWidth={5} />
            <rect x={x - 15} y={base - h / 2} width={30} height={h} rx={5} fill={green ? "#2ee6a0" : "#ff4d6d"} stroke={INK} strokeWidth={4} />
          </g>
        );
      })}
      <path d={up ? `M -170 120 L ${-170 + 340 * grow} ${120 - 240 * grow}` : `M -170 -120 L ${-170 + 340 * grow} ${-120 + 240 * grow}`} stroke={up ? "#2ee6a0" : "#ff4d6d"} strokeWidth={14} strokeLinecap="round" opacity={0.9} />
      {grow >= 1 ? <path d={up ? "M 170 -120 l -60 0 M 170 -120 l 0 60" : "M 170 120 l -60 0 M 170 120 l 0 -60"} stroke={up ? "#2ee6a0" : "#ff4d6d"} strokeWidth={14} strokeLinecap="round" /> : null}
    </g>
  );
}

function Bill({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${r})`}>
      <rect x={-90} y={-46} width={180} height={92} rx={10} fill="#5fd18a" {...S} strokeWidth={7} />
      <circle cx={0} cy={0} r={28} fill="#3fb26b" stroke={INK} strokeWidth={5} />
      <text x={0} y={14} textAnchor="middle" fontFamily="RowjowAnton" fontSize={42} fill="#eafff1">$</text>
    </g>
  );
}

function Money({ t, fly }: { t: number; fly: boolean }) {
  return (
    <g>
      {[0, 1, 2, 3].map((i) => <Bill key={i} x={fly ? Math.sin(t * 2 + i) * 30 + (i - 1.5) * 60 : 0} y={fly ? -t * 160 * (0.6 + i * 0.25) + 80 : 70 - i * 34} r={fly ? Math.sin(t * 3 + i * 2) * 30 : (i % 2 ? 4 : -4)} />)}
      {fly ? <path d="M -60 120 q -40 -20 -50 -60 M 60 120 q 40 -20 50 -60" stroke="#ff4d6d" strokeWidth={8} fill="none" strokeLinecap="round" /> : null}
      {!fly ? [0, 1, 2].map((i) => <circle key={i} cx={-130 + i * 130} cy={150} r={34} fill="#ffd36b" stroke={INK} strokeWidth={7} />) : null}
    </g>
  );
}

function Warning({ t }: { t: number }) {
  const wob = Math.sin(t * 9) * 4;
  return (
    <g transform={`rotate(${wob})`}>
      <path d="M 0 -170 L 180 140 L -180 140 Z" fill="#ffcc2e" {...S} strokeWidth={14} />
      <rect x={-16} y={-70} width={32} height={130} rx={14} fill={INK} />
      <circle cx={0} cy={98} r={20} fill={INK} />
    </g>
  );
}

function Shield({ t }: { t: number }) {
  const glow = 0.4 + 0.3 * Math.sin(t * 4);
  return (
    <g>
      <circle cx={0} cy={0} r={190} fill="#2ee6d6" opacity={glow * 0.35} />
      <path d="M 0 -170 Q 110 -120 160 -130 Q 170 60 0 170 Q -170 60 -160 -130 Q -110 -120 0 -170 Z" fill="#3b82f6" {...S} strokeWidth={14} />
      <path d="M -60 0 L -15 50 L 70 -50" stroke="#ffffff" strokeWidth={26} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

function Calendar({ t }: { t: number }) {
  const flip = Math.floor(t * 4) % 31 + 1;
  return (
    <g>
      <rect x={-160} y={-150} width={320} height={300} rx={26} fill="#ffffff" {...S} />
      <rect x={-160} y={-150} width={320} height={86} rx={26} fill="#ff4d6d" {...S} />
      <rect x={-100} y={-180} width={24} height={60} rx={10} fill={INK} />
      <rect x={76} y={-180} width={24} height={60} rx={10} fill={INK} />
      <text x={0} y={100} textAnchor="middle" fontFamily="RowjowAnton" fontSize={150} fill={INK}>{flip}</text>
    </g>
  );
}

function Clock({ t }: { t: number }) {
  return (
    <g>
      <circle cx={0} cy={0} r={170} fill="#ffffff" {...S} strokeWidth={14} />
      {[...Array(12)].map((_, i) => <line key={i} x1={0} y1={-140} x2={0} y2={-120} stroke={INK} strokeWidth={8} transform={`rotate(${i * 30})`} />)}
      <line x1={0} y1={0} x2={0} y2={-110} stroke={INK} strokeWidth={12} strokeLinecap="round" transform={`rotate(${t * 360})`} />
      <line x1={0} y1={0} x2={0} y2={-70} stroke="#ff4d6d" strokeWidth={14} strokeLinecap="round" transform={`rotate(${t * 30})`} />
      <circle cx={0} cy={0} r={14} fill={INK} />
    </g>
  );
}

function Brain({ t }: { t: number }) {
  const pulse = 1 + 0.04 * Math.sin(t * 6);
  return (
    <g transform={`scale(${pulse})`}>
      <path d="M -20 -150 q -90 -20 -130 50 q -60 20 -40 90 q -20 70 60 100 q 50 40 110 0 z" fill="#ff9ec4" {...S} />
      <path d="M 20 -150 q 90 -20 130 50 q 60 20 40 90 q 20 70 -60 100 q -50 40 -110 0 z" fill="#ff9ec4" {...S} />
      <path d="M -110 -40 q 40 10 50 50 M -100 60 q 40 -20 70 10 M 110 -40 q -40 10 -50 50 M 100 60 q -40 -20 -70 10" stroke={INK} strokeWidth={8} fill="none" strokeLinecap="round" />
      {[0, 1, 2].map((i) => <path key={i} d="M 0 -200 l 12 -26 l 12 26" stroke="#ffd36b" strokeWidth={8} fill="none" transform={`rotate(${-40 + i * 40} 0 0) translate(0 ${-10 * Math.sin(t * 5 + i)})`} />)}
    </g>
  );
}

function Target({ t }: { t: number }) {
  const hit = Math.min(1, t / 0.6);
  return (
    <g>
      {[170, 120, 70, 24].map((r, i) => <circle key={r} cx={0} cy={0} r={r} fill={i % 2 ? "#ffffff" : "#ff4d6d"} {...S} strokeWidth={9} />)}
      <g transform={`translate(${(1 - hit) * 300} ${(1 - hit) * -300})`}>
        <line x1={0} y1={0} x2={150} y2={-150} stroke={INK} strokeWidth={14} strokeLinecap="round" />
        <path d="M 150 -150 l 40 -10 l -10 40 z" fill="#ffd36b" stroke={INK} strokeWidth={6} />
      </g>
    </g>
  );
}

function Rocket({ t }: { t: number }) {
  const y = -60 * Math.min(1, t) + Math.sin(t * 8) * 6;
  return (
    <g transform={`translate(0 ${y}) rotate(-20)`}>
      <path d={`M -40 120 L 0 ${190 + Math.sin(t * 30) * 20} L 40 120 Z`} fill="#ff9e2e" stroke={INK} strokeWidth={8} />
      <path d="M 0 -190 Q 80 -110 70 120 H -70 Q -80 -110 0 -190 Z" fill="#ffffff" {...S} />
      <circle cx={0} cy={-50} r={36} fill="#8fd3ff" stroke={INK} strokeWidth={9} />
      <path d="M -70 40 L -130 130 L -70 120 Z M 70 40 L 130 130 L 70 120 Z" fill="#ff4d6d" stroke={INK} strokeWidth={8} />
    </g>
  );
}

function Percent({ t }: { t: number }) {
  const k = Math.min(1, t / 1);
  const a = k * 2 * Math.PI * 0.9;
  return (
    <g>
      <circle cx={0} cy={0} r={170} fill="#ffffff" {...S} strokeWidth={14} />
      <path d={`M 0 0 L 0 -160 A 160 160 0 ${a > Math.PI ? 1 : 0} 1 ${160 * Math.sin(a)} ${-160 * Math.cos(a)} Z`} fill="#ff4d6d" stroke={INK} strokeWidth={8} />
      <text x={0} y={60} textAnchor="middle" fontFamily="RowjowAnton" fontSize={170} fill="#ffffff" stroke={INK} strokeWidth={8}>%</text>
    </g>
  );
}


function Heart({ t }: { t: number }) {
  // Beats fast: two quick pumps per half second.
  const ph = (t * 2.4) % 1;
  const k = 1 + (ph < 0.12 ? ph / 0.12 : ph < 0.3 ? 1 - (ph - 0.12) / 0.18 : 0) * 0.16;
  return (
    <g>
      <g transform={`scale(${k})`}>
        <path d="M 0 150 C -60 100, -190 20, -190 -60 C -190 -150, -80 -180, 0 -100 C 80 -180, 190 -150, 190 -60 C 190 20, 60 100, 0 150 z" fill="#ff3b5c" {...S} />
        <path d="M -120 -110 q -40 20 -40 60" stroke="#ffffff" strokeWidth={14} fill="none" strokeLinecap="round" opacity={0.6} />
      </g>
      <path d={`M -200 10 h 90 l 30 -70 l 40 140 l 30 -100 l 20 30 h 190`} stroke="#ffffff" strokeWidth={12} fill="none" strokeLinejoin="round" strokeLinecap="round" strokeDasharray="700" strokeDashoffset={700 - ((t * 900) % 900)} />
    </g>
  );
}

function Breath({ t }: { t: number }) {
  // Rings breathing in and out, a slow 2 s cycle.
  const k = 0.75 + 0.25 * Math.sin(t * Math.PI);
  return (
    <g>
      {[1, 0.72, 0.46].map((r, i) => <circle key={i} r={180 * r * k} fill="none" stroke="#7fd8ff" strokeWidth={10 - i * 2} opacity={0.4 + i * 0.25} />)}
      <circle r={70 * k} fill="#7fd8ff" {...S} />
      <path d="M -40 -6 q 20 -24 40 0 q 20 24 40 0" stroke={INK} strokeWidth={9} fill="none" strokeLinecap="round" />
    </g>
  );
}

function Notebook({ t }: { t: number }) {
  const lines = 5;
  const k = Math.min(lines, t * 3);
  const pen = Math.min(lines - 0.01, k);
  const li = Math.floor(pen);
  const px = -110 + (pen - li) * 220;
  return (
    <g transform="rotate(-6)">
      <rect x={-170} y={-190} width={340} height={380} rx={20} fill="#fffaf0" {...S} />
      <rect x={-170} y={-190} width={46} height={380} rx={14} fill="#ff6b6b" {...S} strokeWidth={8} />
      {[...Array(lines)].map((_, i) => <line key={i} x1={-100} x2={-100 + 220 * Math.max(0, Math.min(1, k - i))} y1={-110 + i * 60} y2={-110 + i * 60} stroke={INK} strokeWidth={9} strokeLinecap="round" />)}
      <g transform={`translate(${px + 20} ${-140 + li * 60}) rotate(30)`}>
        <rect x={-14} y={-10} width={28} height={150} rx={8} fill="#ffd36b" {...S} strokeWidth={7} />
        <path d="M -14 140 l 14 34 l 14 -34 z" fill="#f4c29d" stroke={INK} strokeWidth={6} strokeLinejoin="round" />
      </g>
    </g>
  );
}

function Cage({ t }: { t: number }) {
  const shake = Math.sin(t * 40) * (t < 0.6 ? 6 : 2);
  return (
    <g transform={`translate(${shake} 0)`}>
      <path d="M -160 -120 q 160 -120 320 0" fill="none" {...S} strokeWidth={14} />
      {[...Array(7)].map((_, i) => <line key={i} x1={-150 + i * 50} x2={-150 + i * 50} y1={-110 + Math.abs(i - 3) * 6} y2={170} stroke={INK} strokeWidth={14} strokeLinecap="round" />)}
      <rect x={-180} y={160} width={360} height={30} rx={10} fill="#8a8fa8" {...S} />
      <circle cx={0} cy={-170} r={22} fill="none" {...S} />
    </g>
  );
}

function StopHand({ t }: { t: number }) {
  const s = Math.min(1, t * 4);
  return (
    <g transform={`scale(${0.8 + 0.2 * s})`}>
      <path d="M 0 -200 L 141 -141 L 200 0 L 141 141 L 0 200 L -141 141 L -200 0 L -141 -141 z" fill="#ff3b3b" {...S} transform="rotate(22.5)" />
      <path d="M -60 90 v -130 q 0 -20 18 -20 q 18 0 18 20 v 60 v -110 q 0 -20 18 -20 q 18 0 18 20 v 110 v -100 q 0 -20 18 -20 q 18 0 18 20 v 100 v -70 q 0 -20 18 -20 q 18 0 18 20 v 120 q 0 70 -70 70 h -20 q -50 0 -70 -40 l -40 -70 q -10 -20 8 -30 q 18 -8 30 10 z" fill="#ffffff" stroke={INK} strokeWidth={8} strokeLinejoin="round" />
    </g>
  );
}

function Checklist({ t }: { t: number }) {
  return (
    <g>
      <rect x={-170} y={-200} width={340} height={400} rx={24} fill="#ffffff" {...S} />
      <rect x={-60} y={-224} width={120} height={46} rx={14} fill="#8a8fa8" {...S} strokeWidth={8} />
      {[0, 1, 2].map((i) => {
        const on = t > 0.3 + i * 0.35;
        return (
          <g key={i} transform={`translate(0 ${-100 + i * 105})`}>
            <rect x={-130} y={-34} width={68} height={68} rx={14} fill={on ? "#2ee6a0" : "#ffffff"} stroke={INK} strokeWidth={8} />
            {on ? <path d="M -116 0 l 16 18 l 30 -36" stroke={INK} strokeWidth={11} fill="none" strokeLinecap="round" strokeLinejoin="round" /> : null}
            <rect x={-40} y={-10} width={150} height={20} rx={10} fill="#d7dbe8" />
          </g>
        );
      })}
    </g>
  );
}

function BrainClear({ t }: { t: number }) {
  // A brain under a storm cloud; the cloud drifts away and the brain shines.
  const k = Math.min(1, t / 1.2);
  return (
    <g>
      <g transform="translate(0 30)"><Brain t={t} /></g>
      <g transform={`translate(${k * 260} ${-120 - k * 60})`} opacity={1 - k}>
        <path d="M -150 0 q 0 -70 70 -70 q 20 -60 90 -50 q 70 -20 100 50 q 60 10 50 70 z" fill="#6b6f85" {...S} />
        <path d="M -40 10 l -20 50 h 30 l -16 46" stroke="#ffd36b" strokeWidth={10} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      {k >= 1 ? [...Array(8)].map((_, i) => <line key={i} x1={0} y1={-150} x2={0} y2={-195} stroke="#ffd36b" strokeWidth={10} strokeLinecap="round" transform={`translate(0 30) rotate(${i * 45})`} />) : null}
    </g>
  );
}

function Bulb({ t }: { t: number }) {
  const on = t > 0.25;
  return (
    <g>
      {on ? <circle cy={-40} r={200} fill="#ffe66b" opacity={0.25} /> : null}
      <path d="M -110 -60 a 110 110 0 1 1 220 0 c 0 60 -50 80 -54 140 h -112 c -4 -60 -54 -80 -54 -140 z" fill={on ? "#ffe66b" : "#cfd2dd"} {...S} />
      <rect x={-60} y={86} width={120} height={60} rx={14} fill="#8a8fa8" {...S} strokeWidth={8} />
      <path d="M -30 40 l 0 -50 l 30 -30 l 30 30 l 0 50" stroke={INK} strokeWidth={8} fill="none" strokeLinejoin="round" />
    </g>
  );
}

function Comment({ t }: { t: number }) {
  const n = Math.min(3, Math.floor(t * 4));
  return (
    <g>
      <path d="M -180 -140 q 0 -40 40 -40 h 280 q 40 0 40 40 v 180 q 0 40 -40 40 h -160 l -80 70 l 10 -70 h -50 q -40 0 -40 -40 z" fill="#ffffff" {...S} />
      {[0, 1, 2].map((i) => <circle key={i} cx={-80 + i * 80} cy={-50} r={22} fill={i < n ? "#ff4fa3" : "#d7dbe8"} stroke={INK} strokeWidth={6} />)}
      <g transform={`translate(150 -170) scale(${Math.min(1, t * 3)})`}>
        <circle r={44} fill="#ff3b5c" {...S} strokeWidth={8} />
        <text y={16} textAnchor="middle" fontFamily="RowjowAnton" fontSize={48} fill="#ffffff">1</text>
      </g>
    </g>
  );
}

function Trophy({ t }: { t: number }) {
  return (
    <g transform={`rotate(${Math.sin(t * 4) * 4})`}>
      <path d="M -110 -170 h 220 v 60 q 0 120 -110 140 q -110 -20 -110 -140 z" fill="#ffc83d" {...S} />
      <path d="M -110 -140 q -80 0 -70 60 q 10 50 80 50 M 110 -140 q 80 0 70 60 q -10 50 -80 50" fill="none" {...S} />
      <rect x={-24} y={30} width={48} height={70} fill="#ffc83d" {...S} strokeWidth={8} />
      <rect x={-90} y={100} width={180} height={50} rx={10} fill="#8a5a2b" {...S} />
      <path d="M -60 -140 q -10 70 30 110" stroke="#fff6c8" strokeWidth={12} fill="none" strokeLinecap="round" />
    </g>
  );
}

export function Prop({ name, t }: { name: string; t: number }) {
  switch (name) {
    case "chartUp": return <Candles t={t} up />;
    case "chartDown": return <Candles t={t} up={false} />;
    case "chart": return <Candles t={t} up={Math.floor(t) % 2 === 0} />;
    case "money": return <Money t={t} fly={false} />;
    case "moneyFly": return <Money t={t} fly />;
    case "warning": return <Warning t={t} />;
    case "shield": return <Shield t={t} />;
    case "calendar": return <Calendar t={t} />;
    case "clock": return <Clock t={t} />;
    case "brain": return <Brain t={t} />;
    case "target": return <Target t={t} />;
    case "rocket": return <Rocket t={t} />;
    case "percent": return <Percent t={t} />;
    case "heart": return <Heart t={t} />;
    case "breath": return <Breath t={t} />;
    case "notebook": return <Notebook t={t} />;
    case "cage": return <Cage t={t} />;
    case "stopHand": return <StopHand t={t} />;
    case "checklist": return <Checklist t={t} />;
    case "brainClear": return <BrainClear t={t} />;
    case "bulb": return <Bulb t={t} />;
    case "comment": return <Comment t={t} />;
    case "trophy": return <Trophy t={t} />;
    default: return null;
  }
}
