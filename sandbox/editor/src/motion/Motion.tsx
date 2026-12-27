import { useEffect, useState } from "react";
import { AbsoluteFill, continueRender, delayRender, Easing, Img, interpolate, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame } from "remotion";

/**
 * The motion-design cut (joe, 22 Dec 2026: "real good edits", a character that stays put, clean backgrounds).
 * Layers, back to front: the set with its slow 2.5D camera move, dust and light, 3D props behind the
 * character, the cut-out character, 3D props in front, a dark floor for the captions, the captions.
 * One caption font, at most three words at a time, always in the same place under the face.
 * All times are in frames.
 */
export interface MotionProp { id: string; n: number; start: number; end: number; x: number; y: number; w: number; h: number; layer: "back" | "front"; bumps?: number[] }
export interface MotionShot {
  start: number; end: number; scene: number; plate: string; plateFrom: number;
  char: { dir: string; n: number; fps: number }; x: number; y: number; w: number; h: number;
  face: [number, number]; punches: Array<{ at: number; zoom: number; big?: boolean }>; props: MotionProp[];
  ring?: { x: number; y: number; r: number; at: number }; dim?: number; tense?: number;
  /** Real movement (actions.py): a clip of the character inside the set, shown full frame instead of the cut-out over the backdrop. */
  film?: { dir: string; n: number; fps: number };
}
export interface MotionCaption { start: number; end: number; words: Array<{ text: string; at: number; key: number }> }
export interface MotionProps { fps: number; width: number; height: number; frames: number; captionY: number; palettes: Array<{ accent: string; accent2: string; dark: string; pop?: string }>; shots: MotionShot[]; captions: MotionCaption[] }
export const MOTION_SAMPLE: MotionProps = { fps: 30, width: 1080, height: 1920, frames: 30, captionY: 1480, palettes: [{ accent: "#38e1ff", accent2: "#ff4d8d", dark: "#0d0820" }], shots: [], captions: [] };

const FONT = "RowjowCaption";
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const pic = (dir: string, i: number) => staticFile(`${dir}/${String(i).padStart(4, "0")}.webp`);
const rnd = (i: number) => { const s = Math.sin(i * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

function useFont() {
  const [handle] = useState(() => delayRender("font"));
  useEffect(() => {
    new FontFace(FONT, `url(${staticFile("fonts/Montserrat-Black.ttf")})`).load()
      .then((x) => { (document.fonts as unknown as { add(face: FontFace): void }).add(x); continueRender(handle); });
  }, [handle]);
}

/** Dust in the light: small soft dots that drift up. */
function Dust({ color, seed, count, big }: { color: string; seed: number; count: number; big: number }) {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ mixBlendMode: "screen" }}>
      {[...Array(count)].map((_, i) => {
        const k = seed * 100 + i, s = big * (0.4 + rnd(k)), sp = 0.4 + rnd(k + 0.3) * 1.1;
        const y = 1920 - ((rnd(k + 0.5) * 2100 + frame * sp) % 2100), x = rnd(k + 0.7) * 1080 + Math.sin(frame / 40 + i) * 22;
        const o = (0.25 + 0.5 * rnd(k + 0.9)) * (0.65 + 0.35 * Math.sin(frame / 14 + i * 2));
        return <div key={i} style={{ position: "absolute", left: x, top: y, width: s, height: s, borderRadius: "50%", opacity: o, background: `radial-gradient(circle, #fff 0%, ${color} 28%, transparent 70%)` }} />;
      })}
    </AbsoluteFill>
  );
}

function Prop({ p }: { p: MotionProp }) {
  const frame = useCurrentFrame();
  if (frame < p.start || frame >= p.end) return null;
  const i = Math.min(p.n - 1, frame - p.start);
  const last = [...(p.bumps ?? [])].reverse().find((b) => frame >= b);
  const bump = last === undefined ? 1 : interpolate(frame - last, [0, 3, 8, 13], [1, 1.16, 0.98, 1], clamp);
  const leave = interpolate(frame, [p.end - 5, p.end], [1, 0], clamp);
  return <Img src={pic(`props/${p.id}`, i)} style={{ position: "absolute", left: p.x - p.w / 2, top: p.y - p.h / 2, width: p.w, height: p.h, opacity: leave, transform: `scale(${(0.85 + 0.15 * leave) * bump})` }} />;
}

function Shot({ s, pal, first }: { s: MotionShot; pal: MotionProps["palettes"][number]; first: boolean }) {
  const frame = useCurrentFrame();
  const t = frame - s.start;
  // The camera: a slow push over the shot, a quick settle after the cut, and hard punch-ins on the strong words.
  const slow = interpolate(frame, [s.start, s.end], [1, 1.045], clamp);
  const settle = first ? 1 : interpolate(t, [0, 9], [1.09, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  // Each idea word jumps in within three frames, a little too far, settles, and then lets go so the next one can land again.
  const n = s.punches.findLastIndex((p) => frame >= p.at), punch = s.punches[n];
  const rest = (z: number) => 1 + (z - 1) * 0.35, from = n > 0 ? rest(s.punches[n - 1]!.zoom) : 1;
  const kick = punch ? interpolate(frame - punch.at, [0, 3, 8, 20, 34], [from, punch.zoom + (punch.big ? 0.06 : 0.03), punch.zoom, punch.zoom, rest(punch.zoom)], clamp) : 1;
  const hit = punch?.big ? frame - punch.at : -1, shake = hit >= 0 && hit < 9 ? (1 - hit / 9) * 9 : 0;
  const zoom = slow * settle * kick;
  const layer = (depth: number) => ({ transformOrigin: `${s.face[0]}px ${s.face[1]}px`, transform: `translate(${Math.sin(hit * 2.7) * shake * depth}px, ${Math.cos(hit * 3.4) * shake * depth}px) scale(${1 + (zoom - 1) * depth})` });
  // The gesture clip plays forwards, then backwards, so the arms come back without a jump.
  const k = Math.floor((t / 30) * s.char.fps), span = Math.max(1, s.char.n - 1), saw = k % (2 * span);
  const i = s.char.n === 1 ? 0 : saw <= span ? saw : 2 * span - saw;
  const breath = Math.sin((frame / 30) * 2.1), enter = first ? 1 : spring({ frame: t, fps: 30, config: { damping: 15, stiffness: 170 } });
  const dim = s.dim !== undefined ? interpolate(frame, [s.dim, s.dim + 3], [0, 1], clamp) : 0;
  if (s.film) {
    // The clip spans the whole shot; the strong words still punch in, but softer, because the picture already moves.
    const f = Math.min(s.film.n - 1, Math.floor((t * s.film.n) / Math.max(1, s.end - s.start)));
    const soft = 1 + (zoom - 1) * 0.6;
    return (
      <AbsoluteFill>
        <AbsoluteFill style={{ transformOrigin: "50% 45%", transform: `translate(${Math.sin(hit * 2.7) * shake * 0.6}px, ${Math.cos(hit * 3.4) * shake * 0.6}px) scale(${soft})` }}>
          <Img src={pic(s.film.dir, f)} style={{ width: 1080, height: 1920, objectFit: "cover" }} />
        </AbsoluteFill>
        <AbsoluteFill style={{ backgroundColor: "#050716", opacity: dim * 0.55 }} />
        {hit >= 0 ? <Burst t={hit} x={540} y={760} color={pal.pop ?? pal.accent} /> : null}
        <AbsoluteFill style={{ ...layer(0.7), filter: "brightness(0.62)" }}>{s.props.filter((p) => p.layer === "back").map((p) => <Prop key={p.id} p={p} />)}</AbsoluteFill>
        <AbsoluteFill style={layer(0.4)}>{s.props.filter((p) => p.layer === "front").map((p) => <Prop key={p.id} p={p} />)}</AbsoluteFill>
        <Dust color={pal.accent2} seed={s.scene + 9} count={5} big={26} />
        <AbsoluteFill style={{ background: `linear-gradient(180deg, transparent 66%, ${pal.dark}b8 77%, ${pal.dark}f5 92%)` }} />
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill>
      <AbsoluteFill style={layer(0.5)}>
        <Sequence from={s.start - s.plateFrom} layout="none"><OffthreadVideo src={staticFile(s.plate)} muted style={{ width: 1080, height: 1920 }} /></Sequence>
      </AbsoluteFill>
      <AbsoluteFill style={{ background: `radial-gradient(ellipse 62% 40% at 50% 46%, ${pal.accent2}3a, transparent 70%), linear-gradient(180deg, ${pal.dark}88 0%, transparent 32%)` }} />
      <AbsoluteFill style={{ backgroundColor: "#050716", opacity: dim * 0.55 }} />
      {s.tense ? <AbsoluteFill style={{ backgroundColor: "#030615", opacity: s.tense * interpolate(t, [0, 5], [0.3, 1], clamp) }} /> : null}
      {hit >= 0 ? <Burst t={hit} x={s.face[0]} y={s.face[1]} color={pal.pop ?? pal.accent} /> : null}
      <Dust color={pal.accent} seed={s.scene + 1} count={24} big={11} />
      <AbsoluteFill style={{ ...layer(0.7), filter: "brightness(0.62)" }}>{s.props.filter((p) => p.layer === "back").map((p) => <Prop key={p.id} p={p} />)}</AbsoluteFill>
      <AbsoluteFill style={layer(1)}>
        <div style={{ position: "absolute", left: s.x - s.w * 0.62, top: s.y + s.h * 0.08, width: s.w * 1.24, height: s.h, background: `radial-gradient(ellipse 50% 50% at 50% 50%, ${pal.dark}cc 30%, transparent 70%)` }} />
        <div style={{ position: "absolute", left: s.x - s.w / 2, top: s.y, width: s.w, height: s.h, transformOrigin: "50% 100%", transform: `translateY(${(1 - enter) * 60}px) scale(${1 + breath * 0.0035}, ${1 + breath * 0.008}) rotate(${Math.sin((frame / 30) * 1.3) * 0.5}deg)` }}>
          <Img src={pic(s.char.dir, i)} style={{ width: "100%", height: "100%" }} />
          {dim > 0 ? <Img src={pic(s.char.dir, i)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", filter: "brightness(0.42) saturate(0.8) hue-rotate(-6deg)", opacity: dim * 0.8 }} /> : null}
          {s.tense ? <Img src={pic(s.char.dir, i)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", filter: "brightness(0.5) saturate(0.7) hue-rotate(-8deg)", opacity: s.tense * 0.6 }} /> : null}
          {s.ring && frame >= s.ring.at ? <Ring r={s.ring} color={pal.accent} w={s.w} h={s.h} /> : null}
        </div>
      </AbsoluteFill>
      <AbsoluteFill style={layer(0.4)}>{s.props.filter((p) => p.layer === "front").map((p) => <Prop key={p.id} p={p} />)}</AbsoluteFill>
      <Dust color={pal.accent2} seed={s.scene + 9} count={7} big={30} />
      <AbsoluteFill style={{ background: `linear-gradient(180deg, transparent 66%, ${pal.dark}b8 77%, ${pal.dark}f5 92%)` }} />
    </AbsoluteFill>
  );
}

/** The main idea lands: rays and a shock wave behind the character, gone within two thirds of a second. */
function Burst({ t, x, y, color }: { t: number; x: number; y: number; color: string }) {
  if (t > 20) return null;
  const grow = interpolate(t, [0, 20], [0.3, 1.25], { ...clamp, easing: Easing.out(Easing.cubic) }), o = interpolate(t, [0, 2, 8, 20], [0, 0.85, 0.6, 0], clamp);
  return (
    <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, opacity: o }}>
      <defs><radialGradient id="burst" gradientUnits="userSpaceOnUse" cx={0} cy={0} r={1050}><stop offset="25%" stopColor={color} stopOpacity={0.95} /><stop offset="100%" stopColor={color} stopOpacity={0} /></radialGradient></defs>
      <g transform={`translate(${x} ${y})`}>
        <g transform={`scale(${grow}) rotate(${t * 0.9})`} fill="url(#burst)">{[...Array(14)].map((_, i) => <path key={i} d="M 0 0 L -62 -1050 L 62 -1050 Z" transform={`rotate(${(i * 360) / 14})`} />)}</g>
        <circle r={240 + grow * 480} fill="none" stroke={color} strokeWidth={interpolate(t, [0, 20], [46, 2], clamp)} />
      </g>
    </svg>
  );
}

/** A neon circle that draws itself around something. */
function Ring({ r, color, w, h }: { r: NonNullable<MotionShot["ring"]>; color: string; w: number; h: number }) {
  const frame = useCurrentFrame(), t = frame - r.at, R = r.r * w, c = 2 * Math.PI * R;
  const draw = interpolate(t, [0, 9], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) }), pulse = 1 + 0.03 * Math.sin(t / 3);
  return (
    <svg width={w} height={h} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
      <g transform={`translate(${r.x * w} ${r.y * h}) rotate(-100) scale(${pulse})`} fill="none" strokeLinecap="round" strokeDasharray={`${c * draw} ${c}`}>
        <circle r={R} stroke={color} strokeWidth={34} opacity={0.22} /><circle r={R} stroke={color} strokeWidth={20} opacity={0.5} /><circle r={R} stroke="#fff" strokeWidth={8} />
      </g>
    </svg>
  );
}

/** Scene change: three slanted bands in the scene's colours sweep across; the picture changes under them. */
function Wipe({ at, colors }: { at: number; colors: string[] }) {
  const frame = useCurrentFrame(), t = frame - at;
  if (t < -7 || t > 9) return null;
  return <AbsoluteFill>{colors.map((c, i) => <div key={i} style={{ position: "absolute", top: -200, height: 2320, width: 1500, left: 0, backgroundColor: c, transform: `translateX(${interpolate(t, [-7 + i, 7 + i], [1500, -1900], clamp)}px) skewX(-14deg)` }} />)}</AbsoluteFill>;
}

function Captions({ p }: { p: MotionProps }) {
  const frame = useCurrentFrame();
  const c = p.captions.find((x) => frame >= x.start && frame < x.end);
  if (!c) return null;
  const pal = p.palettes[p.shots.find((s) => frame < s.end)?.scene ?? 0]!;
  const accent = pal.pop ?? pal.accent, times = [1, 1.32, 1.8];
  const chars = c.words.reduce((n, w) => n + w.text.length * times[w.key]!, 0) + (c.words.length - 1) * 0.65;
  const size = Math.min(104, (c.words.some((w) => w.key === 2) ? 880 : 930) / (chars * 0.74));
  const pop = interpolate(frame - c.start, [0, 4], [0.86, 1], { ...clamp, easing: Easing.out(Easing.back(2)) });
  return (
    <div style={{ position: "absolute", left: 0, right: 0, top: p.captionY - 90, height: 180, display: "flex", justifyContent: "center", alignItems: "center", gap: size * 0.42, transform: `scale(${pop})`, fontFamily: FONT, textTransform: "uppercase", whiteSpace: "nowrap" }}>
      {c.words.map((w, i) => {
        const said = frame >= w.at - 1, t = frame - w.at + 1;
        // An idea word is not there until it is said; then it springs in, too big at first. The others wait in grey.
        const up = w.key && said ? interpolate(t, w.key === 2 ? [0, 3, 6, 9] : [0, 3, 6], w.key === 2 ? [0.35, 1.15, 0.96, 1] : [0.6, 1.1, 1], clamp) : 1, tilt = w.key === 2 ? interpolate(t, [0, 3, 8], [-7, 2, 0], clamp) : 0;
        return <span key={i} style={{ fontSize: size * times[w.key]!, lineHeight: 1, letterSpacing: -1, color: w.key ? accent : "#fff", opacity: said ? 1 : w.key ? 0 : 0.5, transform: `scale(${up}) rotate(${tilt}deg)`, WebkitTextStroke: `${size * 0.14}px ${pal.dark}`, paintOrder: "stroke fill", textShadow: `0 ${size * 0.07}px 0 ${pal.dark}${w.key === 2 ? `, 0 0 ${size * 0.5}px ${accent}` : ""}` }}>{w.text}</span>;
      })}
    </div>
  );
}

export function Motion(p: MotionProps) {
  useFont();
  const frame = useCurrentFrame();
  const n = Math.max(0, p.shots.findIndex((x) => frame < x.end)), s = p.shots[n];
  return (
    <AbsoluteFill style={{ backgroundColor: "#07040f" }}>
      {s ? <Shot key={n} s={s} pal={p.palettes[s.scene]!} first={n === 0} /> : null}
      {p.shots.filter((x, i) => i > 0 && x.scene !== p.shots[i - 1]!.scene).map((x) => { const c = p.palettes[x.scene]!; return <Wipe key={x.start} at={x.start} colors={[c.accent2, c.dark, c.accent]} />; })}
      <Captions p={p} />
    </AbsoluteFill>
  );
}
