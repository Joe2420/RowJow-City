/**
 * Script clean-up before a video is made (joe, 20 Dec 2026: the "#" of his
 * "# Heading" lines showed up as text in the frames). Scripts are often
 * written in Markdown or copied from a post, so the marks that only format
 * text are taken out before anything is drawn or spoken: heading marks,
 * bold marks, bullets, quote marks, hashtags and emoji. "*word*" (one star)
 * stays in the narration: it marks a word to make big on screen.
 */

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu;
/** "Scene 2:", "Hook -", "Part 3." at the start of a line: labels for the writer, not for the viewer. */
const LABEL = /^(?:scene|part|hook|intro|outro|cta|step|slide)\s*\d*\s*[:.\-–—]\s+/i;

/** One line of on-screen text or narration, without Markdown and hashtag marks. */
export function cleanLine(text: string, keepStars = false): string {
  let t = text.replace(EMOJI, " ");
  t = t.replace(/^\s*#{1,6}\s*/, ""); // "# Heading"
  t = t.replace(/^\s*(?:[-+•>]|\d+[.)])\s+/, ""); // bullets, quotes, "1." lists
  t = t.replace(/^\s*\*\s+/, ""); // "* bullet"
  t = t.replace(LABEL, "");
  t = t.replace(/\*\*([^*]+)\*\*/g, keepStars ? "*$1*" : "$1").replace(/__([^_]+)__/g, keepStars ? "*$1*" : "$1");
  if (!keepStars) t = t.replace(/\*/g, "");
  t = t.replace(/`([^`]*)`/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // Hashtags: "#1" reads "number 1"; "#trading" is just "trading".
  t = t.replace(/(^|[\s(])#(\d)/g, "$1number $2").replace(/(^|[\s(])#([\p{L}\p{N}_]+)/gu, "$1$2");
  t = t.replace(/#/g, " ");
  return t.replace(/\s+/g, " ").trim();
}

/** A line that is only hashtags ("#trading #forex #money") is for the post, not the video. */
export const hashtagLine = (line: string) => /^\s*(?:#[\p{L}\p{N}_]+[\s,]*){2,}$/u.test(line);

/** Removes hashtag-only runs from a narration, then cleans what is left. */
export function cleanNarration(text: string): string {
  const kept = text.split(/\n/).filter((l) => !hashtagLine(l)).join(" ");
  // A run of 2 or more hashtags at the end of a sentence is a post's tag list.
  return cleanLine(kept.replace(/(?:\s*#[\p{L}\p{N}_]+){2,}\s*$/u, ""), true);
}

export function cleanScene<T extends { heading: string; narration: string; bullets?: string[] }>(s: T): T {
  const heading = cleanLine(s.heading);
  const narration = cleanNarration(s.narration) || heading;
  return { ...s, heading: heading || narration.replace(/\*/g, "").split(/(?<=[.!?])\s/)[0]!.slice(0, 120), narration, ...(s.bullets ? { bullets: s.bullets.map((b) => cleanLine(b)).filter(Boolean) } : {}) };
}
