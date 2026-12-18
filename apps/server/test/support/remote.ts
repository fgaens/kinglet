import { Effect } from "effect";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";

export const EXTERNAL_HOST = "kinglet.tail1234.ts.net";
export const EXTERNAL_URL = `https://${EXTERNAL_HOST}`;

export interface RawResponse {
  readonly status: number;
  readonly body: string;
  readonly headers: NodeHttp.IncomingHttpHeaders;
}

export const freePort = Effect.promise(
  () =>
    new Promise<number>((resolve, reject) => {
      const server = NodeNet.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        const port = typeof address === "object" && address !== null ? address.port : 0;
        server.close(() => resolve(port));
      });
    }),
);

export const listenOn = (port: number) =>
  Effect.promise(
    () =>
      new Promise<NodeNet.Server | null>((resolve) => {
        const server = NodeNet.createServer();
        server.once("error", () => resolve(null));
        server.listen(port, "127.0.0.1", () => resolve(server));
      }),
  );

export const closeServer = (server: NodeNet.Server) =>
  Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve())));

export const occupy = (port: number) =>
  Effect.acquireRelease(
    Effect.flatMap(listenOn(port), (server) =>
      server === null ? Effect.die(new Error(`Port ${port} is taken`)) : Effect.succeed(server),
    ),
    closeServer,
  );

export const isFree = (port: number) =>
  Effect.flatMap(listenOn(port), (server) =>
    server === null ? Effect.succeed(false) : Effect.as(closeServer(server), true),
  );

export const rawRequest = (
  port: number,
  path: string,
  options: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  } = {},
) =>
  Effect.promise(
    () =>
      new Promise<RawResponse>((resolve, reject) => {
        const request = NodeHttp.request(
          {
            host: "127.0.0.1",
            port,
            path,
            method: options.method ?? "GET",
            headers: options.headers ?? {},
            setHost: false,
            agent: false,
          },
          (response) => {
            let body = "";
            response.setEncoding("utf8");
            response.on("data", (chunk: string) => (body += chunk));
            response.on("end", () =>
              resolve({ status: response.statusCode ?? 0, body, headers: response.headers }),
            );
          },
        );
        request.on("upgrade", (response, socket) => {
          socket.destroy();
          resolve({ status: response.statusCode ?? 0, body: "", headers: response.headers });
        });
        request.on("error", reject);
        request.end(options.body);
      }),
  );
