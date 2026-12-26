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
  const [mode, setMode] = useState<"topic" | "script">("topic");
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState("");
  const [look, setLook] = useState("studio");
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
      const studio = look.startsWith("studio");
      const who = look === "studio-rex" ? "rex" : look === "studio-koda" ? "koda" : undefined;
      const r = studio
        ? await api.studioVideo(mode === "topic" ? { who, topic: topic.trim(), notes: notes.trim() } : { who, title: title.trim(), scenes: scenes.map((s) => ({ heading: s.heading, narration: s.narration })) })
        : mode === "topic"
        ? await api.topicVideo({ topic: topic.trim(), notes: notes.trim(), voice, music, look })
        : await api.ownScriptVideo({ title: title.trim(), voice, music, look, scenes });
      setNote(studio
        ? `Started. ${mode === "topic" ? "The free writer writes the script, then the" : "The"} studio on this PC makes the video. That can take about an hour; it opens here when it's ready. Keep the PC free of games meanwhile.`
        : `Started. ${mode === "topic" ? "Writing the script, then making" : "Making"} the video takes a few minutes; it opens here when it's ready. You can keep using the Town meanwhile.`);
      await refresh(["tasks"]);
      select({ kind: "task", id: r.taskId });
      // Wait for the Town to finish (it clears the task's note), then show the result.
      for (let i = 0; i < (studio ? 1200 : 120); i++) {
        await new Promise((ok) => setTimeout(ok, 5000));
        const d = await api.task(r.taskId).catch(() => null);
        const left = (d?.task as { status_note?: string } | undefined)?.status_note ?? "";
        if (d && (!left || left.startsWith("The video is ready"))) { setNote(studio && left ? `${left}.` : "Your video is ready."); break; }
        if (/^The (video|studio) failed/.test(left)) { setError(left); setNote(""); break; }
      }
      await refresh(["tasks"]);
    } catch (e) { setError((e as Error).message.replace(/_/g, " ")); } finally { setBusy(false); }
  };
  return (
    <div className="card" aria-label="Make a video">
      <strong>Make a video</strong>
      <div className="row" role="tablist">
        <button className={mode === "topic" ? "active" : ""} aria-pressed={mode === "topic"} onClick={() => setMode("topic")}>From a topic</button>
        <button className={mode === "script" ? "active" : ""} aria-pressed={mode === "script"} onClick={() => setMode("script")}>From my own script</button>
      </div>
      {mode === "topic" ? (
        <>
          <p className="muted">Free: give a topic or a category. The free writer on this PC writes a catchy hook and script, Rowjow acts it out, and the Town edits it with music. Nothing is posted.</p>
          <input aria-label="Topic" placeholder="e.g. why most traders blow their first account" value={topic} onChange={(e) => setTopic(e.target.value)} />
          <textarea aria-label="Notes" rows={3} placeholder="Optional: facts, numbers or an angle to use" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </>
      ) : (
        <>
          <p className="muted">Free: no model call. Write one block per scene, with a blank line between blocks. The first line is the on-screen text and the next lines are what the voice says. Put <code>*stars*</code> around words to make them big on screen. Nothing is posted.</p>
          <input aria-label="Video title" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea aria-label="Script" rows={8} placeholder={EXAMPLE} value={text} onChange={(e) => setText(e.target.value)} />
        </>
      )}
      <div className="row">
        <select aria-label="Look" value={look} onChange={(e) => setLook(e.target.value)}>
          <option value="studio">look: studio, Rex and Koda take turns (best quality, about an hour)</option>
          <option value="studio-rex">look: studio with Rex</option>
          <option value="studio-koda">look: studio with Koda</option>
          <option value="rex">look: AI film with REX (neon raptor)</option>
          <option value="koda">look: AI film with KODA (red panda)</option>
          <option value="vexa">look: AI film with VEXA (cyber cat)</option>
          <option value="byte">look: studio with BYTE (robot)</option>
          <option value="bull">look: studio with BULL</option>
          <option value="spook">look: studio with SPOOK (ghost)</option>
          <option value="cartoon">look: night den (Rowjow cartoon)</option>
          <option value="kinetic">look: kinetic (bold moving words)</option>
          <option value="sketch">look: sketchbook (hand-drawn ink)</option>
          <option value="footage">look: stock footage</option>
        </select>
        {look === "studio" ? null : <select aria-label="Voice" value={voice} onChange={(e) => setVoice(e.target.value)}>
          {(lib?.voices ?? ["am_michael"]).map((v) => <option key={v} value={v}>{v}</option>)}
        </select>}
        {look === "studio" ? null : <select aria-label="Music" value={music} onChange={(e) => setMusic(e.target.value)}>
          <option value="auto">music: a new track for this video (or my library)</option>
          {(lib?.moods ?? []).filter((m) => m.tracks > 0).map((m) => <option key={m.mood} value={m.mood}>music: {m.mood}</option>)}
          <option value="none">no music</option>
        </select>}
        {mode === "topic"
          ? <button disabled={busy || topic.trim().length < 3} onClick={make}>{busy ? "Making the video… (a few minutes)" : "Make the video"}</button>
          : <button disabled={busy || !title.trim() || !scenes.length || scenes.length > 10 || !!short} onClick={make}>{busy ? "Making the video… (about 3 minutes)" : `Make the video (${scenes.length} scene${scenes.length === 1 ? "" : "s"})`}</button>}
      </div>
      {mode === "script" && short ? <p className="muted">Each scene needs at least 20 characters for the voice ("{short.heading}" is too short).</p> : null}
      {mode === "script" && scenes.length > 10 ? <p className="muted">At most 10 scenes.</p> : null}
      {note ? <p>{note}</p> : null}
    </div>
  );
}
