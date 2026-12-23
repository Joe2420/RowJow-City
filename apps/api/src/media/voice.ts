/**
 * Narration for Video and Media (Phase 7): Kokoro-82M (Apache-2.0), served on
 * the owner's PC by Kokoro-FastAPI on 127.0.0.1 (`pnpm media:up`). Runs on
 * the CPU; no audio leaves the machine.
 */

import { spoken } from "./clean.js";

/** Voices the Producer may pick from (Kokoro's English voices). */
export const VOICES = ["af_heart", "af_bella", "am_michael", "am_adam", "bf_emma", "bm_george"] as const;
export type VoiceName = (typeof VOICES)[number];
export const VOICE_LICENCE = "Kokoro-82M voice model, Apache-2.0";

export class MediaError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export interface Voice {
  readonly enabled: boolean;
  /** Speech for one scene as a WAV file. */
  speak(text: string, voice: VoiceName): Promise<Buffer>;
  /** Speech plus word timings (ms), when the service offers them. */
  speakTimed?(text: string, voice: VoiceName): Promise<{ wav: Buffer; words: Array<{ word: string; start: number; end: number }> | null }>;
}

export class KokoroVoice implements Voice {
  readonly enabled = true;
  constructor(private readonly url: string, private readonly timeoutMs = 180_000) {}
  async speak(text: string, voice: VoiceName): Promise<Buffer> {
    let r: Response;
    try {
      r = await fetch(`${this.url.replace(/\/$/, "")}/v1/audio/speech`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "kokoro", input: spoken(text), voice, response_format: "wav", speed: 1, stream: false }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new MediaError("voice_unavailable", `The voice service at ${this.url} did not answer (${(e as Error).message}). Start it with: corepack pnpm media:up`);
    }
    if (!r.ok) throw new MediaError("voice_failed", `The voice service answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const buf = Buffer.from(await r.arrayBuffer());
    wavDurationMs(buf); // throws if this is not a usable WAV
    return buf;
  }

  /** Kokoro-FastAPI's captioned speech gives word timings for word-by-word captions. Falls back to plain speech. */
  async speakTimed(text: string, voice: VoiceName): Promise<{ wav: Buffer; words: Array<{ word: string; start: number; end: number }> | null }> {
    try {
      const r = await fetch(`${this.url.replace(/\/$/, "")}/dev/captioned_speech`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "kokoro", input: spoken(text), voice, response_format: "wav", speed: 1, stream: false }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (r.ok) {
        const j = await r.json() as { audio?: string; timestamps?: Array<Record<string, unknown>> };
        const wav = j.audio ? Buffer.from(j.audio, "base64") : null;
        if (wav) {
          wavDurationMs(wav);
          const words = (j.timestamps ?? []).map((t) => ({
            word: String(t.word ?? t.text ?? "").trim(),
            start: Math.round(Number(t.start_time ?? t.start ?? 0) * 1000),
            end: Math.round(Number(t.end_time ?? t.end ?? 0) * 1000),
          })).filter((w) => w.word && Number.isFinite(w.start) && w.end >= w.start);
          return { wav, words: words.length ? words : null };
        }
      }
    } catch { /* fall back below */ }
    return { wav: await this.speak(text, voice), words: null };
  }
}

export const disabledVoice: Voice = {
  enabled: false,
  speak: async () => { throw new MediaError("voice_off", "No voice service configured (MEDIA=off)."); },
};

/** Length of a PCM WAV file, from its header. Tolerates streamed files whose data size is left open. */
export function wavDurationMs(buf: Buffer): number {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new MediaError("bad_audio", "The voice service did not return a WAV file.");
  let off = 12;
  let byteRate = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "fmt ") byteRate = buf.readUInt32LE(off + 16);
    if (id === "data") {
      if (!byteRate) break;
      const bytes = Math.min(size, buf.length - off - 8);
      return Math.round((bytes / byteRate) * 1000);
    }
    off += 8 + size + (size % 2);
  }
  throw new MediaError("bad_audio", "The WAV file has no audio data.");
}

/** A silent WAV (16-bit mono, 24 kHz): for tests and the scripted voice. */
export function silentWav(ms: number, rate = 24_000): Buffer {
  const samples = Math.round((ms / 1000) * rate);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii"); h.writeUInt32LE(36 + samples * 2, 4); h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii"); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii"); h.writeUInt32LE(samples * 2, 40);
  return Buffer.concat([h, Buffer.alloc(samples * 2)]);
}

/**
 * Narration with emotion (joe, 21 Dec: "more emotion to what he is saying, not bland"): Chatterbox
 * (MIT) on the owner's GPU, served by sandbox/voice/server.py. Each scene gets the director's emotion
 * as an exaggeration setting. Only the built-in voice or voices the owner owns or has consent for.
 */
export interface ExpressiveVoice {
  readonly enabled: boolean;
  up(): Promise<boolean>;
  speak(text: string, s: { exaggeration: number; cfg_weight: number; temperature: number; seed?: number; instruct?: string; speaker?: string; voice?: string }): Promise<Buffer>;
  /** Gives the graphics card back at once. */
  free?(): Promise<void>;
  /** Makes sure the server has narrator voice `name`, sending it the reference clip `reference()` makes if not; false if it could not. */
  prepareVoice?(name: string, reference: () => Promise<Buffer>): Promise<boolean>;
}
export const noExpressiveVoice: ExpressiveVoice = { enabled: false, up: async () => false, speak: async () => { throw new MediaError("voice_off", "No expressive voice is set up."); } };

export function chatterboxVoice(baseUrl: string, fetchImpl: typeof fetch = fetch): ExpressiveVoice {
  const url = (p: string) => new URL(p, baseUrl).toString();
  return {
    enabled: true,
    async free() { await fetchImpl(url("/free"), { method: "POST", signal: AbortSignal.timeout(20_000) }).catch(() => undefined); },
    async up() { try { return (await fetchImpl(url("/health"), { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; } },
    async prepareVoice(name, reference) {
      try {
        const have = (await (await fetchImpl(url("/voices"), { signal: AbortSignal.timeout(5000) })).json()) as { voices?: string[] };
        if (have.voices?.includes(name)) return true;
        const r = await fetchImpl(url(`/voices/${encodeURIComponent(name)}`), { method: "PUT", headers: { "content-type": "audio/wav" }, body: new Uint8Array(await reference()), signal: AbortSignal.timeout(30_000) });
        return r.ok;
      } catch { return false; }
    },
    async speak(text, s) {
      const r = await fetchImpl(url("/tts"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken(text), seed: 7, ...s }), signal: AbortSignal.timeout(5 * 60_000) });
      if (!r.ok) throw new MediaError("voice_failed", `The expressive voice answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
      return Buffer.from(await r.arrayBuffer());
    },
  };
}

/** Share of the script's words the listener did not hear as written (0 = perfect), after both are normalised. */
export function wordErrorRate(script: string, heard: string): number {
  const norm = (t: string) => spoken(t).toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
  const a = norm(script), b = norm(heard);
  if (!a.length) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]! / a.length;
}

/** The words that were heard as written but not said clearly: the listener was unsure (under 0.5) or the word was swallowed (too short for its
 *  syllables). Same limits as the motion studio (sandbox/motion/pronounce.py). Times in milliseconds; words without a certainty are not judged on it. */
export function unclearWords(script: string, heard: ReadonlyArray<{ word: string; start: number; end: number; p?: number }>): string[] {
  const bare = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
  const written = new Set(script.split(/\s+/).map(bare).filter(Boolean));
  const syllables = (w: string) => Math.max(1, (w.match(/[aeiouy]+/g)?.length ?? 1) - (/[^aeiouyl]es?$/.test(w) && (w.match(/[aeiouy]+/g)?.length ?? 1) > 1 ? 1 : 0));
  return heard.filter((h) => {
    const w = bare(h.word);
    if (!written.has(w)) return false; // misheard: the word error rate counts it
    return (h.p !== undefined && h.p < 0.5) || (h.end - h.start) / syllables(w) < (w.length <= 3 ? 50 : 85);
  }).map((h) => h.word.trim().replace(/[.,!?]+$/, ""));
}

/**
 * A take is listened back by speech-to-text; a garbled one (a skipped, slurred or made-up word, the
 * "he has a stroke" moment joe heard on 21 Dec) is recorded again with another seed. The best take wins.
 */
export async function checkedTake(
  voice: ExpressiveVoice, ears: { enabled: boolean; transcribe(a: Uint8Array, name: string, lang?: string): Promise<{ text: string; words?: Array<{ word: string; start: number; end: number; p?: number }> }> },
  text: string, s: { exaggeration: number; cfg_weight: number; temperature: number; instruct?: string; speaker?: string; voice?: string }, opts: { tries?: number; good?: number } = {},
): Promise<{ wav: Buffer; wer: number | null; takes: number; heard?: Array<{ word: string; start: number; end: number; p?: number }> }> {
  const seeds = [7, 21, 42, 77].slice(0, opts.tries ?? 3);
  let best: { wav: Buffer; wer: number | null; heard?: Array<{ word: string; start: number; end: number; p?: number }> } | null = null;
  for (const [k, seed] of seeds.entries()) {
    // Each retake is a touch calmer: wild takes are the ones that slur.
    const wav = await voice.speak(text, { ...s, seed, exaggeration: Math.max(0.3, s.exaggeration - k * 0.1) });
    if (!ears.enabled) return { wav, wer: null, takes: 1 };
    let wer: number;
    let heard: Array<{ word: string; start: number; end: number; p?: number }> | undefined;
    try { const t = await ears.transcribe(wav, "take.wav", "en"); wer = wordErrorRate(text, t.text); heard = t.words; } catch { return { wav: best?.wav ?? wav, wer: best?.wer ?? null, takes: k + 1, ...(best?.heard ? { heard: best.heard } : {}) }; }
    if (!best || best.wer === null || wer < best.wer) best = { wav, wer, ...(heard ? { heard } : {}) };
    if (wer <= (opts.good ?? 0.1)) return { ...best, takes: k + 1 };
  }
  return { ...best!, takes: seeds.length };
}
