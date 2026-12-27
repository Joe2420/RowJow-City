// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startsByItself } from "../src/console/Autopilot";
import { TownNow } from "../src/console/TownNow";
import { useTown } from "../src/store";

const base = {
  at: "2026-12-27T15:00:00.000Z", running: [], restart: { ok: true, why: "Yes. Nothing is running that a restart would lose." },
  next: [{ what: "Paid work", when: "2027-01-01T00:00:00.000Z", why: "This month's model budget is used up." }], done: [],
  weeks: [{ week: "2026-12-14", finished: 1, back: 0, costUsd: 0, posted: 0, views: 0 }, { week: "2026-12-21", finished: 9, back: 2, costUsd: 1.5, posted: 1, views: 250 }],
  trend: { word: "too early", said: "It takes at least 5 in each." }, money: { revenue: 0, costs: 13.6, net: -13.6 },
};
let answer: unknown;
beforeEach(() => {
  useTown.setState({ tasks: [], selection: null });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(answer), { status: answer ? 200 : 500 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the Town now", () => {
  it("says whether a restart is safe, and opens the work under way", async () => {
    answer = { ...base, restart: { ok: false, why: "A video is being made." }, running: [
      { kind: "video", title: "A video is being made", who: "Video and Media", since: null, taskId: null },
      { kind: "task", title: "Compare fees", who: "Scout", since: "2026-12-27T14:00:00.000Z", taskId: "t1" }] };
    render(<TownNow />);
    expect(await screen.findByText("Better wait. A video is being made.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Compare fees" }));
    expect(useTown.getState().selection).toEqual({ kind: "task", id: "t1" });
  });

  it("shows the newest week first, the day paid work goes on, and the month's money", async () => {
    answer = base;
    render(<TownNow />);
    await screen.findByText("Nothing is running.");
    expect(screen.getAllByRole("row")[1]!.textContent).toContain("9");
    expect(screen.getByText(/Too early\./)).toBeTruthy();
    expect(screen.getByText(/spent €13.60, result −€13.60/)).toBeTruthy();
    expect(screen.getByText("Paid work").parentElement!.textContent).toMatch(/1/);
  });

  it("says so when it can't be loaded", async () => {
    answer = null;
    render(<TownNow />);
    expect(await screen.findByText(/can't be loaded/)).toBeTruthy();
  });
});

it("a proposal held back by stuck work starts by itself, so it isn't waiting for the owner", () => {
  expect(startsByItself("the department has 3 blocked tasks, which come first")).toBe(true);
  expect(startsByItself("the Auditor disagreed")).toBe(false);
});
