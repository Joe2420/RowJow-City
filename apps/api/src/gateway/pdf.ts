import { extractText, getDocumentProxy, getMeta } from "unpdf";
import { GatewayError } from "./web.js";

/**
 * PDFs for Research: reports, papers, filings, white papers.
 *
 * Two readers, both free:
 *  - Docling (MIT, IBM Research), when DOCLING_URL points at a local docling-serve
 *    (`pnpm docling:up`). It keeps tables, headings and reading order, as markdown.
 *  - pdf.js through unpdf (Apache-2.0 / MIT), built in. Plain text, page by page.
 *    Used when Docling is off, or if it fails.
 *
 * The bytes were fetched by the Town's own safe fetcher; neither reader goes online.
 */
export interface PdfText { title: string; text: string; reader: "docling" | "pdf.js" }
export type PdfReader = (bytes: Uint8Array, name: string) => Promise<PdfText>;

/** Most PDFs worth reading start with %PDF within the first kilobyte. */
export const isPdf = (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 1024)).includes("%PDF-");

export async function pdfjsText(bytes: Uint8Array): Promise<PdfText> {
  try {
    // Text only: no rendering, no system fonts, no network (the bytes are already here).
    const doc = await getDocumentProxy(new Uint8Array(bytes), { useSystemFonts: false, verbosity: 0, stopAtErrors: false });
    try {
      const { text } = await extractText(doc, { mergePages: false });
      const meta = await getMeta(doc).catch(() => null);
      const title = String((meta?.info as { Title?: unknown } | undefined)?.Title ?? "").trim().slice(0, 300);
      const pages = text.map((t, i) => `[page ${i + 1}]\n${t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()}`);
      return { title, text: pages.join("\n\n"), reader: "pdf.js" };
    } finally {
      await doc.cleanup().catch(() => {});
    }
  } catch (e) {
    throw new GatewayError("unreadable_pdf", `Could not read the PDF: ${(e as Error).message.slice(0, 200)}`);
  }
}

/** docling-serve's synchronous file endpoint, markdown out, no OCR (fast on a CPU). */
export function doclingReader(baseUrl: string, opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): PdfReader {
  const f = opts.fetchImpl ?? fetch;
  return async (bytes, name) => {
    try {
      const form = new FormData();
      form.append("files", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), name);
      for (const [k, v] of Object.entries({ to_formats: "md", do_ocr: "false", table_mode: "fast", image_export_mode: "placeholder", abort_on_error: "false" })) form.append(k, v);
      const res = await f(new URL("/v1/convert/file", baseUrl), { method: "POST", body: form, signal: AbortSignal.timeout(opts.timeoutMs ?? 180_000) });
      if (!res.ok) throw new Error(`docling-serve returned ${res.status}`);
      const out = (await res.json()) as { status?: string; document?: { md_content?: string } };
      const md = out.document?.md_content?.trim() ?? "";
      if (!md || out.status === "failure") throw new Error(`docling-serve status ${out.status ?? "unknown"}`);
      const title = md.match(/^#{1,2} (.+)$/m)?.[1]?.trim().slice(0, 300) ?? "";
      return { title, text: md.replace(/<!-- image -->/g, "").replace(/\n{3,}/g, "\n\n"), reader: "docling" };
    } catch {
      // Docling is optional: fall back to the built-in reader.
      return pdfjsText(bytes);
    }
  };
}

export const builtinPdfReader: PdfReader = (bytes) => pdfjsText(bytes);
