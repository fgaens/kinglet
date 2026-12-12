import { bodyAsText, type MessageDetail } from "@nai/contracts";

export const systemPrompt = [
  "You are the assistant inside nai, the user's email client.",
  "Help the user understand, triage and answer their email. Be concise.",
  "When you draft an email, give the draft as plain text the user can paste.",
  "You cannot read or change the user's mailbox yourself unless tools for that are offered.",
].join("\n");

const people = (list: MessageDetail["summary"]["to"]) =>
  list
    .map((entry) => (entry.name === "" ? entry.address : `${entry.name} <${entry.address}>`))
    .join(", ");

export const messageContext = (detail: Pick<MessageDetail, "summary" | "text" | "html">) =>
  [
    "The user is asking about this email:",
    "<email>",
    `From: ${people(detail.summary.from)}`,
    `To: ${people(detail.summary.to)}`,
    ...(detail.summary.cc.length > 0 ? [`Cc: ${people(detail.summary.cc)}`] : []),
    `Date: ${detail.summary.date}`,
    `Subject: ${detail.summary.subject}`,
    "",
    bodyAsText(detail).slice(0, 40_000),
    "</email>",
    "",
    "",
  ].join("\n");

export const threadTitle = (text: string, subject: string | null) => {
  const firstLine = text.trim().split("\n")[0] ?? "";
  const base = subject === null ? firstLine : `${subject}: ${firstLine}`;
  return base.length > 80 ? `${base.slice(0, 77)}…` : base;
};
