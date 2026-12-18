import { useAtomValue } from "@effect/atom-react";
import { connectionStateAtom } from "../rpc/client.ts";
import { environmentAtom } from "../state/environment.ts";

export const useEnvironment = () => ({
  environment: useAtomValue(environmentAtom),
  connection: useAtomValue(connectionStateAtom),
});
