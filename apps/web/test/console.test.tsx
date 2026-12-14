import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { useTown } from "../src/store";

type Handler = (method: string, body: unknown) => [number, unknown];
let routes: Record<string, Handler>;
const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  useTown.setState({ me: null, checked: false, error: null, approvals: [], agents: [], tasks: [], departments: [], stop: null, events: [] });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.split("?")[0]!;
    const method = init?.method ?? "GET";
    calls.push(`${method} ${path}`);
    const h = routes[`${method} ${path}`] ?? routes[path];
    const [status, body] = h ? h(method, init?.body ? JSON.parse(String(init.body)) : undefined) : [404, { error: "not_found" }];
    return new Response(JSON.stringify(body), { status });
  }));
  // jsdom has no EventSource or WebGL: the console must still work.
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const loggedIn: Record<string, Handler> = {
  "/auth/session": () => [200, { owner: { id: "o1", username: "joe" } }],
  "/api/departments": () => [200, [{ id: "d1", name: "Research and Strategy" }]],
  "/api/agents": () => [200, [{ id: "a1", display_name: "Scout", role: "specialist", department_id: "d1", status: "active", mission: "", parent_agent_id: null, runtime_agent_id: null }]],
  "/api/tasks": () => [200, []],
  "/api/approvals": () => [200, [{ id: "ap1", requested_by_agent_id: "a1", gate: "G2", capability: "email.send", exact_action_summary: "Send the digest", reason: "", risk: "medium", consequences: "", cost_estimate: null, status: "pending", expires_at: new Date(Date.now() + 72 * 3600_000).toISOString(), created_at: "", task_id: null }]],
  "/api/system/stop": () => [200, { globalStop: false, stopFile: false }],
  "/api/kill-switches": () => [200, []],
  "/api/audit": () => [200, []],
};

describe("owner console", () => {
  it("shows the login form when not logged in, and a clear message on a wrong password", async () => {
    routes = { "/auth/session": () => [200, { owner: null }], "POST /auth/login": () => [401, { error: "invalid_credentials" }] };
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Username"), { target: { value: "joe" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Enter the town" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Wrong username or password.");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
  });

  it("falls back to the 2D console without WebGL and lets the owner approve", async () => {
    let decided: unknown = null;
    routes = { ...loggedIn, "POST /api/approvals/ap1/decide": (_m, b) => { decided = b; return [200, { id: "ap1", status: "approved" }]; } };
    render(<App />);
    expect(await screen.findByText("Send the digest")).toBeTruthy();
    expect(screen.getByText("Scout")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(decided).toEqual({ decision: "approve", note: "" }));
  });

  it("the stop button asks once, then sets the emergency stop", async () => {
    let stopped = false;
    routes = {
      ...loggedIn,
      "/api/system/stop": (m) => {
        if (m === "POST") stopped = true;
        return [200, { globalStop: stopped, stopFile: false }];
      },
    };
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Emergency stop" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop everything" }));
    expect(await screen.findByText("EMERGENCY STOP ON")).toBeTruthy();
    expect(calls).toContain("POST /api/system/stop");
  });
});
