import { Toggle } from "@base-ui/react/toggle";
import { canSearchServer, type SearchScope, type ServerSearchState } from "@kinglet/contracts";
import { LoaderCircle, Menu, Search, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { placeValue, SEARCH_DEBOUNCE_MS, type SearchPlace } from "../../lib/search.ts";
import { Button, IconButton } from "../ui/Button.tsx";
import { Select } from "../ui/Field.tsx";

export function SearchField(props: { readonly active: boolean; readonly onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onOpen}
      aria-label="Search mail (/)"
      title="Search mail (/)"
      aria-current={props.active ? "true" : undefined}
      className={`mb-2 flex h-8 w-full items-center gap-2 rounded-md border px-2 text-sm text-muted hover:text-foreground ${
        props.active
          ? "border-accent bg-accent-soft text-foreground"
          : "border-border bg-surface-raised"
      }`}
    >
      <Search className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-left">Search mail</span>
      <kbd aria-hidden="true" className="rounded border border-border px-1 font-sans text-xs">
        /
      </kbd>
    </button>
  );
}

function FilterToggle(props: {
  readonly pressed: boolean;
  readonly onPressedChange: (pressed: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <Toggle
      pressed={props.pressed}
      onPressedChange={(pressed) => props.onPressedChange(pressed)}
      className="inline-flex h-7 shrink-0 items-center rounded-md border border-border px-2 text-xs font-medium text-muted hover:text-foreground data-[pressed]:border-accent data-[pressed]:bg-accent-soft data-[pressed]:text-accent"
    >
      {props.children}
    </Toggle>
  );
}

export function SearchBar(props: {
  readonly scope: SearchScope;
  readonly places: ReadonlyArray<SearchPlace>;
  readonly focusRequest: number;
  readonly updating: boolean;
  readonly onChange: (scope: SearchScope) => void;
  readonly onSearchServer: (scope: SearchScope) => void;
  readonly onFirstResult: () => boolean;
  readonly onClose: () => void;
  readonly onShowFolders: () => void;
}) {
  const [text, setText] = useState(props.scope.query);
  const input = useRef<HTMLInputElement>(null);
  const withText = (patch: Partial<SearchScope> = {}): SearchScope => ({
    ...props.scope,
    query: text,
    ...patch,
  });
  const flush = () => {
    if (text !== props.scope.query) props.onChange(withText());
  };
  const commit = useEffectEvent((query: string) => {
    if (query !== props.scope.query) props.onChange({ ...props.scope, query });
  });
  const focused = useRef<number | null>(null);
  const opening = useRef<string | null>(null);
  const openFirst = useEffectEvent(() => {
    opening.current = null;
    if (props.onFirstResult()) input.current?.blur();
  });

  useEffect(() => {
    if (opening.current === props.scope.query && !props.updating) openFirst();
  }, [props.scope.query, props.updating]);

  useEffect(() => {
    const timer = setTimeout(() => commit(text), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    if (focused.current === props.focusRequest) return;
    focused.current = props.focusRequest;
    input.current?.focus();
  }, [props.focusRequest]);

  const place = (value: string) => {
    const chosen = props.places.find((entry) => entry.value === value);
    if (chosen !== undefined) {
      props.onChange(withText({ accountId: chosen.accountId, mailboxId: chosen.mailboxId }));
    }
  };

  return (
    <header className="flex shrink-0 flex-col gap-2 border-b border-border px-4 pt-2 pb-2.5">
      <div className="flex items-center gap-2">
        <IconButton
          aria-label="Show folders"
          className="-ml-2 md:hidden"
          onClick={props.onShowFolders}
        >
          <Menu className="size-5" />
        </IconButton>
        <span className="relative flex min-w-0 flex-1 items-center">
          <Search className="pointer-events-none absolute left-2.5 size-4 text-muted" />
          <input
            ref={input}
            type="text"
            aria-label="Search mail"
            placeholder="Search mail"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(event) => {
              opening.current = null;
              setText(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                flush();
                props.onSearchServer(withText());
              } else if (event.key === "Escape") {
                event.preventDefault();
                props.onClose();
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                flush();
                opening.current = text;
                if (text === props.scope.query && !props.updating) openFirst();
              }
            }}
            className="h-9 w-full min-w-0 rounded-md border border-border bg-surface-raised pr-2.5 pl-8 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
          />
        </span>
        <IconButton aria-label="Close search" className="-mr-2" onClick={props.onClose}>
          <X className="size-4" />
        </IconButton>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Select
          aria-label="Search in"
          className="h-7 max-w-48 min-w-0 px-1.5 text-xs"
          value={placeValue(props.scope)}
          onChange={(event) => place(event.target.value)}
        >
          {props.places.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </Select>
        <FilterToggle
          pressed={props.scope.unread}
          onPressedChange={(unread) => props.onChange(withText({ unread }))}
        >
          Unread
        </FilterToggle>
        <FilterToggle
          pressed={props.scope.attachments}
          onPressedChange={(attachments) => props.onChange(withText({ attachments }))}
        >
          Attachments
        </FilterToggle>
        {props.updating ? <span className="ml-auto text-xs text-muted">Updating…</span> : null}
      </div>
    </header>
  );
}

export function SearchHint() {
  return (
    <p className="p-6 text-center text-sm text-muted">
      Type to search subjects, people and text. Press Enter to search the mail server too.
    </p>
  );
}

export const failureLine = (failure: ServerSearchState["failed"][number]) =>
  `Could not search ${failure.email}: ${failure.message}`;

export function ServerSearchStatus(props: {
  readonly query: string;
  readonly state: ServerSearchState | undefined;
  readonly empty: boolean;
  readonly onSearch: () => void;
}) {
  const status = props.state?.status ?? "none";
  const failed = props.state?.failed ?? [];
  const searchable = canSearchServer(props.query);
  const text =
    status === "running"
      ? null
      : status === "done"
        ? props.empty
          ? "Nothing found in Kinglet or on the mail server."
          : "Searched the mail server too."
        : props.empty
          ? "Nothing found in the mail in Kinglet."
          : null;
  const action =
    !searchable || status === "running"
      ? null
      : status === "none"
        ? "Search the mail server"
        : failed.length > 0
          ? "Try again"
          : props.state?.hasMore === true
            ? "Find more"
            : null;
  return (
    <div aria-live="polite" className="flex flex-col items-center gap-2 p-4 text-center text-sm">
      {status === "running" ? (
        <p className="flex items-center gap-2 text-muted">
          <LoaderCircle className="size-4 animate-spin" /> Searching the mail server…
        </p>
      ) : null}
      {text === null ? null : <p className="text-muted">{text}</p>}
      {failed.map((failure) => (
        <p key={failure.accountId} className="text-danger">
          {failureLine(failure)}
        </p>
      ))}
      {action === null ? null : (
        <Button variant="secondary" onClick={props.onSearch}>
          {action}
        </Button>
      )}
    </div>
  );
}
