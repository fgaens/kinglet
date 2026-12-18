import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clientProtocols,
  isSignedOut,
  socketProtocols,
  storedKey,
  takeKeyFromUrl,
} from "../src/rpc/session.ts";

const key = "qzRgvAnDIuGaubQst1xYodRon7Ys2SNkeeDoy7NK5do";

afterEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("takeKeyFromUrl", () => {
  it("keeps the key from the sign-in link and drops it from the address", () => {
    window.history.replaceState(null, "", `/sign-in#key=${key}`);
    takeKeyFromUrl();
    expect(storedKey()).toBe(key);
    expect(window.location.pathname).toBe("/");
    expect(window.location.hash).toBe("");
  });

  it("ignores a malformed key but still leaves the sign-in address", () => {
    localStorage.setItem("kinglet-key", key);
    window.history.replaceState(null, "", "/sign-in#key=guess");
    takeKeyFromUrl();
    expect(storedKey()).toBe(key);
    expect(window.location.pathname).toBe("/");
  });

  it("leaves other addresses alone", () => {
    window.history.replaceState(null, "", `/#key=${key}`);
    takeKeyFromUrl();
    expect(storedKey()).toBeNull();
    expect(window.location.hash).toBe(`#key=${key}`);
  });
});

describe("socketProtocols", () => {
  it("offers the key as a second protocol", () => {
    expect(socketProtocols(key)).toEqual(["kinglet", `kinglet-key.${key}`]);
    expect(socketProtocols(null)).toEqual(["kinglet"]);
  });

  it("never offers a key from a linked device", () => {
    localStorage.setItem("kinglet-key", key);
    expect(clientProtocols(true)).toEqual(["kinglet"]);
    expect(clientProtocols(false)).toEqual(["kinglet", `kinglet-key.${key}`]);
  });
});

describe("isSignedOut", () => {
  const answering = (status: number) =>
    vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status })));

  it("is signed out without a key, without asking the server", async () => {
    const request = answering(204);
    expect(await isSignedOut(null, request)).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  it("asks the server with the key", async () => {
    const request = answering(401);
    expect(await isSignedOut(key, request)).toBe(true);
    expect(request).toHaveBeenCalledWith(
      "/api/session",
      expect.objectContaining({ headers: { authorization: `Bearer ${key}` } }),
    );
    expect(await isSignedOut(key, answering(204))).toBe(false);
  });

  it("is not signed out when the server can't be reached", async () => {
    const request = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await isSignedOut(key, request)).toBe(false);
  });
});
