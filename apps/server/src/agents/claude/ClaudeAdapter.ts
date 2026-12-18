import {
  query,
  type CanUseTool,
  type McpServerConfig,
  type Options,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { ProviderStatus } from "@kinglet/contracts";
import { Effect, Stream } from "effect";
import * as NodeOs from "node:os";
import {
  AgentProviderError,
  type AgentProviderAdapter,
  type RuntimeEvent,
  type TurnInput,
  type UsageProbe,
} from "../AgentProvider.ts";
import { cached, findExecutable, firstVersion, runCommand, STATUS_TTL_MS } from "../cli.ts";
import { claudeEvents, type ClaudeStreamState } from "./claudeEvents.ts";
import { claudeUsageProbe } from "./claudeUsage.ts";

const label = "Claude";
const executable = findExecutable("claude", process.env["KINGLET_CLAUDE_PATH"]);

const status = cached(
  STATUS_TTL_MS,
  Effect.gen(function* () {
    const base = { kind: "claude" as const, label };
    const path = yield* executable;
    if (path === null) {
      return {
        ...base,
        installed: false,
        authenticated: false,
        version: null,
        message: "Install Claude Code to use Claude",
      } satisfies ProviderStatus;
    }
    const version = firstVersion((yield* runCommand(path, ["--version"])).stdout);
    const auth = yield* runCommand(path, ["auth", "status", "--json"]);
    const loggedIn = (() => {
      try {
        return (JSON.parse(auth.stdout) as { readonly loggedIn?: unknown }).loggedIn === true;
      } catch {
        return false;
      }
    })();
    return {
      ...base,
      installed: true,
      authenticated: loggedIn,
      version,
      message: loggedIn ? null : "Run `claude auth login` to sign in to Claude",
    } satisfies ProviderStatus;
  }),
);

export const claudeOptions = (
  input: TurnInput,
  canUseTool: CanUseTool,
  executablePath: string | null,
): Options => {
  const mcpServers: Record<string, McpServerConfig> =
    input.mcp === null
      ? {}
      : {
          [input.mcp.name]: { type: "http", url: input.mcp.url, headers: { ...input.mcp.headers } },
        };
  return {
    cwd: input.cwd,
    tools: [],
    includePartialMessages: true,
    settingSources: [],
    systemPrompt: input.systemPrompt,
    mcpServers,
    strictMcpConfig: true,
    allowedTools: input.mcp === null ? [] : [`mcp__${input.mcp.name}__*`],
    stderr: () => undefined,
    ...(input.resumeSessionId === null ? {} : { resume: input.resumeSessionId }),
    ...(executablePath === null ? {} : { pathToClaudeCodeExecutable: executablePath }),
    ...(input.mode === "full-access"
      ? { permissionMode: "bypassPermissions", allowDangerouslySkipPermissions: true }
      : { permissionMode: "default", canUseTool }),
  };
};

const INTERRUPT_GRACE_MS = 3_000;

const describeInput = (input: Record<string, unknown>) => {
  const text = JSON.stringify(input, null, 2);
  return text.length > 2_000 ? `${text.slice(0, 2_000)}…` : text;
};

const toEvents = (message: SDKMessage, state: ClaudeStreamState) => {
  const events = claudeEvents(message, state);
  return events instanceof AgentProviderError
    ? Effect.fail(events)
    : Effect.succeed<ReadonlyArray<RuntimeEvent>>(events);
};

const runTurn = (input: TurnInput) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const path = yield* executable;
      const canUseTool: CanUseTool = (toolName, toolInput, options) =>
        Effect.runPromise(input.requestApproval({ toolName, detail: describeInput(toolInput) }), {
          signal: options.signal,
        }).then((decision) =>
          decision === "approve"
            ? { behavior: "allow", updatedInput: toolInput }
            : { behavior: "deny", message: "The user declined this action." },
        );
      const turn = yield* Effect.acquireRelease(
        Effect.sync(() =>
          query({ prompt: input.text, options: claudeOptions(input, canUseTool, path) }),
        ),
        (running, exit) =>
          Effect.promise(async () => {
            if (exit._tag === "Failure") {
              await Promise.race([
                running.interrupt().catch(() => undefined),
                new Promise((resolve) => setTimeout(resolve, INTERRUPT_GRACE_MS)),
              ]);
            }
            running.close();
          }),
      );
      const state: ClaudeStreamState = { currentMessageId: null };
      return Stream.fromAsyncIterable(
        turn,
        (cause) =>
          new AgentProviderError({
            reason: "protocol",
            message: cause instanceof Error ? cause.message : "Claude failed",
            cause,
          }),
      ).pipe(
        Stream.mapEffect((message) => toEvents(message, state)),
        Stream.flatMap((events) => Stream.fromIterable(events)),
      );
    }),
  );

const idlePrompt = (signal: AbortSignal): AsyncIterable<SDKUserMessage> => ({
  [Symbol.asyncIterator]: () => ({
    next: () =>
      new Promise<IteratorResult<SDKUserMessage>>((resolve) =>
        signal.addEventListener("abort", () => resolve({ done: true, value: undefined }), {
          once: true,
        }),
      ),
  }),
});

const usage = Effect.gen(function* () {
  const current = yield* status;
  if (!current.installed || !current.authenticated) {
    return { plan: null, windows: [], unavailable: current.message } satisfies UsageProbe;
  }
  const path = yield* executable;
  const probe = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const abortController = new AbortController();
      const running = query({
        prompt: idlePrompt(abortController.signal),
        options: {
          cwd: NodeOs.tmpdir(),
          tools: [],
          settingSources: [],
          abortController,
          stderr: () => undefined,
          ...(path === null ? {} : { pathToClaudeCodeExecutable: path }),
        },
      });
      return { running, abortController };
    }),
    ({ running, abortController }) =>
      Effect.sync(() => {
        abortController.abort();
        running.close();
      }),
  );
  const response = yield* Effect.tryPromise({
    try: async () => {
      await probe.running.initializationResult();
      return probe.running.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({
        skipBehaviors: true,
      });
    },
    catch: (cause) =>
      new AgentProviderError({
        reason: "protocol",
        message: cause instanceof Error ? cause.message : "Claude did not report usage",
        cause,
      }),
  });
  return claudeUsageProbe(response);
}).pipe(
  Effect.scoped,
  Effect.timeout("20 seconds"),
  Effect.mapError((error) =>
    error instanceof AgentProviderError
      ? error
      : new AgentProviderError({
          reason: "protocol",
          message: "Claude did not report usage in time",
        }),
  ),
);

export const ClaudeAdapter: AgentProviderAdapter = {
  kind: "claude",
  label,
  status,
  usage,
  runTurn,
};
