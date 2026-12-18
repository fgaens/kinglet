import { it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { expect } from "vitest";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { AppKey, bearerKey, keysInProtocols } from "../src/http/AppKey.ts";
import { linkHost } from "../src/http/origin.ts";
import { SecretStore } from "../src/secrets/SecretStore.ts";
import { makeTempHome, testConfig, testEnvironment } from "./support/testApp.ts";

const linkIn = (home: string, instance: string | null = testEnvironment.instance) =>
  Effect.map(AppKey, (appKey) => appKey.signInUrl).pipe(
    Effect.provide(
      AppKey.layer.pipe(
        Layer.provide(SecretStore.layer),
        Layer.provideMerge(
          testConfig(home, Option.none(), undefined, { ...testEnvironment, instance }),
        ),
      ),
    ),
  );

const keyFile = (home: string) => NodePath.join(home, "secrets", "app-key");
const instanceFile = (home: string) => NodePath.join(home, "secrets", "app-key-instance");
const original = "6a0e3c1f-2b4d-4e8a-9c7b-5d1f3a2e4b60";
const copied = "c8f1a4e2-7d3b-4a6c-8e5f-1b9d2c7a3e04";

it.effect("keeps the same key across starts in a private file", () =>
  Effect.gen(function* () {
    const home = makeTempHome();
    const first = yield* linkIn(home);
    const second = yield* linkIn(home);
    expect(second).toBe(first);
    expect(NodeFs.statSync(keyFile(home)).mode & 0o777).toBe(0o600);
    expect(first.endsWith(NodeFs.readFileSync(keyFile(home), "utf8"))).toBe(true);
  }),
);

it.effect("replaces a malformed key file", () =>
  Effect.gen(function* () {
    const home = makeTempHome();
    NodeFs.mkdirSync(NodePath.join(home, "secrets"), { recursive: true });
    NodeFs.writeFileSync(keyFile(home), "short");
    const link = yield* linkIn(home);
    const key = new URLSearchParams(new URL(link).hash.slice(1)).get("key") ?? "";
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(NodeFs.readFileSync(keyFile(home), "utf8")).toBe(key);
  }),
);

it.effect("records the instance the key was created under", () =>
  Effect.gen(function* () {
    const home = makeTempHome();
    yield* linkIn(home, original);
    expect(NodeFs.readFileSync(instanceFile(home), "utf8")).toBe(original);
    expect(NodeFs.statSync(instanceFile(home)).mode & 0o777).toBe(0o600);
  }),
);

it.effect("adopts the current instance for a key from before instances", () =>
  Effect.gen(function* () {
    const home = makeTempHome();
    const before = yield* linkIn(home, null);
    expect(NodeFs.existsSync(instanceFile(home))).toBe(false);
    expect(yield* linkIn(home, original)).toBe(before);
    expect(NodeFs.readFileSync(instanceFile(home), "utf8")).toBe(original);
    expect(yield* linkIn(home, original)).toBe(before);
  }),
);

it.effect("gives a copy a new key while the original keeps its own", () =>
  Effect.gen(function* () {
    const home = makeTempHome();
    const copy = makeTempHome();
    const first = yield* linkIn(home, original);
    NodeFs.cpSync(home, copy, { recursive: true });
    const replaced = yield* linkIn(copy, copied);
    expect(replaced).not.toBe(first);
    expect(first.endsWith(NodeFs.readFileSync(keyFile(copy), "utf8"))).toBe(false);
    expect(NodeFs.readFileSync(instanceFile(copy), "utf8")).toBe(copied);
    expect(yield* linkIn(copy, copied)).toBe(replaced);
    expect(yield* linkIn(home, original)).toBe(first);
  }),
);

it.effect("keeps the key without an instance and leaves the recorded one alone", () =>
  Effect.gen(function* () {
    const home = makeTempHome();
    const first = yield* linkIn(home, original);
    expect(yield* linkIn(home, null)).toBe(first);
    expect(yield* linkIn(home, null)).toBe(first);
    expect(NodeFs.readFileSync(instanceFile(home), "utf8")).toBe(original);
    expect(yield* linkIn(home, original)).toBe(first);
  }),
);

it("matches only the exact key", () => {
  const appKey = AppKey.make("k".repeat(43), "127.0.0.1", 4870);
  expect(appKey.matches("k".repeat(43))).toBe(true);
  expect(appKey.matches("k".repeat(42))).toBe(false);
  expect(appKey.matches("")).toBe(false);
  expect(appKey.matches(null)).toBe(false);
  expect(appKey.matches(undefined)).toBe(false);
});

it("reads the keys a websocket handshake offers", () => {
  expect(keysInProtocols("kinglet, kinglet-key.abc")).toEqual(["abc"]);
  expect(keysInProtocols("kinglet-key.x,kinglet-key.y")).toEqual(["x", "y"]);
  expect(keysInProtocols("kinglet")).toEqual([]);
  expect(keysInProtocols(undefined)).toEqual([]);
});

it("reads a bearer key", () => {
  expect(bearerKey("Bearer abc")).toBe("abc");
  expect(bearerKey("bearer abc")).toBe("abc");
  expect(bearerKey("Basic abc")).toBeUndefined();
  expect(bearerKey(undefined)).toBeUndefined();
});

it("uses an address a browser can open in the link", () => {
  expect(linkHost("127.0.0.1")).toBe("127.0.0.1");
  expect(linkHost("0.0.0.0")).toBe("127.0.0.1");
  expect(linkHost("::")).toBe("127.0.0.1");
  expect(linkHost("::1")).toBe("[::1]");
  expect(linkHost("192.168.1.20")).toBe("192.168.1.20");
});
