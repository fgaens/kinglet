import { describe, expect, it } from "vitest";
import { electronFuses } from "../scripts/fuses.ts";

describe("electronFuses", () => {
  it("encrypts the cookie store of a packaged build", () => {
    expect(electronFuses.enableCookieEncryption).toBe(true);
  });

  it("keeps the packaged app locked down", () => {
    expect(electronFuses).toEqual({
      runAsNode: false,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      onlyLoadAppFromAsar: true,
    });
  });
});
