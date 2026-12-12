import { it } from "@effect/vitest";
import { NaiRpcs } from "@nai/contracts";
import { Effect, Layer, Option } from "effect";
import { RpcTest } from "effect/rpc";
import { expect } from "vitest";
import { ServerConfig } from "../src/config/ServerConfig.ts";
import { RpcHandlersLive } from "../src/rpc/handlers.ts";

const TestConfig = Layer.succeed(
  ServerConfig,
  ServerConfig.make({
    naiHome: Option.some("/tmp/nai-test"),
    host: "127.0.0.1",
    port: 0,
    webDistDir: Option.none(),
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
  }),
);

it.effect("server.getInfo returns version, data dir and start time", () =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(NaiRpcs);
    const info = yield* client["server.getInfo"]();
    expect(info.dataDir).toBe("/tmp/nai-test");
    expect(info.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
  }).pipe(Effect.scoped, Effect.provide(RpcHandlersLive.pipe(Layer.provide(TestConfig)))),
);
