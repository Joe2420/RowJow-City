import { describe, expect, it } from "vitest";
import { atMost } from "../src/engineering/sandbox.js";

describe("checks side by side", () => {
  it("runs as many as fit at once, the rest in the order they came, and a failure frees its place", async () => {
    const turn = atMost(2);
    const order: number[] = [];
    let now = 0, most = 0;
    const job = (n: number) => turn(async () => {
      order.push(n);
      most = Math.max(most, ++now);
      await new Promise((ok) => setTimeout(ok, 5));
      now--;
      if (n === 1) throw new Error("broken");
      return n;
    });
    const r = await Promise.allSettled([1, 2, 3, 4, 5].map(job));
    expect(most).toBe(2);
    expect(order).toEqual([1, 2, 3, 4, 5]);
    expect(r.map((x) => x.status)).toEqual(["rejected", "fulfilled", "fulfilled", "fulfilled", "fulfilled"]);
  });
});
