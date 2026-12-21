import { AbsoluteFill, interpolate, random, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { EditAct, EditProps } from "../props";
import { blend, Character, POSES, type Face, type Pose } from "./Character";
import { Prop } from "./Props";
import { Bull } from "../heroes/Bull";
import { Byte } from "../heroes/Byte";
import { Spook } from "../heroes/Spook";

/**
 * The cartoon stage: Rowjow acts out each clause in a trading den at night.
 * Every act has a camera shot (wide, close-up on the face, or the prop big with
 * Rowjow reacting in the corner), a pose blended in with a spring, a prop that
 * pops in, and a backdrop tinted by the mood (red for losses, green for wins).
 */

const MOOD = {
  bad: { top: "#2a0b1e", bottom: "#7a1838", glow: "#ff4d6d" },
  good: { top: "#06231f", bottom: "#0f6b52", glow: "#2ee6a0" },
  neutral: { top: "#120d33", bottom: "#3a1f7a", glow: "#7c8cff" },
} as const;

function Skyline({ w, h, frame, glow }: { w: number; h: number; frame: number; glow: string }) {
  const towers = [...Array(14)].map((_, i) => ({ x: (i / 14) * w * 1.3 - w * 0.15, bw: 70 + random(`w${i}`) * 110, bh: 260 + random(`h${i}`) * 520 }));
  const drift = Math.sin(frame / 90) * 20;
  return (
    <g transform={`translate(${drift} 0)`}>
      {towers.map((t, i) => (
        <g key={i}>
          <rect x={t.x} y={h * 0.62 - t.bh} width={t.bw} height={t.bh} fill="#0a0820" opacity={0.85} />
          {[...Array(Math.floor(t.bh / 46))].map((_, r) => [...Array(Math.floor(t.bw / 34))].map((_, c) => {
            const lit = random(`l${i}-${r}-${c}`) > 0.55;
            const blink = random(`b${i}-${r}-${c}`) > 0.93 && Math.floor(frame / 20 + r + c) % 3 === 0;
            return lit && !blink ? <rect key={`${r}-${c}`} x={t.x + 10 + c * 34} y={h * 0.62 - t.bh + 14 + r * 46} width={16} height={22} fill={glow} opacity={0.55} /> : null;
          }))}
        </g>
      ))}
    </g>
  );
}

/** The room: window with the city, a desk with a big monitor showing a live chart. */
function Room({ act, frame }: { act: EditAct; frame: number }) {
  const { width: w, height: h } = useVideoConfig();
  const m = MOOD[act.mood];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: "absolute", inset: 0 }}>
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={m.top} /><stop offset="1" stopColor={m.bottom} /></linearGradient>
        <radialGradient id="glow" cx="0.5" cy="0.35" r="0.6"><stop offset="0" stopColor={m.glow} stopOpacity="0.45" /><stop offset="1" stopColor={m.glow} stopOpacity="0" /></radialGradient>
      </defs>
      <rect width={w} height={h} fill="url(#sky)" />
      <rect width={w} height={h} fill="url(#glow)" />
      <Skyline w={w} h={h} frame={frame} glow={m.glow} />
      {/* window frame */}
      <rect x={-20} y={h * 0.08} width={w + 40} height={h * 0.56} fill="none" stroke="#0a0820" strokeWidth={40} />
      <line x1={w / 2} x2={w / 2} y1={h * 0.08} y2={h * 0.64} stroke="#0a0820" strokeWidth={24} />
      {/* floor */}
      <rect x={0} y={h * 0.64} width={w} height={h * 0.36} fill="#1a1238" />
      <rect x={0} y={h * 0.64} width={w} height={18} fill="#0a0820" />
      {[...Array(8)].map((_, i) => <line key={i} x1={w / 2} y1={h * 0.64} x2={(i / 7) * w * 2 - w / 2} y2={h} stroke="#ffffff10" strokeWidth={4} />)}
      <ellipse cx={w / 2} cy={h * 0.83} rx={w * 0.55} ry={h * 0.08} fill={m.glow} opacity={0.12} />
    </svg>
  );
}

function Particles({ act, frame }: { act: EditAct; frame: number }) {
  const { width: w, height: h, fps } = useVideoConfig();
  const n = 18;
  return (
    <svg width={w} height={h} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {[...Array(n)].map((_, i) => {
        const speed = 0.4 + random(`s${i}`) * 0.8;
        const x = random(`x${i}`) * w;
        const t = frame / fps;
        if (act.mood === "good") {
          const y = ((t * 260 * speed + random(`y${i}`) * h) % (h + 100)) - 50;
          return <g key={i} transform={`translate(${x} ${y}) rotate(${t * 200 * speed})`}><ellipse rx={22} ry={22 * Math.abs(Math.cos(t * 4 + i))} fill="#ffd36b" stroke="#16142b" strokeWidth={4} /></g>;
        }
        if (act.mood === "bad") {
          const y = ((t * 320 * speed + random(`y${i}`) * h) % (h + 100)) - 50;
          return <path key={i} d={`M ${x} ${y} l 0 40 m -16 -16 l 16 16 l 16 -16`} stroke="#ff4d6d" strokeWidth={7} fill="none" opacity={0.55} strokeLinecap="round" />;
        }
        const y = h - ((t * 60 * speed + random(`y${i}`) * h) % h);
        return <circle key={i} cx={x + Math.sin(t + i) * 20} cy={y} r={3 + random(`r${i}`) * 5} fill="#ffffff" opacity={0.35} />;
      })}
    </svg>
  );
}

/** Where the eyes look: a new random target every ~1.4 s, eased in fast like a real eye dart. */
function gazeAt(frame: number): { x: number; y: number } {
  const block = Math.floor(frame / 42);
  const k = Math.min(1, (frame % 42) / 4);
  const at = (b: number) => (b % 3 === 0 ? { x: 0, y: 0 } : { x: random(`gx${b}`) * 2 - 1, y: (random(`gy${b}`) * 2 - 1) * 0.6 });
  const a = at(block - 1);
  const b = at(block);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

/** Mouth shape from the vowel being said: 0 "ah", 1 "oo", 2 "ee". */
function shapeAt(words: EditProps["words"], t: number): number {
  const wd = words.find((x) => x.start <= t && t < x.end);
  if (!wd) return 0;
  const vowels = wd.word.toLowerCase().replace(/[^a-z]/g, "").match(/[aeiouy]+/g) ?? ["a"];
  const v = vowels[Math.min(vowels.length - 1, Math.floor(((t - wd.start) / Math.max(1, wd.end - wd.start)) * vowels.length))]!;
  return /^(o|u|oo|ou|ow)/.test(v) ? 1 : /^(e|i|y|ee|ea|ie)/.test(v) ? 2 : 0;
}

/** A gesture beat on stressed words: 0..1 bump over ~320 ms from the word's start. */
function beatAt(words: EditProps["words"], t: number): number {
  const wd = words.find((x) => x.strong && x.start - 60 <= t && t < x.start + 320);
  if (!wd) return 0;
  return Math.sin(Math.min(1, Math.max(0, (t - wd.start + 60) / 380)) * Math.PI);
}

/** Squash and stretch for the hop at the start of an act: crouch, stretch up, land squashed. */
function squashAt(since: number): number {
  if (since < 70) return 1 - (since / 70) * 0.08;
  if (since < 260) return 0.92 + Math.sin(((since - 70) / 190) * Math.PI) * 0.18 + ((since - 70) / 190) * 0.08;
  if (since < 400) return 1 - Math.sin(((since - 260) / 140) * Math.PI) * 0.07;
  return 1;
}

/** Blinks: a short blink about every three seconds, at moments that differ per video. */
function blinkAt(frame: number): number {
  const k = frame % 97;
  return k < 2 ? 1 : k < 4 ? 0.5 : 0;
}

/** The character for this video: Rowjow, or one of the heroes (BYTE, BULL, SPOOK). */
function Hero({ hero, ...h }: { hero?: EditProps["hero"]; pose: Pose; talk: number; blink: number; accent: string; look: number; face: Face; frame: number }) {
  if (hero === "byte") return <Byte {...h} accent="#3ff2ff" />;
  if (hero === "bull") return <Bull {...h} />;
  if (hero === "spook") return <Spook {...h} accent="#7dfcff" />;
  return <Character pose={h.pose} talk={h.talk} blink={h.blink} hoodie="#6b5cff" accent={h.accent} look={h.look} face={h.face} />;
}

/** The sketchbook page: cream paper, faint ruled lines, a red margin and paper grain. */
function Paper({ frame }: { frame: number }) {
  const { width: w, height: h } = useVideoConfig();
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: "absolute", inset: 0 }}>
      <defs>
        <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={3} /><feColorMatrix values="0 0 0 0 0.35  0 0 0 0 0.3  0 0 0 0 0.22  0 0 0 0.09 0" /></filter>
        <radialGradient id="paperShade" cx="0.5" cy="0.4" r="0.8"><stop offset="0.6" stopColor="#000" stopOpacity="0" /><stop offset="1" stopColor="#5a4630" stopOpacity="0.28" /></radialGradient>
      </defs>
      <rect width={w} height={h} fill="#f4eddf" />
      {[...Array(Math.ceil(h / 64))].map((_, i) => <line key={i} x1={0} x2={w} y1={40 + i * 64} y2={40 + i * 64} stroke="#9fb7d6" strokeWidth={2} opacity={0.35} />)}
      <line x1={120} x2={120} y1={0} y2={h} stroke="#e07a7a" strokeWidth={3} opacity={0.5} />
      <rect width={w} height={h} filter="url(#grain)" transform={`translate(${(frame % 3) * 2} 0)`} />
      <rect width={w} height={h} fill="url(#paperShade)" />
    </svg>
  );
}

/** A marker line that draws itself on: d is any path, k 0..1 how much is drawn. */
export function Ink({ d, k, color = "#e63946", width = 10 }: { d: string; k: number; color?: string; width?: number }) {
  return <path d={d} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - Math.max(0, Math.min(1, k))} stroke={color} strokeWidth={width} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
}

export function CartoonStage({ p, sketch = false }: { p: EditProps; sketch?: boolean }) {
  const frame = useCurrentFrame();
  const { fps, width: w, height: h } = useVideoConfig();
  const t = (frame / fps) * 1000;
  const acts = p.acts.length ? p.acts : [{ start: 0, end: p.durationMs, pose: "talk", prop: null, shot: "wide" as const, side: 1 as const, mood: "neutral" as const }];
  const i = Math.max(0, acts.findLastIndex((a) => a.start <= t));
  const act = acts[i]!;
  const prev = acts[i - 1] ?? act;
  const since = t - act.start;
  const into = spring({ frame: Math.round((since / 1000) * fps), fps, config: { damping: 9, stiffness: 190 } });
  const pose = blend(POSES[prev.pose] ?? POSES.talk!, POSES[act.pose] ?? POSES.talk!, Math.min(1, into));
  const talk = p.mouth[frame] ?? 0;
  // Life: breathing, a nod with the voice, a small hop when an act starts.
  const breathe = Math.sin(frame / 14) * 6;
  const nod = talk * 10;
  const hop = since < 260 ? -Math.sin((since / 260) * Math.PI) * 40 : 0;
  // Gestures land on stressed words: the front arm lifts, the head nods into the word.
  const beat = beatAt(p.words, t);
  const lively = {
    ...pose,
    lArm: pose.lArm + beat * 26,
    lElbow: pose.lElbow - beat * 22,
    rArm: pose.rArm + beat * 8,
    tilt: pose.tilt + Math.sin(frame / 9) * talk * 5 + beat * 6,
    lean: pose.lean + Math.sin(frame / 23) * 2 + beat * 3,
    raise: Math.min(1, pose.raise + beat * 0.5),
  };
  // Camera per shot, with a slow push during the act.
  const push = interpolate(since, [0, act.end - act.start], [0, 0.06], { extrapolateRight: "clamp" });
  const shot = act.shot;
  // The studio look keeps the middle of the screen for the big words: the picture of the fact goes up top,
  // the character stands low (wide), fills the bottom (close) or waits in a corner (picture shot).
  const studio = p.style === "studio";
  const charScale = studio ? (shot === "close" ? 1.45 : shot === "prop" ? 0.52 : 0.8) : shot === "close" ? 1.75 : shot === "prop" ? 0.62 : 1.0;
  const charX = shot === "close" ? w / 2 : shot === "prop" ? w * (act.side === 1 ? 0.82 : 0.18) : w * (act.side === 1 ? (studio ? 0.3 : 0.34) : (studio ? 0.7 : 0.66));
  const charY = studio ? (shot === "close" ? h * 1.33 : shot === "prop" ? h * 0.99 : h * 0.99) : shot === "close" ? h * 1.3 : shot === "prop" ? h * 0.95 : h * 0.9;
  const propX = shot === "prop" ? w / 2 : w * (act.side === 1 ? (studio ? 0.72 : 0.76) : (studio ? 0.28 : 0.24));
  const propY = studio ? (shot === "prop" ? h * 0.27 : h * 0.25) + (t < p.hook.end ? h * 0.05 : 0) : shot === "prop" ? h * 0.45 : shot === "close" ? h * 0.36 : h * 0.5;
  const propScale = studio ? (shot === "prop" ? 1.15 : 0.72) : shot === "prop" ? 1.55 : shot === "close" ? 0.75 : 0.85;
  const pop = spring({ frame: Math.round((since / 1000) * fps) - 4, fps, config: { damping: 9, stiffness: 180 } });
  const bob = Math.sin(frame / 12) * 10;
  const look = shot === "prop" ? (act.side === 1 ? -1 : 1) : shot === "wide" ? (act.side === 1 ? 1 : -1) * 0.6 : 0;
  const gaze = gazeAt(frame);
  const face = {
    turn: look * 0.55 + Math.sin(frame / 50) * 0.15,
    gazeX: gaze.x * 0.7,
    gazeY: gaze.y,
    shape: shapeAt(p.words, t),
    squash: squashAt(since),
    rim: MOOD[act.mood].glow,
    swing: Math.sin(frame / 6) * (4 + talk * 6) + (hop / 40) * 14 + beat * 10,
  };
  // Transitions between acts take turns, so cuts never feel the same twice in a row:
  // a whip (zoom blur), a punch-in, an iris opening from the face, a slide from the side.
  const TR = 220;
  const kind = i === 0 ? -1 : (i * 7 + (act.mood === "bad" ? 1 : 0)) % 4;
  const tr = since < TR && i > 0 ? 1 - since / TR : 0;
  const ease = tr * tr;
  const whip = kind === 0 ? ease : 0;
  const punch = kind === 1 ? ease * 0.25 : 0;
  const iris = kind === 2 && tr > 0 ? Math.max(0, 1 - tr) * 140 + 8 : null;
  const slide = kind === 3 ? ease * w * 0.35 * act.side : 0;
  // Depth of field: on close-ups and prop shots the room goes soft, so the eye goes to Rowjow or the prop.
  const dof = shot === "close" ? 7 : shot === "prop" ? 4 : 0;
  // Camera kicks a little on stressed words.
  const kick = beat * 0.018;
  const glow = MOOD[act.mood].glow;
  // A light leak sweeps across on each new scene, in the mood's colour.
  const sceneStart = (p.sceneStarts ?? [0]).findLast((st) => st <= t) ?? 0;
  const sweep = interpolate(t - sceneStart, [0, 700], [-0.6, 1.4], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  if (sketch) {
    // Sketchbook: the same acting, drawn in wobbly ink on paper. Lines "boil" (new wobble every 4 frames, as in
    // hand-drawn animation), each act is drawn on with a wipe from Rowjow outwards, and a red marker circles the prop.
    const draw = interpolate(since, [0, 320], [0, 1], { extrapolateRight: "clamp", easing: (x) => 1 - (1 - x) ** 3 });
    const reveal = i === 0 ? 1 : draw;
    const pageTurn = interpolate(t - sceneStart, [0, 260], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    const px = act.prop ? (shot === "close" ? w * (act.side === 1 ? 0.8 : 0.2) : propX) : 0;
    const py = act.prop ? (shot === "close" ? h * 0.34 : propY) : 0;
    const pr = (shot === "prop" ? 330 : shot === "close" ? 150 : 200);
    const circle = `M ${px - pr} ${py - 10} C ${px - pr} ${py - pr * 1.05}, ${px + pr * 1.1} ${py - pr}, ${px + pr} ${py} S ${px - pr * 0.2} ${py + pr * 1.05}, ${px - pr * 0.95} ${py + 30}`;
    return (
      <AbsoluteFill style={{ transform: `translateY(${pageTurn * pageTurn * h * 0.25}px) rotate(${pageTurn * -3}deg) scale(${1 + push * 0.6 + kick * 0.6})` }}>
        <Paper frame={frame} />
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: "absolute", inset: 0 }}>
          <defs>
            <filter id="boil" x="-10%" y="-10%" width="120%" height="120%">
              <feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="2" seed={Math.floor(frame / 4)} result="n" />
              <feDisplacementMap in="SourceGraphic" in2="n" scale="9" xChannelSelector="R" yChannelSelector="G" />
            </filter>
            <clipPath id="drawOn"><circle cx={charX} cy={shot === "close" ? h * 0.55 : h * 0.62} r={reveal * Math.hypot(w, h)} /></clipPath>
          </defs>
          <g filter="url(#boil)" clipPath="url(#drawOn)" style={{ filter: "url(#boil) saturate(0.75) contrast(1.05)" }}>
            <ellipse cx={charX} cy={charY + 4} rx={210 * charScale} ry={26 * charScale} fill="#3b2f2f" opacity={0.18} />
            {act.prop ? (
              <g transform={`translate(${px} ${py + bob * 0.5}) scale(${(shot === "close" ? 0.62 : propScale) * pop}) rotate(${shot === "close" ? act.side * 8 : 0})`}>
                <Prop name={act.prop} t={since / 1000} />
              </g>
            ) : null}
            <g transform={`translate(${charX} ${charY + breathe + hop + nod}) scale(${charScale})`}>
              <Character pose={lively} talk={talk} blink={blinkAt(frame)} hoodie="#5b8def" accent="#e63946" look={look} face={{ ...face, rim: "#ffffff" }} />
            </g>
          </g>
          {act.prop ? <g filter="url(#boil)"><Ink d={circle} k={interpolate(since, [200, 650], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })} width={12} /></g> : null}
        </svg>
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ transform: `translateX(${slide}px) scale(${1 + push + whip * 0.2 + punch + kick})`, filter: whip ? `blur(${whip * 10}px)` : undefined, clipPath: iris !== null ? `circle(${iris}% at 50% 45%)` : undefined }}>
      <AbsoluteFill style={{ filter: dof ? `blur(${dof}px)` : undefined, transform: dof ? "scale(1.04)" : undefined }}>
        <Room act={act} frame={frame} />
        <Particles act={act} frame={frame} />
      </AbsoluteFill>
      {/* a soft glow behind Rowjow, like a key light on a set */}
      <AbsoluteFill style={{ background: `radial-gradient(circle at ${(charX / w) * 100}% ${shot === "close" ? 55 : 62}%, ${glow}55 0%, ${glow}00 ${shot === "close" ? 55 : 32}%)`, mixBlendMode: "screen" }} />
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: "absolute", inset: 0 }}>
        {act.prop && shot !== "close" ? (
          <g transform={`translate(${propX} ${propY + bob}) scale(${propScale * pop}) rotate(${(1 - Math.min(1, pop)) * -20})`}>
            <Prop name={act.prop} t={since / 1000} />
          </g>
        ) : null}
        {studio && act.label && act.prop ? (
          // The fact itself, written big next to its picture: "−$200", "1%", "5 BREATHS".
          <g transform={`translate(${shot === "close" ? propX : propX} ${(shot === "prop" ? propY + 250 : propY + 190)}) scale(${Math.min(1, pop) * (shot === "prop" ? 1 : 0.7)}) rotate(-4)`}>
            <text textAnchor="middle" fontFamily="RowjowAnton" fontSize={150} fill={act.label.startsWith("−") ? "#ff4d6d" : act.mood === "good" || act.label.startsWith("+") ? "#2ee6a0" : p.accent} stroke="#0b0820" strokeWidth={14} paintOrder="stroke" style={{ filter: "drop-shadow(0 8px 0 #0b0820)" }}>{act.label}</text>
          </g>
        ) : null}
        <g transform={`translate(${charX} ${charY + breathe + hop + nod}) scale(${charScale})`}>
          <Hero hero={p.hero} pose={lively} talk={talk} blink={blinkAt(frame)} accent={p.accent} look={look} face={face} frame={frame} />
        </g>
        {act.prop && shot === "close" && studio ? (
          <g transform={`translate(${propX} ${h * 0.25 + bob}) scale(${0.62 * pop})`}>
            <Prop name={act.prop} t={since / 1000} />
          </g>
        ) : act.prop && shot === "close" ? (
          <g transform={`translate(${w * (act.side === 1 ? 0.8 : 0.2)} ${h * 0.34 + bob}) scale(${0.62 * pop}) rotate(${act.side * 8})`}>
            <Prop name={act.prop} t={since / 1000} />
          </g>
        ) : null}
      </svg>
      {sweep > -0.5 && sweep < 1.3 ? <AbsoluteFill style={{ background: `linear-gradient(110deg, transparent ${(sweep - 0.25) * 100}%, ${glow}44 ${sweep * 100}%, #ffffff33 ${(sweep + 0.03) * 100}%, transparent ${(sweep + 0.3) * 100}%)`, mixBlendMode: "screen", pointerEvents: "none" }} /> : null}
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 45%, transparent 55%, #000000aa 100%)", pointerEvents: "none" }} />
    </AbsoluteFill>
  );
}
