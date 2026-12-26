import { basename } from "node:path";
import { readFile } from "node:fs/promises";

/**
 * Posting through Buffer (buffer.com), the posting service joe chose on 26 Dec 2026. TikTok does not accept
 * an app that only uploads to its maker's own account, so the Town hands its videos to a service TikTok has
 * approved. joe signs in to TikTok at Buffer; the Town only holds a Buffer API key from .env.
 * The queries follow Buffer's own command line tool (@bufferapp/cli 3.1.0).
 */
export type Platform = "tiktok" | "youtube";
export interface Account { id: string; platform: Platform; name: string; ok: boolean; problem: string | null }
export interface NewPost { accountId: string; platform: Platform; assetId: string; text: string; title: string; dueAt: Date }
export interface ServicePost {
  id: string; text: string; dueAt: string | null; status: string; url: string | null; sentAt: string | null; error: string | null;
  metrics: { views: number | null; likes: number | null; comments: number | null; shares: number | null };
}

export interface Publisher {
  readonly enabled: boolean;
  accounts(): Promise<Account[]>;
  /** Sends the video file; nothing is posted yet. Returns the file's id at the service. */
  upload(file: string): Promise<string>;
  /** Schedules a public post. Throws Refused when it surely was not made; any other error means "not known". */
  schedule(p: NewPost): Promise<string>;
  /** null when the service no longer has it. */
  get(id: string): Promise<ServicePost | null>;
  /** Posts made on an account since a moment, to find one whose answer was lost. */
  since(accountId: string, from: Date): Promise<ServicePost[]>;
  /** Takes back a scheduled post. Already gone counts as done. */
  remove(id: string): Promise<void>;
}

/** The service answered, and the answer is no: nothing was made. */
export class Refused extends Error {
  /** later: trying again can help (a limit). */
  constructor(message: string, readonly later = false) { super(message); }
}

const off = async (): Promise<never> => { throw new Refused("No posting service is set up (BUFFER_API_KEY)."); };
export const noPublisher: Publisher = { enabled: false, accounts: off, upload: off, schedule: off, get: off, since: off, remove: off };

const API = "https://api.buffer.com/graphql";
const UPLOADS = "https://uploads.buffer.com/uploads";
/** The size Buffer's upload service works in. */
const PART = 8 * 1024 * 1024;
const POST = "id text dueAt status externalLink sentAt error { message } metrics { type value }";

type Raw = Record<string, any>;
function asPost(p: Raw): ServicePost {
  const metric = (...types: string[]): number | null => {
    for (const t of types) {
      const v = (p.metrics as Raw[] | null)?.find((m) => m.type === t)?.value;
      if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.round(v));
    }
    return null;
  };
  return {
    id: String(p.id), text: String(p.text ?? ""), dueAt: p.dueAt ?? null, status: String(p.status ?? ""), url: p.externalLink ?? null, sentAt: p.sentAt ?? null, error: p.error?.message ?? null,
    metrics: { views: metric("views"), likes: metric("likes", "reactions"), comments: metric("comments"), shares: metric("shares") },
  };
}

export function bufferPublisher(key: string, f: typeof fetch = fetch, timeoutMs = 60_000): Publisher {
  const auth = { authorization: `Bearer ${key}` };
  let organization: string | null = null;

  async function refusal(r: Response, what: string): Promise<Error> {
    const text = (await r.text().catch(() => "")).trim();
    if (r.status === 401) return new Refused("Buffer doesn't accept the API key. Make a new one and put it in .env as BUFFER_API_KEY.");
    if (r.status === 403) return new Refused(`Buffer refused ${what}: the API key is missing a permission. It needs to read and write posts and assets, and read the account.`);
    if (r.status === 429) return new Refused("Buffer's limit is reached for now. The Town tries again later.", true);
    if (r.status >= 500) return new Error(`Buffer had a problem (${r.status}) with ${what}.`);
    return new Refused(`Buffer refused ${what} (${r.status})${text && !text.startsWith("<") ? `: ${text.slice(0, 200)}` : ""}`);
  }

  async function ask(what: string, query: string, variables: Raw = {}): Promise<Raw> {
    const r = await f(API, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw await refusal(r, what);
    const j = (await r.json()) as { data?: Raw | null; errors?: Array<{ message: string }> };
    if (j.errors?.length) throw new Error(`Buffer answered: ${j.errors[0]!.message.slice(0, 300)}`);
    return j.data ?? {};
  }

  async function org(): Promise<string> {
    if (organization) return organization;
    const d = await ask("the account", "query Account { account { id organizations { id } } }");
    const id = d.account?.organizations?.[0]?.id;
    if (!id) throw new Refused("The Buffer account has no organization yet. Finish Buffer's sign-up first.");
    return (organization = String(id));
  }

  return {
    enabled: true,

    async accounts() {
      const d = await ask("the list of accounts", "query Channels($input: ChannelsInput!) { channels(input: $input) { id name service isDisconnected isLocked isQueuePaused } }", { input: { organizationId: await org() } });
      return ((d.channels ?? []) as Raw[]).filter((c) => c.service === "tiktok" || c.service === "youtube").map((c) => {
        const problem = c.isDisconnected ? "is no longer connected: connect it again in Buffer" : c.isLocked ? "is locked in Buffer" : c.isQueuePaused ? "is paused in Buffer" : null;
        return { id: String(c.id), platform: c.service as Platform, name: String(c.name ?? ""), ok: !problem, problem };
      });
    },

    // The tus upload protocol: the first request carries the first part, the last answer names the stored file.
    async upload(file) {
      const data = await readFile(file);
      const meta = Object.entries({ filename: basename(file), organizationId: await org() }).map(([k, v]) => `${k} ${Buffer.from(v).toString("base64")}`).join(",");
      const tus = { ...auth, "tus-resumable": "1.0.0", "content-type": "application/offset+octet-stream" };
      const send = (url: string, method: string, headers: Record<string, string>, from: number) =>
        f(url, { method, headers: { ...tus, ...headers }, body: new Uint8Array(data.subarray(from, from + PART)), redirect: "error", signal: AbortSignal.timeout(5 * 60_000) });
      let r = await send(UPLOADS, "POST", { "upload-length": String(data.length), "upload-metadata": meta }, 0);
      if (!r.ok) throw await refusal(r, "the video");
      const url = new URL(r.headers.get("location") ?? "", UPLOADS);
      let at = Number(r.headers.get("upload-offset") ?? 0);
      while (at < data.length) {
        // The key only ever goes to Buffer's own upload address.
        if (url.origin !== new URL(UPLOADS).origin) throw new Error("Buffer sent an unexpected upload address.");
        r = await send(url.toString(), "PATCH", { "upload-offset": String(at) }, at);
        if (!r.ok) throw await refusal(r, "the video");
        const next = Number(r.headers.get("upload-offset"));
        if (!(next > at)) throw new Error("The upload to Buffer did not move on.");
        at = next;
      }
      const stored = (await r.json().catch(() => null)) as { id?: string } | null;
      if (!stored?.id) throw new Error("Buffer took the video but did not name it.");
      return stored.id;
    },

    async schedule(p) {
      const d = await ask("the post", `mutation CreatePost($input: CreatePostInput!) { createPost(input: $input) { __typename
        ... on PostActionSuccess { post { id } }
        ... on NotFoundError { message } ... on UnauthorizedError { message } ... on UnexpectedError { message }
        ... on RestProxyError { message } ... on LimitReachedError { message } ... on InvalidInputError { message } } }`, {
        input: {
          channelId: p.accountId, schedulingType: "automatic", mode: "customScheduled", dueAt: p.dueAt.toISOString(), text: p.text, aiAssisted: true,
          assets: [{ video: { id: p.assetId } }],
          // Every video is made by AI, so every post says so.
          metadata: p.platform === "tiktok" ? { tiktok: { isAiGenerated: true } }
            : { youtube: { title: p.title, categoryId: "26", type: "short", privacy: "public", madeForKids: false, isAiGenerated: true } },
        },
      });
      const out = d.createPost as Raw | undefined;
      if (out?.post?.id) return String(out.post.id);
      // Buffer's "unexpected" and "proxy" errors don't say whether the post was made.
      if (!out || ["UnexpectedError", "RestProxyError"].includes(out.__typename)) throw new Error(`Buffer had a problem with the post: ${String(out?.message ?? "no answer").slice(0, 300)}`);
      throw new Refused(`Buffer refused the post: ${String(out.message ?? out.__typename).slice(0, 300)}`, out.__typename === "LimitReachedError");
    },

    async get(id) {
      try {
        const d = await ask("a post", `query Post($input: PostInput!) { post(input: $input) { ${POST} } }`, { input: { id } });
        return d.post ? asPost(d.post) : null;
      } catch (e) {
        if (/not found/i.test((e as Error).message)) return null;
        throw e;
      }
    },

    async since(accountId, from) {
      const out: ServicePost[] = [];
      let after: string | null = null;
      for (let page = 0; page < 5; page++) {
        const d: Raw = await ask("the posts", `query Posts($after: String, $first: Int, $input: PostsInput!) { posts(after: $after, first: $first, input: $input) { edges { node { ${POST} } } pageInfo { hasNextPage endCursor } } }`,
          { after, first: 50, input: { organizationId: await org(), filter: { channelIds: [accountId], createdAt: { start: from.toISOString() } } } });
        out.push(...((d.posts?.edges ?? []) as Raw[]).map((e) => asPost(e.node)));
        if (!d.posts?.pageInfo?.hasNextPage) return out;
        after = d.posts.pageInfo.endCursor;
      }
      throw new Error("Buffer lists too many posts to be sure.");
    },

    async remove(id) {
      const d = await ask("taking back a post", "mutation DeletePost($input: DeletePostInput!) { deletePost(input: $input) { __typename ... on DeletePostSuccess { id } ... on VoidMutationError { message } } }", { input: { id } });
      const out = d.deletePost as Raw | undefined;
      if (out?.id || /not found/i.test(String(out?.message ?? ""))) return;
      throw new Error(`Buffer did not take the post back: ${String(out?.message ?? "no answer").slice(0, 200)}`);
    },
  };
}
