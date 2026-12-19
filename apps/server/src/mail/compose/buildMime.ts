import type { Address } from "@kinglet/contracts";
import MailComposer from "nodemailer/lib/mail-composer";
import { randomUUID } from "node:crypto";
import type { SmtpEnvelope } from "../MailProvider.ts";

export interface MimeInput {
  readonly from: Address;
  readonly to: ReadonlyArray<Address>;
  readonly cc: ReadonlyArray<Address>;
  readonly bcc: ReadonlyArray<Address>;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly inReplyTo: string | null;
  readonly references: ReadonlyArray<string>;
  readonly date?: Date;
  readonly messageIdHeader?: string;
}

export interface BuiltMime {
  readonly raw: Uint8Array;
  readonly messageIdHeader: string;
  readonly envelope: SmtpEnvelope;
}

const toMailAddress = (address: Address) => ({ name: address.name, address: address.address });

export const newMessageId = (from: string) => {
  const domain = from.split("@")[1]?.trim() || "kinglet.local";
  return `<${randomUUID()}@${domain}>`;
};

export const buildMime = (input: MimeInput): Promise<BuiltMime> => {
  const messageIdHeader = input.messageIdHeader ?? newMessageId(input.from.address);
  const node = new MailComposer({
    from: toMailAddress(input.from),
    to: input.to.map(toMailAddress),
    cc: input.cc.map(toMailAddress),
    bcc: input.bcc.map(toMailAddress),
    subject: input.subject,
    text: input.text,
    html: input.html,
    messageId: messageIdHeader,
    date: input.date ?? new Date(),
    ...(input.inReplyTo === null ? {} : { inReplyTo: input.inReplyTo }),
    ...(input.references.length === 0 ? {} : { references: [...input.references] }),
  }).compile();
  return new Promise((resolve, reject) => {
    node.build((error, message) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve({
        raw: new Uint8Array(message),
        messageIdHeader,
        envelope: {
          from: input.from.address,
          to: [...input.to, ...input.cc, ...input.bcc].map((address) => address.address),
        },
      });
    });
  });
};
