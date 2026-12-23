import { renderPlainMarkdown } from "@kinglet/markdown";
import DOMPurify from "dompurify";
import { useMemo } from "react";

const allowed = {
  ALLOWED_TAGS: [
    "p",
    "br",
    "hr",
    "strong",
    "em",
    "s",
    "a",
    "ul",
    "ol",
    "li",
    "blockquote",
    "code",
    "pre",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
  ],
  ALLOWED_ATTR: ["href", "title", "target", "rel", "start"],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

export function AssistantText(props: { readonly text: string }) {
  const html = useMemo(
    () => DOMPurify.sanitize(renderPlainMarkdown(props.text), allowed),
    [props.text],
  );
  return <div className="assistant-text" dangerouslySetInnerHTML={{ __html: html }} />;
}
