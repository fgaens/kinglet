import { describe, expect, it } from "vitest";
import { Option } from "effect";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { ServerConfig } from "../src/config/ServerConfig.ts";
import { testEnvironment } from "./support/testApp.ts";

const base = {
  environment: testEnvironment,
  host: "127.0.0.1",
  port: 4870,
  webDistDir: Option.none(),
  startedAt: new Date(0),
};

describe("ServerConfig.make", () => {
  it("defaults to ~/.kinglet", () => {
    const config = ServerConfig.make({ ...base, kingletHome: Option.none() });
    expect(config.homeDir).toBe(NodePath.join(NodeOs.homedir(), ".kinglet"));
    expect(config.databaseFile).toBe(
      NodePath.join(NodeOs.homedir(), ".kinglet", "userdata", "kinglet.sqlite"),
    );
  });

  it("honours KINGLET_HOME", () => {
    const config = ServerConfig.make({ ...base, kingletHome: Option.some("/tmp/kinglet-dev") });
    expect(config.dataDir).toBe("/tmp/kinglet-dev/userdata");
  });
});
