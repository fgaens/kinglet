import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { signInWhenSignedOut } from "../src/rpc/session.ts";

const answering = (status: number) =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status })));

describe("signInWhenSignedOut", () => {
  it("opens the sign-in page when the server says the browser is signed out", async () => {
    const request = answering(401);
    const open = vi.fn();
    await Effect.runPromise(signInWhenSignedOut(request, open));
    expect(request).toHaveBeenCalledWith(
      "/api/session",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(open).toHaveBeenCalledWith("/sign-in");
  });

  it("stays when the browser is signed in", async () => {
    const open = vi.fn();
    await Effect.runPromise(signInWhenSignedOut(answering(204), open));
    expect(open).not.toHaveBeenCalled();
  });

  it("stays when the server can't be reached", async () => {
    const open = vi.fn();
    const request = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
    await Effect.runPromise(signInWhenSignedOut(request, open));
    expect(open).not.toHaveBeenCalled();
  });
});
