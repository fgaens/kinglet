import { describe, expect, it } from "vitest";
import { serverEnv } from "../src/server.ts";

const options = {
  entry: "/Applications/Kinglet.app/server/server.mjs",
  home: "/Users/jane/.kinglet",
  host: "127.0.0.1",
  port: 4870,
  webDist: "/Applications/Kinglet.app/web",
  path: "/usr/bin:/bin",
};

describe("serverEnv", () => {
  it("tells the server it runs inside the app", () => {
    const env = serverEnv(options, { KINGLET_RUN_MODE: "background", ELECTRON_RUN_AS_NODE: "1" });
    expect(env.KINGLET_RUN_MODE).toBe("app");
    expect(env).not.toHaveProperty("ELECTRON_RUN_AS_NODE");
  });
});
