/**
 * Where the apps draw their own names, captions and buttons over a vertical video (1080x1920), so the
 * Town's words stay out of it. None of them publishes margins for normal posts: these come from their ad
 * templates and creator guides (Dec 2026). Same numbers as sandbox/motion/safezones.py.
 */
export const SAFE_ZONES = {
  tiktok: { top: 220, bottom: 480, left: 60, right: 120 },
  youtube: { top: 150, bottom: 400, left: 48, right: 192 },
  instagram: { top: 269, bottom: 672, left: 65, right: 65 },
} as const;
export type Platform = keyof typeof SAFE_ZONES;
/** Where the channel posts now: TikTok first, then YouTube Shorts. */
export const CHANNEL_PLATFORMS: Platform[] = ["tiktok", "youtube"];

export interface Band { name: string; top: number; bottom: number }

/** The parts of each band that reach into an app's covered top or bottom, scaled from a 1080x1920 frame. */
export function intoCovered(bands: Band[], height: number, platforms: Platform[] = CHANNEL_PLATFORMS): string[] {
  const k = height / 1920;
  const out: string[] = [];
  for (const b of bands) for (const p of platforms) {
    const z = SAFE_ZONES[p];
    if (b.top < z.top * k) out.push(`${b.name} ${Math.round(z.top * k - b.top)} px under ${p}'s top bar`);
    if (b.bottom > height - z.bottom * k) out.push(`${b.name} ${Math.round(b.bottom - (height - z.bottom * k))} px under ${p}'s bottom text`);
  }
  return out;
}
