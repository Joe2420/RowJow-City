import { AbsoluteFill, interpolate, random, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { EditAct, EditProps } from "../props";
import { blend, Character, POSES } from "./Character";
import { Prop } from "./Props";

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

export function CartoonStage({ p }: { p: EditProps }) {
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
  const charScale = shot === "close" ? 1.75 : shot === "prop" ? 0.62 : 1.0;
  const charX = shot === "close" ? w / 2 : shot === "prop" ? w * (act.side === 1 ? 0.8 : 0.2) : w * (act.side === 1 ? 0.34 : 0.66);
  const charY = shot === "close" ? h * 1.3 : shot === "prop" ? h * 0.95 : h * 0.9;
  const propX = shot === "prop" ? w / 2 : w * (act.side === 1 ? 0.76 : 0.24);
  const propY = shot === "prop" ? h * 0.45 : shot === "close" ? h * 0.36 : h * 0.5;
  const propScale = shot === "prop" ? 1.55 : shot === "close" ? 0.75 : 0.85;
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
  // A whip between acts: quick zoom blur.
  const whip = since < 180 && i > 0 ? 1 - since / 180 : 0;
  return (
    <AbsoluteFill style={{ transform: `scale(${1 + push + whip * 0.2})`, filter: whip ? `blur(${whip * 10}px)` : undefined }}>
      <Room act={act} frame={frame} />
      <Particles act={act} frame={frame} />
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: "absolute", inset: 0 }}>
        {act.prop && shot !== "close" ? (
          <g transform={`translate(${propX} ${propY + bob}) scale(${propScale * pop}) rotate(${(1 - Math.min(1, pop)) * -20})`}>
            <Prop name={act.prop} t={since / 1000} />
          </g>
        ) : null}
        <g transform={`translate(${charX} ${charY + breathe + hop + nod}) scale(${charScale})`}>
          <Character pose={lively} talk={talk} blink={blinkAt(frame)} hoodie="#6b5cff" accent={p.accent} look={look} face={face} />
        </g>
        {act.prop && shot === "close" ? (
          <g transform={`translate(${w * (act.side === 1 ? 0.8 : 0.2)} ${h * 0.34 + bob}) scale(${0.62 * pop}) rotate(${act.side * 8})`}>
            <Prop name={act.prop} t={since / 1000} />
          </g>
        ) : null}
      </svg>
    </AbsoluteFill>
  );
}
