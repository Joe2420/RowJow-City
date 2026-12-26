import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readPcm } from "./align.js";
import { type Mood, musicDir } from "./look.js";
import { checkTempo } from "./tempo.js";

/**
 * A fresh music track for every video, made on the owner's PC by ACE-Step 1.5
 * (MIT) on the graphics card (joe, 20 Dec 2026: "no music no catch"; he picked
 * local ACE-Step over the Kaggle notebook). The API server (`acestep-api`,
 * MUSIC_URL) runs beside the Town on 127.0.0.1; only the Town calls it.
 *
 * The track is saved into the music library (videos/music/<mood>_ace_<id>.wav)
 * with its beat times, so the normal library code stages it and joe can listen
 * to every track. Instrumental only: no lyrics, no voices.
 */

export interface MusicMaker {
  readonly enabled: boolean;
  /** Makes a track for a video and saves it to the library; returns its file, or null if it could not. */
  /** `brief`: the director's description of music for this video's topic; the mood's style is used without one. */
  make(mediaDir: string, mood: Mood, seconds: number, tag: string, brief?: string): Promise<string | null>;
}

export const noMusicMaker: MusicMaker = { enabled: false, make: async () => null };

/** Styles that sound like what short-form videos use now, per mood, with a tempo for the beat grid. */
export const STYLES: Record<Mood, { prompt: string; bpm: number }> = {
  upbeat: { bpm: 128, prompt: "catchy upbeat trap pop instrumental, punchy 808 bass, crisp hi-hats, snappy claps, bright synth lead hook, viral short-form video energy, clean modern mix" },
  tense: { bpm: 140, prompt: "dark phonk instrumental, distorted 808 cowbell melody, hard-hitting drift phonk drums, aggressive and confident, clean loud mix" },
  cinematic: { bpm: 120, prompt: "epic cinematic hybrid trailer beat, big punchy drums, deep braams, rising tension, modern hip-hop groove, instrumental" },
  inspiring: { bpm: 124, prompt: "uplifting motivational electronic pop instrumental, emotional piano hook, driving drums, big anthem chorus energy" },
  playful: { bpm: 118, prompt: "bouncy playful pop instrumental, plucky synths, groovy bass, handclaps, cheerful hook" },
  calm: { bpm: 85, prompt: "lofi chill hip hop instrumental, mellow electric piano, dusty drums, warm bass, relaxed" },
};

/**
 * Beat times (seconds) on the tempo the track was asked for, lined up with its
 * strongest hits: the grid offset with the most onset energy wins.
 */
export function beatGrid(samples: Float32Array, rate: number, bpm: number): number[] {
  const hop = Math.max(1, Math.round(rate / 100));
  const env: number[] = [];
  let prev = 0;
  for (let i = 0; i + hop <= samples.length; i += hop) {
    let s = 0;
    for (let k = i; k < i + hop; k++) s += samples[k]! * samples[k]!;
    const e = Math.sqrt(s / hop);
    env.push(Math.max(0, e - prev));
    prev = e;
  }
  const period = 6000 / bpm; // in 10 ms frames
  const look = Math.min(env.length, 2000);
  let best = 0;
  let bestSum = -1;
  for (let off = 0; off < period; off++) {
    let sum = 0;
    for (let t = off; t < look; t += period) sum += env[Math.round(t)] ?? 0;
    if (sum > bestSum) { bestSum = sum; best = off; }
  }
  const beats: number[] = [];
  for (let t = best; t < env.length; t += period) beats.push(Math.round(t) / 100);
  return beats;
}

/** The music model's caption from the director's brief: instrumental background music, mixed to sit under a voice. */
export function musicCaption(brief: string): string {
  return `${brief.replace(/\s+/g, " ").replace(/[.\s]+$/, "").slice(0, 300)}, instrumental, no vocals, background score for a short animated film, leaves room for a narrator, polished modern mix`;
}

/** A tempo the brief names ("90 bpm"), if any, within a sane range. */
export function briefBpm(brief: string): number | null {
  const m = /(\d{2,3})\s*bpm/i.exec(brief);
  const n = m ? Number(m[1]) : NaN;
  return n >= 60 && n <= 180 ? n : null;
}

export function aceStepMaker(baseUrl: string, opts: { fetchImpl?: typeof fetch; timeoutMs?: number; pollMs?: number } = {}): MusicMaker {
  const f = opts.fetchImpl ?? fetch;
  const url = (p: string) => new URL(p, baseUrl).toString();
  const post = async (p: string, body: unknown) => {
    const r = await f(url(p), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`${p} answered ${r.status}`);
    return (await r.json()) as { data?: unknown; error?: string | null };
  };
  return {
    enabled: true,
    async make(mediaDir, mood, seconds, tag, brief) {
      // 21 Dec evening: joe found the music "way off": a mood bucket gave a scrolling-at-night video
      // aggressive phonk. The director now writes a brief for this topic; the mood only sets the tempo.
      const style = brief ? { bpm: briefBpm(brief) ?? STYLES[mood].bpm, prompt: musicCaption(brief) } : STYLES[mood];
      const started = await post("/release_task", {
        prompt: style.prompt, lyrics: "[Instrumental]", bpm: style.bpm, audio_duration: Math.min(120, Math.max(15, Math.ceil(seconds) + 3)),
        inference_steps: 8, thinking: false, use_random_seed: true, batch_size: 1, audio_format: "wav", vocal_language: "en",
      });
      const id = (started.data as { task_id?: string } | undefined)?.task_id;
      if (!id) throw new Error(`The music maker did not start a job (${started.error ?? "no task id"}).`);
      const until = Date.now() + (opts.timeoutMs ?? 10 * 60_000);
      let file = "";
      while (Date.now() < until) {
        await new Promise((ok) => setTimeout(ok, opts.pollMs ?? 3000));
        const q = await post("/query_result", { task_id_list: [id] });
        const item = (q.data as Array<{ status: number; result: string }> | undefined)?.[0];
        if (!item || item.status === 0) continue;
        if (item.status !== 1) throw new Error("The music maker failed on this track.");
        file = (JSON.parse(item.result) as Array<{ file?: string }>)[0]?.file ?? "";
        break;
      }
      if (!file) throw new Error("The music maker took too long.");
      const audioUrl = file.startsWith("/v1/audio") || /^https?:/.test(file) ? new URL(file, baseUrl).toString() : url(`/v1/audio?path=${encodeURIComponent(file)}`);
      const r = await f(audioUrl, { signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`Could not fetch the new track (${r.status}).`);
      const wav = Buffer.from(await r.arrayBuffer());
      const pcm = readPcm(wav);
      if (!pcm) throw new Error("The music maker did not return a WAV file.");
      const dir = musicDir(mediaDir);
      mkdirSync(dir, { recursive: true });
      const out = path.join(dir, `${mood}_ace_${tag.replace(/[^a-z0-9]/gi, "").slice(0, 12)}.wav`);
      writeFileSync(out, wav);
      // The tempo asked for is checked against the track's own hits before cuts snap to it (off by double or a third happens).
      const tempo = checkTempo(pcm.samples, pcm.rate, style.bpm);
      writeFileSync(out.replace(/\.wav$/, ".json"), JSON.stringify({ beats: beatGrid(pcm.samples, pcm.rate, tempo.bpm), bpm: tempo.bpm, askedBpm: style.bpm, tempo, made: "ACE-Step 1.5 (MIT), on this PC", prompt: style.prompt }));
      return out;
    },
  };
}
