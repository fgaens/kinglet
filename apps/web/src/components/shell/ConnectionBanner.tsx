import { useAtomValue } from "@effect/atom-react";
import { useHostName, useRetryConnection } from "../../hooks/useConnection.ts";
import { contactTime } from "../../lib/connection.ts";
import { connectionNoticeAtom } from "../../state/connection.ts";
import { Button } from "../ui/Button.tsx";

export function ConnectionBanner() {
  const notice = useAtomValue(connectionNoticeAtom);
  const host = useHostName();
  const retry = useRetryConnection();
  if (notice._tag === "none") return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-banner="connection"
      className="shrink-0 border-b border-border bg-surface pt-safe px-safe text-sm"
    >
      <div className="flex min-h-11 items-center gap-1 px-4">
        {notice._tag === "reconnecting" ? (
          <span className="text-muted">
            {notice.lastContact === null ? "Connecting…" : "Reconnecting…"}
          </span>
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate">
              {`Can't reach ${host}`}
              {notice.lastContact === null
                ? ""
                : ` · Last contact ${contactTime(notice.lastContact)}`}
              {" · "}
            </span>
            <Button variant="ghost" className="-mr-2 shrink-0 px-2 text-accent" onClick={retry}>
              Retry
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
