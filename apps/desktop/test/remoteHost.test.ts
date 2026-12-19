import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  deviceAnswer,
  lastContactText,
  noRemoteHost,
  parseHostAddress,
  readRemoteHost,
  reconcile,
  remoteNavigation,
  remoteRequest,
  writeRemoteHost,
  type SavedHost,
} from "../src/remoteHost.ts";

const address = "https://kinglet.tail1234.ts.net";
const homeMac: SavedHost = {
  url: address,
  environmentId: "env-home",
  name: "Home Mac",
  lastContactAt: "2026-12-18T09:30:00.000Z",
};
const now = "2026-12-19T10:00:00.000Z";

describe("remoteRequest", () => {
  it.each([
    "http://127.0.0.1:4870/",
    "http://127.0.0.2:4870/",
    "http://127.255.255.254/",
    "http://127.1:4870/",
    "http://2130706433:4870/",
    "http://localhost:4870/",
    "http://LOCALHOST.:4870/",
    "http://app.localhost:4870/",
    "ws://127.0.0.1:4870/ws",
    "http://[::1]:4870/",
    "http://[0:0:0:0:0:0:0:1]:4870/",
    "http://[::]:4870/",
    "http://[::ffff:127.0.0.1]:4870/",
    "http://0.0.0.0:4870/",
    "http://0:4870/",
    "not a url",
  ])("blocks %s", (url) => {
    expect(remoteRequest(url, { origin: address, confirmed: true })).toBe("block");
    expect(remoteRequest(url, null)).toBe("block");
  });

  it("allows the host's pages and other addresses", () => {
    expect(remoteRequest(address + "/api/device", { origin: address, confirmed: false })).toBe(
      "allow",
    );
    expect(remoteRequest("https://images.example.com/logo.png", null)).toBe("allow");
    expect(remoteRequest("http://128.0.0.1/", null)).toBe("allow");
    expect(remoteRequest("https://localhost.example.com/", null)).toBe("allow");
  });

  it("holds the host's socket until its environment is checked", () => {
    const socket = "wss://kinglet.tail1234.ts.net/ws";
    expect(remoteRequest(socket, { origin: address, confirmed: false })).toBe("unconfirmed");
    expect(remoteRequest(socket, { origin: address, confirmed: true })).toBe("allow");
    expect(
      remoteRequest("wss://kinglet.tail1234.ts.net:8443/ws", { origin: address, confirmed: false }),
    ).toBe("allow");
  });
});

describe("remoteNavigation", () => {
  it("keeps the host's pages, opens other addresses externally and blocks loopback", () => {
    expect(remoteNavigation(address + "/inbox", address)).toBe("allow");
    expect(remoteNavigation("https://example.com/", address)).toBe("external");
    expect(remoteNavigation("http://127.0.0.1:4870/sign-in", address)).toBe("block");
    expect(remoteNavigation("http://app.localhost:4870/", address)).toBe("block");
  });
});

describe("parseHostAddress", () => {
  it("accepts an https address with or without the scheme and port", () => {
    expect(parseHostAddress(" kinglet.tail1234.ts.net ")).toEqual({ ok: true, url: address });
    expect(parseHostAddress("https://Kinglet.tail1234.ts.net/")).toEqual({
      ok: true,
      url: address,
    });
    expect(parseHostAddress("kinglet.tail1234.ts.net:8443")).toEqual({
      ok: true,
      url: address + ":8443",
    });
  });

  it.each([
    ["", "Enter the address"],
    ["http://kinglet.tail1234.ts.net", "https"],
    ["https://jane:secret@kinglet.tail1234.ts.net", "user name"],
    ["https://127.0.0.1:4871", "not this Mac"],
    ["https://app.localhost", "not this Mac"],
    ["https://kinglet.tail1234.ts.net/inbox", "without a path"],
    ["https://kinglet.tail1234.ts.net/#key=abc", "without a path"],
    ["https://", "such as"],
  ])("refuses %j", (input, error) => {
    const result = parseHostAddress(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(error);
  });
});

describe("remote-host.json", () => {
  it("round-trips the saved host in a private file", () => {
    const file = join(mkdtempSync(join(tmpdir(), "kinglet-remote-")), "remote-host.json");
    expect(readRemoteHost(file)).toEqual(noRemoteHost);
    writeRemoteHost(file, { selected: "remote", host: homeMac });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ selected: "remote", host: homeMac });
    expect(readRemoteHost(file)).toEqual({ selected: "remote", host: homeMac });
  });

  it.each([
    "{",
    JSON.stringify({ selected: "remote", host: null }),
    JSON.stringify({ selected: "remote", host: { ...homeMac, url: "http://127.0.0.1:4870" } }),
    JSON.stringify({ selected: "remote", host: { ...homeMac, environmentId: 7 } }),
    JSON.stringify({ selected: "remote", host: { ...homeMac, lastContactAt: "yesterday" } }),
  ])("falls back to this Mac for %s", (content) => {
    const file = join(mkdtempSync(join(tmpdir(), "kinglet-remote-")), "remote-host.json");
    writeFileSync(file, content);
    expect(readRemoteHost(file)).toEqual(noRemoteHost);
  });
});

describe("deviceAnswer", () => {
  it("reads the environment of a linked device", () => {
    expect(
      deviceAnswer(200, {
        device: { id: "device-1", name: "Jane's MacBook", permissions: ["mail"] },
        environment: { id: "env-home", name: "Home Mac" },
        renew: false,
      }),
    ).toEqual({ state: "linked", environment: { id: "env-home", name: "Home Mac" } });
    expect(deviceAnswer(401, null)).toEqual({ state: "unlinked" });
  });

  it.each([
    [200, { environment: { id: "", name: "Home Mac" } }],
    [200, null],
    [403, null],
    [404, null],
    [503, null],
    [502, null],
  ])("treats %i as unreachable", (status, body) => {
    expect(deviceAnswer(status, body).state).toBe("unreachable");
  });
});

describe("reconcile", () => {
  const office = { id: "env-office", name: "Office Mac" };

  it("adopts the first environment and keeps the same one at a new address", () => {
    expect(reconcile(null, address, office, now)).toEqual({
      kind: "keep",
      host: { url: address, environmentId: "env-office", name: "Office Mac", lastContactAt: now },
    });
    expect(
      reconcile({ ...homeMac, environmentId: null, name: null }, address, office, now).kind,
    ).toBe("keep");
    expect(
      reconcile(homeMac, address + ":8443", { id: "env-home", name: "Home Mac" }, now),
    ).toEqual({ kind: "keep", host: { ...homeMac, url: address + ":8443", lastContactAt: now } });
  });

  it("reports a mismatch at the saved address and a replacement elsewhere", () => {
    expect(reconcile(homeMac, address, office, now)).toEqual({ kind: "mismatch" });
    expect(reconcile(homeMac, "https://office.tail1234.ts.net", office, now)).toEqual({
      kind: "replace",
      host: {
        url: "https://office.tail1234.ts.net",
        environmentId: "env-office",
        name: "Office Mac",
        lastContactAt: now,
      },
    });
  });
});

describe("lastContactText", () => {
  it("says when the host was last reached", () => {
    expect(lastContactText(null)).toBe("Kinglet has not reached this host yet.");
    expect(lastContactText(homeMac.lastContactAt)).toMatch(/^Last reached .+\.$/);
  });
});
