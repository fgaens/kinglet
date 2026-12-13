import { describe, expect, it } from "vitest";
import { fallbackDirs, mergePath, parseProbeOutput } from "../src/shellPath.ts";

describe("parseProbeOutput", () => {
  it("extracts the PATH between the markers despite shell noise", () => {
    const output = "Last login: today\n__KINGLET_PATH__/opt/homebrew/bin:/usr/bin__KINGLET_PATH__";
    expect(parseProbeOutput(output)).toBe("/opt/homebrew/bin:/usr/bin");
  });

  it("returns null without markers or with an empty value", () => {
    expect(parseProbeOutput("zsh: command not found")).toBeNull();
    expect(parseProbeOutput("__KINGLET_PATH____KINGLET_PATH__")).toBeNull();
  });
});

describe("mergePath", () => {
  it("keeps the first occurrence order and drops duplicates and blanks", () => {
    expect(mergePath("/a:/b", null, "/usr/bin:/a", undefined, "::/c")).toBe("/a:/b:/usr/bin:/c");
  });

  it("adds the usual CLI install directories as fallback", () => {
    expect(mergePath("/usr/bin:/bin", fallbackDirs("/Users/jane"))).toBe(
      "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/Users/jane/.local/bin",
    );
  });
});
