import { parseRunMode } from "@kinglet/contracts";
import { runModeEnv } from "../../../host/profile.ts";

export const takeRunMode = (env: NodeJS.ProcessEnv = process.env) => {
  const value = env[runModeEnv];
  delete env[runModeEnv];
  return parseRunMode(value);
};
