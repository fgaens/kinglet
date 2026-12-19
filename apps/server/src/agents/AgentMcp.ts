import type { AccessLevel, AccountId, RuleScope, ThreadId } from "@kinglet/contracts";
import { Context, Effect, Layer, Option, type Scope } from "effect";
import { HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";
import * as NodeCrypto from "node:crypto";
import type { McpEndpoint } from "./AgentProvider.ts";

export const MCP_SERVER_NAME = "kinglet";
export const MCP_PATH = "/mcp";

export interface RunGrant {
  readonly level: AccessLevel;
  readonly scope: RuleScope;
  readonly accountIds: ReadonlyArray<AccountId>;
  readonly senders: ReadonlySet<string>;
  readonly jobId: string | null;
}

export interface TurnGrant {
  readonly threadId: ThreadId;
  readonly run: RunGrant | null;
}

export interface AgentMcpShape {
  readonly endpointFor: (
    threadId: ThreadId,
    run?: RunGrant | null,
  ) => Effect.Effect<McpEndpoint | null, never, Scope.Scope>;
  readonly verify: (token: string) => Option.Option<TurnGrant>;
  readonly url: Effect.Effect<string | null>;
}

const hash = (token: string) => NodeCrypto.createHash("sha256").update(token).digest("hex");

export const mcpBaseUrl = (address: NetAddress.SocketAddress) => {
  if (!NetAddress.isInetAddress(address)) return null;
  const host = NetAddress.isUnspecified(address.address)
    ? NetAddress.isIpv4Address(address.address)
      ? "127.0.0.1"
      : "[::1]"
    : NetAddress.formatUrlHost(address.address);
  return `http://${host}:${address.port}`;
};

export const makeAgentMcp = (baseUrl: Effect.Effect<string | null>): AgentMcpShape => {
  const tokens = new Map<string, TurnGrant>();
  return {
    endpointFor: (threadId, run = null) =>
      Effect.gen(function* () {
        const base = yield* baseUrl;
        if (base === null) return null;
        const token = NodeCrypto.randomBytes(32).toString("base64url");
        const key = hash(token);
        tokens.set(key, { threadId, run });
        yield* Effect.addFinalizer(() => Effect.sync(() => tokens.delete(key)));
        return {
          name: MCP_SERVER_NAME,
          url: `${base}${MCP_PATH}`,
          headers: { Authorization: `Bearer ${token}` },
        };
      }),
    verify: (token) => Option.fromNullishOr(tokens.get(hash(token))),
    url: Effect.map(baseUrl, (base) => (base === null ? null : `${base}${MCP_PATH}`)),
  };
};

export class AgentMcp extends Context.Service<AgentMcp, AgentMcpShape>()(
  "kinglet/agents/AgentMcp",
) {
  static readonly none = Layer.succeed(
    AgentMcp,
    AgentMcp.of({
      endpointFor: () => Effect.succeed(null),
      verify: () => Option.none(),
      url: Effect.succeed(null),
    }),
  );

  static readonly layer = Layer.effect(
    AgentMcp,
    Effect.gen(function* () {
      const server = yield* HttpServer.HttpServer;
      return AgentMcp.of(makeAgentMcp(Effect.sync(() => mcpBaseUrl(server.address))));
    }),
  );
}
