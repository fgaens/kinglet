import { describe, expect, it } from "vitest";
import { parseWindowState, restoreBounds } from "../src/windowState.ts";

const display = { x: 0, y: 0, width: 1440, height: 900 };

describe("parseWindowState", () => {
  it("accepts a complete state and rejects broken ones", () => {
    expect(parseWindowState({ x: 10, y: 20, width: 900, height: 700, maximized: true })).toEqual({
      x: 10,
      y: 20,
      width: 900,
      height: 700,
      maximized: true,
    });
    expect(parseWindowState({ x: 10, y: 20, width: "900" })).toBeNull();
    expect(parseWindowState(null)).toBeNull();
  });
});

describe("restoreBounds", () => {
  it("restores bounds that are on a display", () => {
    expect(
      restoreBounds({ x: 100, y: 50, width: 1000, height: 700, maximized: false }, [display]),
    ).toEqual({ x: 100, y: 50, width: 1000, height: 700 });
  });

  it("keeps only the size when the saved display is gone", () => {
    expect(
      restoreBounds({ x: 3000, y: 50, width: 1000, height: 700, maximized: false }, [display]),
    ).toEqual({ width: 1000, height: 700 });
  });

  it("never restores below the minimum size", () => {
    expect(
      restoreBounds({ x: 0, y: 0, width: 200, height: 100, maximized: false }, [display]),
    ).toEqual({ x: 0, y: 0, width: 800, height: 520 });
  });

  it("returns null without a saved state", () => {
    expect(restoreBounds(null, [display])).toBeNull();
  });
});
