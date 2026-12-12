import { describe, expect, it } from "vitest";
import { isAllowedOrigin } from "../src/http/origin.ts";

describe("isAllowedOrigin", () => {
  it.each([
    [undefined, "127.0.0.1:4870", true],
    ["http://127.0.0.1:4870", "127.0.0.1:4870", true],
    ["https://evil.example", "127.0.0.1:4870", false],
    ["not a url", "127.0.0.1:4870", false],
    ["http://127.0.0.1:4870", undefined, false],
  ])("origin %s on host %s -> %s", (origin, host, expected) => {
    expect(isAllowedOrigin(origin, host)).toBe(expected);
  });
});
