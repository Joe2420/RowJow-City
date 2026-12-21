import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Prop } from "../cartoon/Props";
import type { EditAct, EditProps } from "../props";
import { groupWords } from "../words";

/**
 * Kinetic: no character, no set. Bold motion typography where every spoken word is the picture:
 * words slam in stacked and huge as they are said, strong words flip to an inverted block, flat colour
 * fields wipe across on every new idea (red for losses, green for wins), a giant outlined chapter number
 * drifts behind, a flat icon badge spins in for the prop, and a full-screen title card opens each chapter.
 */

const ANTON = "RowjowAnton";
const MONT = "RowjowMontserrat";
type Look = { bg: string; ink: string; pop: string };
const CYCLE: Look[] = [
  { bg: "#ffd400", ink: "#0d0d0d", pop: "#ffffff" },
  { bg: "#0d0d0d", ink: "#f4f1ea", pop: "#ffd400" },
  { bg: "#f4f1ea", ink: "#0d0d0d", pop: "#ff3b30" },
];
const lookFor = (a: EditAct, i: number): Look =>
  a.mood === "bad" ? { bg: "#ff3b30", ink: "#ffffff", pop: "#0d0d0d" } : a.mood === "good" ? { bg: "#19c37d", ink: "#0d0d0d", pop: "#ffffff" } : CYCLE[i % 3]!;

function fit(word: string, w: number): number {
  return Math.min(w * 0.24, (w * 0.86) / Math.max(1, word.length * 0.47));
}

export function KineticStage({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width: w, height: h } = useVideoConfig();
  const t = (frame / fps) * 1000;
  const acts = p.acts.length ? p.acts : [{ start: 0, end: p.durationMs, pose: "talk", prop: null, shot: "wide" as const, side: 1 as const, mood: "neutral" as const }];
  const i = Math.max(0, acts.findLastIndex((a) => a.start <= t));
  const act = acts[i]!;
  const since = t - act.start;
  const now = lookFor(act, i);
  const before = i > 0 ? lookFor(acts[i - 1]!, i - 1) : now;
  // The new colour field wipes in on a diagonal from the act's side.
  const wipe = i === 0 ? 1 : interpolate(since, [0, 240], [0, 1], { extrapolateRight: "clamp", easing: (x) => 1 - (1 - x) ** 3 });
  const edge = wipe * 160 - 30;
  const poly = act.side === 1 ? `polygon(0 0, ${edge}% 0, ${edge - 30}% 100%, 0 100%)` : `polygon(100% 0, ${100 - edge}% 0, ${130 - edge}% 100%, 100% 100%)`;
  const sceneIdx = Math.max(0, p.sceneStarts.findLastIndex((st) => st <= t));
  const chapter = p.chapters.find((c) => t >= c.start && t < c.end);
  const sinceScene = t - (p.sceneStarts[sceneIdx] ?? 0);
  const card = chapter && sinceScene < 750;
  const hookOn = t < p.hook.end && p.hook.lines.length;

  // What is big on screen: the hook, a chapter card, or the words being said.
  let lines: Array<{ text: string; strong: boolean; at: number }> = [];
  if (hookOn) lines = p.hook.lines.flatMap((l, li) => l.split(" ").map((x, k) => ({ text: x, strong: li === p.hook.lines.length - 1, at: (li * 3 + k) * 90 })));
  else if (card) lines = chapter!.lines.flatMap((l) => l.split(" ")).map((x, k) => ({ text: x, strong: false, at: k * 80 + 120 }));
  else {
    const groups = groupWords(p.words);
    const g = groups.find((gr, gi) => t >= gr[0]!.start && (gi + 1 >= groups.length || t < groups[gi + 1]![0]!.start));
    if (g) lines = g.filter((x) => x.start <= t).map((x) => ({ text: x.word.toUpperCase(), strong: x.strong, at: x.start - g[0]!.start }));
  }
  const g0 = hookOn ? 0 : card ? (p.sceneStarts[sceneIdx] ?? 0) : (lines.length ? t - Math.max(...lines.map((l) => l.at)) : 0);
  const base = hookOn ? 0 : card ? (p.sceneStarts[sceneIdx] ?? 0) : 0;
  const sizes = lines.map((l) => fit(l.text, w) * (card ? 0.8 : 1));
  const total = sizes.reduce((a, b) => a + b * 0.98, 0);
  let y = h * 0.47 - total / 2;
  const ink = card ? now.bg : now.ink;
  const bg = card ? now.ink : now.bg;
  const spin = spring({ frame: Math.round((since / 1000) * fps) - 3, fps, config: { damping: 10, stiffness: 170 } });
  void g0;
  return (
    <AbsoluteFill style={{ backgroundColor: before.bg, overflow: "hidden" }}>
      <AbsoluteFill style={{ backgroundColor: bg, clipPath: wipe < 1 ? poly : undefined }} />
      {/* moving stripes and a dashed ring: motion even between words */}
      <svg width={w} height={h} style={{ position: "absolute", inset: 0, opacity: 0.12 }}>
        {[...Array(9)].map((_, k) => <rect key={k} x={-w + ((frame * 6 + k * 260) % (w * 2.4))} y={-200} width={70} height={h + 400} fill={ink} transform={`rotate(24 ${w / 2} ${h / 2})`} />)}
      </svg>
      <svg width={w} height={h} style={{ position: "absolute", inset: 0 }}>
        <circle cx={w * (act.side === 1 ? 0.85 : 0.15)} cy={h * 0.2} r={150 + Math.sin(frame / 10) * 8} fill="none" stroke={ink} strokeWidth={10} strokeDasharray="30 22" opacity={0.35} transform={`rotate(${frame * 2} ${w * (act.side === 1 ? 0.85 : 0.15)} ${h * 0.2})`} />
      </svg>
      {/* giant outlined chapter number drifting behind */}
      <div style={{ position: "absolute", left: w * 0.06 - (frame % 600) * 0.3, top: h * 0.05, fontFamily: ANTON, fontSize: w * 0.85, lineHeight: 1, color: "transparent", WebkitTextStroke: `6px ${ink}`, opacity: 0.16 }}>{String(sceneIdx + 1).padStart(2, "0")}</div>
      {chapter && !card ? (
        <div style={{ position: "absolute", top: p.titleY - 140, left: 0, right: 0, textAlign: "center", fontFamily: MONT, fontSize: w * 0.04, letterSpacing: 6, color: ink, opacity: 0.85 }}>
          {String(chapter.n).padStart(2, "0")} · {chapter.lines.join(" ")}
        </div>
      ) : null}
      {lines.map((l, k) => {
        const s = spring({ frame: Math.round(((t - base - l.at) / 1000) * fps), fps, config: { damping: 11, stiffness: 240, mass: 0.55 } });
        const size = sizes[k]!;
        const top = y;
        y += size * 0.98;
        const dir = k % 2 ? 1 : -1;
        const flip = l.strong;
        return (
          <div key={`${k}-${l.text}`} style={{ position: "absolute", top, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
            <div style={{ position: "relative", fontFamily: ANTON, fontSize: size, lineHeight: 1, color: flip ? bg : ink, padding: flip ? `0 ${size * 0.12}px` : 0, transform: `translateX(${(1 - s) * dir * w * 0.6}px) scale(${interpolate(s, [0, 1], [1.5, 1])}) rotate(${(1 - s) * dir * 10 + (flip ? -2 : 0)}deg)` }}>
              {flip ? <div style={{ position: "absolute", inset: 0, backgroundColor: ink, transform: `scaleX(${s})`, transformOrigin: dir > 0 ? "right" : "left" }} /> : null}
              <span style={{ position: "relative" }}>{l.text}</span>
            </div>
          </div>
        );
      })}
      {act.prop && !card && !hookOn ? (
        <svg width={w} height={h} style={{ position: "absolute", inset: 0 }}>
          <g transform={`translate(${w * (act.side === 1 ? 0.8 : 0.2)} ${h * 0.82}) scale(${0.55 * spin}) rotate(${(1 - spin) * 180})`}>
            <circle r={230} fill={now.pop} stroke={ink} strokeWidth={12} />
            <g transform="scale(0.8)"><Prop name={act.prop} t={since / 1000} /></g>
          </g>
        </svg>
      ) : null}
      <div style={{ position: "absolute", bottom: 0, left: 0, height: 16, width: `${(t / p.durationMs) * 100}%`, backgroundColor: ink }} />
    </AbsoluteFill>
  );
}
