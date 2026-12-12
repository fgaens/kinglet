import { describe, expect, it } from "vitest";
import { toolLabel } from "../src/agents.ts";

describe("toolLabel", () => {
  it("names Kinglet mail tools for every provider spelling", () => {
    expect(toolLabel("mcp__kinglet__search_messages")).toBe("Search mail");
    expect(toolLabel("mcp__kinglet__ask_user")).toBe("Ask you");
    expect(toolLabel("kinglet.send_email")).toBe("Send email");
    expect(toolLabel("move_messages")).toBe("Move messages");
  });

  it("keeps other tool names", () => {
    expect(toolLabel("Run command")).toBe("Run command");
    expect(toolLabel("mcp__other__search_messages")).toBe("mcp__other__search_messages");
  });
});
