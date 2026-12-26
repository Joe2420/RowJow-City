import type { Config } from "./config.js";

/** One helper program or key the Town uses. `url` is checked; `set` only says whether a key is there. */
export type Service = { name: string; for: string } & ({ url: string | null } | { set: boolean });
export interface ServiceState { name: string; for: string; state: "running" | "not running" | "off" | "set" | "not set" }

/** The addresses come from the .env only, never from a request. Keys are never returned. */
export function servicesOf(c: Config, env: NodeJS.ProcessEnv = process.env): Service[] {
  const media = c.MEDIA === "docker";
  return [
    { name: "Anthropic key", for: "all paid agent work", set: !!c.ANTHROPIC_API_KEY },
    { name: "Web search (SearXNG)", for: "Research", url: c.SEARXNG_URL ?? null },
    { name: "Trades feed", for: "the Trading Lab", set: !!(env.TRADES_FEED_URL && env.TRADES_FEED_TOKEN) },
    { name: "Voice (Kokoro)", for: "videos", url: media ? c.VOICE_URL : null },
    { name: "Speech to text (Whisper)", for: "captions", url: media ? c.WHISPER_URL : null },
    { name: "Local writer (Ollama)", for: "scripts from a topic", url: media ? c.OLLAMA_URL ?? null : null },
    { name: "Pictures (ComfyUI)", for: "videos", url: media ? c.COMFY_URL ?? null : null },
    { name: "Expressive voice (Chatterbox)", for: "videos", url: media ? c.EXPRESSIVE_VOICE_URL ?? null : null },
    { name: "Music (ACE-Step)", for: "videos", url: media ? c.MUSIC_URL ?? null : null },
    { name: "Stock footage key", for: "videos", set: !!(c.PIXABAY_API_KEY || c.PEXELS_API_KEY) },
    { name: "Buffer key", for: "posting the channel's videos", set: !!c.BUFFER_API_KEY },
    { name: "YouTube key", for: "the weekly trend study", set: !!env.YOUTUBE_API_KEY },
  ];
}

/** Any answer at all, even an error page, means the program is running. */
export async function checkServices(list: Service[], timeoutMs = 2000): Promise<ServiceState[]> {
  return Promise.all(list.map(async (s): Promise<ServiceState> => {
    const base = { name: s.name, for: s.for };
    if ("set" in s) return { ...base, state: s.set ? "set" : "not set" };
    if (!s.url) return { ...base, state: "off" };
    try {
      const res = await fetch(s.url, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
      await res.body?.cancel();
      return { ...base, state: "running" };
    } catch {
      return { ...base, state: "not running" };
    }
  }));
}
