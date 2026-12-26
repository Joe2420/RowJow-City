import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelPost, ChannelView } from "../src/api";
import { Channel, channelStatus, deliveryText } from "../src/console/Channel";

const post = (o: Partial<ChannelPost> = {}): ChannelPost => ({ id: "p1", taskId: "t1", version: 1, voice: "rex", title: "Do this first", caption: "Try it.", hashtags: ["calm"], goesAt: "2099-01-05T17:00:00.000Z", lookFirst: null, approved: false, mayGoOut: true, deliveries: [], results: [], ...o });
const view = (o: Partial<ChannelView> = {}): ChannelView => ({
  connected: true, making: false, canMake: true, posts: [post()], topics: [], ready: [],
  settings: { autoPublish: true, autoMake: true, platforms: ["tiktok"], days: [1, 3, 5], postTime: "18:00", timezone: "Europe/Luxembourg", theme: "x", keepReady: 3, makeFrom: 4, makeTo: 9 },
  service: { at: "2026-12-26T00:00:00Z", accounts: [{ platform: "tiktok", name: "town", ok: true, problem: null }], error: null }, ...o,
});
let now: ChannelView;
const sent: Array<[string, string, unknown]> = [];
beforeEach(() => {
  now = view(); sent.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") sent.push([method, url, init?.body ? JSON.parse(String(init.body)) : undefined]);
    return new Response(JSON.stringify(method === "GET" ? now : { ok: true, ...(url.endsWith("/cancel") ? { warning: "Delete it in Buffer too." } : {}) }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the channel page", () => {
  it("says in one line what to do next", () => {
    expect(channelStatus(view({ connected: false }))).toMatch(/BUFFER_API_KEY/);
    expect(channelStatus(view({ service: { at: "", accounts: [], error: null } }))).toMatch(/connect TikTok in Buffer/);
    expect(channelStatus(view({ service: { at: "", accounts: [], error: "Buffer doesn't accept the API key." } }))).toMatch(/can't be posted/);
    expect(channelStatus(view())).toMatch(/Next video: "Do this first".*(18:00|06:00).*Nothing for you to do/);
    expect(channelStatus(view({ posts: [post({ mayGoOut: false })] }))).toMatch(/No video is planned yet/);
    expect(deliveryText(post({ deliveries: [{ platform: "tiktok", status: "waiting", error: "No internet", url: null, dueAt: null, postedAt: null }] }), "UTC")).toEqual(["TikTok didn't work yet, the Town tries again: No internet"]);
  });
  it("switches posting off, cancels a video, and passes on what the Town warns about", async () => {
    render(<Channel />);
    fireEvent.click(await screen.findByLabelText("Post by itself"));
    await waitFor(() => expect(sent).toContainEqual(["PUT", "/api/channel/settings", { autoPublish: false }]));
    await waitFor(() => expect(screen.getByLabelText("Cancel: Do this first")).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByLabelText("Cancel: Do this first"));
    await screen.findByText("Delete it in Buffer too.");
  });
  it("shows a risky video with the reason and an Approve button, and changes its words", async () => {
    now = view({ posts: [post({ mayGoOut: false, lookFirst: "it touches a sensitive subject" })] });
    render(<Channel />);
    await screen.findByText(/watch this one first: it touches a sensitive subject/);
    fireEvent.click(screen.getByLabelText("Approve: Do this first"));
    await waitFor(() => expect(sent).toContainEqual(["POST", "/api/channel/posts/p1/approve", {}]));
    await waitFor(() => expect(screen.getByLabelText("Change: Do this first")).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByLabelText("Change: Do this first"));
    fireEvent.change(screen.getByLabelText("Hashtags"), { target: { value: "#calm focus" } });
    fireEvent.click(screen.getByText("Save"));
    // The date was not touched, so it isn't sent.
    await waitFor(() => expect(sent.at(-1)).toEqual(["PATCH", "/api/channel/posts/p1", { title: "Do this first", caption: "Try it.", hashtags: ["calm", "focus"] }]));
  });
});
