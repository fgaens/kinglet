import { useAtom } from "@effect/atom-react";
import { useEffect } from "react";
import { noticeAtom } from "../../state/mail.ts";

export function Notice() {
  const [notice, setNotice] = useAtom(noticeAtom);
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice, setNotice]);
  if (notice === null) return null;
  return (
    <div
      role="status"
      className="fixed bottom-4 compact:bottom-[calc(env(safe-area-inset-bottom)_+_4.5rem)] left-1/2 z-50 -translate-x-1/2 rounded-lg bg-foreground px-4 py-2 text-sm text-background shadow-lg"
    >
      {notice.text}
    </div>
  );
}
