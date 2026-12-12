import { Mic, MicOff } from "lucide-react";
import { IconButton } from "./Button.tsx";

const PRIVACY =
  "Your browser's speech service (Google in Chrome, Apple in Safari) turns your voice into text";

export function MicButton(props: {
  readonly listening: boolean;
  readonly onToggle: () => void;
  readonly className?: string;
}) {
  const label = props.listening ? "Stop dictation" : "Dictate";
  return (
    <IconButton
      aria-label={label}
      title={`${label}. ${PRIVACY}.`}
      aria-pressed={props.listening}
      className={props.className}
      onClick={props.onToggle}
    >
      {props.listening ? (
        <MicOff className="size-4 animate-pulse text-danger" />
      ) : (
        <Mic className="size-4" />
      )}
    </IconButton>
  );
}

export function DictationPreview(props: { readonly text: string }) {
  if (props.text === "") return null;
  return <p className="truncate text-xs text-muted italic">{props.text}…</p>;
}
