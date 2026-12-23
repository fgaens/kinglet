import { describe, expect, it } from "vitest";
import { permits } from "../src/permissions.ts";

const origin = "http://127.0.0.1:4871";

describe("permits", () => {
  it("allows notifications for the origin as Electron reports it, with a trailing slash", () => {
    expect(permits("notifications", "http://127.0.0.1:4871/", origin)).toBe(true);
  });

  it("allows notifications for a page of the app and for a bare origin", () => {
    expect(permits("notifications", "http://127.0.0.1:4871/#/settings", origin)).toBe(true);
    expect(permits("notifications", origin, origin)).toBe(true);
  });

  it("refuses other origins, empty origins and permissions Kinglet does not use", () => {
    expect(permits("notifications", "http://127.0.0.1:4870/", origin)).toBe(false);
    expect(permits("notifications", "https://example.com/", origin)).toBe(false);
    expect(permits("notifications", "", origin)).toBe(false);
    expect(permits("geolocation", "http://127.0.0.1:4871/", origin)).toBe(false);
  });
});
