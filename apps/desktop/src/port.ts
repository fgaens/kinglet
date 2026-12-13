import * as NodeFs from "node:fs";
import * as NodeNet from "node:net";

export const parsePort = (value: string | undefined | null) => {
  if (value === undefined || value === null) return null;
  const port = Number(value.trim());
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
};

const listenOn = (host: string, port: number) =>
  new Promise<number | null>((resolve) => {
    const server = NodeNet.createServer();
    server.unref();
    server.once("error", () => resolve(null));
    server.listen({ host, port, exclusive: true }, () => {
      const address = server.address();
      const bound = typeof address === "object" && address !== null ? address.port : null;
      server.close(() => resolve(bound));
    });
  });

export const choosePort = async (host: string, preferred: number | null) => {
  if (preferred !== null) {
    const port = await listenOn(host, preferred);
    if (port !== null) return port;
  }
  const port = await listenOn(host, 0);
  if (port === null) throw new Error(`No free port on ${host}`);
  return port;
};

export const readRememberedPort = (file: string) => {
  try {
    return parsePort(NodeFs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

export const rememberPort = (file: string, port: number) => {
  try {
    NodeFs.writeFileSync(file, String(port));
  } catch {
    return;
  }
};
