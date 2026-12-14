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

export const makeSnippet = (text: string | null, html: string | null) => {
  const source =
    html !== null
      ? decodeEntities(
          html.replace(/<(style|script|head|title)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " "),
        )
      : (text ?? "");
  return source.replace(/\s+/g, " ").trim().slice(0, 200);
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
