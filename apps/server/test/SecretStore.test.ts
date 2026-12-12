import { it } from "@effect/vitest";
import { Effect, Option, Redacted } from "effect";
import { expect } from "vitest";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { SecretStore } from "../src/secrets/SecretStore.ts";

it.effect("stores secrets in owner-only files", () =>
  Effect.gen(function* () {
    const dir = NodePath.join(
      NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-secrets-")),
      "secrets",
    );
    const store = yield* SecretStore.make(dir);
    yield* store.set("account-1", Redacted.make("hunter2"));
    const value = yield* store.get("account-1");
    expect(Option.map(value, Redacted.value)).toEqual(Option.some("hunter2"));
    expect(NodeFs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(NodeFs.statSync(NodePath.join(dir, "account-1")).mode & 0o777).toBe(0o600);
    yield* store.remove("account-1");
    expect(Option.isNone(yield* store.get("account-1"))).toBe(true);
  }),
);

it.effect("rejects keys that could escape the directory", () =>
  Effect.gen(function* () {
    const store = yield* SecretStore.make(
      NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-secrets-")),
    );
    const exit = yield* store.get("../etc/passwd").pipe(Effect.exit);
    expect(exit._tag).toBe("Failure");
  }),
);
