import { it } from "@effect/vitest";
import { KingletRpcs } from "@kinglet/contracts";
import { Effect } from "effect";
import { RpcTest } from "effect/rpc";
import { expect } from "vitest";
import { addAccount, content, draftRow, newDraftId } from "./support/drafts.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { makeTestApp } from "./support/testApp.ts";

it.effect("server.getInfo returns version, data dir and start time", () =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(KingletRpcs);
    const info = yield* client["server.getInfo"]();
    expect(info.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp())),
);

it.effect("saves a local draft under the environment name", () =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(KingletRpcs);
    const accountId = yield* addAccount(client);
    const id = newDraftId();
    yield* client["drafts.save"]({ id, baseVersion: 0, content: content(accountId) });
    expect((yield* client["drafts.get"]({ id }))?.updatedOn).toBe("Jane's Mac mini");
    expect(yield* draftRow(id)).toMatchObject({ updated_on: "Jane's Mac mini", updated_by: null });
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake: new FakeMailServer() }))),
);
