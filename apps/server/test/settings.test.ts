import { it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  type MailRule,
  type MailRuleId,
  type ServerSettings,
} from "@kinglet/contracts";
import { Effect, Fiber, Stream } from "effect";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { describe, expect } from "vitest";
import { makeServerSettingsStore, stripDefaults } from "../src/settings/ServerSettings.ts";
import { makeClient } from "./support/mailClient.ts";
import { makeTempHome, makeTestApp } from "./support/testApp.ts";

const tempFile = () => NodePath.join(makeTempHome(), "settings.json");
const read = (file: string) => NodeFs.readFileSync(file, "utf8");

describe("server settings store", () => {
  it.effect("starts from the defaults without a file", () =>
    Effect.gen(function* () {
      const file = tempFile();
      const store = yield* makeServerSettingsStore(file);
      expect(yield* store.get).toEqual({
        screener: { enabled: false, moveScreenedOut: false },
        notifications: {
          newMail: "imbox",
          assistant: { finished: true, approval: true, question: true, failed: true },
        },
        assistant: {
          instructions: "",
          writingStyle: "",
          autoTriage: false,
          autoDraft: false,
          rules: [],
        },
      });
      expect(DEFAULT_SERVER_SETTINGS.screener.enabled).toBe(false);
      expect(NodeFs.existsSync(file)).toBe(false);
    }),
  );

  it.effect("writes only values that differ from the defaults", () =>
    Effect.gen(function* () {
      const file = tempFile();
      const store = yield* makeServerSettingsStore(file);
      yield* store.update({ screener: { enabled: true } });
      expect(JSON.parse(read(file))).toEqual({ screener: { enabled: true } });
      expect((NodeFs.statSync(file).mode & 0o777).toString(8)).toBe("600");
      yield* store.update({ screener: { enabled: false } });
      expect(JSON.parse(read(file))).toEqual({});
      expect(NodeFs.readdirSync(NodePath.dirname(file))).toEqual(["settings.json"]);
    }),
  );

  it.effect("merges a patch into the current settings and reloads them", () =>
    Effect.gen(function* () {
      const file = tempFile();
      const store = yield* makeServerSettingsStore(file);
      yield* store.update({ screener: { moveScreenedOut: true } });
      const merged = yield* store.update({ screener: { enabled: true } });
      expect(merged.screener).toEqual({ enabled: true, moveScreenedOut: true });
      const reloaded = yield* makeServerSettingsStore(file);
      expect((yield* reloaded.get).screener).toEqual({ enabled: true, moveScreenedOut: true });
    }),
  );

  it.effect("falls back to the defaults for a corrupt or invalid file", () =>
    Effect.gen(function* () {
      const file = tempFile();
      NodeFs.writeFileSync(file, "not json");
      expect(yield* (yield* makeServerSettingsStore(file)).get).toEqual(DEFAULT_SERVER_SETTINGS);
      NodeFs.writeFileSync(file, JSON.stringify({ screener: { enabled: "yes" } }));
      const store = yield* makeServerSettingsStore(file);
      expect(yield* store.get).toEqual(DEFAULT_SERVER_SETTINGS);
      yield* store.update({ screener: { enabled: true } });
      expect(JSON.parse(read(file))).toEqual({ screener: { enabled: true } });
    }),
  );

  it.effect("streams each change", () =>
    Effect.gen(function* () {
      const store = yield* makeServerSettingsStore(tempFile());
      const changes = yield* store.subscribe;
      const collected = yield* changes.pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* store.update({ screener: { enabled: true } });
      yield* store.update({ screener: { moveScreenedOut: true } });
      const received: ReadonlyArray<ServerSettings> = yield* Fiber.join(collected);
      expect(received.map((settings) => settings.screener)).toEqual([
        { enabled: true, moveScreenedOut: false },
        { enabled: true, moveScreenedOut: true },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("adds notification defaults to an older file and stores one changed switch", () =>
    Effect.gen(function* () {
      const file = tempFile();
      NodeFs.writeFileSync(file, JSON.stringify({ screener: { enabled: true } }));
      const store = yield* makeServerSettingsStore(file);
      expect((yield* store.get).notifications).toEqual(DEFAULT_SERVER_SETTINGS.notifications);
      yield* store.update({ notifications: { assistant: { finished: false } } });
      yield* store.update({ notifications: { newMail: "smart" } });
      expect(JSON.parse(read(file))).toEqual({
        screener: { enabled: true },
        notifications: { newMail: "smart", assistant: { finished: false } },
      });
      const reloaded = yield* makeServerSettingsStore(file);
      expect((yield* reloaded.get).notifications).toEqual({
        newMail: "smart",
        assistant: { finished: false, approval: true, question: true, failed: true },
      });
      yield* reloaded.update({
        notifications: { newMail: "imbox", assistant: { finished: true } },
      });
      expect(JSON.parse(read(file))).toEqual({ screener: { enabled: true } });
    }),
  );

  it("strips nested defaults", () => {
    expect(stripDefaults({ a: { b: true, c: false } }, { a: { b: false, c: false } })).toEqual({
      a: { b: true },
    });
    expect(stripDefaults({ a: { b: false } }, { a: { b: false } })).toBeUndefined();
  });
});

describe("rules setting", () => {
  const newsletters: MailRule = {
    id: "rule-1" as MailRuleId,
    name: "Newsletters",
    prompt: "Move newsletters older than a week to Trash.",
    accountIds: [],
    level: "cleanup",
    onNewMail: false,
  };

  it.effect("reads a rule saved before it could run on new mail with the switch off", () =>
    Effect.gen(function* () {
      const file = tempFile();
      const { onNewMail: _, ...saved } = newsletters;
      NodeFs.writeFileSync(file, JSON.stringify({ assistant: { rules: [saved] } }));
      const store = yield* makeServerSettingsStore(file);
      expect((yield* store.get).assistant.rules).toEqual([newsletters]);
      yield* store.update({ assistant: { rules: [{ ...newsletters, onNewMail: true }] } });
      const reloaded = yield* makeServerSettingsStore(file);
      expect((yield* reloaded.get).assistant.rules[0]?.onNewMail).toBe(true);
    }),
  );

  it.effect("stores rules next to the other assistant settings", () =>
    Effect.gen(function* () {
      const file = tempFile();
      const store = yield* makeServerSettingsStore(file);
      yield* store.update({
        assistant: { instructions: "Answer in Dutch.", writingStyle: "- Short", autoTriage: true },
      });
      yield* store.update({ assistant: { rules: [newsletters] } });
      expect(JSON.parse(read(file))).toEqual({
        assistant: {
          instructions: "Answer in Dutch.",
          writingStyle: "- Short",
          autoTriage: true,
          rules: [newsletters],
        },
      });
      const reloaded = yield* makeServerSettingsStore(file);
      expect((yield* reloaded.get).assistant.rules).toEqual([newsletters]);
      yield* reloaded.update({ assistant: { rules: [] } });
      expect(JSON.parse(read(file))).toEqual({
        assistant: { instructions: "Answer in Dutch.", writingStyle: "- Short", autoTriage: true },
      });
    }),
  );

  it.live("refuses a list with two rules of the same name and keeps the stored rules", () => {
    const home = makeTempHome();
    return Effect.gen(function* () {
      const client = yield* makeClient;
      expect((yield* client["settings.get"]()).assistant.rules).toEqual([]);
      yield* client["settings.update"]({ patch: { assistant: { rules: [newsletters] } } });
      const twin = { ...newsletters, id: "rule-2" as MailRuleId, name: "newsletters" };
      const refused = yield* client["settings.update"]({
        patch: { assistant: { rules: [newsletters, twin] } },
      }).pipe(Effect.exit);
      expect(refused._tag).toBe("Failure");
      expect((yield* client["settings.get"]()).assistant.rules).toEqual([newsletters]);
      expect(
        JSON.parse(read(NodePath.join(home, "userdata", "settings.json"))).assistant.rules,
      ).toEqual([newsletters]);
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ home })));
  });
});

describe("settings RPCs", () => {
  it.live("updates through the RPC and streams the result to listeners", () => {
    const home = makeTempHome();
    return Effect.gen(function* () {
      const client = yield* makeClient;
      expect(yield* client["settings.get"]()).toEqual(DEFAULT_SERVER_SETTINGS);
      const listener = yield* client["settings.events"]().pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Effect.sleep("50 millis");
      const updated = yield* client["settings.update"]({
        patch: { screener: { moveScreenedOut: true } },
      });
      expect(updated.screener).toEqual({ enabled: false, moveScreenedOut: true });
      const [event] = yield* Fiber.join(listener);
      expect(event?.screener.moveScreenedOut).toBe(true);
      expect(JSON.parse(read(NodePath.join(home, "userdata", "settings.json")))).toEqual({
        screener: { moveScreenedOut: true },
      });
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ home })));
  });
});
