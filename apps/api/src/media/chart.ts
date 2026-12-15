import { existsSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Layout } from "./render.js";
import type { Theme } from "./style.js";

/**
 * Animated chart scenes for Video and Media, drawn by Manim (Community
 * Edition, MIT) in its official container with no network. The Producer only
 * supplies numbers and short labels; the Python that draws them is this
 * file's fixed template, which reads them from a JSON file. Nothing the model
 * wrote is ever run as code.
 */

export const MANIM_LICENCE = "Charts: Manim Community Edition (MIT)";

export const ChartSchema = z.object({
  kind: z.enum(["bar", "line"]),
  /** Unit after each value label, e.g. "%", "R", "$". */
  unit: z.string().trim().max(8).regex(/^[^\u0000-\u001f]*$/).default(""),
  labels: z.array(z.string().trim().min(1).max(14).regex(/^[^\u0000-\u001f]*$/)).min(2).max(8),
  values: z.array(z.number().finite().min(-1e12).max(1e12)).min(2).max(8),
}).refine((c) => c.labels.length === c.values.length, { message: "a chart needs one value per label" });
export type Chart = z.infer<typeof ChartSchema>;

/** The band a chart may use: below the scene title, above the captions (pixels in the frame). */
export function chartBand(f: Layout): { top: number; bottom: number } {
  const top = f.titleY + f.titleLines * f.titleStep + Math.round(f.titleSize * 0.4);
  const bottom = f.capY - Math.round(f.capSize * 1.2);
  return { top, bottom };
}

/** Short value labels: 1234567 -> 1.2M, 0.0712 -> 0.07, 12.5 -> 12.5. */
export function fmtValue(v: number, unit = ""): string {
  const a = Math.abs(v);
  const s = a >= 1e9 ? `${+(v / 1e9).toFixed(1)}B` : a >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : a >= 1e4 ? `${+(v / 1e3).toFixed(1)}K` : a >= 100 ? `${Math.round(v)}` : a >= 1 ? `${+v.toFixed(2)}` : `${+v.toPrecision(2)}`;
  return unit === "$" ? (v < 0 ? `-$${s.slice(1)}` : `$${s}`) : `${s}${unit}`;
}

/**
 * Manim's frame is 8 units tall and centred on 0; the band's pixel edges
 * become unit positions so the chart sits exactly between title and captions.
 */
export function chartJob(charts: Array<{ n: number; chart: Chart }>, f: Layout, theme: Theme) {
  const band = chartBand(f);
  const unitsPerPx = 8 / f.h;
  return {
    width: f.w,
    height: f.h,
    frameHeight: 8,
    frameWidth: +(8 * f.w / f.h).toFixed(4),
    bandTop: +((f.h / 2 - band.top) * unitsPerPx).toFixed(4),
    bandBottom: +((f.h / 2 - band.bottom) * unitsPerPx).toFixed(4),
    accent: theme.accent,
    text: theme.text,
    muted: theme.muted,
    negative: "#ff5c6c",
    // Manim font sizes: about 48 is one line of normal text in an 8-unit frame.
    fontSize: 30,
    charts: charts.map(({ n, chart }) => ({
      n,
      kind: chart.kind,
      labels: chart.labels,
      values: chart.values,
      shown: chart.values.map((v) => fmtValue(v, chart.unit)),
    })),
  };
}

/**
 * The Town's own Manim template. It draws bars or a line from charts.json,
 * on a soft dark panel, with a transparent background so the scene's picture
 * shows around it. Text uses Pango (no LaTeX).
 */
export const CHART_PY = `import json, os
from manim import *

D = json.load(open(os.environ.get("CHARTS", "/job/charts.json")))
config.pixel_width = D["width"]
config.pixel_height = D["height"]
config.frame_height = D["frameHeight"]
config.frame_width = D["frameWidth"]
config.frame_rate = 30

TOP, BOTTOM = D["bandTop"], D["bandBottom"]
WIDTH = D["frameWidth"] * 0.84
FS = D["fontSize"]
FONT = "Sans"


def label(s, size, color, width, bold=False):
    t = Text(s, font=FONT, font_size=size, color=color, weight=BOLD if bold else NORMAL)
    if t.width > width:
        t.scale_to_fit_width(width)
    return t


def build(c):
    class ChartScene(Scene):
        def construct(self):
            h = TOP - BOTTOM
            panel = RoundedRectangle(corner_radius=0.2, width=WIDTH + 0.4, height=h, fill_color=BLACK, fill_opacity=0.45, stroke_width=0)
            panel.move_to([0, (TOP + BOTTOM) / 2, 0])
            self.add(panel)
            vals = c["values"]
            n = len(vals)
            slot = WIDTH / n
            xs = [-WIDTH / 2 + slot * (i + 0.5) for i in range(n)]
            names = VGroup(*[label(l, FS * 0.8, D["muted"], slot * 0.9).move_to([x, BOTTOM + h * 0.09, 0]) for x, l in zip(xs, c["labels"])])
            top, bottom = TOP - h * 0.2, BOTTOM + h * 0.24
            values = VGroup()
            if c["kind"] == "bar":
                lo, hi = min(0.0, min(vals)), max(0.0, max(vals))
                if lo < 0:
                    bottom = BOTTOM + h * 0.34  # room for a label under a negative bar
                scale = (top - bottom) / ((hi - lo) or 1.0)
                zero = bottom - lo * scale
                axis = Line([-WIDTH / 2, zero, 0], [WIDTH / 2, zero, 0], stroke_width=2, color=D["muted"])
                self.play(Create(axis), FadeIn(names), run_time=0.3)
                bars = VGroup()
                for x, v, s in zip(xs, vals, c["shown"]):
                    hgt = max(abs(v) * scale, 0.03)
                    r = Rectangle(width=slot * 0.6, height=hgt, fill_color=D["accent"] if v >= 0 else D["negative"], fill_opacity=0.95, stroke_width=0)
                    r.move_to([x, zero + (hgt / 2 if v >= 0 else -hgt / 2), 0])
                    bars.add(r)
                    t = label(s, FS, D["text"], slot * 0.95, True)
                    t.next_to(r, UP if v >= 0 else DOWN, buff=0.1)
                    values.add(t)
                self.play(LaggedStart(*[GrowFromEdge(b, DOWN if v >= 0 else UP) for b, v in zip(bars, vals)], lag_ratio=0.15), run_time=1.2)
            else:
                lo, hi = min(vals), max(vals)
                pad = (hi - lo) * 0.1 or abs(hi) * 0.1 or 1.0
                lo, hi = lo - pad, hi + pad
                scale = (top - bottom) / (hi - lo)
                pts = [[x, bottom + (v - lo) * scale, 0] for x, v in zip(xs, vals)]
                axis = Line([-WIDTH / 2, BOTTOM + h * 0.18, 0], [WIDTH / 2, BOTTOM + h * 0.18, 0], stroke_width=2, color=D["muted"])
                self.play(Create(axis), FadeIn(names), run_time=0.3)
                line = VMobject(stroke_color=D["accent"], stroke_width=7).set_points_as_corners(pts)
                dots = VGroup(*[Dot(p, radius=0.06, color=D["accent"]) for p in pts])
                for i in sorted({0, n - 1}):
                    values.add(label(c["shown"][i], FS, D["text"], slot * 1.6, True).next_to(dots[i], UP, buff=0.12))
                self.play(Create(line), run_time=1.2)
                self.play(FadeIn(dots), run_time=0.2)
            self.play(FadeIn(values, shift=UP * 0.1), run_time=0.4)
            self.wait(0.2)

    ChartScene.__name__ = "Chart%d" % c["n"]
    return ChartScene


for _c in D["charts"]:
    globals()["Chart%d" % _c["n"]] = build(_c)
del _c
`;

/** Writes charts.json and chart.py into the job; returns the scene numbers that have a chart. */
export function writeCharts(jobDir: string, scenes: Array<{ chart?: Chart | undefined }>, f: Layout, theme: Theme): number[] {
  const charts = scenes.flatMap((s, i) => (s.chart ? [{ n: i + 1, chart: s.chart }] : []));
  if (!charts.length) return [];
  writeFileSync(path.join(jobDir, "charts.json"), JSON.stringify(chartJob(charts, f, theme)));
  writeFileSync(path.join(jobDir, "chart.py"), CHART_PY);
  return charts.map((c) => c.n);
}

/** Moves Manim's outputs (manim/videos/chart/<quality>/Chart<n>.mov) to scene_<n>_chart.mov; returns those found. */
export function collectCharts(jobDir: string, wanted: number[]): number[] {
  const root = path.join(jobDir, "manim", "videos", "chart");
  const found: number[] = [];
  if (!existsSync(root)) return found;
  for (const q of readdirSync(root)) {
    for (const n of wanted) {
      const src = path.join(root, q, `Chart${n}.mov`);
      const dst = path.join(jobDir, `scene_${n}_chart.mov`);
      if (!found.includes(n) && existsSync(src) && statSync(src).size > 0) {
        renameSync(src, dst);
        found.push(n);
      }
    }
  }
  return found.sort((a, b) => a - b);
}

/** The Manim command, run in its own container with no network; every argument is fixed by the Town. */
export function manimArgs(scenesWithCharts: number[]): string[] {
  return ["manim", "render", "--quality", "h", "--transparent", "--format", "mov", "--disable_caching", "--media_dir", "/job/manim", "/job/chart.py", ...scenesWithCharts.map((n) => `Chart${n}`)];
}
