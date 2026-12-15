import { it } from "@effect/vitest";
import type { AccountId } from "@kinglet/contracts";
import { Effect } from "effect";
import { describe, expect } from "vitest";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { input, makeClient } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

describe("account color", () => {
  it.live("stores a color, clears it and refuses an unknown account", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const account = yield* client["accounts.addImap"](input);
      expect(account.color).toBeNull();

      yield* client["accounts.setColor"]({ accountId: account.id, color: "teal" });
      expect((yield* client["accounts.list"]())[0]?.color).toBe("teal");

      yield* client["accounts.setColor"]({ accountId: account.id, color: null });
      expect((yield* client["accounts.list"]())[0]?.color).toBeNull();

      const unknown = yield* client["accounts.setColor"]({
        accountId: "nope" as AccountId,
        color: "teal",
      }).pipe(Effect.flip);
      expect(unknown.reason).toBe("notFound");
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake: new FakeMailServer() }))),
  );
});
