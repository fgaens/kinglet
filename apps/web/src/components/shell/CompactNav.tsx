import { ChevronLeft, Menu } from "lucide-react";
import { useCompact } from "../../hooks/useLayout.ts";
import { Button, IconButton } from "../ui/Button.tsx";

export function BackButton(props: { readonly label: string; readonly onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      aria-label={props.label === "Back" ? "Back" : `Back to ${props.label}`}
      className="-ml-1 max-w-[45%] shrink-0 gap-0.5 px-1 text-accent"
      onClick={props.onClick}
    >
      <ChevronLeft className="size-5 shrink-0" />
      <span className="truncate">{props.label}</span>
    </Button>
  );
}

export function FoldersButton(props: { readonly onClick: () => void }) {
  const compact = useCompact();
  if (compact)
    return (
      <Button
        variant="ghost"
        className="-ml-1 shrink-0 gap-0.5 px-1 text-accent"
        onClick={props.onClick}
      >
        <ChevronLeft className="size-5 shrink-0" />
        Mailboxes
      </Button>
    );
  return (
    <IconButton aria-label="Show folders" className="-ml-2 md:hidden" onClick={props.onClick}>
      <Menu className="size-5" />
    </IconButton>
  );
}
