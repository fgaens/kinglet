import type { DeviceSession } from "@kinglet/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  detectListener,
  isDeviceSignedOut,
  makeDeviceApi,
  prepareListener,
} from "../src/rpc/device.ts";
import { storedKey } from "../src/rpc/session.ts";

const key = "qzRgvAnDIuGaubQst1xYodRon7Ys2SNkeeDoy7NK5do";

const session: DeviceSession = {
  device: {
    id: "5b1f0c7e-2d4a-4e8b-9a3c-6f7d8e9a0b1c" as DeviceSession["device"]["id"],
    name: "Jane's MacBook Air",
    permissions: ["mail"],
  },
  environment: { id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04", name: "Home Mac" },
  renew: false,
};

const answering = (status: number, body?: unknown) =>
  vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    ),
  );

const failing = () => vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));

afterEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("isDeviceSignedOut", () => {
  it("is signed out only when the host no longer knows the device", async () => {
    const revoked = answering(401);
    expect(await isDeviceSignedOut(revoked)).toBe(true);
    expect(revoked).toHaveBeenCalledWith(
      "/api/device",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
    );
    expect(await isDeviceSignedOut(answering(200, session))).toBe(false);
    expect(await isDeviceSignedOut(answering(503))).toBe(false);
    expect(await isDeviceSignedOut(failing())).toBe(false);
  });
});

describe("detectListener", () => {
  it("knows the administrative listener by its 404", async () => {
    const request = answering(404);
    expect(await detectListener(request, false)).toEqual({ _tag: "administrative" });
    expect(request).toHaveBeenCalledWith(
      "/api/device",
      expect.objectContaining({ cache: "no-store", credentials: "same-origin" }),
    );
  });

  it("shows the link screen for a 401 with the host's reason", async () => {
    expect(await detectListener(answering(401), true)).toEqual({
      _tag: "unlinked",
      reason: "signedOut",
    });
    expect(await detectListener(answering(401, { reason: "replaced" }), true)).toEqual({
      _tag: "unlinked",
      reason: "replaced",
    });
    expect(await detectListener(answering(401, { reason: "signedOut" }), true)).toEqual({
      _tag: "unlinked",
      reason: "signedOut",
    });
    const text = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("Link this device first", { status: 401 })),
    );
    expect(await detectListener(text, true)).toEqual({ _tag: "unlinked", reason: "signedOut" });
  });

  it("reads a session with the host's build and one from an older host without it", async () => {
    const built = { ...session, build: "b7e3c1d9a2f4" };
    expect(await detectListener(answering(200, built), true)).toEqual({
      _tag: "linked",
      session: built,
    });
    expect(await detectListener(answering(200, session), true)).toEqual({
      _tag: "linked",
      session,
    });
  });

  it("reads the device session from a 200", async () => {
    expect(await detectListener(answering(200, session), true)).toEqual({
      _tag: "linked",
      session,
    });
  });

  it("says the host is unavailable on the remote address and why", async () => {
    expect(await detectListener(answering(503), true)).toEqual({
      _tag: "unavailable",
      reason: { _tag: "status", status: 503 },
    });
    expect(await detectListener(answering(502), true)).toEqual({
      _tag: "unavailable",
      reason: { _tag: "status", status: 502 },
    });
    expect(await detectListener(failing(), true)).toEqual({
      _tag: "unavailable",
      reason: { _tag: "network" },
    });
    expect(await detectListener(answering(200, { device: "?" }), true)).toEqual({
      _tag: "unavailable",
      reason: { _tag: "status", status: 200 },
    });
  });

  it("falls back to the administrative client over plain HTTP", async () => {
    expect(await detectListener(failing(), false)).toEqual({ _tag: "administrative" });
    expect(await detectListener(answering(502), false)).toEqual({ _tag: "administrative" });
  });
});

describe("prepareListener", () => {
  it("keeps the sign-in key on the administrative listener", async () => {
    window.history.replaceState(null, "", `/sign-in#key=${key}`);
    expect(await prepareListener(window, answering(404))).toEqual({ _tag: "administrative" });
    expect(storedKey()).toBe(key);
    expect(window.location.pathname).toBe("/");
  });

  it("does nothing with a sign-in link on the remote address", async () => {
    window.history.replaceState(null, "", `/sign-in#key=${key}`);
    expect(await prepareListener(window, answering(401))).toEqual({
      _tag: "unlinked",
      reason: "signedOut",
    });
    expect(storedKey()).toBeNull();
    expect(window.location.pathname).toBe("/sign-in");
    expect(window.location.hash).toBe(`#key=${key}`);
    expect(await prepareListener(window, answering(200, session))).toMatchObject({
      _tag: "linked",
    });
    expect(storedKey()).toBeNull();
  });
});

describe("device API", () => {
  it("requests access with a JSON POST and returns the code", async () => {
    const request = answering(200, { code: "482913", expiresIn: 300 });
    expect(await makeDeviceApi(request).request("Jane's MacBook Air")).toEqual({
      _tag: "ticket",
      ticket: { code: "482913", expiresIn: 300 },
    });
    expect(request).toHaveBeenCalledWith(
      "/api/pair",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        body: JSON.stringify({ name: "Jane's MacBook Air" }),
        headers: { "content-type": "application/json" },
      }),
    );
  });

  it("passes on the host's refusal", async () => {
    const problem = { reason: "closed", message: "Choose Link a device on the host first." };
    expect(await makeDeviceApi(answering(409, problem)).request("Jane's MacBook Air")).toEqual({
      _tag: "refused",
      problem,
    });
    expect(await makeDeviceApi(failing()).request("Jane's MacBook Air")).toMatchObject({
      _tag: "refused",
    });
  });

  it("reads the request's status and collects with a POST", async () => {
    expect(await makeDeviceApi(answering(200, { status: "approved" })).status()).toBe("approved");
    expect(await makeDeviceApi(failing()).status()).toBeNull();
    const request = answering(200, session);
    expect(await makeDeviceApi(request).collect()).toEqual({ _tag: "linked", session });
    expect(request).toHaveBeenCalledWith(
      "/api/pair/collect",
      expect.objectContaining({ method: "POST" }),
    );
    expect(
      await makeDeviceApi(answering(410, { reason: "expired", message: "Expired." })).collect(),
    ).toEqual({
      _tag: "refused",
      problem: { reason: "expired", message: "Expired." },
    });
  });

  it("renews and signs out with a POST", async () => {
    const renew = answering(200, session);
    expect(await makeDeviceApi(renew).renew()).toEqual(session);
    expect(renew).toHaveBeenCalledWith(
      "/api/device/renew",
      expect.objectContaining({ method: "POST" }),
    );
    const signOut = answering(204);
    expect(await makeDeviceApi(signOut).signOut()).toBe(true);
    expect(signOut).toHaveBeenCalledWith(
      "/api/device/sign-out",
      expect.objectContaining({ method: "POST" }),
    );
    expect(await makeDeviceApi(failing()).signOut()).toBe(false);
  });
});
