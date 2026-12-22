import { useEffect, useState, type ReactNode } from "react";
import { AbsoluteFill, continueRender, delayRender, Easing, interpolate, OffthreadVideo, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { CartoonStage, Ink } from "./cartoon/Stage";
import { KineticStage } from "./kinetic/Kinetic";
import { StoryStage } from "./story/Story";
import type { EditChapter, EditNumber, EditProps, EditWord } from "./props";

/**
 * The creator edit (joe, 20 Dec 2026: "we need a creator editor to make it all look way more creative
 * and interesting"). On top of the cut footage:
 *   - the hook slams in word by word over a punch zoom, its last line on a tilted accent block;
 *   - captions pop in groups, the spoken word on a coloured pill, strong words bigger and tilted;
 *   - numbers in the script count up on a big card ("90%" runs from 0 to 90);
 *   - every new scene comes in with a zoom-blur whip, a flash and a light leak, and its title
 *     slides in with a numbered badge while the footage shrinks onto a card for a moment;
 *   - punch zooms on strong words and music beats, film grain, vignette and a progress bar.
 */

const ANTON = "RowjowAnton";
const MONT = "RowjowMontserrat";

function useFonts() {
  const [handle] = useState(() => delayRender("fonts"));
  useEffect(() => {
    const faces = [new FontFace(ANTON, `url(${staticFile("fonts/Anton-Regular.ttf")})`), new FontFace(MONT, `url(${staticFile("fonts/Montserrat-Black.ttf")})`)];
    Promise.all(faces.map((f) => f.load().then((x) => (document.fonts as unknown as { add(face: FontFace): void }).add(x)))).catch(() => undefined).finally(() => continueRender(handle));
  }, [handle]);
}

const ms = (frame: number, fps: number) => (frame / fps) * 1000;
const f = (t: number, fps: number) => Math.round((t / 1000) * fps);

/** How hard the picture is punched in at this moment: strong words and beats give short pulses. */
function punch(t: number, words: EditWord[], beats: number[]): number {
  let z = 0;
  for (const w of words) if (w.strong && t >= w.start && t < w.start + 260) z = Math.max(z, 0.07 * (1 - (t - w.start) / 260));
  for (const b of beats) if (t >= b && t < b + 180) z = Math.max(z, 0.025 * (1 - (t - b) / 180));
  return z;
}

function Footage({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = ms(frame, fps);
  // Scene changes: a zoom-blur whip over the first 9 frames of each new scene.
  const since = Math.min(...p.sceneStarts.filter((s) => s > 0 && t >= s).map((s) => t - s), Infinity);
  const whip = since < 300 ? 1 - since / 300 : 0;
  // Hook: a slow push in from the very first frame.
  const hookPush = t < p.hook.end ? interpolate(t, [0, p.hook.end], [1.18, 1.04], { easing: Easing.out(Easing.cubic) }) : 1;
  const zoom = hookPush * (1 + punch(t, p.words, p.beats) + whip * 0.28);
  const shakeOn = p.words.some((w) => w.strong && t >= w.start && t < w.start + 200);
  const sx = shakeOn ? Math.sin(frame * 2.7) * 10 : 0;
  const sy = shakeOn ? Math.cos(frame * 3.1) * 7 : 0;
  // A chapter's first moments: the footage sits on a rounded card over a blurred copy of itself.
  const ch = p.chapters.find((c) => t >= c.start && t < c.start + 1500);
  const card = ch ? Math.min(spring({ frame: frame - f(ch.start, fps), fps, config: { damping: 14 } }), interpolate(t - ch.start, [1150, 1500], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })) : 0;
  const scale = 1 - card * 0.16;
  const video = <OffthreadVideo src={staticFile(p.video)} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />;
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      {card > 0.01 ? <AbsoluteFill style={{ filter: "blur(38px) brightness(0.55) saturate(1.3)", transform: "scale(1.2)" }}>{video}</AbsoluteFill> : null}
      <AbsoluteFill style={{ transform: `translate(${sx}px, ${sy}px) scale(${zoom * scale}) rotate(${card * -1.5}deg)`, filter: whip > 0 ? `blur(${whip * 14}px) brightness(${1 + whip * 0.5})` : undefined, borderRadius: card * 48, overflow: "hidden", boxShadow: card > 0 ? `0 30px 90px rgba(0,0,0,${0.7 * card})` : undefined, border: card > 0 ? `${Math.round(card * 6)}px solid rgba(255,255,255,${0.9 * card})` : undefined }}>
        {video}
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/** Dark gradients top and bottom so white text always reads. */
function Shade() {
  return <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0) 28%, rgba(0,0,0,0) 58%, rgba(0,0,0,0.55) 100%)" }} />;
}

function Grain() {
  const frame = useCurrentFrame();
  const seed = Math.floor(frame / 2) % 50;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <svg width="100%" height="100%" style={{ opacity: 0.09, mixBlendMode: "overlay" }}>
        <filter id={`g${seed}`}><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={seed} stitchTiles="stitch" /></filter>
        <rect width="100%" height="100%" filter={`url(#g${seed})`} />
      </svg>
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at center, rgba(0,0,0,0) 55%, rgba(0,0,0,0.5) 100%)" }} />
    </AbsoluteFill>
  );
}

/** White flash and a warm light leak sweeping across at every new scene. */
function SceneFlash({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const t = ms(frame, fps);
  const s = p.sceneStarts.filter((x) => x > 0 && t >= x).at(-1);
  if (s === undefined || t - s > 700) return null;
  const k = t - s;
  const flash = interpolate(k, [0, 90], [0.85, 0], { extrapolateRight: "clamp" });
  const x = interpolate(k, [0, 700], [-0.6, 1.4]) * width;
  const leak = interpolate(k, [0, 150, 700], [0, 0.75, 0], { extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <AbsoluteFill style={{ backgroundColor: "#fff", opacity: flash }} />
      <AbsoluteFill style={{ opacity: leak, mixBlendMode: "screen", background: `radial-gradient(circle at ${x}px 40%, rgba(255,150,60,0.9) 0%, rgba(255,60,120,0.5) 22%, rgba(0,0,0,0) 48%)` }} />
    </AbsoluteFill>
  );
}

function ProgressBar({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  return (
    <div style={{ position: "absolute", top: 0, left: 0, height: 12, width: `${(frame / Math.max(1, durationInFrames - 1)) * 100}%`, backgroundColor: p.accent, boxShadow: `0 0 18px ${p.accent}` }} />
  );
}

const stroke = (px: number) => `${px}px #000`;
const outline = (px: number) => ({ WebkitTextStroke: stroke(px), paintOrder: "stroke fill" as const, textShadow: `0 ${px}px ${px * 2}px rgba(0,0,0,0.6)` });

function Hook({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const t = ms(frame, fps);
  if (t > p.hook.end + 200 || !p.hook.lines.length) return null;
  const out = interpolate(t, [p.hook.end - 120, p.hook.end + 120], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  let k = 0;
  const size = Math.round(width * 0.125);
  return (
    <AbsoluteFill style={{ alignItems: "center", top: p.titleY - 40, opacity: out }}>
      {p.hook.lines.map((line, li) => {
        const last = li === p.hook.lines.length - 1 && p.hook.lines.length > 1;
        const blockIn = spring({ frame: frame - (li * 5 + 6), fps, config: { damping: 12, stiffness: 180 } });
        return (
          <div key={li} style={{ position: "relative", display: "flex", gap: size * 0.22, justifyContent: "center", marginTop: li ? size * 0.08 : 0, padding: last ? `${size * 0.04}px ${size * 0.2}px` : 0, transform: last ? "rotate(-2.5deg)" : undefined }}>
            {last ? <div style={{ position: "absolute", inset: 0, backgroundColor: p.accent, transform: `scaleX(${blockIn})`, transformOrigin: "left", borderRadius: 10 }} /> : null}
            {line.split(" ").map((w, wi) => {
              const at = (k++) * 3;
              const s = spring({ frame: frame - at, fps, config: { damping: 10, stiffness: 220, mass: 0.6 } });
              return (
                <span key={wi} style={{ position: "relative", fontFamily: ANTON, fontSize: size, lineHeight: 1.02, color: last ? "#111" : p.text, ...(last ? {} : outline(10)), transform: `scale(${interpolate(s, [0, 1], [2.4, 1])}) rotate(${interpolate(s, [0, 1], [wi % 2 ? 8 : -8, 0])}deg)`, opacity: s > 0.02 ? 1 : 0, display: "inline-block" }}>{w}</span>
              );
            })}
          </div>
        );
      })}
    </AbsoluteFill>
  );
}

function Chapter({ c, p }: { c: EditChapter; p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const t = ms(frame, fps);
  if (t < c.start || t > c.end) return null;
  const s = spring({ frame: frame - f(c.start, fps), fps, config: { damping: 13, stiffness: 160 } });
  const out = interpolate(t, [c.end - 200, c.end], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const size = Math.round(width * 0.085);
  return (
    <AbsoluteFill style={{ top: p.titleY - 20, alignItems: "center", opacity: out }}>
      <div style={{ display: "flex", alignItems: "center", gap: 22, transform: `translateX(${interpolate(s, [0, 1], [-width, 0])}px)` }}>
        <div style={{ fontFamily: ANTON, fontSize: size * 1.25, lineHeight: 1.1, color: "#111", backgroundColor: p.accent, borderRadius: 16, padding: "0 22px", transform: "rotate(-4deg)" }}>{String(c.n).padStart(2, "0")}</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {c.lines.map((l, i) => <div key={i} style={{ fontFamily: ANTON, fontSize: size, lineHeight: 1.05, color: i === c.lines.length - 1 && c.lines.length > 1 ? p.accent : p.text, ...outline(7) }}>{l}</div>)}
        </div>
      </div>
      <div style={{ height: 10, marginTop: 14, width: width * 0.5 * s, backgroundColor: p.accent, borderRadius: 5 }} />
    </AbsoluteFill>
  );
}

export { groupWords } from "./words";
import { groupWords } from "./words";

function Captions({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const t = ms(frame, fps);
  const groups = groupWords(p.words);
  const gi = groups.findIndex((g, i) => t >= g[0]!.start && (i + 1 >= groups.length ? t < g.at(-1)!.end + 400 : t < groups[i + 1]![0]!.start));
  if (gi < 0) return null;
  const g = groups[gi]!;
  const s = spring({ frame: frame - f(g[0]!.start, fps), fps, config: { damping: 11, stiffness: 260, mass: 0.5 } });
  const size = Math.round(width * 0.082);
  const tilt = gi % 2 ? 2 : -2;
  return (
    <AbsoluteFill style={{ top: p.captionY - size, alignItems: "center" }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", columnGap: size * 0.42, rowGap: size * 0.1, maxWidth: width * 0.9, transform: `scale(${interpolate(s, [0, 1], [0.55, 1])}) translateY(${interpolate(s, [0, 1], [40, 0])}px)` }}>
        {g.map((w, i) => {
          const active = t >= w.start && (i + 1 < g.length ? t < g[i + 1]!.start : true);
          const big = w.strong ? 1.3 : 1;
          return (
            <span key={i} style={{ position: "relative", display: "inline-block", fontFamily: w.strong ? ANTON : MONT, fontSize: size * big, lineHeight: 1.1, textTransform: "uppercase", color: active && !w.strong ? "#111" : w.strong ? p.accent : p.text, transform: `rotate(${w.strong ? tilt : 0}deg) scale(${active ? 1.08 : 1})`, ...(active && !w.strong ? {} : outline(9)) }}>
              {active && !w.strong ? <span style={{ position: "absolute", inset: `-${size * 0.06}px -${size * 0.14}px`, backgroundColor: p.accent, borderRadius: 16, zIndex: -1, transform: "rotate(-2deg)" }} /> : null}
              <span style={{ position: "relative" }}>{w.word}</span>
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

function NumberPop({ n, p }: { n: EditNumber; p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = ms(frame, fps);
  if (t < n.start || t > n.end) return null;
  const s = spring({ frame: frame - f(n.start, fps), fps, config: { damping: 9, stiffness: 200 } });
  const run = interpolate(t - n.start, [0, Math.min(800, (n.end - n.start) * 0.7)], [0, 1], { extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const out = interpolate(t, [n.end - 180, n.end], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const v = (n.value * run).toLocaleString("en-US", { minimumFractionDigits: n.decimals, maximumFractionDigits: n.decimals });
  const size = Math.round(width * 0.24);
  return (
    <AbsoluteFill style={{ top: height * 0.47 - size * 0.6, alignItems: "center", opacity: out }}>
      <div style={{ fontFamily: ANTON, fontSize: size, color: p.accent, lineHeight: 1, transform: `scale(${interpolate(s, [0, 1], [0.3, 1])}) rotate(${interpolate(s, [0, 1], [-12, -3])}deg)`, ...outline(12), filter: `drop-shadow(0 0 30px ${p.accent}88)` }}>
        {n.prefix}{v}{n.suffix}
      </div>
    </AbsoluteFill>
  );
}

/** Sketchbook text: dark ink on paper, the hook's last line under a yellow highlighter, strong words circled
 * in red marker, the active word underlined as it is said, chapter numbers in a hand-drawn circle. */
const INKC = "#1d1b22";
const RED = "#e63946";
function SketchText({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = ms(frame, fps);
  const out: ReactNode[] = [];
  if (t < p.hook.end + 150 && p.hook.lines.length) {
    const size = Math.round(width * 0.115);
    const fade = interpolate(t, [p.hook.end - 120, p.hook.end + 150], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    out.push(
      <AbsoluteFill key="hook" style={{ top: height * 0.1, alignItems: "center", opacity: fade }}>
        {p.hook.lines.map((l, li) => {
          const last = li === p.hook.lines.length - 1;
          const hi = interpolate(t, [250 + li * 200, 650 + li * 200], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
          const s = spring({ frame: frame - li * 5, fps, config: { damping: 14, stiffness: 160 } });
          return (
            <div key={li} style={{ position: "relative", fontFamily: ANTON, fontSize: size, lineHeight: 1.08, color: INKC, transform: `rotate(${li % 2 ? 1.5 : -1.5}deg) translateY(${(1 - s) * 30}px)`, opacity: s }}>
              {last ? <div style={{ position: "absolute", left: -18, right: -18, top: "38%", height: "52%", backgroundColor: "#ffe14d", opacity: 0.85, transform: `scaleX(${hi}) skewX(-8deg)`, transformOrigin: "left", mixBlendMode: "multiply", borderRadius: 6 }} /> : null}
              <span style={{ position: "relative" }}>{l}</span>
            </div>
          );
        })}
      </AbsoluteFill>,
    );
  }
  for (const c of p.chapters) {
    if (t < c.start || t > Math.min(c.end, c.start + 2400)) continue;
    const k = interpolate(t - c.start, [0, 450], [0, 1], { extrapolateRight: "clamp" });
    const fade = interpolate(t - c.start, [2100, 2400], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    const size = Math.round(width * 0.075);
    out.push(
      <AbsoluteFill key={`c${c.n}`} style={{ top: height * 0.1, alignItems: "center", opacity: fade }}>
        <div style={{ display: "flex", alignItems: "center", gap: 26 }}>
          <svg width={size * 1.7} height={size * 1.7} viewBox="0 0 100 100" style={{ overflow: "visible" }}>
            <Ink d="M 50 6 C 90 4, 98 50, 86 76 C 70 102, 18 98, 8 62 C -2 30, 30 4, 58 10" k={k} color={RED} width={5} />
            <text x={50} y={66} textAnchor="middle" fontFamily={ANTON} fontSize={46} fill={INKC} opacity={k}>{c.n}</text>
          </svg>
          <div>
            {c.lines.map((l, i) => <div key={i} style={{ fontFamily: ANTON, fontSize: size, lineHeight: 1.05, color: INKC, clipPath: `inset(0 ${(1 - Math.min(1, k * 1.4 - i * 0.2)) * 100}% 0 0)` }}>{l}</div>)}
          </div>
        </div>
      </AbsoluteFill>,
    );
  }
  const groups = groupWords(p.words);
  const gi = groups.findIndex((g, i) => t >= g[0]!.start && (i + 1 >= groups.length ? t < g.at(-1)!.end + 400 : t < groups[i + 1]![0]!.start));
  if (gi >= 0) {
    const g = groups[gi]!;
    const size = Math.round(width * 0.078);
    out.push(
      <AbsoluteFill key="cap" style={{ top: height * 0.8 - size, alignItems: "center" }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", columnGap: size * 0.4, maxWidth: width * 0.88, padding: "10px 30px", backgroundColor: "#f4eddfee", borderRadius: 20 }}>
          {g.map((w, i) => {
            const said = t >= w.start;
            // One marker circle per caption at most (the longest strong word), or it turns into scribble.
            const circled = w.strong && w === g.filter((x) => x.strong).sort((a, b) => b.word.length - a.word.length)[0];
            const active = said && (i + 1 < g.length ? t < g[i + 1]!.start : true);
            const u = interpolate(t - w.start, [0, 180], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
            return (
              <span key={i} style={{ position: "relative", display: "inline-block", fontFamily: w.strong ? ANTON : MONT, fontSize: size * (w.strong ? 1.2 : 1), lineHeight: 1.15, textTransform: "uppercase", color: w.strong ? RED : INKC, opacity: said ? 1 : 0.28 }}>
                {w.word}
                <svg style={{ position: "absolute", left: "-12%", top: "-18%", width: "124%", height: "136%", overflow: "visible" }} viewBox="0 0 100 100" preserveAspectRatio="none">
                  {circled ? <Ink d="M 6 50 C 4 8, 96 4, 96 48 C 98 92, 8 98, 4 52 C 2 30, 30 10, 60 12" k={u} color={RED} width={3} /> : active ? <Ink d="M 4 92 Q 50 84 96 92" k={u} color={INKC} width={4} /> : null}
                </svg>
              </span>
            );
          })}
        </div>
      </AbsoluteFill>,
    );
  }
  return <>{out}</>;
}

/**
 * The studio look's words (joe, 21 Dec, on the kinetic sample: he liked how each phrase changes, but it was
 * too fast and phrases had no clear end). One phrase at a time, up to 4 words, cut at the script's commas
 * and full stops. Each word lands as it is said, then the phrase holds still (no wobble) until a quick
 * exit just before the next phrase. Strong words sit on an accent block.
 */
export function studioPhrases(words: EditWord[]): EditWord[][] {
  const out: EditWord[][] = [];
  let cur: EditWord[] = [];
  const flush = () => { if (cur.length) out.push(cur); cur = []; };
  for (const w of words) {
    cur.push(w);
    if (/[.!?,;:]$/.test(w.word)) flush();
  }
  flush();
  // Long clauses are cut into even parts of at most 4 words.
  return out.flatMap((ph) => {
    const parts = Math.ceil(ph.length / 4);
    return [...Array(parts)].map((_, k) => ph.slice(Math.round((k * ph.length) / parts), Math.round(((k + 1) * ph.length) / parts)));
  });
}

function StudioWords({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = ms(frame, fps);
  const phrases = studioPhrases(p.words);
  const i = phrases.findIndex((ph, k) => t >= ph[0]!.start && (k + 1 >= phrases.length ? t < ph.at(-1)!.end + 700 : t < phrases[k + 1]![0]!.start));
  if (i < 0) return null;
  const ph = phrases[i]!;
  const next = phrases[i + 1]?.[0]!.start ?? ph.at(-1)!.end + 700;
  const exit = interpolate(t, [next - 150, next], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  // Lines of at most ~12 letters, so a phrase is 1 to 3 lines.
  const lines: EditWord[][] = [];
  for (const w of ph) {
    const last = lines.at(-1);
    if (last && last.map((x) => x.word).join(" ").length + w.word.length + 1 <= 12) last.push(w);
    else lines.push([w]);
  }
  const size = Math.round(width * (lines.length > 2 ? 0.105 : 0.125));
  return (
    <AbsoluteFill style={{ top: height * 0.45, alignItems: "center", opacity: 1 - exit, transform: `translateY(${-exit * 50}px)` }}>
      {lines.map((line, li) => (
        <div key={li} style={{ display: "flex", gap: size * 0.24, justifyContent: "center", marginTop: li ? size * 0.02 : 0 }}>
          {line.map((w, wi) => {
            if (t < w.start) return <span key={wi} style={{ fontFamily: ANTON, fontSize: size, lineHeight: 1.05, visibility: "hidden" }}>{w.word.toUpperCase()}</span>;
            const s = spring({ frame: frame - f(w.start, fps), fps, config: { damping: 16, stiffness: 260, mass: 0.5 } });
            return (
              <span key={wi} style={{ position: "relative", display: "inline-block", fontFamily: ANTON, fontSize: size, lineHeight: 1.05, color: w.strong ? "#111" : p.text, padding: w.strong ? `0 ${size * 0.1}px` : 0, transform: `translateY(${(1 - s) * 34}px) scale(${interpolate(s, [0, 1], [1.3, 1])})`, opacity: Math.min(1, s * 3), ...(w.strong ? {} : outline(10)) }}>
                {w.strong ? <span style={{ position: "absolute", inset: `${size * 0.04}px 0`, backgroundColor: p.accent, borderRadius: 10, transform: `rotate(-2deg) scaleX(${s})`, boxShadow: "0 8px 0 #0b0820" }} /> : null}
                <span style={{ position: "relative" }}>{w.word.toUpperCase()}</span>
              </span>
            );
          })}
        </div>
      ))}
    </AbsoluteFill>
  );
}

export function Short(p: EditProps) {
  useFonts();
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = ms(frame, fps);
  const hookOn = t < p.hook.end;
  // No number cards while the hook title is up: they would sit on top of each other.
  const numbers = p.numbers.filter((n) => n.start >= p.hook.end || !p.hook.lines.length);
  if (p.style === "kinetic") return <KineticStage p={p} />;
  if (p.style === "story") return <><StoryStage p={p} /><Grain /></>;
  if (p.style === "sketch") {
    return (
      <AbsoluteFill style={{ backgroundColor: "#f4eddf", overflow: "hidden" }}>
        <CartoonStage p={p} sketch />
        <SketchText p={p} />
        <div style={{ position: "absolute", top: 18, left: 0, height: 8, width: `${(t / p.durationMs) * 100}%`, backgroundColor: INKC, borderRadius: 4, opacity: 0.7 }} />
      </AbsoluteFill>
    );
  }
  if (p.style === "studio") {
    const sp = { ...p, titleY: Math.round(p.height * 0.08) };
    return (
      <AbsoluteFill style={{ backgroundColor: "#000", overflow: "hidden" }}>
        <CartoonStage p={sp} />
        <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0) 22%, rgba(0,0,0,0) 40%, rgba(0,0,0,0.25) 52%, rgba(0,0,0,0) 66%)" }} />
        <SceneFlash p={sp} />
        <Grain />
        {t < p.hook.end + 200 ? <Hook p={sp} /> : null}
        {sp.chapters.map((c) => <Chapter key={c.n} c={{ ...c, end: Math.min(c.end, c.start + 2200) }} p={sp} />)}
        <StudioWords p={sp} />
        <ProgressBar p={sp} />
      </AbsoluteFill>
    );
  }
  // In the cartoon the props sit in the upper third, so the titles go above them.
  if (p.style === "cartoon") p = { ...p, titleY: Math.round(p.height * 0.13) };
  return (
    <AbsoluteFill style={{ backgroundColor: "#000", overflow: "hidden" }}>
      {p.style === "cartoon" ? <CartoonStage p={p} /> : <Footage p={p} />}
      <Shade />
      <SceneFlash p={p} />
      <Grain />
      {hookOn || t < p.hook.end + 200 ? <Hook p={p} /> : null}
      {/* In the cartoon the stage is busy, so a chapter title shows for its first 2.2 seconds only. */}
      {p.chapters.map((c) => <Chapter key={c.n} c={p.style === "cartoon" ? { ...c, end: Math.min(c.end, c.start + 2200) } : c} p={p} />)}
      {numbers.map((n, i) => <NumberPop key={i} n={n} p={p} />)}
      <Captions p={p.style === "cartoon" ? { ...p, captionY: Math.round(p.height * 0.8) } : p} />
      <ProgressBar p={p} />
    </AbsoluteFill>
  );
}
