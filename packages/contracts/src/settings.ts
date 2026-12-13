import { Effect } from "effect";
import * as Schema from "effect/Schema";

const flag = (value: boolean) =>
  Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(value)));

export const ScreenerSettings = Schema.Struct({
  enabled: flag(false),
  moveScreenedOut: flag(false),
});
export type ScreenerSettings = typeof ScreenerSettings.Type;

export const ServerSettings = Schema.Struct({
  screener: ScreenerSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
});
export type ServerSettings = typeof ServerSettings.Type;

export const DEFAULT_SERVER_SETTINGS: ServerSettings = Schema.decodeSync(ServerSettings)({});

export const ServerSettingsPatch = Schema.Struct({
  screener: Schema.optionalKey(
    Schema.Struct({
      enabled: Schema.optionalKey(Schema.Boolean),
      moveScreenedOut: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
export type ServerSettingsPatch = typeof ServerSettingsPatch.Type;

export const applySettingsPatch = (
  settings: ServerSettings,
  patch: ServerSettingsPatch,
): ServerSettings => ({
  ...settings,
  screener: { ...settings.screener, ...patch.screener },
});

export class SettingsError extends Schema.TaggedError<SettingsError>()("SettingsError", {
  message: Schema.String,
}) {}
