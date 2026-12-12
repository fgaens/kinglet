import {
  formatCost,
  formatTokens,
  toolLabel,
  type ThreadDetail,
  type ThreadItem,
} from "./agents.ts";

const utc = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

const agentName = (provider: ThreadDetail["thread"]["provider"]) =>
  provider === "claude" ? "Claude" : "Codex";

const itemMarkdown = (item: ThreadItem, agent: string, agentSpeaking: boolean): string => {
  switch (item._tag) {
    case "UserMessage":
      return `## You\n\n${item.text.trim()}`;
    case "AssistantMessage":
      return agentSpeaking ? item.text.trim() : `## ${agent}\n\n${item.text.trim()}`;
    case "ToolCall":
      return `- Used ${toolLabel(item.name)} (${item.status})`;
    case "Approval":
      return `- Asked to allow ${toolLabel(item.toolName)}: ${item.status}`;
    case "Question":
      return item.questions
        .map((question, index) => {
          const answer =
            item.status === "answered"
              ? (item.answers?.[index]?.join(", ") ?? "no answer")
              : item.status;
          return [
            `**${question.question}**`,
            "",
            ...question.options.map((option) =>
              option.description === ""
                ? `- ${option.label}`
                : `- ${option.label}: ${option.description}`,
            ),
            "",
            `Answer: ${answer}`,
          ].join("\n");
        })
        .join("\n\n");
    case "Notice":
      return `_${item.text.trim()}_`;
  }
};

export const threadToMarkdown = (detail: ThreadDetail): string => {
  const { thread } = detail;
  const agent = agentName(thread.provider);
  const usage = thread.usage;
  const header = [
    `# ${thread.title}`,
    "",
    `- Agent: ${agent}`,
    `- Started: ${utc(thread.createdAt)}`,
    ...(usage.turns > 0
      ? [
          `- Usage: ${formatTokens(usage.inputTokens + usage.outputTokens)} tokens${usage.costUsd === null ? "" : ` · ${formatCost(usage.costUsd)}`}`,
        ]
      : []),
  ].join("\n");
  const blocks: Array<string> = [header];
  let listOpen = false;
  let agentSpeaking = false;
  for (const item of detail.items) {
    const text = itemMarkdown(item, agent, agentSpeaking);
    if (item._tag === "UserMessage") agentSpeaking = false;
    if (item._tag === "AssistantMessage") agentSpeaking = true;
    const isLine = item._tag === "ToolCall" || item._tag === "Approval";
    if (isLine && listOpen) blocks[blocks.length - 1] = `${blocks.at(-1)}\n${text}`;
    else blocks.push(text);
    listOpen = isLine;
  }
  return `${blocks.join("\n\n")}\n`;
};

export const exportFileName = (title: string) => {
  const slug = title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `${slug === "" ? "conversation" : slug}.md`;
};
