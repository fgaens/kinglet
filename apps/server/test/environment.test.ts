import { it } from "@effect/vitest";
import type { Environment, RunMode } from "@kinglet/contracts";
import { Deferred, Duration, Effect, Fiber, Option, type Scope, Stream } from "effect";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { afterEach, describe, expect, vi } from "vitest";
import { lockProfile, profileAt } from "../../host/profile.ts";
import { runCommand } from "../src/agents/cli.ts";
import { takeRunMode } from "../src/config/runMode.ts";
import { MailProviderError } from "../src/mail/MailProvider.ts";
import { MailStore } from "../src/mail/MailStore.ts";
import {
  COMPUTER_NAME_TIMEOUT,
  defaultEnvironmentName,
  ENVIRONMENT_FILE,
} from "../src/environment/EnvironmentName.ts";
import { deliveryAgent, jane, news, newsletters, withDelivery } from "./support/delivery.ts";
import { FakeAgent, reply } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTempHome, makeTestApp, type TestAppOptions } from "./support/testApp.ts";

const session = <A, E>(
  options: TestAppOptions,
  body: (client: Client) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* body(client);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp(options)));

const claudeAgent = () => new FakeAgent("claude", reply("s", "Done."));

const nameFile = (home: string) => NodePath.join(home, "userdata", ENVIRONMENT_FILE);

const nameOf = (client: Client) =>
  client["environment.get"]().pipe(Effect.map((environment) => environment.description.name));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("environment identity", () => {
  it.live("reports the locked profile identity in every run mode", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      lockProfile(home).release();
      const profile = profileAt(home);
      const described = (runMode: RunMode) =>
        session({ home, environment: { id: profile.id, runMode, instance: null } }, (client) =>
          client["environment.get"]().pipe(Effect.map((environment) => environment.description)),
        );
      const inApp = yield* described("app");
      lockProfile(home, profile).release();
      const background = yield* described("background");
      expect(inApp.id).toBe(profile.id);
      expect(background.id).toBe(profile.id);
      expect([inApp.runMode, background.runMode]).toEqual(["app", "background"]);
    }),
  );

  it.live("describes the host without paths, ports, addresses or keys", () =>
    session({}, (client) =>
      Effect.gen(function* () {
        const { description } = yield* client["environment.get"]();
        expect(Object.keys(description).toSorted()).toEqual(
          ["arch", "id", "name", "os", "runMode", "startedAt", "version"].toSorted(),
        );
        expect(description).toMatchObject({
          name: "Jane's Mac mini",
          runMode: "standalone",
          os: process.platform,
          arch: process.arch,
          startedAt: "2026-01-01T00:00:00.000Z",
        });
        const text = JSON.stringify(description);
        expect(text).not.toMatch(/kinglet-test-|127\.0\.0\.1|sign-in|key/);
      }),
    ),
  );
});

describe("environment name", () => {
  it.live("trims a new name, stores it privately and keeps it after a restart", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      yield* session({ home }, (client) =>
        Effect.gen(function* () {
          expect(yield* nameOf(client)).toBe("Jane's Mac mini");
          const renamed = yield* client["environment.rename"]({ name: "  Home Mac " });
          expect(renamed.name).toBe("Home Mac");
          expect(yield* nameOf(client)).toBe("Home Mac");
        }),
      );
      expect(JSON.parse(NodeFs.readFileSync(nameFile(home), "utf8"))).toEqual({
        name: "Home Mac",
      });
      expect(NodeFs.statSync(nameFile(home)).mode & 0o777).toBe(0o600);
      expect(yield* session({ home }, nameOf)).toBe("Home Mac");
    }),
  );

  it.live("rejects empty, too long and control-character names and keeps the previous one", () =>
    session({}, (client) =>
      Effect.gen(function* () {
        yield* client["environment.rename"]({ name: "Home Mac" });
        for (const name of ["", "   ", "x".repeat(65), "Home\u0007Mac", "Home\nMac"]) {
          const result = yield* client["environment.rename"]({ name }).pipe(Effect.flip);
          expect(result.reason).toBe("invalid");
        }
        expect(yield* nameOf(client)).toBe("Home Mac");
        const longest = "x".repeat(64);
        expect((yield* client["environment.rename"]({ name: longest })).name).toBe(longest);
      }),
    ),
  );

  it.live("restores the default name when cleared", () => {
    const home = makeTempHome();
    return session({ home }, (client) =>
      Effect.gen(function* () {
        yield* client["environment.rename"]({ name: "Home Mac" });
        expect((yield* client["environment.rename"]({ name: null })).name).toBe("Jane's Mac mini");
        expect(yield* nameOf(client)).toBe("Jane's Mac mini");
        expect(NodeFs.existsSync(nameFile(home))).toBe(false);
      }),
    );
  });

  it.live("starts with the default name when the stored file is corrupt", () =>
    Effect.gen(function* () {
      for (const contents of ["{not json", JSON.stringify({ name: 5 }), JSON.stringify({})]) {
        const home = makeTempHome();
        NodeFs.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
        NodeFs.writeFileSync(nameFile(home), contents);
        expect(yield* session({ home }, nameOf)).toBe("Jane's Mac mini");
      }
    }),
  );

  it.live("keeps the previous name and reports an error when the write fails", () => {
    const home = makeTempHome();
    NodeFs.mkdirSync(NodePath.join(nameFile(home), "blocked"), { recursive: true });
    return session({ home }, (client) =>
      Effect.gen(function* () {
        const error = yield* client["environment.rename"]({ name: "Home Mac" }).pipe(Effect.flip);
        expect(error.reason).toBe("write");
        expect(error.message).toContain("Could not save the name");
        expect(yield* nameOf(client)).toBe("Jane's Mac mini");
      }),
    );
  });

  it.live("falls back to the host name without .local when the computer name is slow", () =>
    Effect.gen(function* () {
      expect(COMPUTER_NAME_TIMEOUT).toBe("2 seconds");
      const options = { hostName: () => "janes-mini.local", timeout: Duration.millis(50) };
      expect(yield* defaultEnvironmentName({ ...options, computerName: Effect.never })).toBe(
        "janes-mini",
      );
      expect(
        yield* defaultEnvironmentName({ ...options, computerName: Effect.succeed(null) }),
      ).toBe("janes-mini");
      expect(
        yield* defaultEnvironmentName({
          ...options,
          computerName: Effect.succeed("Jane's Mac mini\n"),
        }),
      ).toBe("Jane's Mac mini");
    }),
  );

  it.live("uses the host name when the computer name never answers", () =>
    session({ computerName: Effect.never, hostName: "janes-mini.local" }, nameOf).pipe(
      Effect.map((name) => expect(name).toBe("janes-mini")),
    ),
  );
});

describe("run mode", () => {
  it("reads the run mode once and removes it from the environment", () => {
    const cases: ReadonlyArray<readonly [string | undefined, RunMode]> = [
      ["app", "app"],
      ["background", "background"],
      ["standalone", "standalone"],
      ["root", "standalone"],
      [undefined, "standalone"],
    ];
    for (const [value, mode] of cases) {
      const env: NodeJS.ProcessEnv = value === undefined ? {} : { KINGLET_RUN_MODE: value };
      expect(takeRunMode(env)).toBe(mode);
      expect(env).not.toHaveProperty("KINGLET_RUN_MODE");
    }
  });

  it.live("is not inherited by agent processes", () =>
    Effect.gen(function* () {
      vi.stubEnv("KINGLET_RUN_MODE", "app");
      expect(takeRunMode()).toBe("app");
      const result = yield* runCommand(process.execPath, [
        "-e",
        "process.stdout.write(process.env.KINGLET_RUN_MODE ?? 'unset')",
      ]);
      expect(result.stdout).toBe("unset");
    }),
  );
});

describe("environment health", () => {
  it.live("is ok with no accounts and an agent available", () =>
    session({ agents: [claudeAgent().adapter] }, (client) =>
      Effect.gen(function* () {
        const { health } = yield* client["environment.get"]();
        expect(health.accounts).toEqual([]);
        expect(health.agents.map((agent) => [agent.kind, agent.installed])).toEqual([
          ["claude", true],
        ]);
        expect(health.automation).toEqual({ state: { _tag: "off" }, lastTriageAt: null });
        expect(health.status).toBe("ok");
      }),
    ),
  );

  it.live("needs attention when triage is on and no agent is available, before any mail", () => {
    const claude = claudeAgent();
    claude.authenticated = false;
    return session({ agents: [claude.adapter] }, (client) =>
      Effect.gen(function* () {
        expect((yield* client["environment.get"]()).health.status).toBe("ok");
        yield* client["settings.update"]({ patch: { assistant: { autoTriage: true } } });
        const { health } = yield* client["environment.get"]();
        expect(health.automation.state).toEqual({ _tag: "idle" });
        expect(health.status).toBe("attention");
      }),
    );
  });

  it.live("reports each completed pass and keeps the last error while a retry runs", () => {
    const fake = new FakeMailServer();
    const home = makeTempHome();
    return Effect.gen(function* () {
      const synced = yield* session({ home, fake }, (client) =>
        Effect.gen(function* () {
          yield* client["accounts.addImap"](input);
          const first = yield* eventually(
            client["environment.get"]().pipe(
              Effect.map(({ health }) => {
                const account = health.accounts[0];
                return account?.lastSyncedAt === null ? undefined : account;
              }),
            ),
          );
          expect(first).toMatchObject({ email: input.email, lastError: null });
          expect(first?.lastPassAt).toBe(first?.lastSyncedAt);

          fake.unreachable = true;
          yield* client["accounts.syncNow"]({ accountId: first!.accountId });
          const failed = yield* eventually(
            client["environment.get"]().pipe(
              Effect.map(({ health }) =>
                health.accounts[0]?.lastError === null ? undefined : health,
              ),
            ),
          );
          expect(failed.status).toBe("degraded");
          expect(failed.accounts[0]).toMatchObject({
            lastSyncedAt: first!.lastSyncedAt,
            lastError: { reason: "failed", message: "Could not reach the mail server" },
          });

          const gate = yield* Deferred.make<void>();
          fake.beforeFolderState = () => Deferred.await(gate);
          fake.unreachable = false;
          yield* client["accounts.syncNow"]({ accountId: first!.accountId });
          yield* eventually(
            client["accounts.list"]().pipe(
              Effect.map((accounts) =>
                accounts[0]?.syncStatus._tag === "syncing" ? true : undefined,
              ),
            ),
          );
          const retrying = yield* client["environment.get"]();
          expect(retrying.health.status).toBe("degraded");
          expect(retrying.health.accounts[0]?.lastError?.reason).toBe("failed");

          yield* Deferred.succeed(gate, undefined);
          return yield* eventually(
            client["environment.get"]().pipe(
              Effect.map(({ health }) =>
                health.accounts[0]?.lastError === null && health.status === "ok"
                  ? health.accounts[0]
                  : undefined,
              ),
            ),
          );
        }),
      );
      fake.unreachable = true;
      const restarted = yield* session({ home, fake }, (client) =>
        client["environment.get"]().pipe(Effect.map(({ health }) => health.accounts[0])),
      );
      expect(restarted?.lastSyncedAt).toBe(synced?.lastSyncedAt);
    });
  });

  it.live("needs attention when the account's mailbox is gone", () => {
    const fake = new FakeMailServer();
    return session({ fake }, (client) =>
      Effect.gen(function* () {
        yield* client["accounts.addImap"](input);
        const [account] = yield* client["accounts.list"]();
        fake.beforeFolderState = () =>
          Effect.fail(new MailProviderError({ reason: "notFound", message: "No folder INBOX" }));
        yield* client["accounts.syncNow"]({ accountId: account!.id });
        const health = yield* eventually(
          client["environment.get"]().pipe(
            Effect.map(({ health }) =>
              health.accounts[0]?.lastError?.reason === "notFound" ? health : undefined,
            ),
          ),
        );
        expect(health.status).toBe("attention");
      }),
    );
  });
});

describe("environment events", () => {
  const collect = (client: Client) =>
    Effect.gen(function* () {
      const seen: Array<Environment> = [];
      const fiber = yield* client["environment.events"]().pipe(
        Stream.runForEach((value) => Effect.sync(() => seen.push(value))),
        Effect.forkScoped,
      );
      yield* eventually(Effect.sync(() => (seen.length > 0 ? true : undefined)));
      return { seen, fiber };
    });

  it.live("sends the current value first and a finished sync within two seconds", () => {
    const fake = new FakeMailServer();
    return session({ fake }, (client) =>
      Effect.gen(function* () {
        const { seen } = yield* collect(client);
        expect(seen[0]?.description.name).toBe("Jane's Mac mini");
        expect(seen[0]?.health.accounts).toEqual([]);
        const started = Date.now();
        yield* client["accounts.addImap"](input);
        const synced = yield* eventually(
          Effect.sync(() =>
            seen.at(-1)?.health.accounts[0]?.lastSyncedAt == null ? undefined : seen.at(-1),
          ),
        );
        expect(Date.now() - started).toBeLessThan(2_000);
        expect(synced?.health.status).toBe("ok");
      }),
    );
  });

  it.live("sends nothing when nothing changed", () =>
    session({}, (client) =>
      Effect.gen(function* () {
        const { seen } = yield* collect(client);
        yield* client["settings.update"]({ patch: { notifications: { newMail: "smart" } } });
        yield* Effect.sleep("1500 millis");
        expect(seen).toHaveLength(1);
      }),
    ),
  );

  it.live("shows a rename to every subscriber", () =>
    session({}, (client) =>
      Effect.gen(function* () {
        const first = yield* collect(client);
        const second = yield* collect(client);
        yield* client["environment.rename"]({ name: "Office Mac" });
        for (const { seen } of [first, second]) {
          yield* eventually(
            Effect.sync(() => (seen.at(-1)?.description.name === "Office Mac" ? true : undefined)),
          );
        }
      }),
    ),
  );

  it.live("checks agents only while someone subscribes", () => {
    const claude = claudeAgent();
    return session({ agents: [claude.adapter], agentRefresh: "50 millis" }, (client) =>
      Effect.gen(function* () {
        yield* Effect.sleep("300 millis");
        expect(claude.statusCalls).toBe(0);
        const { fiber } = yield* collect(client);
        yield* eventually(Effect.sync(() => (claude.statusCalls >= 3 ? true : undefined)));
        yield* Fiber.interrupt(fiber);
        yield* Effect.sleep("100 millis");
        const after = claude.statusCalls;
        yield* Effect.sleep("300 millis");
        expect(claude.statusCalls).toBe(after);
      }),
    );
  });
});

describe("delivery health", () => {
  it.live(
    "counts pending, sorting and the week's waits and keeps the overall status",
    () => {
      const agent = deliveryAgent({
        "News 1": { rule: newsletters.id },
        "This week in news": { rule: newsletters.id },
      });
      agent.gateRuns = true;
      return withDelivery(
        agent,
        (harness) =>
          Effect.gen(function* () {
            const seen: Array<Environment> = [];
            yield* harness.client["environment.events"]().pipe(
              Stream.runForEach((value) => Effect.sync(() => seen.push(value))),
              Effect.forkScoped,
            );
            yield* harness.saveRules([newsletters]);
            const before = (yield* harness.client["environment.get"]()).health;
            expect(before.delivery).toEqual({
              pending: 0,
              sorting: 0,
              lastProcessedAt: null,
              week: {
                arrivals: 0,
                waited: 0,
                byDeadline: 0,
                movedAfterAlert: 0,
                medianSeconds: null,
              },
            });
            const [first] = yield* harness.arrive([["News 1", { from: news }]]);
            yield* harness.runTurn(1);
            const [weekly, lunch] = yield* harness.arrive([
              ["This week in news", { from: news }],
              ["Lunch on Friday?", { from: jane, flags: { seen: true } }],
            ]);
            yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "job");
            yield* harness.arrivalWhen(lunch!, (entry) => entry.releaseReason === "immediate");
            const waiting = (yield* harness.client["environment.get"]()).health;
            expect(waiting.delivery).toMatchObject({ pending: 2, sorting: 0 });
            expect(waiting.status).toBe(before.status);
            const mark = seen.length;
            const store = yield* MailStore;
            expect(Option.isSome(yield* store.getBody(weekly!))).toBe(true);
            const unread = (harness.fake.folders.get("INBOX")?.messages ?? [])
              .filter((message) => ["News 1", "This week in news"].includes(message.header.subject))
              .map((message) => message.header.flags.seen);
            expect(unread).toEqual([false, false]);

            const released = yield* harness.arrivalWhen(
              weekly!,
              (entry) => entry.releasedAt !== null,
            );
            const lower = yield* eventually(
              Effect.sync(() =>
                seen.slice(mark).find((value) => value.health.delivery.pending === 0),
              ),
            );
            expect(Date.now() - Date.parse(released.releasedAt!)).toBeLessThan(2_000);
            expect(lower.health.delivery.sorting).toBe(2);
            expect(lower.health.status).toBe(before.status);

            yield* harness.client["messages.move"]({
              messageIds: [first!],
              target: { _tag: "role", role: "archive" },
            });
            yield* agent.finishRun(1);
            const second = yield* harness.runTurn(2);
            yield* harness.archiveInRun(second);
            yield* agent.finishRun(2);
            yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "done");
            const after = yield* eventually(
              harness.client["environment.get"]().pipe(
                Effect.map((environment) =>
                  environment.health.delivery.sorting === 0 ? environment.health : undefined,
                ),
              ),
            );
            expect(after.delivery).toMatchObject({
              pending: 0,
              sorting: 0,
              week: { arrivals: 3, waited: 2, byDeadline: 2, movedAfterAlert: 1 },
            });
            expect(after.delivery.lastProcessedAt).not.toBeNull();
            expect(after.delivery.week.medianSeconds).toBeGreaterThanOrEqual(1.5);
            expect(after.delivery.week.medianSeconds).toBeLessThan(10);
            expect(after.status).toBe(before.status);
          }),
        { app: { deliveryDeadline: "1500 millis" } },
      );
    },
    20_000,
  );
});
