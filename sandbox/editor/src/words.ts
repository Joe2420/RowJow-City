import type { EditWord } from "./props";

/** Caption groups: at most 3 words, a strong word starts its own group, punctuation ends one. */
export function groupWords(words: EditWord[]): EditWord[][] {
  const groups: EditWord[][] = [];
  let cur: EditWord[] = [];
  for (const w of words) {
    if (cur.length && w.strong && !cur.at(-1)!.strong) { groups.push(cur); cur = []; }
    cur.push(w);
    if (cur.length >= 3 || /[.!?,;:]$/.test(w.word)) { groups.push(cur); cur = []; }
  }
  if (cur.length) groups.push(cur);
  return groups;
}

