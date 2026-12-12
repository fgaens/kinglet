import type { MessageDetail } from "./mail.ts";
import { bodyAsText } from "./replies.ts";

export interface SuggestedPrompt {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
}

const AUTOMATED_SENDER =
  /(^|[.+_-])(no-?reply|do-?not-?reply|notifications?|mailer-daemon|bounce)s?@/i;

const MENTIONS_TIME =
  /\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|deadline|due|before|by the end|meeting|call|appointment|schedule|\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?|\d{1,2}(:\d{2})?\s?(am|pm)|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(tember)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/i;

const mostlyNonLatin = (text: string) => {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 20) return false;
  const latin = letters.filter((letter) => /\p{Script=Latin}/u.test(letter)).length;
  return latin / letters.length < 0.5;
};

const inboxPrompts: ReadonlyArray<SuggestedPrompt> = [
  {
    id: "attention",
    label: "What needs my attention?",
    prompt:
      "Look through my recent unread mail and tell me what needs my attention, most urgent first.",
  },
  {
    id: "waiting",
    label: "Waiting on my reply",
    prompt: "Find recent emails from people that are still waiting for a reply from me.",
  },
  {
    id: "unread",
    label: "Summarize unread",
    prompt: "Summarize my unread mail in a short list grouped by topic.",
  },
];

export const suggestedPrompts = (
  detail: Pick<MessageDetail, "summary" | "text" | "html"> | null,
): ReadonlyArray<SuggestedPrompt> => {
  if (detail === null) return inboxPrompts;
  const text = `${detail.summary.subject}\n${bodyAsText(detail)}`;
  const sender = detail.summary.from[0]?.address ?? "";
  const prompts: Array<SuggestedPrompt> = [
    { id: "summarize", label: "Summarize", prompt: "Summarize this email in a few bullet points." },
  ];
  if (!AUTOMATED_SENDER.test(sender)) {
    prompts.push({
      id: "reply",
      label: "Draft a reply",
      prompt: "Draft a short reply to this email in the same language. Don't send it.",
    });
  }
  if (MENTIONS_TIME.test(text)) {
    prompts.push({
      id: "todos",
      label: "To-dos and dates",
      prompt: "List the to-dos, dates and deadlines in this email.",
    });
  }
  if (mostlyNonLatin(text)) {
    prompts.push({
      id: "translate",
      label: "Translate",
      prompt: "Translate this email into English.",
    });
  }
  return prompts;
};
