import * as NodeNet from "node:net";
import { describe, expect, it } from "vitest";
import { choosePort, parsePort } from "../src/port.ts";

const occupy = () =>
  new Promise<NodeNet.Server>((resolve) => {
    const server = NodeNet.createServer();
    server.listen({ host: "127.0.0.1", port: 0 }, () => resolve(server));
  });

describe("parsePort", () => {
  it("accepts valid ports only", () => {
    expect(parsePort("4871\n")).toBe(4871);
    expect(parsePort("0")).toBeNull();
    expect(parsePort("70000")).toBeNull();
    expect(parsePort("abc")).toBeNull();
    expect(parsePort(undefined)).toBeNull();
  });
});

describe("choosePort", () => {
  it("uses the preferred port when it is free", async () => {
    const server = await occupy();
    const address = server.address() as NodeNet.AddressInfo;
    await new Promise((resolve) => server.close(resolve));
    expect(await choosePort("127.0.0.1", address.port)).toBe(address.port);
  });

  it("falls back to another free port when the preferred one is taken", async () => {
    const server = await occupy();
    const taken = (server.address() as NodeNet.AddressInfo).port;
    const port = await choosePort("127.0.0.1", taken);
    server.close();
    expect(port).not.toBe(taken);
    expect(port).toBeGreaterThan(0);
  });
});
