import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { lookup } from "node:dns/promises";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { builtinPdfReader, isPdf, type PdfReader } from "./pdf.js";
import { OfficeError, officeKind, readOffice } from "./office.js";

export interface SearchHit { title: string; url: string; snippet: string }
export interface SearchClient { readonly enabled: boolean; search(query: string, max: number): Promise<SearchHit[]> }

export class GatewayError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/** Self-hosted SearXNG (agent toolkit): free, no account, queries stay on joe's PC until they reach the engines. */
export class SearxngSearch implements SearchClient {
  readonly enabled = true;
  constructor(private readonly baseUrl: string, private readonly f: typeof fetch = fetch) {}
  async search(query: string, max: number): Promise<SearchHit[]> {
    const u = new URL("/search", this.baseUrl);
    u.searchParams.set("q", query);
    u.searchParams.set("format", "json");
    u.searchParams.set("safesearch", "1");
    const res = await this.f(u, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } }).catch((e: Error) => {
      throw new GatewayError("search_unreachable", `Search is not reachable: ${e.message}`);
    });
    if (!res.ok) throw new GatewayError("search_failed", `Search returned ${res.status}`);
    const data = (await res.json()) as { results?: Array<{ title?: string; url?: string; content?: string }> };
    const seen = new Set<string>();
    const out: SearchHit[] = [];
    for (const r of data.results ?? []) {
      if (!r.url || seen.has(r.url) || !/^https?:\/\//.test(r.url)) continue;
      seen.add(r.url);
      out.push({ title: (r.title ?? "").slice(0, 300), url: r.url, snippet: (r.content ?? "").slice(0, 500) });
      if (out.length >= max) break;
    }
    return out;
  }
}

export const disabledSearch: SearchClient = {
  enabled: false,
  search: async () => {
    throw new GatewayError("search_not_configured", "Web search is not configured (set SEARXNG_URL).");
  },
};

// ---------------------------------------------------------------------------
// Safe fetch: public http(s) only, no private networks, size and time limits.

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
}
const V4_BLOCKED: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];

/** IPv6 addresses on the public internet: 2000::/3, without the parts that wrap an IPv4 address or are reserved. */
const V6_PUBLIC = new BlockList();
V6_PUBLIC.addSubnet("2000::", 3, "ipv6");
const V6_RESERVED = new BlockList();
V6_RESERVED.addSubnet("2001::", 23, "ipv6"); // Teredo and other special uses
V6_RESERVED.addSubnet("2001:db8::", 32, "ipv6"); // documentation
V6_RESERVED.addSubnet("2002::", 16, "ipv6"); // 6to4: carries any IPv4 address
V6_RESERVED.addSubnet("3fff::", 20, "ipv6"); // documentation

/**
 * True for loopback, private, link-local, carrier-grade NAT, multicast and reserved addresses, and for
 * anything that isn't an address. IPv6 is an allow-list, because one IPv4 address can be written in many
 * IPv6 ways (::ffff:7f00:1, 64:ff9b::7f00:1) that would otherwise slip past.
 */
export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const n = ipv4ToInt(ip);
    return V4_BLOCKED.some(([base, bits]) => (n >>> (32 - bits)) === (ipv4ToInt(base) >>> (32 - bits)));
  }
  if (kind !== 6 || ip.includes("%")) return true;
  return !V6_PUBLIC.check(ip, "ipv6") || V6_RESERVED.check(ip, "ipv6");
}

export type Resolver = (host: string) => Promise<string[]>;
const systemResolver: Resolver = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

/**
 * fetch() that checks the address at the moment it connects. Checking the name first is not enough: a
 * hostile name can answer with a public address for the check and a private one for the connection.
 */
export function publicFetch(resolve: Resolver = systemResolver, blocked: (ip: string) => boolean = isPrivateAddress): typeof fetch {
  const guarded: LookupFunction = (host, options, done) => {
    resolve(host).then((addrs) => {
      if (!addrs.length || addrs.some(blocked)) throw Object.assign(new Error("That host points to a private or reserved address."), { code: "private_address" });
      const all = addrs.map((address) => ({ address, family: isIP(address) }));
      if (options.all) done(null, all);
      else done(null, all[0]!.address, all[0]!.family);
    }).catch((e: NodeJS.ErrnoException) => done(e, "", 0));
  };
  const dispatcher = new Agent({ connect: { lookup: guarded }, keepAliveTimeout: 1_000 });
  return ((url: string | URL, init?: RequestInit) => undiciFetch(url, { ...(init as object), dispatcher })) as unknown as typeof fetch;
}
const systemFetch = publicFetch();

async function assertPublicUrl(raw: string, resolve: Resolver): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new GatewayError("bad_url", "Not a valid URL.");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new GatewayError("bad_url", "Only http and https pages can be fetched.");
  if (u.username || u.password) throw new GatewayError("bad_url", "URLs with credentials are refused.");
  if (u.port && !["80", "443"].includes(u.port)) throw new GatewayError("bad_url", "Only the standard web ports are allowed.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw new GatewayError("private_address", "Local and internal hosts are refused.");
  }
  const addrs = isIP(host) ? [host] : await resolve(host).catch(() => {
    throw new GatewayError("dns_failed", `Could not resolve ${host}.`);
  });
  if (!addrs.length || addrs.some(isPrivateAddress)) throw new GatewayError("private_address", "That host points to a private or reserved address.");
  return u;
}

export interface FetchedPage { url: string; finalUrl: string; title: string; text: string; truncated: boolean; reader?: "readability" | "docling" | "pdf.js" | "office" | "plain" }

const MAX_BYTES = 2_000_000;
/** Reports and papers are bigger than web pages. */
const MAX_PDF_BYTES = 20_000_000;
const MAX_TEXT = 60_000;

/** Fetch one public page as plain text. Redirects are followed by hand so every hop is checked. */
export async function safeFetch(raw: string, opts: { resolve?: Resolver; fetchImpl?: typeof fetch; timeoutMs?: number; readPdf?: PdfReader } = {}): Promise<FetchedPage> {
  const resolve = opts.resolve ?? systemResolver;
  const f = opts.fetchImpl ?? (opts.resolve ? publicFetch(resolve) : systemFetch);
  let current = await assertPublicUrl(raw, resolve);
  for (let hop = 0; hop < 4; hop++) {
    const res = await f(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      headers: { "user-agent": "RowjowCity-Research/0.1", accept: "text/html,text/plain,application/xhtml+xml,application/pdf;q=0.9,application/vnd.openxmlformats-officedocument.*;q=0.8,*/*;q=0.1" },
    }).catch((e: Error) => {
      if ((e.cause as { code?: string } | undefined)?.code === "private_address") throw new GatewayError("private_address", "That host points to a private or reserved address.");
      throw new GatewayError("fetch_failed", `Could not fetch the page: ${e.message}`);
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new GatewayError("fetch_failed", "Redirect without a location.");
      current = await assertPublicUrl(new URL(loc, current).toString(), resolve);
      continue;
    }
    if (!res.ok) throw new GatewayError("fetch_failed", `The page returned ${res.status}.`);
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    const pdfLike = type.includes("application/pdf") || (/application\/(octet-stream|x-pdf)|^$/.test(type) && /\.pdf$/i.test(current.pathname));
    if (pdfLike) {
      const bytes = await readCappedBytes(res, MAX_PDF_BYTES);
      if (!bytes) throw new GatewayError("too_large", `PDFs over ${MAX_PDF_BYTES / 1_000_000} MB are not read.`);
      if (!isPdf(bytes)) throw new GatewayError("unsupported_type", "The file says it is a PDF but is not one.");
      const name = decodeURIComponent(current.pathname.split("/").pop() || "document.pdf").replace(/[^\w.-]+/g, "_").slice(0, 100) || "document.pdf";
      const pdf = await (opts.readPdf ?? builtinPdfReader)(bytes, name);
      return { url: raw, finalUrl: current.toString(), title: pdf.title, text: pdf.text.slice(0, MAX_TEXT), truncated: pdf.text.length > MAX_TEXT, reader: pdf.reader };
    }
    const office = officeKind(type, current.pathname);
    if (office) {
      const bytes = await readCappedBytes(res, MAX_PDF_BYTES);
      if (!bytes) throw new GatewayError("too_large", `Files over ${MAX_PDF_BYTES / 1_000_000} MB are not read.`);
      let doc;
      try {
        doc = readOffice(bytes, office);
      } catch (e) {
        throw new GatewayError("unsupported_type", e instanceof OfficeError ? e.message : "The file could not be read.");
      }
      const name = decodeURIComponent(current.pathname.split("/").pop() || "").slice(0, 200);
      return { url: raw, finalUrl: current.toString(), title: doc.title || name, text: doc.text.slice(0, MAX_TEXT), truncated: doc.text.length > MAX_TEXT, reader: "office" };
    }
    if (!/text\/html|text\/plain|application\/xhtml/.test(type)) throw new GatewayError("unsupported_type", `Only web pages, plain text, PDFs and Word, PowerPoint or Excel files are read (got ${type || "unknown"}).`);
    const body = await readCapped(res, MAX_BYTES);
    const isHtml = !type.includes("text/plain");
    const title = isHtml ? decodeEntities((body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim()).slice(0, 300) : "";
    const full = isHtml ? readableText(body, current.toString()) : body;
    return { url: raw, finalUrl: current.toString(), title, text: full.slice(0, MAX_TEXT), truncated: full.length > MAX_TEXT, reader: isHtml ? "readability" : "plain" };
  }
  throw new GatewayError("fetch_failed", "Too many redirects.");
}

/** The whole body, or null when it is bigger than max (a cut-off PDF is useless). */
async function readCappedBytes(res: Response, max: number): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)));
}

/** Plain text from HTML: drops scripts, styles and navigation chrome; keeps paragraph breaks. */
export function htmlToText(html: string): string {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(head|script|style|noscript|svg|nav|footer|header|form|iframe|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(body)
    .split("\n")
    .map((l) => l.replace(/[ \t\r\f\v]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

/**
 * The article itself, without menus, cookie banners, sidebars or "related posts": Mozilla's
 * Readability (the engine behind Firefox Reader View, Apache-2.0) on a light DOM (linkedom, ISC).
 * Headings stay visible as "## " lines. Pages it can't read fall back to the plain strip.
 */
export function readableText(html: string, url = "https://example.org/"): string {
  try {
    const { document } = parseHTML(html);
    // Readability resolves links against the page address; linkedom has no URL of its own.
    if (!document.querySelector("base")) {
      const base = document.createElement("base");
      base.setAttribute("href", url);
      document.head?.appendChild(base);
    }
    const article = new Readability(document as unknown as Document, { charThreshold: 300 }).parse();
    const content = article?.content ?? "";
    if (article && (article.textContent ?? "").trim().length >= 300) {
      const marked = content.replace(/<h[1-6]\b[^>]*>/gi, (m) => `\n## ${m}`);
      return htmlToText(marked).replace(/^## \s*\n/gm, "## ");
    }
  } catch {
    // Fall through to the plain strip.
  }
  return htmlToText(html);
}
