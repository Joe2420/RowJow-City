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

const CURRENCY: Record<string, [string, string]> = { $: ["dollar", "dollars"], "€": ["euro", "euros"], "£": ["pound", "pounds"] };
const SCALE: Record<string, string> = { k: "thousand", m: "million", b: "billion" };

/**
 * What the voice should say for a line the captions show as written (joe, 21 Dec: the voice said
 * "dollar 200" for "$200"). Money comes out as "200 dollars", "$5k" as "5 thousand dollars",
 * "10%" as "10 percent", "10x" as "10 times", "1:2" as "1 to 2", "&" as "and". Star marks are dropped.
 */
export function spoken(text: string): string {
  return text
    .replace(/\*/g, "")
    .replace(/([$€£])\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s?([kmb])\b)?/gi, (_, c: string, n: string, k?: string) => {
      const [one, many] = CURRENCY[c]!;
      return `${n}${k ? ` ${SCALE[k.toLowerCase()]}` : ""} ${!k && n === "1" ? one : many}`;
    })
    .replace(/(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s?([kmb]))?\s?([$€£])/gi, (_, n: string, k: string | undefined, c: string) => `${n}${k ? ` ${SCALE[k.toLowerCase()]}` : ""} ${!k && n === "1" ? CURRENCY[c]![0] : CURRENCY[c]![1]}`)
    .replace(/(\d)\s?%/g, "$1 percent")
    .replace(/\b(\d+(?:\.\d+)?)x\b/gi, "$1 times")
    .replace(/\bx(\d+)\b/gi, "times $1")
    .replace(/\b(\d+):(\d+)\b/g, "$1 to $2")
    .replace(/\s&\s/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
}
