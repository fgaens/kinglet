import { describe, expect, it } from "vitest";
import { macSigning } from "../scripts/signing.ts";

describe("macSigning", () => {
  it("builds unsigned with an ad-hoc signature when no certificate is given", () => {
    expect(macSigning({ APPLE_API_KEY: "key.p8" })).toEqual({
      signed: false,
      notarized: false,
      options: { identity: "-", hardenedRuntime: false, notarize: false },
    });
  });

  it("signs with the hardened runtime and notarizes with an API key", () => {
    const signing = macSigning({
      CSC_LINK: "cert.p12",
      APPLE_API_KEY: "key.p8",
      APPLE_API_KEY_ID: "KEYID12345",
      APPLE_API_ISSUER: "00000000-0000-0000-0000-000000000000",
    });
    expect(signing.signed).toBe(true);
    expect(signing.notarized).toBe(true);
    expect(signing.options).toMatchObject({ hardenedRuntime: true, notarize: true });
  });

  it("notarizes with an Apple ID", () => {
    expect(
      macSigning({
        CSC_LINK: "cert.p12",
        APPLE_ID: "dev@example.com",
        APPLE_APP_SPECIFIC_PASSWORD: "xxxx-xxxx-xxxx-xxxx",
        APPLE_TEAM_ID: "ABCDE12345",
      }).notarized,
    ).toBe(true);
  });

  it("signs without notarizing when notarization secrets are incomplete", () => {
    const signing = macSigning({ CSC_LINK: "cert.p12", APPLE_ID: "dev@example.com" });
    expect(signing).toMatchObject({ signed: true, notarized: false });
    expect(signing.options.notarize).toBe(false);
  });
});
