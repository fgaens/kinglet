import { simpleParser, type AddressObject } from "mailparser";
import type { AttachmentInfo } from "@kinglet/contracts";
import type { StoredBody } from "./MailStore.ts";
import { headerValue, parseUnsubscribe } from "./unsubscribe.ts";

const maxInlineImageBytes = 2 * 1024 * 1024;

export interface ParsedMessage {
  readonly body: StoredBody;
  readonly snippet: string;
}

const decodeEntities = (value: string) =>
  value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

const SNIPPET_LENGTH = 200;
const SNIPPET_TEXT_BUDGET = 4000;
const hiddenElements = new Set(["style", "script", "head", "title"]);

const visibleText = (html: string) => {
  const lower = html.toLowerCase();
  const parts: Array<string> = [];
  let collected = 0;
  let index = 0;
  while (index < html.length && collected < SNIPPET_TEXT_BUDGET) {
    const open = html.indexOf("<", index);
    const text = open === -1 ? html.slice(index) : html.slice(index, open);
    if (text.trim() !== "") {
      parts.push(text.slice(0, SNIPPET_TEXT_BUDGET));
      collected += text.length;
    }
    if (open === -1) break;
    const close = html.indexOf(">", open + 1);
    if (close === -1) break;
    index = close + 1;
    const name = /^<([a-z]+)/.exec(lower.slice(open, open + 8))?.[1];
    if (name === undefined || !hiddenElements.has(name)) continue;
    const end = lower.indexOf(`</${name}`, index);
    if (end === -1) break;
    const endClose = html.indexOf(">", end);
    if (endClose === -1) break;
    index = endClose + 1;
  }
  return parts.join(" ");
};

export const makeSnippet = (text: string | null, html: string | null) => {
  const source =
    html !== null ? decodeEntities(visibleText(html)) : (text ?? "").slice(0, SNIPPET_TEXT_BUDGET);
  return source.replace(/\s+/g, " ").trim().slice(0, SNIPPET_LENGTH);
};

export const parseMessage = async (source: Uint8Array): Promise<ParsedMessage> => {
  const parsed = await simpleParser(Buffer.from(source), { skipImageLinks: true });
  let html = typeof parsed.html === "string" ? parsed.html : null;
  const attachments: Array<AttachmentInfo> = [];
  for (const attachment of parsed.attachments) {
    const contentId = attachment.contentId?.replace(/^<|>$/g, "") ?? null;
    const inline =
      attachment.contentDisposition === "inline" ||
      (contentId !== null && html?.includes(`cid:${contentId}`) === true);
    if (
      html !== null &&
      contentId !== null &&
      attachment.size <= maxInlineImageBytes &&
      attachment.contentType.startsWith("image/")
    ) {
      const dataUri = `data:${attachment.contentType};base64,${attachment.content.toString("base64")}`;
      html = html.split(`cid:${contentId}`).join(dataUri);
    }
    attachments.push({
      filename: attachment.filename ?? "attachment",
      contentType: attachment.contentType,
      size: attachment.size,
      contentId,
      inline,
    });
  }
  const text = typeof parsed.text === "string" ? parsed.text : null;
  const references = Array.isArray(parsed.references)
    ? parsed.references
    : parsed.references === undefined
      ? []
      : [parsed.references];
  return {
    body: {
      text,
      html,
      references,
      attachments,
      unsubscribe: parseUnsubscribe(
        headerValue(parsed.headerLines, "list-unsubscribe"),
        headerValue(parsed.headerLines, "list-unsubscribe-post"),
      ),
    },
    snippet: makeSnippet(text, html),
  };
};

export type { AddressObject };
