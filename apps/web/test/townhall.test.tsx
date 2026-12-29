// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TownhallSection } from "../src/console/Townhall";
import { useTown } from "../src/store";

vi.mock("../src/console/Autopilot", () => ({ AutopilotBox: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useTown.setState({ meetings: [] }); });

describe("a Townhall that waits for a half-price answer", () => {
  const show = async (waitingSince: string | null) => {
    const m = { id: "m", title: "Townhall 29 December", status: "auditing" as const, created_at: "2026-12-29T17:05:00.000Z", closed_at: null };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ meeting: { ...m, chief_summary: "", audit_notes: "", minutes_md: "" }, items: [], proposals: [], dissent: [], cost: { usd: 0, modelCalls: 0 }, waitingSince }))));
    useTown.setState({ meetings: [{ ...m, proposals: 4, pending: 4, dissent: 0, waiting_since: waitingSince }] });
    render(<TownhallSection />);
    await screen.findByText(/The Auditor is checking the proposals/);
  };
  it("says so, since when, and that nothing is stuck", async () => {
    await show("2026-12-29T17:08:52.000Z");
    expect(screen.getByText(/Waiting for an answer at half price since .*It goes on by itself/)).toBeTruthy();
  });
  it("says nothing when it doesn't wait", async () => {
    await show(null);
    expect(screen.queryByText(/half price/)).toBeNull();
  });
});
