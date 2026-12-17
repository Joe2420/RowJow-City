import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { captionLines, speachesTranscriber, toMsWords, toSrt, wordTimings } from "../src/media/words.js";

const sec = [
  { word: " Bitcoin", start: 0.12, end: 0.5 }, { word: " broke", start: 0.48, end: 0.8 }, { word: " out", start: 0.8, end: 1.0 },
  { word: " today.", start: 1.0, end: 1.4 }, { word: " ", start: 1.4, end: 1.5 }, { word: " Watch", start: 2.5, end: 2.8 }, { word: " this.", start: 2.8, end: 3.2 },
];

describe("speech-to-text word timings (faster-whisper)", () => {
  it("turns seconds into whole milliseconds, in order and without overlaps", () => {
    expect(toMsWords(sec).slice(0, 3)).toEqual([{ word: "Bitcoin", start: 120, end: 500 }, { word: "broke", start: 500, end: 800 }, { word: "out", start: 800, end: 1000 }]);
    expect(toMsWords(sec)).toHaveLength(6);
  });

  it("makes short caption lines and an SRT file", () => {
    const lines = captionLines(toMsWords(sec));
    expect(lines.map((l) => l.word)).toEqual(["Bitcoin broke out today.", "Watch this."]);
    expect(toSrt(lines)).toBe("1\n00:00:00,120 --> 00:00:01,400\nBitcoin broke out today.\n\n2\n00:00:02,500 --> 00:00:03,200\nWatch this.\n");
    const many = Array.from({ length: 14 }, (_, i) => ({ word: `w${i}`, start: i * 200, end: i * 200 + 150 }));
    expect(captionLines(many).map((l) => l.word.split(" ").length)).toEqual([6, 6, 2]);
  });

  it("asks speaches for word timestamps, fetches the model once, and writes scene_<n>.words.json in ms", async () => {
    const calls: Array<{ url: string; form?: FormData }> = [];
    const fake = (async (url: string, init: { body?: FormData }) => {
      calls.push({ url, form: init.body });
      if (url.includes("/v1/models/")) return new Response("Model already exists", { status: 201 });
      return Response.json({ text: "Bitcoin broke out today. Watch this.", language: "en", words: sec });
    }) as unknown as typeof fetch;
    const t = speachesTranscriber("http://127.0.0.1:8001", "Systran/faster-whisper-small", { fetchImpl: fake });
    const dir = mkdtempSync(path.join(tmpdir(), "words-"));
    try {
      const r = await wordTimings(t, new Uint8Array([1, 2, 3]), dir, 2, "en");
      await t.transcribe(new Uint8Array([1]), "b.wav");
      expect(calls.map((c) => c.url)).toEqual([
        "http://127.0.0.1:8001/v1/models/Systran/faster-whisper-small",
        "http://127.0.0.1:8001/v1/audio/transcriptions",
        "http://127.0.0.1:8001/v1/audio/transcriptions",
      ]);
      const form = calls[1]!.form!;
      expect([form.get("model"), form.get("response_format"), form.get("timestamp_granularities[]"), form.get("language")]).toEqual(["Systran/faster-whisper-small", "verbose_json", "word", "en"]);
      expect(path.basename(r.file)).toBe("scene_2.words.json");
      expect(JSON.parse(readFileSync(r.file, "utf8"))[0]).toEqual({ word: "Bitcoin", start: 120, end: 500 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("says clearly when the model cannot be fetched", async () => {
    const fake = (async () => new Response("nope", { status: 404 })) as unknown as typeof fetch;
    await expect(speachesTranscriber("http://127.0.0.1:8001", "x/y", { fetchImpl: fake }).transcribe(new Uint8Array([1]), "a.wav")).rejects.toThrow(/Could not get the speech model x\/y \(404\)/);
  });
});
