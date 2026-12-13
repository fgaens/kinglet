import { Effect } from "effect";
import * as NodeHttp from "node:http";
import type { AddressInfo } from "node:net";

export const fakeIdToken = (claims: Record<string, string>) =>
  [
    Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url"),
    Buffer.from(JSON.stringify(claims)).toString("base64url"),
    "",
  ].join(".");

export interface TokenRequest {
  readonly grantType: string;
  readonly params: Readonly<Record<string, string>>;
}

export class FakeTokenServer {
  readonly requests: Array<TokenRequest> = [];
  readonly revoked = new Set<string>();
  readonly codes = new Map<string, Record<string, string>>();
  expiresIn = 3600;
  rotateRefreshTokens = false;
  onIssue: (accessToken: string) => void = () => undefined;
  lastRefreshToken: string | null = null;
  private issued = 0;

  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  grantCode(code: string, claims: Record<string, string>) {
    this.codes.set(code, claims);
  }

  grants(type: string) {
    return this.requests.filter((request) => request.grantType === type);
  }

  handle(params: Record<string, string>): { readonly status: number; readonly body: unknown } {
    const grantType = params["grant_type"] ?? "";
    this.requests.push({ grantType, params });
    if (grantType === "authorization_code") {
      const claims = this.codes.get(params["code"] ?? "");
      if (claims === undefined) {
        return { status: 400, body: { error: "invalid_grant", error_description: "Bad code" } };
      }
      this.codes.delete(params["code"] ?? "");
      return { status: 200, body: this.issue(fakeIdToken(claims), true) };
    }
    if (grantType === "refresh_token") {
      const refreshToken = params["refresh_token"] ?? "";
      if (this.revoked.has(refreshToken)) {
        return {
          status: 400,
          body: { error: "invalid_grant", error_description: "Token has been expired or revoked." },
        };
      }
      return { status: 200, body: this.issue(null, this.rotateRefreshTokens) };
    }
    return { status: 400, body: { error: "unsupported_grant_type" } };
  }

  private issue(idToken: string | null, withRefresh: boolean) {
    this.issued++;
    const accessToken = `access-${this.issued}`;
    this.onIssue(accessToken);
    if (withRefresh) this.lastRefreshToken = `refresh-${this.issued}`;
    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: this.expiresIn,
      ...(withRefresh ? { refresh_token: `refresh-${this.issued}` } : {}),
      ...(idToken === null ? {} : { id_token: idToken }),
    };
  }
}

export const makeFakeTokenServer = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{ readonly fake: FakeTokenServer; readonly server: NodeHttp.Server }>(
        (resolve) => {
          let fake: FakeTokenServer | undefined;
          const server = NodeHttp.createServer((request, response) => {
            let body = "";
            request.on("data", (chunk: Buffer) => {
              body += chunk.toString("utf8");
            });
            request.on("end", () => {
              const result = fake?.handle(Object.fromEntries(new URLSearchParams(body))) ?? {
                status: 500,
                body: {},
              };
              response.writeHead(result.status, { "content-type": "application/json" });
              response.end(JSON.stringify(result.body));
            });
          });
          server.listen(0, "127.0.0.1", () => {
            const port = (server.address() as AddressInfo).port;
            fake = new FakeTokenServer(`http://127.0.0.1:${port}/token`);
            resolve({ fake, server });
          });
        },
      ),
  ),
  ({ server }) =>
    Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve()))),
).pipe(Effect.map(({ fake }) => fake));
