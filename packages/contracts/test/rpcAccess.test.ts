import * as Rpc from "effect/rpc/Rpc";
import { describe, expect, expectTypeOf, it } from "vitest";
import { KingletRpcs } from "../src/rpc.ts";
import {
  ASSISTANT_RPCS,
  DeviceAccess,
  DeviceRpcs,
  LOCAL_RPCS,
  RPC_ACCESS,
  rpcAccess,
  type RpcClassification,
  type RpcTag,
} from "../src/rpcAccess.ts";

const sorted = (tags: Iterable<string>) => [...tags].toSorted();

describe("RPC classification", () => {
  it("classifies every RPC exactly once", () => {
    expect(sorted(Object.keys(RPC_ACCESS))).toEqual(sorted(KingletRpcs.requests.keys()));
    expect(new Set(Object.values(RPC_ACCESS))).toEqual(new Set(["local", "mail", "assistant"]));
  });

  it("keeps exactly these RPCs local", () => {
    expect(sorted(LOCAL_RPCS)).toEqual(
      sorted([
        "server.getInfo",
        "environment.rename",
        "settings.update",
        "accounts.addImap",
        "accounts.discover",
        "accounts.remove",
        "accounts.setSignature",
        "accounts.setColor",
        "oauth.providers",
        "oauth.setGoogleClient",
        "oauth.clearGoogleClient",
        "oauth.start",
        "oauth.finish",
        "oauth.cancel",
        "agentAccess.list",
        "agentAccess.create",
        "agentAccess.revoke",
        "writingStyle.learn",
        "remoteAccess.get",
        "remoteAccess.events",
        "remoteAccess.turnOn",
        "remoteAccess.turnOff",
        "remoteAccess.remove",
        "remoteAccess.checkRoute",
        "remoteAccess.dismissMoved",
        "devices.list",
        "devices.events",
        "devices.openPairing",
        "devices.match",
        "devices.approve",
        "devices.deny",
        "devices.setPermissions",
        "devices.revoke",
      ]),
    );
  });

  it("requires the assistant permission for exactly these RPCs", () => {
    expect(sorted(ASSISTANT_RPCS)).toEqual(
      sorted([
        "threads.list",
        "threads.create",
        "threads.get",
        "threads.send",
        "threads.retry",
        "threads.interrupt",
        "threads.respond",
        "threads.answer",
        "threads.unqueue",
        "threads.sendQueued",
        "threads.delete",
        "agent.events",
        "triage.run",
        "rules.run",
        "replyLater.draft",
        "replyLater.draftAll",
        "screener.suggest",
        "senders.suggest",
        "usage.refresh",
      ]),
    );
  });

  it("offers devices every RPC except the local ones, behind the permission check", () => {
    const offered = [...DeviceRpcs.requests.keys()];
    expect(sorted(offered)).toEqual(
      sorted(
        [...KingletRpcs.requests.keys()].filter(
          (tag) => RPC_ACCESS[tag as keyof typeof RPC_ACCESS] !== "local",
        ),
      ),
    );
    for (const tag of LOCAL_RPCS) expect(DeviceRpcs.requests.has(tag)).toBe(false);
    for (const rpc of DeviceRpcs.requests.values())
      expect(rpc.middlewares.has(DeviceAccess)).toBe(true);
  });

  it("gives every draft RPC to devices with the mail permission", () => {
    const drafts = ["drafts.list", "drafts.get", "drafts.save", "drafts.send", "drafts.discard"];
    expect(sorted(Object.keys(RPC_ACCESS).filter((tag) => tag.startsWith("drafts.")))).toEqual(
      sorted(drafts),
    );
    for (const tag of drafts) {
      expect(rpcAccess(tag)).toBe("mail");
      expect(DeviceRpcs.requests.has(tag)).toBe(true);
    }
  });

  it("treats an unknown tag as local", () => {
    expect(rpcAccess("mail.send")).toBe("mail");
    expect(rpcAccess("threads.create")).toBe("assistant");
    expect(rpcAccess("server.getInfo")).toBe("local");
    expect(rpcAccess("server.shutdown")).toBe("local");
    expect(rpcAccess("toString")).toBe("local");
  });

  it("does not compile for an unclassified RPC", () => {
    const Extended = KingletRpcs.add(Rpc.make("server.unclassified"));
    expectTypeOf(RPC_ACCESS).toExtend<RpcClassification<typeof KingletRpcs>>();
    expectTypeOf(RPC_ACCESS).not.toExtend<RpcClassification<typeof Extended>>();
    expectTypeOf<RpcTag<typeof DeviceRpcs>>().not.toEqualTypeOf<RpcTag<typeof KingletRpcs>>();
    expectTypeOf<"server.getInfo">().not.toExtend<RpcTag<typeof DeviceRpcs>>();
    expectTypeOf<"devices.approve">().not.toExtend<RpcTag<typeof DeviceRpcs>>();
    expectTypeOf<"mail.send">().toExtend<RpcTag<typeof DeviceRpcs>>();
    expectTypeOf<"threads.create">().toExtend<RpcTag<typeof DeviceRpcs>>();
  });
});
