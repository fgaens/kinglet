import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = process.env.FAKE_CODEX_LOG;
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const record = (message) => {
  if (log) appendFileSync(log, `${JSON.stringify(message)}\n`);
};
const waiting = new Map();
let threadId = "thr_new";
const turnId = "turn_1";

const notify = (method, params) => send({ method, params: { threadId, turnId, ...params } });

const runTurn = async (text) => {
  notify("item/agentMessage/delta", { itemId: "msg_1", delta: "Hi " });
  let decision = null;
  if (text.includes("approve")) {
    send({
      id: 0,
      method: "item/commandExecution/requestApproval",
      params: { threadId, turnId, itemId: "cmd_1", command: "rm -rf /tmp/x" },
    });
    decision = (await new Promise((resolve) => waiting.set(0, resolve))).decision;
  }
  if (text.includes("hang")) return;
  if (text.includes("fail")) {
    notify("turn/completed", {
      turn: { id: turnId, status: "failed", error: { message: "Model overloaded" } },
    });
    return;
  }
  notify("item/started", {
    item: {
      type: "mcpToolCall",
      id: "tool_1",
      server: "kinglet",
      tool: "list_messages",
      arguments: { limit: 1 },
      status: "inProgress",
    },
  });
  notify("item/completed", {
    item: {
      type: "mcpToolCall",
      id: "tool_1",
      server: "kinglet",
      tool: "list_messages",
      arguments: { limit: 1 },
      status: "completed",
      result: { content: [{ type: "text", text: "1 message" }] },
    },
  });
  const final = decision === null ? "Hi there" : `Hi ${decision}`;
  notify("item/completed", { item: { type: "agentMessage", id: "msg_1", text: final } });
  send({
    method: "account/rateLimits/updated",
    params: {
      rateLimits: { limitId: "codex", primary: { usedPercent: 55, windowDurationMins: 300 } },
    },
  });
  notify("thread/tokenUsage/updated", {
    tokenUsage: { last: { inputTokens: 12, outputTokens: 3 } },
  });
  notify("turn/completed", { turn: { id: turnId, status: "completed", error: null } });
};

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  record(message);
  if (message.method === undefined) {
    waiting.get(message.id)?.(message.result);
    return;
  }
  switch (message.method) {
    case "initialize":
      return send({ id: message.id, result: { userAgent: "fake/1.0.0" } });
    case "config/read":
      if (process.env.FAKE_CODEX_CONFIG === "unsupported")
        return send({ id: message.id, error: { code: -32601, message: "unknown" } });
      return send({
        id: message.id,
        result: {
          config: {
            mcp_servers: {
              notes: { command: "notes-mcp" },
              calendar: { command: "calendar-mcp", enabled: false },
              kinglet: { url: "http://127.0.0.1:1/mcp" },
            },
          },
          origins: {},
        },
      });
    case "thread/start":
      return send({ id: message.id, result: { thread: { id: threadId } } });
    case "thread/resume":
      threadId = message.params.threadId;
      return send({ id: message.id, result: { thread: { id: threadId } } });
    case "turn/start":
      send({ id: message.id, result: { turn: { id: turnId, status: "inProgress" } } });
      void runTurn(message.params.input[0].text);
      return;
    case "account/read":
      return send({
        id: message.id,
        result:
          process.env.FAKE_CODEX_ACCOUNT === "none"
            ? { account: null, requiresOpenaiAuth: true }
            : { account: { type: "chatgpt", email: "jane@example.com", planType: "plus" } },
      });
    case "account/rateLimits/read":
      return send({
        id: message.id,
        result: {
          rateLimits: {
            limitId: "codex",
            planType: "plus",
            primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1796000000 },
            secondary: { usedPercent: 10, windowDurationMins: 10080, resetsAt: 1796500000 },
          },
        },
      });
    case "turn/interrupt":
      send({ id: message.id, result: {} });
      notify("turn/completed", { turn: { id: turnId, status: "interrupted", error: null } });
      return;
    default:
      if (message.id !== undefined)
        send({ id: message.id, error: { code: -32601, message: "unknown" } });
  }
});
