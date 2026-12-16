import { describe, expect, it } from "vitest";
import { langfuseTracer, toOtlp, traceIdFor, type ModelSpan } from "../src/gateway/trace.js";

const span = (extra: Partial<ModelSpan> = {}): ModelSpan => ({
  agentId: "agent-1", taskId: "task-1", purpose: "write report", model: "claude-opus-5-5",
  start: 1_800_000_000_000, end: 1_800_000_004_500, usage: { input: 1200, output: 300, cacheRead: 100 }, costUsd: 0.0108,
  input: { system: "s", messages: [{ role: "user", content: "hi" }] }, output: "answer", ...extra,
});
type Otlp = { resourceSpans: Array<{ scopeSpans: Array<{ spans: Array<{ traceId: string; spanId: string; name: string; startTimeUnixNano: string; endTimeUnixNano: string; attributes: Array<{ key: string; value: { stringValue: string } }>; status: { code: number } }> }> }> };
const attrs = (o: unknown, i = 0) => Object.fromEntries((o as Otlp).resourceSpans[0]!.scopeSpans[0]!.spans[i]!.attributes.map((a) => [a.key, a.value.stringValue]));

describe("Langfuse tracing", () => {
  it("writes a model call as a Langfuse generation in OTLP JSON", () => {
    const o = toOtlp([span()]) as Otlp;
    const sp = o.resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
    expect(sp).toMatchObject({ name: "write report", startTimeUnixNano: "1800000000000000000", endTimeUnixNano: "1800000004500000000", status: { code: 1 } });
    expect(sp.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(sp.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(attrs(o)).toMatchObject({
      "langfuse.observation.type": "generation",
      "langfuse.observation.model.name": "claude-opus-5-5",
      "langfuse.observation.usage_details": JSON.stringify({ input: 1200, output: 300, cache_read_input_tokens: 100 }),
      "langfuse.observation.cost_details": JSON.stringify({ total: 0.0108 }),
      "langfuse.session.id": "task-1",
      "langfuse.user.id": "agent-1",
      "langfuse.observation.output": "answer",
    });
  });

  it("puts every call of one task in one trace, and marks failures", () => {
    expect(traceIdFor({ agentId: "a", taskId: "t" })).toBe(traceIdFor({ agentId: "b", taskId: "t" }));
    expect(traceIdFor({ agentId: "a", taskId: "t" })).not.toBe(traceIdFor({ agentId: "a", meetingId: "t" }));
    const o = toOtlp([span({ error: "Model call failed: overloaded", output: null })]);
    expect(attrs(o)["langfuse.observation.level"]).toBe("ERROR");
    expect((o as Otlp).resourceSpans[0]!.scopeSpans[0]!.spans[0]!.status.code).toBe(2);
    expect(attrs(toOtlp([span({ input: "x".repeat(30_000) })]))["langfuse.observation.input"]).toMatch(/cut, 30000 characters\)$/);
  });

  it("sends batches with the project keys, and a Langfuse that is down never throws", async () => {
    const sent: Array<{ url: string; init: RequestInit }> = [];
    const ok = (async (url: string, init: RequestInit) => { sent.push({ url, init }); return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
    const t = langfuseTracer({ url: "http://127.0.0.1:3300", publicKey: "pk-lf-x", secretKey: "sk-lf-y" }, { fetchImpl: ok, flushMs: 10_000 });
    t.record(span());
    t.record(span({ purpose: "plan" }));
    await t.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("http://127.0.0.1:3300/api/public/otel/v1/traces");
    expect((sent[0]!.init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from("pk-lf-x:sk-lf-y").toString("base64")}`);
    expect((JSON.parse(String(sent[0]!.init.body)) as Otlp).resourceSpans[0]!.scopeSpans[0]!.spans).toHaveLength(2);

    const logs: string[] = [];
    const down = (async () => { throw new Error("connect ECONNREFUSED"); }) as unknown as typeof fetch;
    const t2 = langfuseTracer({ url: "http://127.0.0.1:3300", publicKey: "p", secretKey: "s" }, { fetchImpl: down, log: (m) => logs.push(m) });
    t2.record(span());
    await t2.flush();
    t2.record(span());
    await t2.flush();
    expect(logs).toEqual(["Langfuse tracing skipped a batch: connect ECONNREFUSED"]);
  });
});
