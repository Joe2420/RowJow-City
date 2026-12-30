import { describe, expect, it } from "vitest";
import { relTime } from "../src/console/Trading";

describe("live desk times", () => {
  it("says how long ago, or how soon", () => {
    const now = Date.parse("2026-12-30T12:00:00Z");
    expect(relTime("2026-12-30T12:00:20Z", now)).toBe("now");
    expect(relTime("2026-12-30T11:56:00Z", now)).toBe("4 min ago");
    expect(relTime("2026-12-30T09:00:00Z", now)).toBe("3 h ago");
    expect(relTime("2026-12-27T12:00:00Z", now)).toBe("3 d ago");
    expect(relTime("2026-12-30T12:40:00Z", now)).toBe("in 40 min");
  });
});
