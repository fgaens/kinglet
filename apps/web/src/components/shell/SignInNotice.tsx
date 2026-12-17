import { useAtomValue } from "@effect/atom-react";
import { connectionStateAtom } from "../../rpc/client.ts";

export function SignInNotice() {
  const state = useAtomValue(connectionStateAtom);
  if (state !== "signedOut") return null;
  return (
    <div
      role="alert"
      className="fixed inset-0 z-50 grid place-items-center bg-background p-8 text-center"
    >
      <div className="max-w-md space-y-3">
        <h1 className="text-lg font-semibold">Sign in to Kinglet</h1>
        <p className="text-sm text-muted">
          Open the sign-in link Kinglet printed when it started. The Mac app signs in by itself.
        </p>
      </div>
    </div>
  );
}
