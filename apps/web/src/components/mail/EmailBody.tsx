import { ImageOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCompact } from "../../hooks/useLayout.ts";
import { emailDocument, sanitizeEmailHtml } from "../../lib/sanitizeEmail.ts";
import { Button } from "../ui/Button.tsx";

export const fitZoom = (contentWidth: number, frameWidth: number) =>
  frameWidth > 0 && contentWidth > frameWidth ? frameWidth / contentWidth : 1;

const frameHeight = (inner: Document) =>
  (inner.body.style.getPropertyValue("zoom") === ""
    ? Math.max(inner.body.scrollHeight, inner.documentElement.scrollHeight)
    : inner.documentElement.scrollHeight) + 8;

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

  const [loaded, setLoaded] = useState(0);
  const compact = useCompact();

  useEffect(() => {
    const inner = frame.current?.contentDocument;
    if (loaded === 0 || !inner?.body) return;
    const measure = () => setHeight(frameHeight(inner));
    const forward = (event: KeyboardEvent) => {
      const copy = new KeyboardEvent("keydown", {
        key: event.key,
        code: event.code,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        repeat: event.repeat,
        bubbles: true,
        cancelable: true,
      });
      if (!window.dispatchEvent(copy)) event.preventDefault();
    };
    measure();
    inner.addEventListener("keydown", forward);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(inner.body);
    return () => {
      inner.removeEventListener("keydown", forward);
      observer?.disconnect();
    };
  }, [loaded]);

  useEffect(() => {
    const inner = frame.current?.contentDocument;
    if (!compact || loaded === 0 || !inner?.body) return;
    const body = inner.body;
    const fit = () => {
      body.style.removeProperty("zoom");
      const zoom = fitZoom(inner.documentElement.scrollWidth, inner.documentElement.clientWidth);
      if (zoom !== 1) body.style.setProperty("zoom", String(zoom));
      setHeight(frameHeight(inner));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("resize", fit);
      body.style.removeProperty("zoom");
    };
  }, [compact, loaded]);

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
          onLoad={() => setLoaded((count) => count + 1)}
          style={compact ? { height, width: 1, minWidth: "100%" } : { height }}
          className="w-full border-0"
        />
      </div>
    </div>
  );
}
