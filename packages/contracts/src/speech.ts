import type { MessageDetail } from "./mail.ts";
import { bodyAsText } from "./replies.ts";

export const SPEECH_CHUNK = 220;

const URL_PATTERN = /\bhttps?:\/\/[^\s)>\]]+/gi;

export const speakableText = (markdown: string) =>
  markdown
    .replace(/```[^\n]*\n([\s\S]*?)```/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(URL_PATTERN, "link")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]{0,3}>[ \t]?/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_](?!\s)([^*_\n]+?)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/^[ \t]*(?:-{3,}|\*{3,}|\|[-:| ]+\|)[ \t]*$/gm, "")
    .replace(/\|/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const splitLong = (sentence: string, max: number): ReadonlyArray<string> => {
  const parts: Array<string> = [];
  let rest = sentence;
  while (rest.length > max) {
    const cut = rest.lastIndexOf(" ", max);
    const at = cut > max / 2 ? cut : max;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest !== "") parts.push(rest);
  return parts;
};

export const speechChunks = (text: string, max = SPEECH_CHUNK): ReadonlyArray<string> => {
  const chunks: Array<string> = [];
  for (const paragraph of text.split(/\n\s*\n/)) {
    const sentences = paragraph
      .replace(/\s+/g, " ")
      .trim()
      .split(/(?<=[.!?…])\s+/)
      .filter((sentence) => sentence !== "")
      .flatMap((sentence) => splitLong(sentence, max));
    let current = "";
    for (const sentence of sentences) {
      if (current === "") current = sentence;
      else if (current.length + 1 + sentence.length <= max) current = `${current} ${sentence}`;
      else {
        chunks.push(current);
        current = sentence;
      }
    }
    if (current !== "") chunks.push(current);
  }
  return chunks;
};

export const emailSpeech = (detail: Pick<MessageDetail, "summary" | "text" | "html">) => {
  const sender = detail.summary.from[0];
  const from = sender === undefined ? "" : sender.name.trim() || sender.address;
  const subject = detail.summary.subject.trim() || "no subject";
  const body = bodyAsText(detail).replace(URL_PATTERN, "link");
  const end = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);
  return [from === "" ? null : end(`From ${from}`), end(`Subject: ${subject}`), "", body]
    .filter((line) => line !== null)
    .join("\n")
    .trim();
};
