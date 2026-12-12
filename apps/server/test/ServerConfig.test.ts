import { describe, expect, it } from "vitest";
import { Option } from "effect";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { ServerConfig } from "../src/config/ServerConfig.ts";

const base = { host: "127.0.0.1", port: 4870, webDistDir: Option.none(), startedAt: new Date(0) };

describe("ServerConfig.make", () => {
  it("defaults to ~/.nai", () => {
    const config = ServerConfig.make({ ...base, naiHome: Option.none() });
    expect(config.homeDir).toBe(NodePath.join(NodeOs.homedir(), ".nai"));
    expect(config.databaseFile).toBe(
      NodePath.join(NodeOs.homedir(), ".nai", "userdata", "nai.sqlite"),
    );
  });

  it("honours NAI_HOME", () => {
    const config = ServerConfig.make({ ...base, naiHome: Option.some("/tmp/nai-dev") });
    expect(config.dataDir).toBe("/tmp/nai-dev/userdata");
  });
});
