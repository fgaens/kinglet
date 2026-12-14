import { describe, expect, it } from "vitest";
import {
  allowedHostnames,
  isAllowedHost,
  isAllowedOrigin,
  isLoopbackHost,
} from "../src/http/origin.ts";

const loopback = allowedHostnames("127.0.0.1");

describe("isAllowedOrigin", () => {
  it.each([
    [undefined, "127.0.0.1:4870", true],
    ["http://127.0.0.1:4870", "127.0.0.1:4870", true],
    ["http://localhost:5173", "localhost:5173", true],
    ["http://[::1]:4870", "[::1]:4870", true],
    ["https://evil.example", "127.0.0.1:4870", false],
    ["http://evil.example:4870", "evil.example:4870", false],
    [undefined, "evil.example:4870", false],
    ["http://127.0.0.1.evil.example:4870", "127.0.0.1.evil.example:4870", false],
    ["http://127.0.0.1:5173", "127.0.0.1:4870", false],
    ["not a url", "127.0.0.1:4870", false],
    ["null", "127.0.0.1:4870", false],
    ["http://127.0.0.1:4870", undefined, false],
  ])("origin %s on host %s -> %s", (origin, host, expected) => {
    expect(isAllowedOrigin(origin, host, loopback)).toBe(expected);
  });
});

describe("isAllowedHost", () => {
  it.each([
    ["127.0.0.1:4870", true],
    ["LOCALHOST:4870", true],
    ["localhost", true],
    ["[::1]:4870", true],
    ["evil.example:4870", false],
    ["localhost.evil.example", false],
    ["127.0.0.1:4870@evil.example", false],
    ["", false],
    [undefined, false],
  ])("host %s -> %s", (host, expected) => {
    expect(isAllowedHost(host, loopback)).toBe(expected);
  });

  it("also accepts the address the server was told to listen on", () => {
    expect(isAllowedHost("192.168.1.20:4870", allowedHostnames("192.168.1.20"))).toBe(true);
    expect(isAllowedHost("192.168.1.21:4870", allowedHostnames("192.168.1.20"))).toBe(false);
    expect(isAllowedHost("192.168.1.20:4870", allowedHostnames("0.0.0.0"))).toBe(false);
  });
});

describe("isLoopbackHost", () => {
  it.each([
    ["127.0.0.1", true],
    ["localhost", true],
    ["::1", true],
    ["0.0.0.0", false],
    ["::", false],
    ["192.168.1.20", false],
  ])("%s -> %s", (host, expected) => {
    expect(isLoopbackHost(host)).toBe(expected);
  });
});
