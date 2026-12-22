import { AbsoluteFill, Img, interpolate, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { EditPalette, EditProps, EditShot, EditWord } from "../props";

/**
 * The story look (joe, 21 Dec 2026): every shot is a picture drawn by the owner's own picture model from
 * the director's brief, so what is on screen is what is said. Each picture moves like a camera shot
 * (push-in on close-ups, pans on wide shots, tilt on low angles), cuts land with a whip, a punch or a
 * flash, and the big kinetic words from the second sample ride on top: one phrase at a time, each word
 * landing as it is said, the strong word on a colour block, a clear exit before the next phrase.
 *
 * 22 Dec ("the videos need to be animated and not pictures only, headings should be more fitting to
 * background, also text colors"): a clip is never held on a frozen frame, longer shots jump closer to the
 * face at a good word, and every text takes its colours and its place from the picture under it.
 */

const ANTON = "RowjowAnton";
const MONT = "RowjowMontserrat";
const DARK = "#0d0d0d";
/** The palette of the shot on screen at this moment. */
function paletteAt(p: EditProps, t: number): EditPalette {
  return p.story?.findLast((s) => s.start <= t)?.palette ?? p.story?.[0]?.palette ?? { accent: p.accent, ink: DARK, text: "#ffffff", outline: DARK };
}
/** The words' top edge while this stretch is up: low enough for every shot in it, so they never jump. */
function wordsTop(p: EditProps, from: number, to: number): number {
  return Math.max(TEXT_TOP, ...(p.places ?? []).filter((x) => x.start < to - 60 && x.end > from + 60).map((x) => x.wordsTop));
}
const f = (ms: number, fps: number) => Math.round((ms / 1000) * fps);

function Shot({ shot, k, p }: { shot: EditShot; k: number; p: EditProps }) {
  const { image, camera, start, end, clip, clipMs } = shot;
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
  // The jump cut inside a longer shot: closer to the face, at once.
  const near = shot.punchAt !== undefined && t >= shot.punchAt ? 1.2 : 1;
  const origin = `${(shot.focus?.x ?? 0.5) * 100}% ${(shot.focus?.y ?? 0.38) * 100}%`;
  // Entry: alternating whip blur, punch-in and flash.
  const since = t - start;
  const kind = k % 3;
  const tr = k > 0 && since < 200 ? 1 - since / 200 : 0;
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      {clip && clipMs ? (
        // An animated shot (image-to-video on the owner's PC); the camera move is gentler because the shot already moves.
        // At least 7% closer, since the video model leaves stray marks along the edges.
        <AbsoluteFill style={{ transformOrigin: origin, transform: `scale(${near}) translate(${x * 0.4}px, ${y * 0.4}px) scale(${1.07 + (scale - 1) * 0.5 + punch + (kind === 1 ? tr * 0.3 : 0)})`, filter: kind === 0 && tr ? `blur(${tr * 14}px)` : undefined }}>
          <ClipPlayer clip={clip} clipMs={clipMs} start={start} end={end} />
        </AbsoluteFill>
      ) : <Img src={staticFile(image)} style={{ width: "100%", height: "100%", objectFit: "cover", transformOrigin: origin, transform: `scale(${near}) translate(${x}px, ${y}px) scale(${scale + punch + (kind === 1 ? tr * 0.3 : 0)}) rotate(${rot}deg)`, filter: kind === 0 && tr ? `blur(${tr * 14}px)` : undefined }} />}
      {kind === 2 && tr ? <AbsoluteFill style={{ backgroundColor: "#fff", opacity: tr * 0.8 }} /> : null}
    </AbsoluteFill>
  );
}

/** Plays the clip over the whole shot, never past its last frame: the clip is made long enough for nearly full speed, and only plays slower if it is not. */
function ClipPlayer({ clip, clipMs, start, end }: { clip: string; clipMs: number; start: number; end: number }) {
  const { fps } = useVideoConfig();
  const rate = Math.min(1, Math.max(80, clipMs - 80) / Math.max(1, end - start));
  return (
    <Sequence from={f(start, fps)} layout="none"><OffthreadVideo src={staticFile(clip)} playbackRate={rate} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} /></Sequence>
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
const TEXT_TOP = 0.62;

/**
 * 21 Dec: 4-line phrases ran off the bottom ("MORNING" cut at the edge). At most 3 lines (wider lines if
 * needed), and the font shrinks so the block always ends above 92% of the height.
 */
function fitLines<T>(items: T[], text: (x: T) => string, width: number, height: number, top = TEXT_TOP): { lines: T[][]; size: number } {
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
  return { lines, size: Math.min(width * 0.2, (width * 0.9) / Math.max(4, Math.max(...lines.map(len)) * 0.5), (height * (0.92 - top)) / (lines.length * 1.1)) };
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
  const c = paletteAt(p, t);
  const top = wordsTop(p, ph[0]!.start, next);
  const { lines, size } = fitLines(ph, (w) => w.word, width, height, top);
  return (
    <AbsoluteFill style={{ top: height * top, alignItems: "center", opacity: 1 - exit, transform: `translateY(${-exit * 60}px) scale(${1 - exit * 0.05})` }}>
      {lines.map((line, li) => (
        <div key={li} style={{ display: "flex", gap: size * 0.2, justifyContent: "center", lineHeight: 0.98 }}>
          {line.map((w, wi) => {
            const shown = t >= w.start;
            const s = shown ? spring({ frame: frame - f(w.start, fps), fps, config: { damping: 15, stiffness: 280, mass: 0.5 } }) : 0;
            const dirx = (li + wi) % 2 ? 1 : -1;
            return (
              <span key={wi} style={{ position: "relative", display: "inline-block", fontFamily: ANTON, fontSize: size, color: w.strong ? c.ink : c.text, padding: w.strong ? `0 ${size * 0.1}px` : 0, opacity: shown ? 1 : 0, transform: `translateX(${(1 - s) * dirx * 45}px) scale(${interpolate(s, [0, 1], [1.4, 1])})`, WebkitTextStroke: w.strong ? undefined : `${size * 0.07}px ${c.outline}`, paintOrder: "stroke fill", textShadow: w.strong ? undefined : `0 ${size * 0.06}px 0 ${c.outline}` }}>
                {w.strong ? <span style={{ position: "absolute", inset: `${size * 0.02}px 0`, backgroundColor: c.accent, transform: `scaleX(${Math.min(1, 0.6 + s * 0.5)}) rotate(-2deg)`, transformOrigin: dirx > 0 ? "right" : "left", boxShadow: `0 ${size * 0.06}px 0 ${c.outline}` }} /> : null}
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
  const c = paletteAt(p, t);
  const top = wordsTop(p, 0, p.hook.end);
  const { lines, size } = fitLines(words, (x) => x.w, width, height, top);
  return (
    <AbsoluteFill style={{ alignItems: "center", opacity: out, top: height * top }}>
      {lines.map((line, li) => {
        const last = li === lines.length - 1;
        return (
          <div key={li} style={{ position: "relative", display: "flex", gap: size * 0.2, justifyContent: "center", fontFamily: ANTON, fontSize: size, lineHeight: 0.98, color: last ? c.ink : c.text, padding: last ? `0 ${size * 0.12}px` : 0, WebkitTextStroke: last ? undefined : `${size * 0.07}px ${c.outline}`, paintOrder: "stroke fill", textShadow: last ? undefined : `0 ${size * 0.07}px 0 ${c.outline}` }}>
            {last ? <div style={{ position: "absolute", inset: 0, backgroundColor: c.accent, transform: `rotate(-2deg) scaleX(${spring({ frame: frame - line[0]!.i * 4, fps, config: { damping: 15, stiffness: 280, mass: 0.5 } })})`, boxShadow: `0 ${size * 0.07}px 0 ${c.outline}` }} /> : null}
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
 * A scene's heading, about 1.5 s. 21 Dec: a yellow band across the middle, which crossed the face. 22 Dec: it
 * sits in the calmest free part of the picture, in the picture's colours, in one of three styles: a colour
 * band, floating outlined words, or neon on a dark picture.
 */
function SceneTitle({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = (frame / fps) * 1000;
  const o = p.titles?.find((x) => t >= x.start && t < x.end);
  const lines = o ? p.chapters.find((x) => Math.abs(x.start - o.start) < 50)?.lines : undefined;
  if (!o || !lines?.length) return null;
  const c = paletteAt(p, t);
  const d = t - o.start;
  const show = spring({ frame: frame - f(o.start, fps), fps, config: { damping: 16, stiffness: 240, mass: 0.6 } });
  const out = interpolate(t, [o.end - 180, o.end], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const box = height * o.height;
  const size = Math.min(width * 0.115, (box * 0.86) / (lines.length * 1.06), (width * 0.84) / (Math.max(...lines.map((l) => l.length)) * 0.47));
  const line = { fontFamily: ANTON, fontSize: size, lineHeight: 1.06, whiteSpace: "nowrap" as const };
  const area = { position: "absolute" as const, left: 0, right: 0, top: height * o.top, height: box, display: "flex", flexDirection: "column" as const, justifyContent: "center", alignItems: "center" };
  if (o.style === "band") {
    return (
      <div style={{ ...area, transform: `translateX(${out * width * 1.1}px)` }}>
        {lines.map((l, i) => (
          <div key={i} style={{ ...line, color: c.ink, backgroundColor: c.accent, padding: `0 ${size * 0.28}px`, transform: `translateX(${(1 - show) * (i % 2 ? 1 : -1) * width}px) rotate(-1.5deg)`, boxShadow: `0 ${size * 0.08}px 0 ${c.outline}` }}>{l}</div>
        ))}
      </div>
    );
  }
  if (o.style === "neon") {
    // The tube flickers on, then hums; the dark outline keeps it readable where the picture is lighter.
    const on = d < 90 ? 0.9 : d < 150 ? 0.2 : d < 230 ? 1 : d < 270 ? 0.45 : 1;
    const hum = 0.9 + 0.1 * Math.sin(d / 45);
    return (
      <div style={{ ...area, opacity: on * (1 - out) }}>
        {lines.map((l, i) => (
          <div key={i} style={{ ...line, letterSpacing: size * 0.03, color: c.text, WebkitTextStroke: `${size * 0.05}px ${c.outline}`, paintOrder: "stroke fill", filter: `drop-shadow(0 0 ${size * 0.05}px ${c.accent}) drop-shadow(0 0 ${size * 0.16 * hum}px ${c.accent}) drop-shadow(0 0 ${size * 0.4 * hum}px ${c.accent})` }}>{l}</div>
        ))}
      </div>
    );
  }
  return (
    <div style={{ ...area, opacity: 1 - out, transform: `translateY(${(1 - show) * -90 + Math.sin(d / 260) * 6 - out * 40}px) scale(${interpolate(show, [0, 1], [0.8, 1])})` }}>
      {lines.map((l, i) => (
        <div key={i} style={{ ...line, color: i === lines.length - 1 ? c.accent : c.text, WebkitTextStroke: `${size * 0.11}px ${c.outline}`, paintOrder: "stroke fill", textShadow: `0 ${size * 0.08}px 0 ${c.outline}, 0 0 ${size * 0.4}px ${c.outline}` }}>{l}</div>
      ))}
    </div>
  );
}

export function StoryStage({ p }: { p: EditProps }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = (frame / fps) * 1000;
  const shots = p.story ?? [];
  const k = Math.max(0, shots.findLastIndex((s) => s.start <= t));
  const s = shots[k];
  const bar = paletteAt(p, t).accent;
  const sceneStart = p.sceneStarts.findLast((st) => st <= t) ?? 0;
  const leak = interpolate(t - sceneStart, [0, 600], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      {s ? <Shot key={k} shot={s} k={k} p={p} /> : null}
      {/* light leak on each new scene, vignette and a dark band under the words */}
      {leak < 1 ? <AbsoluteFill style={{ mixBlendMode: "screen", opacity: Math.sin(leak * Math.PI) * 0.8, background: `radial-gradient(circle at ${20 + leak * 60}% 30%, rgba(255,150,60,0.9) 0%, rgba(255,60,140,0.45) 25%, rgba(0,0,0,0) 55%)` }} /> : null}
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 42%, rgba(0,0,0,0) 50%, rgba(0,0,0,0.55) 100%)" }} />
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0) 50%, rgba(0,0,0,0.5) 72%, rgba(0,0,0,0.3) 100%)" }} />
      <Hook p={p} />
      <BigWords p={p} />
      <SceneTitle p={p} />
      <div style={{ position: "absolute", top: 0, left: 0, height: 12, width: `${(t / p.durationMs) * 100}%`, backgroundColor: bar, boxShadow: `0 0 18px ${bar}` }} />
      <span style={{ display: "none", fontFamily: MONT }} />
    </AbsoluteFill>
  );
}
