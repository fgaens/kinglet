import { useAtomSet } from "@effect/atom-react";
import type { Account, OAuthLoginId, OAuthStartInput } from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { useState } from "react";
import { cancelOAuthAtom, finishOAuthAtom, startOAuthAtom } from "../state/mail.ts";

export const failureMessage = (exit: Exit.Exit<unknown, unknown>, fallback: string) => {
  if (Exit.isSuccess(exit)) return fallback;
  const failure = Cause.findErrorOption(exit.cause);
  return failure._tag === "Some" &&
    typeof failure.value === "object" &&
    failure.value !== null &&
    "message" in failure.value
    ? String(failure.value.message)
    : fallback;
};

export type SignInOutcome =
  | { readonly _tag: "success"; readonly account: Account }
  | { readonly _tag: "failure"; readonly message: string };

export function useOAuthSignIn() {
  const start = useAtomSet(startOAuthAtom, { mode: "promiseExit" });
  const finish = useAtomSet(finishOAuthAtom, { mode: "promiseExit" });
  const cancel = useAtomSet(cancelOAuthAtom);
  const [pending, setPending] = useState<OAuthLoginId | null>(null);

  const signIn = async (input: OAuthStartInput): Promise<SignInOutcome> => {
    const tab = window.open("about:blank", "_blank");
    if (tab !== null) tab.opener = null;
    const started = await start({ payload: input });
    if (Exit.isFailure(started)) {
      tab?.close();
      return { _tag: "failure", message: failureMessage(started, "Could not start sign-in") };
    }
    const { loginId, authorizeUrl } = started.value;
    if (tab === null) window.open(authorizeUrl, "_blank", "noopener");
    else tab.location.href = authorizeUrl;
    setPending(loginId);
    const finished = await finish({
      payload: { loginId },
      reactivityKeys: ["accounts", "mailboxes"],
    });
    setPending(null);
    return Exit.isSuccess(finished)
      ? { _tag: "success", account: finished.value }
      : { _tag: "failure", message: failureMessage(finished, "Sign-in failed") };
  };

  const abort = () => {
    if (pending !== null) cancel({ payload: { loginId: pending } });
  };

  return { signIn, abort, pending: pending !== null };
}
