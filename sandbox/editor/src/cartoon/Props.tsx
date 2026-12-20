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
    default: return null;
  }
}
