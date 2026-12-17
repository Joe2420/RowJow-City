import { unzipSync } from "fflate";

/**
 * Word, PowerPoint and Excel files (.docx, .pptx, .xlsx) turned into
 * Markdown-like text for Research, in the spirit of Microsoft's MarkItDown
 * but in-process and without Python. These files are zip archives of XML:
 * only the parts that hold text are unpacked, with size caps so a crafted
 * file cannot blow up memory. Old binary formats (.doc, .ppt, .xls) are
 * not read.
 */

export type OfficeKind = "docx" | "pptx" | "xlsx";
export interface OfficeText { title: string; text: string; kind: OfficeKind }

export const OFFICE_TYPES: Record<string, OfficeKind> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

const MAX_PART = 30_000_000;
const MAX_TOTAL = 80_000_000;
const MAX_ROWS = 200;
const MAX_COLS = 30;

export class OfficeError extends Error {}

/** Which Office file this is, from its content type or, failing that, its name. */
export function officeKind(contentType: string, path: string): OfficeKind | null {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  if (OFFICE_TYPES[type]) return OFFICE_TYPES[type]!;
  if (type && !/^application\/(octet-stream|zip|x-zip-compressed)$/.test(type)) return null;
  const ext = path.toLowerCase().match(/\.(docx|pptx|xlsx)$/)?.[1];
  return (ext as OfficeKind | undefined) ?? null;
}

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

export function readOffice(bytes: Uint8Array, kind: OfficeKind): OfficeText {
  if (!isZip(bytes)) throw new OfficeError("The file is not a Word, PowerPoint or Excel file.");
  const files = unpack(bytes, kind);
  const title = text(tag(files["docProps/core.xml"] ?? "", "dc:title"));
  const body = kind === "docx" ? docx(files) : kind === "pptx" ? pptx(files) : xlsx(files);
  return { title, text: body.replace(/\n{3,}/g, "\n\n").trim(), kind };
}

function unpack(bytes: Uint8Array, kind: OfficeKind): Record<string, string> {
  const wanted = {
    docx: /^(word\/document\.xml|docProps\/core\.xml)$/,
    pptx: /^(ppt\/slides\/slide\d+\.xml|ppt\/notesSlides\/notesSlide\d+\.xml|ppt\/slides\/_rels\/slide\d+\.xml\.rels|docProps\/core\.xml)$/,
    xlsx: /^(xl\/workbook\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/sharedStrings\.xml|xl\/worksheets\/[^/]+\.xml|docProps\/core\.xml)$/,
  }[kind];
  let total = 0;
  let out: Record<string, Uint8Array>;
  try {
    out = unzipSync(bytes, {
      filter: (f) => {
        if (!wanted.test(f.name)) return false;
        total += f.originalSize;
        if (f.originalSize > MAX_PART || total > MAX_TOTAL) throw new OfficeError("The file unpacks to more than we read.");
        return true;
      },
    });
  } catch (e) {
    if (e instanceof OfficeError) throw e;
    throw new OfficeError("The file could not be unpacked.");
  }
  const dec = new TextDecoder();
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, dec.decode(v)]));
}

// ---- small XML helpers (the parts are machine-written and regular) ----

function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => safeChar(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => safeChar(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
function safeChar(n: number): string {
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
}
function tag(xml: string, name: string): string {
  return xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`))?.[1] ?? "";
}
function all(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${name}>)`, "g"))].map((m) => m[1] ?? "");
}
function attr(xml: string, name: string): string | undefined {
  return xml.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
}
function text(s: string): string {
  return decode(s.replace(/<[^>]+>/g, "")).trim();
}
function cell(s: string): string {
  return s.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();
}
function table(rows: string[][]): string {
  const width = Math.max(...rows.map((r) => r.length));
  if (!rows.length || !width) return "";
  const pad = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => cell(r[i] ?? "")).join(" | ")} |`;
  return [pad(rows[0]!), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(pad)].join("\n");
}

// ---- Word ----

function wordRuns(p: string): string {
  let out = "";
  for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>|<w:cr\/>/g)) {
    if (m[1] !== undefined) out += decode(m[1]);
    else out += m[0] === "<w:tab/>" ? "\t" : "\n";
  }
  return out;
}

function wordParagraph(p: string): string {
  const t = wordRuns(p).trim();
  if (!t) return "";
  const style = attr(p.match(/<w:pStyle[^>]*>/)?.[0] ?? "", "w:val") ?? "";
  const level = style.match(/^(?:Heading|heading)\s?(\d)$/)?.[1];
  if (style === "Title") return `# ${t}`;
  if (level) return `${"#".repeat(Math.min(6, Number(level) + 1))} ${t}`;
  if (/<w:numPr>/.test(p) || /^List/.test(style)) return `- ${t}`;
  return t;
}

function docx(files: Record<string, string>): string {
  const doc = files["word/document.xml"];
  if (!doc) throw new OfficeError("The Word file has no document body.");
  const body = tag(doc, "w:body") || doc;
  const parts: string[] = [];
  // Tables become Markdown tables, everything else paragraph by paragraph.
  for (const chunk of body.split(/(<w:tbl>[\s\S]*?<\/w:tbl>)/)) {
    if (chunk.startsWith("<w:tbl>")) {
      const rows = all(chunk, "w:tr").slice(0, MAX_ROWS).map((r) => all(r, "w:tc").slice(0, MAX_COLS).map((c) => all(c, "w:p").map(wordRuns).join(" ")));
      parts.push(table(rows));
    } else {
      for (const p of all(chunk, "w:p")) parts.push(wordParagraph(p));
    }
  }
  return parts.filter(Boolean).join("\n\n");
}

// ---- PowerPoint ----

function slideText(xml: string): string[] {
  return all(xml, "a:p").map((p) => all(p, "a:t").map(decode).join("").trim()).filter(Boolean);
}

function pptx(files: Record<string, string>): string {
  const num = (k: string) => Number(k.match(/(\d+)\.xml$/)?.[1] ?? 0);
  const slides = Object.keys(files).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort((a, b) => num(a) - num(b));
  if (!slides.length) throw new OfficeError("The PowerPoint file has no slides.");
  return slides.map((k, i) => {
    const lines = slideText(files[k]!);
    const [head, ...rest] = lines;
    // The notes page a slide links to, if any.
    const rel = files[k.replace("slides/", "slides/_rels/").replace(/\.xml$/, ".xml.rels")] ?? "";
    const notesFile = rel.match(/Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/)?.[1];
    const notes = notesFile ? slideText(files[`ppt/notesSlides/${notesFile}`] ?? "").filter((l) => !/^\d+$/.test(l)) : [];
    return [`## Slide ${i + 1}${head ? `: ${head}` : ""}`, ...rest.map((l) => `- ${l}`), ...(notes.length ? [`Notes: ${notes.join(" ")}`] : [])].join("\n");
  }).join("\n\n");
}

// ---- Excel ----

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "").toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function xlsx(files: Record<string, string>): string {
  const shared = all(files["xl/sharedStrings.xml"] ?? "", "si").map((si) => all(si, "t").map(decode).join(""));
  const rels = new Map(
    [...(files["xl/_rels/workbook.xml.rels"] ?? "").matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], "Id") ?? "", attr(m[0], "Target") ?? ""]),
  );
  const sheets = [...(files["xl/workbook.xml"] ?? "").matchAll(/<sheet\s[^>]*\/?>/g)].map((m) => {
    const target = (rels.get(attr(m[0], "r:id") ?? "") ?? "").replace(/^\/?xl\//, "").replace(/^\//, "");
    return { name: decode(attr(m[0], "name") ?? "Sheet"), path: `xl/${target}` };
  });
  if (!sheets.length) throw new OfficeError("The Excel file has no sheets.");
  const out: string[] = [];
  for (const s of sheets) {
    const xml = files[s.path];
    if (!xml) continue;
    const rows: string[][] = [];
    let more = false;
    for (const row of all(xml, "row")) {
      if (rows.length >= MAX_ROWS) { more = true; break; }
      const r: string[] = [];
      for (const c of row.matchAll(/<c(\s[^>]*)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1] ?? "";
        const i = colIndex(attr(attrs, "r") ?? String.fromCharCode(65 + r.length));
        if (i < 0 || i >= MAX_COLS) continue;
        const kind = attr(attrs, "t");
        const v = tag(c[2] ?? "", "v");
        r[i] = kind === "s" ? (shared[Number(v)] ?? "")
          : kind === "inlineStr" ? all(c[2] ?? "", "t").map(decode).join("")
          : kind === "b" ? (v === "1" ? "TRUE" : "FALSE")
          : decode(v);
      }
      if (r.some((x) => x?.trim())) rows.push(Array.from(r, (x) => x ?? ""));
    }
    if (!rows.length) continue;
    out.push(`## Sheet: ${s.name}\n\n${table(rows)}${more ? `\n\n(only the first ${MAX_ROWS} rows are shown)` : ""}`);
  }
  return out.join("\n\n");
}
