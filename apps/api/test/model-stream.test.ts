import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { AnthropicModel } from "../src/gateway/model.js";

/** The Engineer's code answers are so long that Anthropic only takes the call when it is streamed. */
let server: Server;
let sent: Record<string, unknown> = {};
const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      sent = JSON.parse(body);
      const message = { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } };
      if (!sent.stream) { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ ...message, content: [{ type: "text", text: "short" }], stop_reason: "end_turn" })); }
      res.setHeader("content-type", "text/event-stream");
      res.end([
        event("message_start", { message }),
        event("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
        event("content_block_delta", { index: 0, delta: { type: "text_delta", text: "long " } }),
        event("content_block_delta", { index: 0, delta: { type: "text_delta", text: "code" } }),
        event("content_block_stop", { index: 0 }),
        event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 7 } }),
        event("message_stop", {}),
      ].join(""));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { delete process.env.ANTHROPIC_BASE_URL; server.close(); });

const ask = (maxTokens: number) => new AnthropicModel("claude-opus-5-5", "test-key").complete({ system: "S", messages: [{ role: "user", content: "Go" }], maxTokens, effort: "medium" });
it("streams a long answer and gives it back whole, with what it used", async () => {
  expect(await ask(32_000)).toMatchObject({ text: "long code", stopReason: "end_turn", usage: { input_tokens: 10, output_tokens: 7 } });
  expect(sent).toMatchObject({ stream: true, max_tokens: 32_000, fallbacks: "default" });
});
it("asks for a short one in one go", async () => {
  expect((await ask(4000)).text).toBe("short");
  expect(sent.stream).toBeFalsy();
});
