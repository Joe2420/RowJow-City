// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PnlReport } from "../src/api";
import { MoneyPanel } from "../src/console/Money";
import { useTown } from "../src/store";

const zero = { revenue: 0, costs: 0, internalIn: 0, internalOut: 0, net: 0, avoidedCost: 0, ownerTransfers: 0, forecastRevenue: 0, forecastCosts: 0 };
const pnl = (month: string, costs: number) => ({ currency: "EUR", usdPerEur: 1.1, from: `${month}-01T00:00:00.000Z`, to: "", departments: [], town: { ...zero, costs, net: -costs }, paper: null }) as unknown as PnlReport;
const sent: [string, string, unknown][] = [];
beforeEach(() => {
  sent.length = 0;
  useTown.setState({ pnl: pnl("2027-01", 1), departments: [], error: null });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const m = init?.method ?? "GET";
    sent.push([m, url, init?.body ? JSON.parse(String(init.body)) : null]);
    const body = url.startsWith("/api/money/pnl?month=2026-12") ? pnl("2026-12", 13.6) : url.startsWith("/api/money/pnl") ? pnl("2027-01", 1)
      : url === "/api/money/fixed" && m === "GET" ? { costs: [{ id: "f1", name: "Hosting", departmentId: null, amount: 12, currency: "EUR", every: "month", nextOn: "2027-02-01" }], breakEven: { fixedEur: 12, modelsEur: 13.6, neededEur: 25.6 } } : m === "GET" ? [] : { id: "x", booked: 1 };
    return new Response(JSON.stringify(body), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("says what the Town must earn, adds a cost with a comma in the price, and asks before it stops one", async () => {
  render(<MoneyPanel />);
  expect((await screen.findByText("To pay for itself")).parentElement!.textContent).toContain("must earn €25.60 a month");
  fireEvent.change(screen.getByLabelText("Fixed cost"), { target: { value: "Editor licence" } });
  fireEvent.change(screen.getByLabelText("Fixed amount"), { target: { value: "9,99" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(sent.find(([m, u]) => m === "POST" && u === "/api/money/fixed")?.[2]).toMatchObject({ name: "Editor licence", amount: 9.99, every: "month", departmentId: null }));
  await waitFor(() => expect((screen.getByLabelText("Fixed cost") as HTMLInputElement).value).toBe(""));
  fireEvent.click(screen.getByRole("button", { name: "Stop: Hosting" }));
  expect(sent.some(([m]) => m === "DELETE")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Yes, stop booking it" }));
  await waitFor(() => expect(sent.some(([m, u]) => m === "DELETE" && u === "/api/money/fixed/f1")).toBe(true));
});

it("looks back at the month before, and returns", async () => {
  render(<MoneyPanel />);
  fireEvent.click(screen.getByRole("button", { name: "Month before" }));
  expect(await screen.findByText(/December 2026/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Month after" }));
  expect(await screen.findByText(/January 2027/)).toBeTruthy();
});
