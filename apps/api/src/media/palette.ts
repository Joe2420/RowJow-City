import { inflateSync } from "node:zlib";

/**
 * Text that belongs to the picture (joe, 22 Dec: "headings should be more fitting to background, also text
 * colors"). Each drawn shot gives its own palette (the colour block, the words, their outline) and says
 * where it is calm, so headings and big words use the picture's colours and stay off the face. Plain
 * arithmetic on the PNG; no model and no image library.
 */

/** A small RGB copy of a picture: every cell is the average of its part. */
export interface Grid { w: number; h: number; rgb: Uint8Array }
export interface Palette {
  /** The colour block and the progress bar. */ accent: string;
  /** Words on the colour block. */ ink: string;
  /** Words straight on the picture. */ text: string;
  /** Their outline and shadow. */ outline: string;
}
/** A box in fractions of the frame. */
export interface Box { x0: number; y0: number; x1: number; y1: number }
/** What the text layout needs to know about a shot's picture. */
export interface PictureLook { palette: Palette; /** Detail per 5% row, 0 = flat. */ busy: number[]; /** Brightness per 5% row, 0-1. */ light: number[] }

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Reads an 8-bit RGB or RGBA PNG (what ComfyUI and FFmpeg write) and averages it down to w x h cells. */
export function shrinkPng(png: Buffer, w = 54, h = 96): Grid {
  if (!png.subarray(0, 8).equals(SIG)) throw new Error("Not a PNG");
  let at = 8, W = 0, H = 0, ch = 3;
  const data: Buffer[] = [];
  while (at + 8 <= png.length) {
    const len = png.readUInt32BE(at);
    const type = png.toString("ascii", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      W = body.readUInt32BE(0); H = body.readUInt32BE(4);
      if (body[8] !== 8 || (body[9] !== 2 && body[9] !== 6) || body[12] !== 0) throw new Error("Only plain 8-bit RGB PNGs are read");
      ch = body[9] === 6 ? 4 : 3;
    } else if (type === "IDAT") data.push(body);
    else if (type === "IEND") break;
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = W * ch;
  const sum = new Float64Array(w * h * 3);
  const count = new Uint32Array(w * h);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < H; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = Uint8Array.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? line[i - ch]! : 0, b = prev[i]!, c = i >= ch ? prev[i - ch]! : 0;
      if (filter === 1) line[i]! += a;
      else if (filter === 2) line[i]! += b;
      else if (filter === 3) line[i]! += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); line[i]! += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    }
    const gy = Math.min(h - 1, Math.floor((y * h) / H));
    for (let x = 0; x < W; x++) {
      const g = gy * w + Math.min(w - 1, Math.floor((x * w) / W));
      sum[g * 3]! += line[x * ch]!; sum[g * 3 + 1]! += line[x * ch + 1]!; sum[g * 3 + 2]! += line[x * ch + 2]!;
      count[g]!++;
    }
    prev = line;
  }
  return { w, h, rgb: Uint8Array.from(sum, (v, i) => Math.round(v / Math.max(1, count[Math.floor(i / 3)]!))) };
}

type Rgb = [number, number, number];
type Lab = [number, number, number];
const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const unlin = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(0, c) ** (1 / 2.4) - 0.055);
/** OKLab: equal steps look equal, so clusters and tints match what the eye sees. */
function toLab([r8, g8, b8]: Rgb): Lab {
  const r = lin(r8), g = lin(g8), b = lin(b8);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromLch(L: number, C: number, hue: number): Rgb {
  // Less colour until it fits the screen's range, so the hue never shifts.
  for (let c = C; ; c -= 0.01) {
    const a = Math.max(0, c) * Math.cos(hue), b = Math.max(0, c) * Math.sin(hue);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (c <= 0 || rgb.every((v) => v >= -0.002 && v <= 1.002)) return rgb.map((v) => Math.round(Math.max(0, Math.min(255, unlin(v))))) as Rgb;
  }
}
const hex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const dist = (a: Lab, b: Lab) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** WCAG contrast between two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (h: string) => { const [r, g, bl] = [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16))); return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!; };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

/** k-means with fixed, far-apart starts: the same picture always gives the same colours, and a small neon light gets its own. */
function clusters(px: Lab[], k = 7): Array<{ c: Lab; share: number }> {
  const centres: Lab[] = [px.reduce<Lab>((s, p) => [s[0] + p[0] / px.length, s[1] + p[1] / px.length, s[2] + p[2] / px.length], [0, 0, 0])];
  while (centres.length < k) centres.push(px.reduce((best, p) => (Math.min(...centres.map((c) => dist(c, p))) > Math.min(...centres.map((c) => dist(c, best))) ? p : best), px[0]!));
  let sizes: number[] = [];
  for (let round = 0; round < 10; round++) {
    const sum = centres.map(() => [0, 0, 0, 0]);
    for (const p of px) {
      let b = 0;
      for (let i = 1; i < k; i++) if (dist(centres[i]!, p) < dist(centres[b]!, p)) b = i;
      const s = sum[b]!; s[0]! += p[0]; s[1]! += p[1]; s[2]! += p[2]; s[3]!++;
    }
    sizes = sum.map((s) => s[3]!);
    sum.forEach((s, i) => { if (s[3]) centres[i] = [s[0]! / s[3], s[1]! / s[3], s[2]! / s[3]]; });
  }
  return centres.map((c, i) => ({ c, share: sizes[i]! / px.length })).filter((x) => x.share > 0);
}

/** Where the big words sit, as fractions of the height. */
export const WORDS_ZONE = { top: 0.62, bottom: 0.92 };

/**
 * The accent is a vivid colour that is really in the picture and stands out from the area behind the
 * words; when nothing there does (a one-colour picture), it is the picture's opposite colour.
 */
export function paletteOf(g: Grid): Palette {
  const px = [...Array(g.w * g.h)].map((_, i) => toLab([g.rgb[i * 3]!, g.rgb[i * 3 + 1]!, g.rgb[i * 3 + 2]!]));
  const zone = px.slice(Math.floor(g.h * WORDS_ZONE.top) * g.w, Math.floor(g.h * WORDS_ZONE.bottom) * g.w);
  const back = zone.reduce<Lab>((s, p) => [s[0] + p[0] / zone.length, s[1] + p[1] / zone.length, s[2] + p[2] / zone.length], [0, 0, 0]);
  const chroma = (c: Lab) => Math.hypot(c[1], c[2]);
  const hue = (c: Lab) => Math.atan2(c[2], c[1]);
  const apart = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const found = clusters(px);
  const vivid = found.filter((x) => x.share >= 0.004 && chroma(x.c) >= 0.07);
  const main = [...found].sort((a, b) => b.share * (0.03 + chroma(b.c)) - a.share * (0.03 + chroma(a.c)))[0]!.c;
  const backHue = chroma(back) >= 0.03 ? hue(back) : null;
  // Colourful, not tiny, and another colour than what is behind the words.
  const score = (x: { c: Lab; share: number }) => chroma(x.c) * x.share ** 0.2 * (backHue === null ? 1 : 0.35 + apart(hue(x.c), backHue) / Math.PI) * (0.5 + x.c[0]);
  const best = [...vivid].sort((a, b) => score(b) - score(a))[0];
  let h = best ? hue(best.c) : chroma(main) >= 0.02 ? hue(main) + Math.PI : 1.4;
  if (best && backHue !== null && apart(hue(best.c), backHue) < 0.35) h = backHue + Math.PI;
  // Each hue is strongest at its own brightness (red is pink when light): the most colourful one that dark words still read well on.
  const accent = [0.84, 0.8, 0.76, 0.72, 0.68, 0.65].map((L) => fromLch(L, 0.21, h)).sort((a, b) => chroma(toLab(b)) - chroma(toLab(a)))[0]!;
  const dark = hex(fromLch(0.17, 0.05, h));
  return { accent: hex(accent), ink: contrast(dark, hex(accent)) >= 4.5 ? dark : "#0a0a0a", text: hex(fromLch(0.975, 0.02, h)), outline: hex(fromLch(0.15, 0.05, chroma(main) >= 0.02 ? hue(main) : h)) };
}

const ROWS = 20;
/** Detail and brightness per 5% row of the picture. */
export function rowsOf(g: Grid): { busy: number[]; light: number[] } {
  const y = (i: number) => (0.299 * g.rgb[i * 3]! + 0.587 * g.rgb[i * 3 + 1]! + 0.114 * g.rgb[i * 3 + 2]!) / 255;
  const rows = [...Array(ROWS)].map(() => ({ d: 0, l: 0, n: 0 }));
  for (let r = 0; r < g.h - 1; r++) for (let c = 0; c < g.w - 1; c++) {
    const i = r * g.w + c;
    const o = rows[Math.floor((r * ROWS) / g.h)]!;
    o.d += Math.abs(y(i) - y(i + 1)) + Math.abs(y(i) - y(i + g.w)); o.l += y(i); o.n++;
  }
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return { busy: rows.map((o) => round(o.d / Math.max(1, o.n))), light: rows.map((o) => round(o.l / Math.max(1, o.n))) };
}

export function lookOfPicture(png: Buffer): PictureLook {
  const g = shrinkPng(png);
  return { palette: paletteOf(g), ...rowsOf(g) };
}

/** How different two frames are, 0-1 (average brightness and colour change per cell). */
export function frameChange(a: Grid, b: Grid): number {
  let s = 0;
  for (let i = 0; i < a.rgb.length; i++) s += Math.abs(a.rgb[i]! - b.rgb[i]!);
  return s / a.rgb.length / 255;
}

/**
 * Marks the video model leaves at the edges (white scribbles in the corners, 22 Dec): thin and bright, not in
 * the picture, and standing still in every later frame while the scene moves. Share of the outer 10%, 0-1.
 */
export function edgeMarks(picture: Grid, frames: Grid[]): number {
  if (frames.length < 2) return 0;
  const { w, h } = picture;
  const y = (g: Grid, i: number) => (0.299 * g.rgb[i * 3]! + 0.587 * g.rgb[i * 3 + 1]! + 0.114 * g.rgb[i * 3 + 2]!) / 255;
  // Thin: clearly brighter than what is right around it (a lit wall that slides into view is not a mark).
  const sharp = (g: Grid, r: number, c: number) => {
    let s = 0, k = 0;
    for (let dr = -4; dr <= 4; dr += 2) for (let dc = -4; dc <= 4; dc += 2) if (r + dr >= 0 && r + dr < h && c + dc >= 0 && c + dc < w) { s += y(g, (r + dr) * w + c + dc); k++; }
    return y(g, r * w + c) - s / k;
  };
  let marks = 0, n = 0;
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    if (r > h * 0.1 && r < h * 0.9 && c > w * 0.1 && c < w * 0.9) continue;
    n++;
    const i = r * w + c;
    const v = frames.map((g) => y(g, i));
    if (Math.min(...v) - y(picture, i) > 0.2 && Math.max(...v) - Math.min(...v) < 0.2 && frames.every((g) => sharp(g, r, c) > 0.12)) marks++;
  }
  return marks / Math.max(1, n);
}

/** Used when nobody could say where the face is: the house style keeps the character's face in this part. */
export const USUAL_FACE: Box = { x0: 0.18, y0: 0.16, x1: 0.82, y1: 0.55 };

/** The smallest box around all of them. */
export const around = (boxes: Box[]): Box | null => (boxes.length ? { x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)), x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)) } : null);

/** Heights as fractions of the frame. */
export interface TextPlace { wordsTop: number; titleTop: number; titleHeight: number }
const SAFE_TOP = 0.07;

/**
 * Where the words and a heading go over these shots (all that are on screen while the text is): the words
 * low, under the face; the heading in the calmest rows that touch neither the face nor the words.
 */
export function placeText(shots: Array<{ face: Box | null; busy: number[] }>): TextPlace {
  const face = around(shots.map((s) => s.face ?? USUAL_FACE)) ?? USUAL_FACE;
  const top = face.y0 - 0.02, bottom = face.y1 + 0.02;
  const wordsTop = Math.round(Math.min(0.76, Math.max(WORDS_ZONE.top, bottom)) * 1000) / 1000;
  const busy = [...Array(ROWS)].map((_, r) => Math.max(0, ...shots.map((s) => s.busy[r] ?? 0)));
  const spots: Array<{ top: number; height: number; cost: number }> = [];
  for (const height of [0.15, 0.11, 0.08]) {
    for (let y = SAFE_TOP; y + height <= wordsTop - 0.01; y += 0.01) {
      if (y < bottom && y + height > top) continue;
      const rows = busy.slice(Math.floor(y * ROWS), Math.ceil((y + height) * ROWS));
      spots.push({ top: Math.round(y * 1000) / 1000, height, cost: rows.reduce((a, b) => a + b, 0) / rows.length });
    }
    // A big heading in a fair place beats a small one in the calmest.
    if (spots.length) break;
  }
  const spot = spots.sort((a, b) => a.cost - b.cost)[0]
    // The face fills the frame: a small heading over whichever edge it leaves more of (hair and hat, or chin).
    ?? { top: SAFE_TOP, height: 0.08 };
  return { wordsTop, titleTop: spot.top, titleHeight: spot.height };
}

export const TITLE_STYLES = ["band", "outline", "neon"] as const;
export type TitleStyle = (typeof TITLE_STYLES)[number];
/** Neon glows on dark pictures, a colour band holds on busy ones, floating outlined words suit calm ones; never the same twice in a row. */
export function titleStyle(look: { busy: number[]; light: number[] }, place: TextPlace, before?: TitleStyle): TitleStyle {
  const part = (v: number[]) => { const r = v.slice(Math.floor(place.titleTop * ROWS), Math.ceil((place.titleTop + place.titleHeight) * ROWS)); return r.reduce((a, b) => a + b, 0) / Math.max(1, r.length); };
  const dark = part(look.light) < 0.3, busy = part(look.busy) > 0.09;
  const order: TitleStyle[] = dark ? (busy ? ["band", "neon"] : ["neon", "outline"]) : busy ? ["band", "outline"] : ["outline", "band"];
  return order[0] === before ? order[1]! : order[0]!;
}
