import { describe, expect, it } from "vitest";
import type { ThreadDetail, ThreadItem } from "../src/agents.ts";
import type { IsoDateTime } from "../src/baseSchemas.ts";
import type { ThreadId, ThreadItemId } from "../src/ids.ts";
import { exportFileName, threadToMarkdown } from "../src/threadExport.ts";

const at = "2026-12-12T13:46:05.000Z" as IsoDateTime;
const id = (value: string) => value as ThreadItemId;

const items: ReadonlyArray<ThreadItem> = [
  { _tag: "UserMessage", id: id("1"), text: "Reply to Linus about lunch", createdAt: at },
  {
    _tag: "ToolCall",
    id: id("2"),
    name: "mcp__kinglet__search_messages",
    input: '{"query":"lunch"}',
    status: "completed",
    output: '{"messages":[{"subject":"Lunch on Thursday?"}]}',
    createdAt: at,
  },
  {
    _tag: "ToolCall",
    id: id("3"),
    name: "mcp__kinglet__ask_user",
    input: "{}",
    status: "completed",
    output: null,
    createdAt: at,
  },
  {
    _tag: "Question",
    id: id("4"),
    questions: [
      {
        question: "Which tone?",
        header: "Tone",
        options: [
          { label: "Casual", description: "Short and friendly" },
          { label: "Formal", description: "" },
        ],
        multiSelect: false,
      },
    ],
    status: "answered",
    answers: [["Casual"]],
    createdAt: at,
  },
  {
    _tag: "AssistantMessage",
    id: id("5"),
    text: "Hi Linus,\n\nThursday works!\n",
    streaming: false,
    createdAt: at,
  },
  {
    _tag: "Approval",
    id: id("6"),
    toolName: "mcp__kinglet__send_email",
    detail: "To: linus@example.com",
    status: "declined",
    createdAt: at,
  },
  { _tag: "Notice", id: id("7"), level: "info", text: "Stopped", createdAt: at },
];

const detail: ThreadDetail = {
  thread: {
    id: "t1" as ThreadId,
    provider: "claude",
    mode: "approval-required",
    title: "Reply to Linus about lunch",
    contextMessageId: null,
    ruleId: null,
    status: { _tag: "idle" },
    usage: { inputTokens: 18_000, outputTokens: 400, costUsd: 0.0612, turns: 1 },
    queued: [],
    createdAt: at,
    updatedAt: at,
  },
  items,
};

describe("threadToMarkdown", () => {
  it("renders the conversation without tool payloads", () => {
    expect(threadToMarkdown(detail)).toBe(
      [
        "# Reply to Linus about lunch",
        "",
        "- Agent: Claude",
        "- Started: 2026-12-12 13:46 UTC",
        "- Usage: 18.4k tokens · $0.06",
        "",
        "## You",
        "",
        "Reply to Linus about lunch",
        "",
        "- Used Search mail (completed)",
        "- Used Ask you (completed)",
        "",
        "**Which tone?**",
        "",
        "- Casual: Short and friendly",
        "- Formal",
        "",
        "Answer: Casual",
        "",
        "## Claude",
        "",
        "Hi Linus,",
        "",
        "Thursday works!",
        "",
        "- Asked to allow Send email: declined",
        "",
        "_Stopped_",
        "",
      ].join("\n"),
    );
  });

  it("leaves out usage before the first turn and names Codex", () => {
    const markdown = threadToMarkdown({
      thread: {
        ...detail.thread,
        provider: "codex",
        usage: { inputTokens: 0, outputTokens: 0, costUsd: null, turns: 0 },
      },
      items: [],
    });
    expect(markdown).toBe(
      "# Reply to Linus about lunch\n\n- Agent: Codex\n- Started: 2026-12-12 13:46 UTC\n",
    );
  });
});

describe("threadToMarkdown headings", () => {
  it("writes one heading per speaker turn", () => {
    const markdown = threadToMarkdown({
      ...detail,
      items: [
        { _tag: "UserMessage", id: id("1"), text: "Summarize", createdAt: at },
        {
          _tag: "AssistantMessage",
          id: id("2"),
          text: "Searching.",
          streaming: false,
          createdAt: at,
        },
        {
          _tag: "ToolCall",
          id: id("3"),
          name: "mcp__kinglet__search_messages",
          input: "{}",
          status: "completed",
          output: null,
          createdAt: at,
        },
        { _tag: "AssistantMessage", id: id("4"), text: "Done.", streaming: false, createdAt: at },
      ],
    });
    expect(markdown.split("## Claude")).toHaveLength(2);
    expect(markdown).toContain("Searching.\n\n- Used Search mail (completed)\n\nDone.\n");
  });
});

describe("exportFileName", () => {
  it("slugs the title", () => {
    expect(exportFileName("Lunch on Thursday?")).toBe("lunch-on-thursday.md");
    expect(exportFileName("Résumé für Jürgen")).toBe("resume-fur-jurgen.md");
    expect(exportFileName("Привет из Москвы")).toBe("привет-из-москвы.md");
    expect(exportFileName("???")).toBe("conversation.md");
    expect(exportFileName("a ".repeat(50)).length).toBeLessThanOrEqual(63);
  });
});
