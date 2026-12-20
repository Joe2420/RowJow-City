import { useEffect, useState } from "react";
import { api, type MediaLibrary, type OwnScene } from "../api";
import { useTown } from "../store";

/**
 * "Make a video from my own script" (joe, 17 Dec 2026): joe types the lines, the Town finds the
 * footage, voices it, adds music, cuts and captions, and scores it. No model call, so it works
 * while the month's credits are used up. Nothing is posted.
 */
export function parseScript(text: string): OwnScene[] {
  // Markdown marks ("# Heading", "**bold**", bullets) and hashtag-only lines are for posts, not the video.
  const tidy = (l: string) => l.replace(/^#{1,6}\s*/, "").replace(/^(?:[-+•>]|\d+[.)])\s+/, "").replace(/\*\*([^*]+)\*\*/g, "*$1*").trim();
  const tagsOnly = (l: string) => /^(?:#[\p{L}\p{N}_]+[\s,]*){2,}$/u.test(l);
  return text.split(/\n\s*\n/).map((block) => block.split("\n").map((l) => l.trim()).filter((l) => l && !tagsOnly(l)).map(tidy).filter(Boolean)).filter((l) => l.length).map((lines) => {
    const footage = lines.find((l) => /^footage:/i.test(l))?.replace(/^footage:\s*/i, "");
    const rest = lines.filter((l) => !/^footage:/i.test(l));
    const heading = rest[0] ?? "";
    const narration = rest.slice(1).join(" ") || heading;
    return { heading: heading.slice(0, 120), narration, ...(footage ? { footage: footage.slice(0, 120) } : {}) };
  });
}

const EXAMPLE = "Stop losing on breakouts\nMost breakouts fail. Here is the one filter that saves you.\nfootage: trader screen night\n\nWait for the retest\nLet price come back to the level before you enter.";

export function OwnScript() {
  const [lib, setLib] = useState<MediaLibrary | null>(null);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [voice, setVoice] = useState("am_michael");
  const [music, setMusic] = useState("auto");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const setError = useTown((s) => s.setError);
  const select = useTown((s) => s.select);
  const refresh = useTown((s) => s.refresh);
  useEffect(() => { api.mediaLibrary().then(setLib, () => undefined); }, []);
  const scenes = parseScript(text);
  const short = scenes.find((s) => s.narration.length < 20);
  const make = async () => {
    setBusy(true);
    setNote("");
    try {
      const r = await api.ownScriptVideo({ title: title.trim(), voice, music, scenes });
      setNote("Started. Making the video takes about 3 minutes; it opens here when it's ready. You can keep using the Town meanwhile.");
      await refresh(["tasks"]);
      select({ kind: "task", id: r.taskId });
      // Wait for the Town to finish (it clears the task's note), then show the result.
      for (let i = 0; i < 120; i++) {
        await new Promise((ok) => setTimeout(ok, 5000));
        const d = await api.task(r.taskId).catch(() => null);
        const left = (d?.task as { status_note?: string } | undefined)?.status_note ?? "";
        if (d && !left) { setNote("Your video is ready."); break; }
        if (left.startsWith("The video failed")) { setError(left); setNote(""); break; }
      }
      await refresh(["tasks"]);
    } catch (e) { setError((e as Error).message.replace(/_/g, " ")); } finally { setBusy(false); }
  };
  return (
    <div className="card" aria-label="Video from your own script">
      <strong>Video from your own script</strong>
      <p className="muted">Free: no model call. Write one block per scene, with a blank line between blocks. The first line is the on-screen text and the next lines are what the voice says. Put <code>*stars*</code> around words to make them big on screen. Add a line like <code>footage: city at night, sad man</code> to choose the clips for each part of the scene; without one, the Town searches from what is said. Nothing is posted.</p>
      <input aria-label="Video title" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea aria-label="Script" rows={8} placeholder={EXAMPLE} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row">
        <select aria-label="Voice" value={voice} onChange={(e) => setVoice(e.target.value)}>
          {(lib?.voices ?? ["am_michael"]).map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <select aria-label="Music" value={music} onChange={(e) => setMusic(e.target.value)}>
          <option value="auto">music: a new track for this video (or my library)</option>
          {(lib?.moods ?? []).filter((m) => m.tracks > 0).map((m) => <option key={m.mood} value={m.mood}>music: {m.mood}</option>)}
          <option value="none">no music</option>
        </select>
        <button disabled={busy || !title.trim() || !scenes.length || scenes.length > 10 || !!short} onClick={make}>{busy ? "Making the video… (about 3 minutes)" : `Make the video (${scenes.length} scene${scenes.length === 1 ? "" : "s"})`}</button>
      </div>
      {short ? <p className="muted">Each scene needs at least 20 characters for the voice ("{short.heading}" is too short).</p> : null}
      {scenes.length > 10 ? <p className="muted">At most 10 scenes.</p> : null}
      {note ? <p>{note}</p> : null}
    </div>
  );
}
