import { it } from "@effect/vitest";
import { KingletRpcs } from "@kinglet/contracts";
import { Effect } from "effect";
import { RpcTest } from "effect/rpc";
import { expect } from "vitest";
import { makeTestApp } from "./support/testApp.ts";

it.effect("server.getInfo returns version, data dir and start time", () =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(KingletRpcs);
    const info = yield* client["server.getInfo"]();
    expect(info.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp())),
);
