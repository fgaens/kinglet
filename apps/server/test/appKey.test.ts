import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { expect } from "vitest";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { AppKey, cookieValue } from "../src/http/AppKey.ts";
import { linkHost } from "../src/http/origin.ts";
import { SecretStore } from "../src/secrets/SecretStore.ts";
import { makeTempHome, testConfig } from "./support/testApp.ts";

const linkIn = (home: string) =>
  Effect.map(AppKey, (appKey) => appKey.signInUrl).pipe(
    Effect.provide(
      AppKey.layer.pipe(Layer.provide(SecretStore.layer), Layer.provideMerge(testConfig(home))),
    ),
  );

const keyFile = (home: string) => NodePath.join(home, "secrets", "app-key");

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
    const key = new URL(link).searchParams.get("key") ?? "";
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(NodeFs.readFileSync(keyFile(home), "utf8")).toBe(key);
  }),
);

it("matches only the exact key", () => {
  const appKey = AppKey.make("k".repeat(43), "127.0.0.1", 4870);
  expect(appKey.matches("k".repeat(43))).toBe(true);
  expect(appKey.matches("k".repeat(42))).toBe(false);
  expect(appKey.matches("")).toBe(false);
  expect(appKey.matches(null)).toBe(false);
  expect(appKey.signedIn(`kinglet_key_4870=${"k".repeat(43)}`)).toBe(true);
  expect(appKey.signedIn(`kinglet_key_4871=${"k".repeat(43)}`)).toBe(false);
  expect(appKey.signedIn(undefined)).toBe(false);
});

it("reads one cookie from a cookie header", () => {
  expect(cookieValue("a=1; kinglet_key_4870=abc ; b=2", "kinglet_key_4870")).toBe("abc");
  expect(cookieValue("xkinglet_key_4870=abc", "kinglet_key_4870")).toBeUndefined();
  expect(cookieValue(undefined, "kinglet_key_4870")).toBeUndefined();
});

it("uses an address a browser can open in the link", () => {
  expect(linkHost("127.0.0.1")).toBe("127.0.0.1");
  expect(linkHost("0.0.0.0")).toBe("127.0.0.1");
  expect(linkHost("::")).toBe("127.0.0.1");
  expect(linkHost("::1")).toBe("[::1]");
  expect(linkHost("192.168.1.20")).toBe("192.168.1.20");
});
