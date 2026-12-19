import type { ReplyHeaders } from "./compose.ts";
import type { Address, MessageDetail } from "./mail.ts";

export type ReplyMode = "reply" | "replyAll" | "forward";

export interface ReplyDraft {
  readonly to: ReadonlyArray<Address>;
  readonly cc: ReadonlyArray<Address>;
  readonly subject: string;
  readonly text: string;
}

const prefixed = (prefix: "Re" | "Fwd", subject: string) => {
  const pattern = prefix === "Re" ? /^\s*re\s*:/i : /^\s*(fwd?|fw)\s*:/i;
  return pattern.test(subject) ? subject : `${prefix}: ${subject}`;
};

const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const unique = (list: ReadonlyArray<Address>, exclude: ReadonlyArray<string>) => {
  const seen = new Set(exclude.map((entry) => entry.toLowerCase()));
  return list.filter((address) => {
    const key = address.address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const bodyAsText = (detail: Pick<MessageDetail, "text" | "html">) =>
  detail.text ??
  (detail.html ?? "")
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const describe = (address: Address | undefined) =>
  address === undefined
    ? "someone"
    : address.name === ""
      ? address.address
      : `${address.name} <${address.address}>`;

const formatDate = (iso: string) => new Date(iso).toUTCString();

export const quoteBody = (detail: MessageDetail) => {
  const quoted = bodyAsText(detail)
    .trimEnd()
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `\n\nOn ${formatDate(detail.summary.date)}, ${describe(detail.summary.from[0])} wrote:\n${quoted}\n`;
};

export const forwardBody = (detail: MessageDetail) => {
  const header = [
    "---------- Forwarded message ----------",
    `From: ${describe(detail.summary.from[0])}`,
    `Date: ${formatDate(detail.summary.date)}`,
    `Subject: ${detail.summary.subject}`,
    `To: ${detail.summary.to.map(describe).join(", ")}`,
    ...(detail.summary.cc.length > 0 ? [`Cc: ${detail.summary.cc.map(describe).join(", ")}`] : []),
  ].join("\n");
  return `\n\n${header}\n\n${bodyAsText(detail)}\n`;
};

export const replyDraft = (
  detail: MessageDetail,
  mode: ReplyMode,
  ownAddress: string,
): ReplyDraft => {
  if (mode === "forward") {
    return {
      to: [],
      cc: [],
      subject: prefixed("Fwd", detail.summary.subject),
      text: forwardBody(detail),
    };
  }
  const sentByMe = detail.summary.from.some((address) => sameAddress(address.address, ownAddress));
  const primary = sentByMe
    ? detail.summary.to
    : detail.replyTo.length > 0
      ? detail.replyTo
      : detail.summary.from;
  const to = unique(primary, [ownAddress]);
  const cc =
    mode === "replyAll"
      ? unique(
          [...detail.summary.to, ...detail.summary.cc],
          [ownAddress, ...to.map((address) => address.address)],
        )
      : [];
  return { to, cc, subject: prefixed("Re", detail.summary.subject), text: quoteBody(detail) };
};

export const replyHeadersOf = (detail: MessageDetail): ReplyHeaders => ({
  messageIdHeader: detail.messageIdHeader,
  references: [...detail.references],
});

export const threadingHeaders = (original: {
  readonly messageIdHeader: string | null;
  readonly references: ReadonlyArray<string>;
}) => {
  if (original.messageIdHeader === null)
    return { inReplyTo: null, references: [...original.references] };
  return {
    inReplyTo: original.messageIdHeader,
    references: [
      ...original.references.filter((ref) => ref !== original.messageIdHeader),
      original.messageIdHeader,
    ],
  };
};
