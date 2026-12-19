import { NodeHttpServer } from "@effect/platform-node";
import { it } from "@effect/vitest";
import type { DeviceSession } from "@kinglet/contracts";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import * as NodeFs from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { describe, expect } from "vitest";
import { AppKey } from "../src/http/AppKey.ts";
import { HostGuard, StaticRoute } from "../src/http/HttpApp.ts";
import { makeClient } from "./support/mailClient.ts";
import { json, pairDevice, pairingApp, remoteGet, remotePort } from "./support/pairing.ts";
import { EXTERNAL_HOST } from "./support/remote.ts";
import { makeTempHome, makeTestApp } from "./support/testApp.ts";

const script = `export const greeting = ${JSON.stringify("Hello from Kinglet ".repeat(120))};\n`;
const styles = `.inbox { color: #1d1d1f; }\n`.repeat(80);
const page = `<!doctype html><html><head><title>Kinglet</title></head><body>${"<p>Inbox</p>".repeat(120)}</body></html>`;
const manifest = JSON.stringify({ id: "/", start_url: "/", scope: "/", name: "Kinglet" });
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

const files: Record<string, string | Buffer> = {
  "index.html": page,
  "assets/index-B4x7Qe2a.js": script,
  "assets/index-C9d2Lm1k.css": styles,
  "sw.js": "self.addEventListener('fetch', () => {});\n",
  "manifest.webmanifest": manifest,
  "build.json": JSON.stringify({ build: "b7e3c1d9a2f4" }),
  "appearance.js": "document.documentElement.dataset.theme = 'light';\n",
  "icons/icon-192.png": png,
  "apple-touch-icon.png": png,
  "icon.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
};

const root = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-static-"));
for (const [name, content] of Object.entries(files)) {
  NodeFs.mkdirSync(NodePath.dirname(NodePath.join(root, name)), { recursive: true });
  NodeFs.writeFileSync(NodePath.join(root, name), content);
}
for (const name of ["index.html", "assets/index-B4x7Qe2a.js", "manifest.webmanifest"]) {
  NodeFs.writeFileSync(
    NodePath.join(root, `${name}.br`),
    NodeZlib.brotliCompressSync(Buffer.from(files[name] ?? "")),
  );
}
for (const name of ["index.html", "assets/index-B4x7Qe2a.js", "assets/index-C9d2Lm1k.css"]) {
  NodeFs.writeFileSync(
    NodePath.join(root, `${name}.gz`),
    NodeZlib.gzipSync(Buffer.from(files[name] ?? "")),
  );
}

interface BytesResponse {
  readonly status: number;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  readonly body: Buffer;
}

const getBytes = (port: number, path: string, headers: Record<string, string>) =>
  Effect.promise(
    () =>
      new Promise<BytesResponse>((resolve, reject) => {
        const request = NodeHttp.request(
          { host: "127.0.0.1", port, path, headers, setHost: false, agent: false },
          (response) => {
            const chunks: Array<Buffer> = [];
            response.on("data", (chunk: Buffer) => chunks.push(chunk));
            response.on("end", () =>
              resolve({
                status: response.statusCode ?? 0,
                headers: response.headers,
                body: Buffer.concat(chunks),
              }),
            );
          },
        );
        request.on("error", reject);
        request.end();
      }),
  );

const remote = (path: string, headers: Record<string, string> = {}) =>
  Effect.flatMap(remotePort, (port) => getBytes(port, path, { host: EXTERNAL_HOST, ...headers }));

const decoded = (response: BytesResponse) => {
  const encoding = response.headers["content-encoding"];
  if (encoding === "br") return NodeZlib.brotliDecompressSync(response.body).toString("utf8");
  if (encoding === "gzip") return NodeZlib.gunzipSync(response.body).toString("utf8");
  return response.body.toString("utf8");
};

const app = () => pairingApp({ webDistDir: root });

const scriptPath = "/assets/index-B4x7Qe2a.js";
const stylesPath = "/assets/index-C9d2Lm1k.css";

describe("remote static delivery", () => {
  it.effect("serves Brotli, gzip or the plain file by what the browser accepts", () =>
    Effect.gen(function* () {
      const cases = [
        ["br, gzip", "br"],
        ["gzip, deflate, br", "br"],
        ["gzip", "gzip"],
        ["br;q=0, gzip", "gzip"],
        ["identity", undefined],
        ["", undefined],
      ] as const;
      for (const [accept, encoding] of cases) {
        const response = yield* remote(
          scriptPath,
          accept === "" ? {} : { "accept-encoding": accept },
        );
        expect(response.status).toBe(200);
        expect(response.headers["content-encoding"]).toBe(encoding);
        expect(response.headers["content-type"]).toBe("text/javascript; charset=utf-8");
        expect(response.headers["vary"]).toBe("accept-encoding");
        expect(response.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
        expect(decoded(response)).toBe(script);
      }
      const plain = yield* remote(scriptPath);
      expect(plain.headers["content-length"]).toBe(String(Buffer.byteLength(script)));
    }).pipe(Effect.provide(app())),
  );

  it.effect("falls back to gzip or the plain file when the Brotli file is missing", () =>
    Effect.gen(function* () {
      const gzip = yield* remote(stylesPath, { "accept-encoding": "br, gzip" });
      expect(gzip.headers["content-encoding"]).toBe("gzip");
      expect(gzip.headers["content-type"]).toBe("text/css; charset=utf-8");
      expect(decoded(gzip)).toBe(styles);
      const plain = yield* remote(stylesPath, { "accept-encoding": "br" });
      expect(plain.headers["content-encoding"]).toBeUndefined();
      expect(plain.headers["vary"]).toBe("accept-encoding");
      expect(decoded(plain)).toBe(styles);
    }).pipe(Effect.provide(app())),
  );

  it.effect("sets the cache header of each path", () =>
    Effect.gen(function* () {
      const cases = [
        [scriptPath, "public, max-age=31536000, immutable"],
        [stylesPath, "public, max-age=31536000, immutable"],
        ["/", "no-cache"],
        ["/index.html", "no-cache"],
        ["/inbox/some-id", "no-cache"],
        ["/sw.js", "no-cache"],
        ["/manifest.webmanifest", "no-cache"],
        ["/build.json", "no-cache"],
        ["/appearance.js", "no-cache"],
        ["/icons/icon-192.png", "max-age=86400"],
        ["/apple-touch-icon.png", "max-age=86400"],
        ["/icon.svg", "max-age=86400"],
      ] as const;
      for (const [path, cacheControl] of cases) {
        const response = yield* remote(path, { accept: "text/html", "accept-encoding": "br" });
        expect({ path, status: response.status, cache: response.headers["cache-control"] }).toEqual(
          { path, status: 200, cache: cacheControl },
        );
      }
      const page = yield* remote("/inbox/some-id", {
        accept: "text/html",
        "accept-encoding": "br, gzip",
      });
      expect(page.headers["content-encoding"]).toBe("br");
      expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(decoded(page)).toContain("<title>Kinglet</title>");
      const missing = yield* remote("/assets/missing-0000.js", { "accept-encoding": "br" });
      expect(missing.status).toBe(404);
    }).pipe(Effect.provide(app())),
  );

  it.effect("serves the manifest with its content type", () =>
    Effect.gen(function* () {
      for (const accept of ["", "br"]) {
        const response = yield* remote(
          "/manifest.webmanifest",
          accept === "" ? {} : { "accept-encoding": accept },
        );
        expect(response.headers["content-type"]).toBe("application/manifest+json");
        expect(JSON.parse(decoded(response))).toMatchObject({ id: "/", scope: "/" });
      }
    }).pipe(Effect.provide(app())),
  );

  it.effect("serves the static files without a device session", () =>
    Effect.gen(function* () {
      for (const path of [
        "/",
        "/sw.js",
        "/manifest.webmanifest",
        "/icons/icon-192.png",
        "/apple-touch-icon.png",
        scriptPath,
      ]) {
        const response = yield* remote(path, { accept: "text/html" });
        expect({ path, status: response.status }).toEqual({ path, status: 200 });
        expect(response.headers["set-cookie"]).toBeUndefined();
      }
      expect((yield* remote("/api/device")).status).toBe(401);
    }).pipe(Effect.provide(app())),
  );

  it.effect("keeps the API out of every cache", () =>
    Effect.gen(function* () {
      for (const path of ["/api/device", "/api/unknown", "/api/remote/probe"]) {
        const response = yield* remote(path, { "accept-encoding": "br, gzip" });
        expect({ path, cache: response.headers["cache-control"] }).toEqual({
          path,
          cache: "no-store",
        });
        expect(response.headers["content-encoding"]).toBeUndefined();
      }
    }).pipe(Effect.provide(app())),
  );

  it.effect("allows workers and the manifest only from the remote address", () =>
    Effect.gen(function* () {
      for (const path of ["/", "/sw.js", "/manifest.webmanifest"]) {
        const policy = String((yield* remote(path)).headers["content-security-policy"]);
        expect(policy).toContain("worker-src 'self'");
        expect(policy).toContain("manifest-src 'self'");
      }
    }).pipe(Effect.provide(app())),
  );

  it.effect("tells a linked device the build it serves", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const jane = yield* pairDevice(client, "Jane's iPhone");
      const session = json<DeviceSession>(yield* remoteGet("/api/device", { cookie: jane.cookie }));
      expect(session.build).toBe("b7e3c1d9a2f4");
    }).pipe(Effect.provide(app())),
  );

  it.effect("reports no build when the web build has no build description", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const jane = yield* pairDevice(client, "Jane's iPhone");
      const session = json<DeviceSession>(yield* remoteGet("/api/device", { cookie: jane.cookie }));
      expect(session.build).toBeNull();
    }).pipe(Effect.provide(pairingApp())),
  );
});

const AdminServer = HttpRouter.serve(Layer.mergeAll(HostGuard, StaticRoute)).pipe(
  Layer.provideMerge(AppKey.layer),
  Layer.provide(makeTestApp({ home: makeTempHome(), webDistDir: root })),
  Layer.provideMerge(NodeHttpServer.layerTest),
);

const admin = (path: string, headers: Record<string, string> = {}) =>
  HttpServer.addressFormattedWith((address) =>
    getBytes(Number(new URL(address).port), path, { host: "localhost", ...headers }),
  );

const stableHeaders = (response: BytesResponse) =>
  Object.fromEntries(
    Object.entries(response.headers).filter(
      ([name]) => !["date", "etag", "last-modified"].includes(name),
    ),
  );

describe("administrative static delivery", () => {
  it.effect("keeps its headers and never compresses", () =>
    Effect.gen(function* () {
      const accept = { accept: "text/html", "accept-encoding": "br, gzip" };
      const response = yield* admin(scriptPath, accept);
      expect(stableHeaders(response)).toEqual({
        "accept-ranges": "bytes",
        connection: "close",
        "content-length": String(Buffer.byteLength(script)),
        "content-type": "text/javascript; charset=utf-8",
      });
      expect(response.headers["etag"]).toBeDefined();
      expect(response.headers["last-modified"]).toBeDefined();
      expect(response.body.toString("utf8")).toBe(script);
      for (const path of ["/", "/inbox/some-id", "/sw.js", "/manifest.webmanifest"]) {
        const answer = yield* admin(path, accept);
        expect(answer.status).toBe(200);
        expect(answer.headers["content-encoding"]).toBeUndefined();
        expect(answer.headers["cache-control"]).toBeUndefined();
        expect(answer.headers["vary"]).toBeUndefined();
        expect(answer.headers["content-security-policy"]).toBeUndefined();
      }
      expect(stableHeaders(yield* admin("/", accept))).toEqual({
        "accept-ranges": "bytes",
        connection: "close",
        "content-length": String(Buffer.byteLength(page)),
        "content-type": "text/html; charset=utf-8",
      });
    }).pipe(Effect.provide(AdminServer)),
  );
});
