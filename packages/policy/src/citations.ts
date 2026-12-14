/**
 * Citation rules for research reports. Shared by the worker (self-check
 * before review), the Town API (stored with each report) and the evals.
 *
 * A report cites sources inline as [1], [2] ... and ends with a "Sources"
 * section listing "[n] title - url" for every number used. Only pages the
 * gateway actually fetched for the task may be cited.
 */

export interface CitationCheck {
  ok: boolean;
  cited: number[];
  problems: string[];
  /** Share of body paragraphs (not headings or lists of sources) that carry at least one citation. */
  citedParagraphShare: number;
}

export function checkCitations(markdown: string, sourceUrls: readonly string[]): CitationCheck {
  const problems: string[] = [];
  const split = markdown.split(/^#{1,3}\s*Sources\s*$/im);
  if (split.length < 2) problems.push('No "Sources" section.');
  const body = split[0] ?? "";
  const sourcesPart = split.slice(1).join("\n");

  const cited = [...new Set([...body.matchAll(/\[(\d{1,3})\]/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  if (!cited.length) problems.push("The report cites no sources.");

  const listed = new Map<number, string>();
  for (const m of sourcesPart.matchAll(/^\s*[-*]?\s*\[(\d{1,3})\][^\n]*?(https?:\/\/\S+)/gm)) {
    listed.set(Number(m[1]), m[2]!.replace(/[).,;>]+$/, ""));
  }
  for (const n of cited) if (!listed.has(n)) problems.push(`[${n}] is cited but not listed under Sources.`);
  const allowed = new Set(sourceUrls.map(normalise));
  for (const [n, url] of listed) {
    if (!allowed.has(normalise(url))) problems.push(`[${n}] lists ${url}, which was not fetched for this task.`);
    if (!cited.includes(n)) problems.push(`[${n}] is listed but never cited.`);
  }

  const paragraphs = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !/^#/.test(p) && p.length > 80);
  const withCite = paragraphs.filter((p) => /\[\d{1,3}\]/.test(p)).length;
  const citedParagraphShare = paragraphs.length ? withCite / paragraphs.length : 0;
  if (paragraphs.length && citedParagraphShare < 0.6) problems.push(`Only ${Math.round(citedParagraphShare * 100)}% of paragraphs cite a source (need 60%).`);

  return { ok: problems.length === 0, cited, problems, citedParagraphShare };
}

function normalise(u: string): string {
  try {
    const x = new URL(u);
    x.hash = "";
    return x.toString().replace(/\/$/, "");
  } catch {
    return u.trim();
  }
}
