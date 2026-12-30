import { useEffect } from "react";
import { useTown } from "../store";
import { DepartmentOffice } from "./DepartmentOffice";
import { TradingFloorView } from "./TradingFloor";

/** True for Trading OS and the houses of its village: they share the trading floor. */
export function isTradingVillage(id: string, departments: ReadonlyArray<{ id: string; name: string; parent_id?: string | null }>): boolean {
  const d = departments.find((x) => x.id === id);
  if (!d) return false;
  if (d.name === "Trading OS") return true;
  const parent = departments.find((x) => x.id === d.parent_id);
  return parent?.name === "Trading OS";
}

/** A house's walk-in office, opened over the town by clicking the house. */
export function OfficeOverlay() {
  const id = useTown((s) => s.office);
  const departments = useTown((s) => s.departments);
  const openOffice = useTown((s) => s.openOffice);
  const select = useTown((s) => s.select);
  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !(e.target instanceof HTMLElement && e.target.closest(".floor-room"))) openOffice(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, openOffice]);
  if (!id) return null;
  const d = departments.find((x) => x.id === id);
  const trading = isTradingVillage(id, departments);
  return (
    <div className="office-overlay term" role="dialog" aria-label={`${d?.name ?? "Department"} office`}>
      <header className="office-bar">
        <button type="button" className="term-btn" onClick={() => openOffice(null)}>← Back to town</button>
        <h2>{trading ? "Trading floor" : `${d?.name ?? "Department"} office`}</h2>
        <button type="button" className="term-btn" onClick={() => select({ kind: "department", id })}>Department details</button>
        {trading ? <span className="term-sim">READ ONLY · your bots trade in your app · the Town places no orders</span> : null}
      </header>
      {trading ? <TradingFloorView /> : <DepartmentOffice id={id} />}
    </div>
  );
}
