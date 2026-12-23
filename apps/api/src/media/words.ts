import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Word timings and captions from speech, with faster-whisper (MIT) served
 * by speaches (MIT) on the CPU: `pnpm whisper:up`, WHISPER_URL. Kokoro
 * narration already comes with timings; this covers audio that doesn't:
 * the owner's own filmed clips, voice-overs and stock clips with speech.
 *
 * Word timings are written as scene_<n>.words.json in MILLISECONDS, the
 * same shape speakTimed writes and the renderers read:
 * [{ "word": "Hello", "start": 120, "end": 480 }].
 */

/** p: how sure the listener was of the word (0 to 1), when it says so. */
export interface TimedWord { word: string; start: number; end: number; p?: number }
export interface Transcript { text: string; language: string | null; words: TimedWord[] }

export interface Transcriber {
  readonly enabled: boolean;
  transcribe(audio: Uint8Array, fileName: string, language?: string): Promise<Transcript>;
}

export const noTranscriber: Transcriber = {
  enabled: false,
  transcribe: async () => { throw new Error("Speech-to-text is off. Run `pnpm whisper:up` and set WHISPER_URL in .env."); },
};

/** Largest file sent for transcription (a few minutes of video). */
export const MAX_AUDIO_BYTES = 300_000_000;

/** Seconds (OpenAI-style verbose_json) to whole milliseconds, in order, without overlaps or empty words. */
export function toMsWords(words: ReadonlyArray<{ word: string; start: number; end: number; probability?: number }>): TimedWord[] {
  const out: TimedWord[] = [];
  for (const w of words) {
    const word = w.word.trim();
    if (!word || !Number.isFinite(w.start) || !Number.isFinite(w.end)) continue;
    const start = Math.max(0, Math.round(w.start * 1000), out.at(-1)?.end ?? 0);
    out.push({ word, start, end: Math.max(start + 1, Math.round(w.end * 1000)), ...(typeof w.probability === "number" ? { p: Math.round(w.probability * 100) / 100 } : {}) });
  }
  return out;
}

export function speachesTranscriber(baseUrl: string, model: string, opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Transcriber {
  const f = opts.fetchImpl ?? fetch;
  const url = (p: string) => new URL(p, baseUrl).toString();
  let installed = false;
  return {
    enabled: true,
    async transcribe(audio, fileName, language) {
      if (audio.byteLength > MAX_AUDIO_BYTES) throw new Error(`Files over ${MAX_AUDIO_BYTES / 1_000_000} MB are not transcribed.`);
      // speaches downloads a model once on request (200 = downloaded now, 201 = already there).
      if (!installed) {
        const r = await f(url(`/v1/models/${model}`), { method: "POST", signal: AbortSignal.timeout(30 * 60_000) });
        if (r.status !== 200 && r.status !== 201) throw new Error(`Could not get the speech model ${model} (${r.status}).`);
        installed = true;
      }
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(audio)]), fileName);
      form.append("model", model);
      form.append("response_format", "verbose_json");
      form.append("timestamp_granularities[]", "word");
      form.append("vad_filter", "true");
      if (language) form.append("language", language);
      const res = await f(url("/v1/audio/transcriptions"), { method: "POST", body: form, signal: AbortSignal.timeout(opts.timeoutMs ?? 20 * 60_000) });
      if (!res.ok) throw new Error(`Speech-to-text failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
      const j = (await res.json()) as { text?: string; language?: string; words?: Array<{ word: string; start: number; end: number; probability?: number }> };
      return { text: (j.text ?? "").trim(), language: j.language ?? null, words: toMsWords(j.words ?? []) };
    },
  };
}

/** Writes scene_<n>.words.json (ms) into a render job folder and returns its path. */
export async function wordTimings(t: Transcriber, audio: Uint8Array, dir: string, scene: number, language?: string): Promise<{ file: string; words: TimedWord[] }> {
  const { words } = await t.transcribe(audio, `scene_${scene}.wav`, language);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `scene_${scene}.words.json`);
  writeFileSync(file, JSON.stringify(words));
  return { file, words };
}

/**
 * Short caption lines for vertical video: at most `maxWords` words and
 * `maxMs` per line, and a new line after a sentence end or a long pause.
 */
export function captionLines(words: readonly TimedWord[], maxWords = 6, maxMs = 2800, pauseMs = 600): TimedWord[] {
  const lines: TimedWord[] = [];
  let cur: TimedWord[] = [];
  const flush = () => {
    if (cur.length) lines.push({ word: cur.map((w) => w.word).join(" "), start: cur[0]!.start, end: cur.at(-1)!.end });
    cur = [];
  };
  for (const w of words) {
    const prev = cur.at(-1);
    if (prev && (cur.length >= maxWords || w.end - cur[0]!.start > maxMs || w.start - prev.end > pauseMs || /[.!?…]$/.test(prev.word))) flush();
    cur.push(w);
  }
  flush();
  return lines;
}

function stamp(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor(ms / 60_000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  const pad = (n: number, k = 2) => String(n).padStart(k, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

/** SubRip captions, which YouTube, TikTok, Instagram and every editor accept. */
export function toSrt(lines: readonly TimedWord[]): string {
  return lines.map((l, i) => `${i + 1}\n${stamp(l.start)} --> ${stamp(l.end)}\n${l.word}\n`).join("\n");
}
