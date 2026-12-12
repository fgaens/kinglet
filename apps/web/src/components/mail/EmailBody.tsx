import { ImageOff } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { emailDocument, sanitizeEmailHtml } from "../../lib/sanitizeEmail.ts";
import { Button } from "../ui/Button.tsx";

const linkPattern = /(https?:\/\/[^\s<>"')]+)/g;

export function PlainTextBody(props: { readonly text: string }) {
  const parts = props.text.split(linkPattern);
  return (
    <pre className="font-sans text-sm leading-relaxed break-words whitespace-pre-wrap">
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <a
            key={index}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent underline"
          >
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </pre>
  );
}

export function HtmlBody(props: { readonly html: string }) {
  const [allowRemote, setAllowRemote] = useState(false);
  const [height, setHeight] = useState(200);
  const frame = useRef<HTMLIFrameElement>(null);
  const sanitized = useMemo(
    () => sanitizeEmailHtml(props.html, allowRemote),
    [props.html, allowRemote],
  );
  const document = useMemo(
    () => emailDocument(sanitized.html, allowRemote, false),
    [sanitized.html, allowRemote],
  );

  const measure = () => {
    const body = frame.current?.contentDocument?.body;
    if (body)
      setHeight(
        Math.max(
          body.scrollHeight,
          frame.current?.contentDocument?.documentElement.scrollHeight ?? 0,
        ) + 8,
      );
  };

  return (
    <div className="flex flex-col gap-3">
      {sanitized.blockedRemote > 0 && !allowRemote ? (
        <div className="flex items-center gap-3 rounded-md border border-border bg-surface px-3 py-2 text-sm">
          <ImageOff className="size-4 shrink-0 text-muted" />
          <span className="flex-1 text-muted">
            Remote content is blocked to protect your privacy.
          </span>
          <Button onClick={() => setAllowRemote(true)}>Load remote content</Button>
        </div>
      ) : null}
      <div className="rounded-lg bg-white p-3">
        <iframe
          ref={frame}
          title="Message body"
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          srcDoc={document}
          onLoad={measure}
          style={{ height }}
          className="w-full border-0"
        />
      </div>
    </div>
  );
}
