import type { Configuration } from "electron-builder";

export const electronFuses: NonNullable<Configuration["electronFuses"]> = {
  runAsNode: false,
  enableCookieEncryption: true,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
  onlyLoadAppFromAsar: true,
};
