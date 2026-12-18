import type { ApprovalDecision, ProviderStatus } from "@kinglet/contracts";
import { Cause, Effect, Queue, Stream } from "effect";
import * as NodeOs from "node:os";
import {
  AgentProviderError,
  type AgentProviderAdapter,
  type ApprovalRequest,
  type RuntimeEvent,
  type TurnInput,
  type UsageProbe,
} from "../AgentProvider.ts";
import { cached, findExecutable, firstVersion, runCommand, STATUS_TTL_MS } from "../cli.ts";
import { codexNotification, type CodexTurnState } from "./codexEvents.ts";
import { codexUsageProbe } from "./codexUsage.ts";
import { CodexRpc, CodexRpcError } from "./CodexRpc.ts";

const label = "Codex";

export interface CodexLaunch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null ? (value as Readonly<Record<string, unknown>>) : {};

const approvalFor = (method: string, params: unknown): ApprovalRequest | null => {
  const record = asRecord(params);
  switch (method) {
    case "item/commandExecution/requestApproval":
      return { toolName: "Run command", detail: String(record["command"] ?? "") };
    case "item/fileChange/requestApproval":
      return {
        toolName: "Change files",
        detail: String(record["reason"] ?? "Codex wants to edit files"),
      };
    case "mcpServer/elicitation/request":
      return {
        toolName: String(record["serverName"] ?? "MCP server"),
        detail: String(record["message"] ?? ""),
      };
    default:
      return null;
  }
};

const answer = (method: string, decision: ApprovalDecision) =>
  method === "mcpServer/elicitation/request"
    ? { action: decision === "approve" ? "accept" : "decline" }
    : { decision: decision === "approve" ? "accept" : "decline" };

export const CODEX_DISABLED_FEATURES = [
  "shell_tool",
  "view_image",
  "computer_use",
  "browser_use",
  "browser_use_external",
  "in_app_browser",
  "image_generation",
  "apps",
  "plugins",
] as const;

const builtInToolsOff = Object.fromEntries(
  CODEX_DISABLED_FEATURES.map((feature) => [`features.${feature}`, false] as const),
);

const SERVER_NAME = /^[A-Za-z0-9_-]+$/;

export const foreignMcpServers = (configRead: unknown, own: string | null): ReadonlyArray<string> =>
  Object.entries(asRecord(asRecord(asRecord(configRead)["config"])["mcp_servers"]))
    .filter(
      ([name, server]) =>
        name !== own && SERVER_NAME.test(name) && asRecord(server)["enabled"] !== false,
    )
    .map(([name]) => name);

export const codexThreadParams = (
  input: TurnInput,
  foreignServers: ReadonlyArray<string> = [],
) => ({
  cwd: input.cwd,
  approvalPolicy: input.mode === "full-access" ? "never" : "untrusted",
  sandbox: "read-only",
  developerInstructions: input.systemPrompt,
  config: {
    ...builtInToolsOff,
    ...Object.fromEntries(foreignServers.map((name) => [`mcp_servers.${name}.enabled`, false])),
    ...(input.mcp === null
      ? {}
      : {
          [`mcp_servers.${input.mcp.name}`]: {
            url: input.mcp.url,
            http_headers: { ...input.mcp.headers },
            default_tools_approval_mode: "approve",
          },
        }),
  },
});

const fail = (message: string, cause?: unknown) =>
  new AgentProviderError({ reason: "protocol", message, cause });

export const makeCodexAdapter = (
  launch: Effect.Effect<CodexLaunch | null>,
): AgentProviderAdapter => {
  const status = cached(
    STATUS_TTL_MS,
    Effect.gen(function* () {
      const base = { kind: "codex" as const, label };
      const found = yield* launch;
      if (found === null) {
        return {
          ...base,
          installed: false,
          authenticated: false,
          version: null,
          message: "Install the Codex CLI to use Codex",
        } satisfies ProviderStatus;
      }
      const version = firstVersion((yield* runCommand(found.command, ["--version"])).stdout);
      const login = yield* runCommand(found.command, ["login", "status"]);
      const authenticated = login.code === 0;
      return {
        ...base,
        installed: true,
        authenticated,
        version,
        message: authenticated ? null : "Run `codex login` to sign in to Codex",
      } satisfies ProviderStatus;
    }),
  );

  const runTurn = (input: TurnInput) =>
    Stream.callback<RuntimeEvent, AgentProviderError>((queue) =>
      Effect.gen(function* () {
        const found = yield* launch;
        if (found === null) {
          return yield* new AgentProviderError({
            reason: "unavailable",
            message: "Codex is not installed",
          });
        }
        const state: CodexTurnState = { threadId: null, turnId: null, usage: null };
        let finished = false;
        const emit = (events: ReadonlyArray<RuntimeEvent>) => {
          for (const event of events) Queue.offerUnsafe(queue, event);
        };
        const failWith = (error: AgentProviderError) => {
          if (finished) return;
          finished = true;
          Queue.failCauseUnsafe(queue, Cause.fail(error));
        };
        const rpc = yield* Effect.acquireRelease(
          Effect.sync(
            () =>
              new CodexRpc(found.command, [...found.args, "app-server"], input.cwd, {
                onNotification: (method, params) => {
                  const result = codexNotification(method, params, state);
                  if (result._tag === "failed") return failWith(fail(result.message));
                  emit(result.events);
                  if (result._tag === "completed" && !finished) {
                    finished = true;
                    Queue.endUnsafe(queue);
                  }
                },
                onRequest: async (method, params) => {
                  const request = approvalFor(method, params);
                  if (request === null)
                    throw new CodexRpcError(-32601, `Kinglet does not support ${method}`);
                  const decision = await Effect.runPromise(input.requestApproval(request));
                  return answer(method, decision);
                },
                onExit: (message) => failWith(fail(message)),
              }),
          ),
          (client) =>
            Effect.promise(async () => {
              if (!finished && state.threadId !== null && state.turnId !== null) {
                await Promise.race([
                  client
                    .request("turn/interrupt", { threadId: state.threadId, turnId: state.turnId })
                    .catch(() => null),
                  new Promise((resolve) => setTimeout(resolve, 3_000)),
                ]);
              }
              client.close();
            }),
        );
        const call = (method: string, params: unknown) =>
          Effect.tryPromise({
            try: () => rpc.request(method, params),
            catch: (cause) =>
              fail(cause instanceof Error ? cause.message : `Codex ${method} failed`, cause),
          });
        yield* call("initialize", {
          clientInfo: { name: "kinglet", title: "Kinglet", version: "0.1.0" },
          capabilities: { experimentalApi: true },
        });
        rpc.notify("initialized");
        const foreignServers = yield* call("config/read", { cwd: input.cwd }).pipe(
          Effect.map((result) => foreignMcpServers(result, input.mcp?.name ?? null)),
          Effect.catch((error) =>
            Effect.logWarning("Codex did not report its MCP servers", error.message).pipe(
              Effect.as([]),
            ),
          ),
        );
        const params = codexThreadParams(input, foreignServers);
        const started = asRecord(
          input.resumeSessionId === null
            ? yield* call("thread/start", params)
            : yield* call("thread/resume", { ...params, threadId: input.resumeSessionId }),
        );
        const threadId = asRecord(started["thread"])["id"];
        if (typeof threadId !== "string") return yield* fail("Codex did not return a thread id");
        state.threadId = threadId;
        emit([{ _tag: "SessionStarted", sessionId: threadId }]);
        const turn = asRecord(
          yield* call("turn/start", {
            threadId,
            cwd: input.cwd,
            input: [{ type: "text", text: input.text }],
            approvalPolicy: params.approvalPolicy,
            sandboxPolicy: { type: "readOnly" },
          }),
        );
        const turnId = asRecord(turn["turn"])["id"];
        state.turnId = typeof turnId === "string" ? turnId : null;
        yield* Effect.never;
      }).pipe(
        Effect.catch((error: AgentProviderError) =>
          Effect.sync(() => Queue.failCauseUnsafe(queue, Cause.fail(error))),
        ),
      ),
    );

  const usage = Effect.gen(function* () {
    const found = yield* launch;
    if (found === null) {
      return {
        plan: null,
        windows: [],
        unavailable: "Install the Codex CLI to use Codex",
      } satisfies UsageProbe;
    }
    const rpc = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new CodexRpc(found.command, [...found.args, "app-server"], NodeOs.tmpdir(), {
            onNotification: () => undefined,
            onRequest: async (method) => {
              throw new CodexRpcError(-32601, `Kinglet does not support ${method}`);
            },
            onExit: () => undefined,
          }),
      ),
      (client) => Effect.sync(() => client.close()),
    );
    const call = (method: string, params: unknown) =>
      Effect.tryPromise({
        try: () => rpc.request(method, params),
        catch: (cause) =>
          fail(cause instanceof Error ? cause.message : `Codex ${method} failed`, cause),
      });
    yield* call("initialize", {
      clientInfo: { name: "kinglet", title: "Kinglet", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    rpc.notify("initialized");
    const account = asRecord(yield* call("account/read", {}));
    if (account["account"] === null || account["account"] === undefined) {
      return {
        plan: null,
        windows: [],
        unavailable: "Sign in to Codex with ChatGPT to see plan limits",
      } satisfies UsageProbe;
    }
    return codexUsageProbe(yield* call("account/rateLimits/read", null));
  }).pipe(
    Effect.scoped,
    Effect.timeout("20 seconds"),
    Effect.mapError((error) =>
      error instanceof AgentProviderError ? error : fail("Codex did not report usage in time"),
    ),
  );

  return { kind: "codex", label, status, usage, runTurn };
};

export const codexLaunch = findExecutable("codex", process.env["KINGLET_CODEX_PATH"]).pipe(
  Effect.map((command): CodexLaunch | null => (command === null ? null : { command, args: [] })),
);

export const CodexAdapter = makeCodexAdapter(codexLaunch);
