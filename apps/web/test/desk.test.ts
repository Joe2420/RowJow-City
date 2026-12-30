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

import { clampMove, deskLayout, hits } from "../src/console/TradingFloor";

describe("trading floor", () => {
  it("lays out desks in one or two rows and keeps them apart", () => {
    expect(deskLayout(3)).toHaveLength(3);
    expect(new Set(deskLayout(3).map((b) => b.y)).size).toBe(1);
    const eight = deskLayout(11);
    expect(eight).toHaveLength(8);
    expect(new Set(eight.map((b) => b.y)).size).toBe(2);
    for (const a of eight) for (const b of eight) if (a !== b) expect(hits(a, b.x + 1, b.y + 1)).toBe(false);
  });
  it("keeps the walker in the room and out of the desks, sliding along them", () => {
    const desk = { x: 100, y: 300, w: 120, h: 44 };
    expect(clampMove({ x: 50, y: 400 }, { x: -100, y: 400 }, [])).toEqual({ x: 24, y: 400 });
    expect(clampMove({ x: 160, y: 360 }, { x: 160, y: 330 }, [desk])).toEqual({ x: 160, y: 360 });
    // Moving diagonally into the desk keeps the sideways part.
    expect(clampMove({ x: 160, y: 360 }, { x: 170, y: 330 }, [desk])).toEqual({ x: 170, y: 360 });
  });
});
