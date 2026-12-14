import { useState } from "react";
import { api } from "../api";
import { useTown } from "../store";

/** The emergency stop is one click away on every screen; clearing it takes a reason. */
export function StopButton() {
  const stop = useTown((s) => s.stop);
  const refresh = useTown((s) => s.refresh);
  const setError = useTown((s) => s.setError);
  const [asking, setAsking] = useState<null | "set" | "clear">(null);
  const [reason, setReason] = useState("");
  const halted = !!stop && (stop.globalStop || stop.stopFile);

  async function confirm() {
    try {
      if (asking === "set") await api.setStop(reason || "Owner pressed the emergency stop");
      else await api.clearStop(reason);
      setAsking(null);
      setReason("");
      await refresh(["stop", "agents"]);
    } catch (e) {
      setError(`Stop failed: ${(e as Error).message}`);
    }
  }

  if (asking) {
    return (
      <div className="stop-confirm" role="dialog" aria-label={asking === "set" ? "Confirm emergency stop" : "Clear emergency stop"}>
        <input autoFocus placeholder={asking === "set" ? "Reason (optional)" : "Why is it safe to clear?"} value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className={asking === "set" ? "danger" : ""} disabled={asking === "clear" && reason.trim().length < 3} onClick={confirm}>
          {asking === "set" ? "Stop everything" : "Clear stop"}
        </button>
        <button onClick={() => setAsking(null)}>Cancel</button>
      </div>
    );
  }
  if (halted) {
    return (
      <div className="stop-on">
        <strong>EMERGENCY STOP ON</strong>
        {stop?.stopFile ? <span> (stop file present: remove it on the PC)</span> : <button onClick={() => setAsking("clear")}>Clear…</button>}
      </div>
    );
  }
  return <button className="stop-btn" onClick={() => setAsking("set")} aria-label="Emergency stop">STOP</button>;
}
