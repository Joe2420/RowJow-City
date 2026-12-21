import { AbsoluteFill, Freeze, Img, interpolate, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { EditProps, EditWord } from "../props";

/**
 * The story look (joe, 21 Dec 2026): every shot is a picture drawn by the owner's own picture model from
 * the director's brief, so what is on screen is what is said. Each picture moves like a camera shot
 * (push-in on close-ups, pans on wide shots, tilt on low angles), cuts land with a whip, a punch or a
 * flash, and the big kinetic words from the second sample ride on top: one phrase at a time, each word
 * landing as it is said, the strong word on a colour block, a clear exit before the next phrase.
 */

const ANTON = "RowjowAnton";
const MONT = "RowjowMontserrat";
const f = (ms: number, fps: number) => Math.round((ms / 1000) * fps);

function Shot({ image, camera, start, end, k, p, clip, clipMs }: { image: string; camera: string; start: number; end: number; k: number; p: EditProps; clip?: string; clipMs?: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = (frame / fps) * 1000;
  const u = Math.min(1, Math.max(0, (t - start) / Math.max(1, end - start)));
  const e = u * u * (3 - 2 * u) * 0.6 + u * 0.4;
  // Camera moves per kind of shot; every second shot goes the other way.
  const dir = k % 2 ? -1 : 1;
  let scale = 1.08, x = 0, y = 0, rot = 0;
  if (camera === "extreme close-up") { scale = 1.08 + e * 0.24; y = -e * 30; }
  else if (camera === "high angle") { scale = 1.14 + e * 0.06; y = -50 + e * 100; }
  else if (camera === "dutch angle") { scale = 1.16 + e * 0.06; rot = dir * (2.5 + e * 2); }
  else if (camera === "close-up") { scale = 1.06 + e * 0.16; y = -e * 20; }
  else if (camera === "wide") { scale = 1.16; x = dir * (e * 90 - 45); }
  else if (camera === "low angle") { scale = 1.14 + e * 0.06; y = 50 - e * 100; }
  else if (camera === "top-down") { scale = 1.12 + e * 0.08; rot = dir * (e * 3 - 1.5); }
  else if (camera === "over the shoulder") { scale = 1.12 + e * 0.08; x = dir * (40 - e * 80); }
  else { scale = 1.18 - e * 0.1; }
  // Punch-ins on strong words.
  const hit = p.words.find((w) => w.strong && t >= w.start && t < w.start + 240);
  const punch = hit ? 0.045 * (1 - (t - hit.start) / 240) : 0;
  // Entry: alternating whip blur, punch-in and flash.
  const since = t - start;
  const kind = k % 3;
  const tr = k > 0 && since < 200 ? 1 - since / 200 : 0;
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      {clip && clipMs ? (
        // An animated shot (image-to-video on the owner's PC): it plays slowed to fill the shot, then holds
        // its last frame; the camera move is gentler because the shot already moves.
        <AbsoluteFill style={{ transform: `translate(${x * 0.4}px, ${y * 0.4}px) scale(${1 + (scale - 1) * 0.5 + punch + (kind === 1 ? tr * 0.3 : 0)})`, filter: kind === 0 && tr ? `blur(${tr * 14}px)` : undefined }}>
          <ClipPlayer clip={clip} clipMs={clipMs} start={start} end={end} />
        </AbsoluteFill>
      ) : <Img src={staticFile(image)} style={{ width: "100%", height: "100%", objectFit: "cover", transform: `translate(${x}px, ${y}px) scale(${scale + punch + (kind === 1 ? tr * 0.3 : 0)}) rotate(${rot}deg)`, filter: kind === 0 && tr ? `blur(${tr * 14}px)` : undefined }} />}
      {kind === 2 && tr ? <AbsoluteFill style={{ backgroundColor: "#fff", opacity: tr * 0.8 }} /> : null}
    </AbsoluteFill>
  );
}

function ClipPlayer({ clip, clipMs, start, end }: { clip: string; clipMs: number; start: number; end: number }) {
  const { fps } = useVideoConfig();
  const rate = Math.min(1, Math.max(0.55, clipMs / Math.max(1, end - start)));
  const plays = f(clipMs / rate, fps) - 1;
  const style = { width: "100%", height: "100%", objectFit: "cover" as const };
  return (
    <>
      <Sequence from={f(start, fps)} durationInFrames={Math.max(1, plays)} layout="none"><OffthreadVideo src={staticFile(clip)} playbackRate={rate} muted style={style} /></Sequence>
      <Sequence from={f(start, fps) + plays} layout="none"><Freeze frame={Math.max(0, f(clipMs, fps) - 2)}><OffthreadVideo src={staticFile(clip)} muted style={style} /></Freeze></Sequence>
    </>
  );
}

/** Phrases: cut at commas and full stops, at most 4 words. */
function phrases(words: EditWord[]): EditWord[][] {
  const out: EditWord[][] = [];
  let cur: EditWord[] = [];
  for (const w of words) { cur.push(w); if (/[.!?,;:]$/.test(w.word)) { out.push(cur); cur = []; } }
  if (cur.length) out.push(cur);
  return out.flatMap((ph) => { const n = Math.ceil(ph.length / 4); return [...Array(n)].map((_, k) => ph.slice(Math.round((k * ph.length) / n), Math.round(((k + 1) * ph.length) / n))); });
}

/** All big text stays below this line, so the face in the upper part of the picture is never covered. */
const TEXT_TOP = 0.6;

/**
 * 21 Dec: 4-line phrases ran off the bottom ("MORNING" cut at the edge). At most 3 lines (wider lines if
 * needed), and the font shrinks so the block always ends above 92% of the height.
 */
function fitLines<T>(items: T[], text: (x: T) => string, width: number, height: number): { lines: T[][]; size: number } {
  const len = (l: T[]) => l.map(text).join(" ").length;
  const wrap = (cap: number) => {
    const ls: T[][] = [];
    for (const w of items) {
      const last = ls.at(-1);
      if (last && len(last) + text(w).length + 1 <= cap) last.push(w);
      else ls.push([w]);
    }
    return ls;
  };
  let cap = 10;
  let lines = wrap(cap);
  while (lines.length > 3 && cap < 40) lines = wrap(++cap);
  return { lines, size: Math.min(width * 0.2, (width * 0.9) / Math.max(4, Math.max(...lines.map(len)) * 0.5), (height * (0.92 - TEXT_TOP)) / (lines.length * 1.1)) };
}

function BigWords({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = (frame / fps) * 1000;
  if (t < p.hook.end) return null;
  const all = phrases(p.words.filter((w) => w.start >= p.hook.end - 150));
  const i = all.findIndex((ph, k) => t >= ph[0]!.start && (k + 1 >= all.length ? t < ph.at(-1)!.end + 700 : t < all[k + 1]![0]!.start));
  if (i < 0) return null;
  const ph = all[i]!;
  const next = all[i + 1]?.[0]!.start ?? ph.at(-1)!.end + 700;
  const exit = interpolate(t, [next - 140, next], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const { lines, size } = fitLines(ph, (w) => w.word, width, height);
  return (
    <AbsoluteFill style={{ top: height * TEXT_TOP, alignItems: "center", opacity: 1 - exit, transform: `translateY(${-exit * 60}px) scale(${1 - exit * 0.05})` }}>
      {lines.map((line, li) => (
        <div key={li} style={{ display: "flex", gap: size * 0.2, justifyContent: "center", lineHeight: 0.98 }}>
          {line.map((w, wi) => {
            const shown = t >= w.start;
            const s = shown ? spring({ frame: frame - f(w.start, fps), fps, config: { damping: 15, stiffness: 280, mass: 0.5 } }) : 0;
            const dirx = (li + wi) % 2 ? 1 : -1;
            return (
              <span key={wi} style={{ position: "relative", display: "inline-block", fontFamily: ANTON, fontSize: size, color: w.strong ? "#0d0d0d" : "#ffffff", padding: w.strong ? `0 ${size * 0.1}px` : 0, opacity: shown ? 1 : 0, transform: `translateX(${(1 - s) * dirx * 120}px) scale(${interpolate(s, [0, 1], [1.4, 1])})`, WebkitTextStroke: w.strong ? undefined : `${size * 0.07}px #0d0d0d`, paintOrder: "stroke fill", textShadow: w.strong ? undefined : `0 ${size * 0.06}px 0 #0d0d0d` }}>
                {w.strong ? <span style={{ position: "absolute", inset: `${size * 0.02}px 0`, backgroundColor: p.accent, transform: `scaleX(${s}) rotate(-2deg)`, transformOrigin: dirx > 0 ? "right" : "left", boxShadow: `0 ${size * 0.06}px 0 #0d0d0d` }} /> : null}
                <span style={{ position: "relative" }}>{w.word.replace(/[.,;:]+$/, "").toUpperCase()}</span>
              </span>
            );
          })}
        </div>
      ))}
    </AbsoluteFill>
  );
}

/**
 * The hook: big words slammed in one by one over the first shot, the last line on a colour block. 21 Dec
 * night: it was a stack over the whole frame and hid the character's face; now it sits where the later words sit.
 */
function Hook({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = (frame / fps) * 1000;
  if (t > p.hook.end + 150 || !p.hook.lines.length) return null;
  const out = interpolate(t, [p.hook.end - 120, p.hook.end + 150], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const words = p.hook.lines.flatMap((l) => l.split(" ")).map((w, i) => ({ w, i }));
  const { lines, size } = fitLines(words, (x) => x.w, width, height);
  return (
    <AbsoluteFill style={{ alignItems: "center", opacity: out, top: height * TEXT_TOP }}>
      {lines.map((line, li) => {
        const last = li === lines.length - 1;
        return (
          <div key={li} style={{ position: "relative", display: "flex", gap: size * 0.2, justifyContent: "center", fontFamily: ANTON, fontSize: size, lineHeight: 0.98, color: last ? "#0d0d0d" : "#fff", padding: last ? `0 ${size * 0.12}px` : 0, WebkitTextStroke: last ? undefined : `${size * 0.07}px #0d0d0d`, paintOrder: "stroke fill", textShadow: last ? undefined : `0 ${size * 0.07}px 0 #0d0d0d` }}>
            {last ? <div style={{ position: "absolute", inset: 0, backgroundColor: p.accent, transform: `rotate(-2deg) scaleX(${spring({ frame: frame - line[0]!.i * 4, fps, config: { damping: 15, stiffness: 280, mass: 0.5 } })})`, boxShadow: `0 ${size * 0.07}px 0 #0d0d0d` }} /> : null}
            {line.map(({ w, i }) => {
              const s = spring({ frame: frame - i * 4, fps, config: { damping: 12, stiffness: 240, mass: 0.6 } });
              return <span key={i} style={{ position: "relative", display: "inline-block", transform: `scale(${interpolate(s, [0, 1], [2.2, 1])}) rotate(${(1 - s) * (i % 2 ? 10 : -10)}deg)`, opacity: s > 0.02 ? 1 : 0 }}>{w}</span>;
            })}
          </div>
        );
      })}
    </AbsoluteFill>
  );
}

/**
 * Chapter card: a tilted colour band sweeps across the middle with the number and title, then wipes away
 * (about 0.8 s). 21 Dec evening: a band, no longer a full-screen block, so the drawn shot stays in view.
 */
function ChapterCard({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = (frame / fps) * 1000;
  const c = p.chapters.find((x) => t >= x.start && t < x.start + 900);
  if (!c) return null;
  const d = t - c.start;
  const inK = interpolate(d, [0, 160], [0, 1], { extrapolateRight: "clamp" });
  const outK = interpolate(d, [720, 900], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const size = width * 0.1;
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", clipPath: `polygon(${outK * 120 - 10}% 0, ${inK * 130}% 0, ${inK * 130 - 20}% 100%, ${outK * 120 - 30}% 100%)` }}>
      <div style={{ position: "absolute", left: -width * 0.1, right: -width * 0.1, top: height * 0.3, height: height * 0.26, backgroundColor: p.accent, transform: "rotate(-4deg)", boxShadow: "0 18px 0 #0d0d0d" }} />
      <div style={{ position: "relative", textAlign: "center", top: -height * 0.07, transform: "rotate(-4deg)" }}>
        <div style={{ fontFamily: ANTON, fontSize: size * 1.6, lineHeight: 1, color: "transparent", WebkitTextStroke: `7px #0d0d0d` }}>{String(c.n).padStart(2, "0")}</div>
        {c.lines.map((l, i) => <div key={i} style={{ fontFamily: ANTON, fontSize: size, lineHeight: 1, color: "#0d0d0d" }}>{l}</div>)}
      </div>
    </AbsoluteFill>
  );
}

export function StoryStage({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = (frame / fps) * 1000;
  const shots = p.story ?? [];
  const k = Math.max(0, shots.findLastIndex((s) => s.start <= t));
  const s = shots[k];
  const sceneStart = p.sceneStarts.findLast((st) => st <= t) ?? 0;
  const leak = interpolate(t - sceneStart, [0, 600], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      {s ? <Shot key={k} image={s.image} camera={s.camera} start={s.start} end={s.end} k={k} p={p} {...(s.clip && s.clipMs ? { clip: s.clip, clipMs: s.clipMs } : {})} /> : null}
      {/* light leak on each new scene, vignette and a dark band under the words */}
      {leak < 1 ? <AbsoluteFill style={{ mixBlendMode: "screen", opacity: Math.sin(leak * Math.PI) * 0.8, background: `radial-gradient(circle at ${20 + leak * 60}% 30%, rgba(255,150,60,0.9) 0%, rgba(255,60,140,0.45) 25%, rgba(0,0,0,0) 55%)` }} /> : null}
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 42%, rgba(0,0,0,0) 50%, rgba(0,0,0,0.55) 100%)" }} />
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0) 50%, rgba(0,0,0,0.5) 72%, rgba(0,0,0,0.3) 100%)" }} />
      <Hook p={p} />
      <BigWords p={p} />
      <ChapterCard p={p} />
      <div style={{ position: "absolute", top: 0, left: 0, height: 12, width: `${(t / p.durationMs) * 100}%`, backgroundColor: p.accent, boxShadow: `0 0 18px ${p.accent}` }} />
      <span style={{ display: "none", fontFamily: MONT }} />
    </AbsoluteFill>
  );
}
