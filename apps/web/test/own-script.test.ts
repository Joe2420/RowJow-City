import { describe, expect, it } from "vitest";
import { parseScript } from "../src/console/OwnScript";

describe("own script", () => {
  it("turns blocks into scenes: first line on screen, the rest spoken, footage line picks clips", () => {
    expect(parseScript("Wait for the retest\nLet price come back first.\nfootage: city night\n\n\nRule two\nAlways set the stop.\n")).toEqual([
      { heading: "Wait for the retest", narration: "Let price come back first.", footage: "city night" },
      { heading: "Rule two", narration: "Always set the stop." },
    ]);
    expect(parseScript("Only one line here")).toEqual([{ heading: "Only one line here", narration: "Only one line here" }]);
    expect(parseScript("  \n\n ")).toEqual([]);
  });
});
