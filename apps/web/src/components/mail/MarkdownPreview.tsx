import { renderMarkdown } from "@kinglet/markdown";
import { useMemo } from "react";
import { HtmlBody } from "./EmailBody.tsx";

export function MarkdownPreview(props: { readonly text: string }) {
  const html = useMemo(() => renderMarkdown(props.text), [props.text]);
  return props.text.trim() === "" ? (
    <p className="p-3 text-sm text-muted">Nothing to preview</p>
  ) : (
    <HtmlBody html={html} />
  );
}
