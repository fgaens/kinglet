import { Effect } from "effect";
import * as Schema from "effect/Schema";
import { MailRules } from "./rules.ts";

const flag = (value: boolean) =>
  Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(value)));

export const ScreenerSettings = Schema.Struct({
  enabled: flag(false),
  moveScreenedOut: flag(false),
});
export type ScreenerSettings = typeof ScreenerSettings.Type;

export const NewMailPolicy = Schema.Literals(["imbox", "selected", "smart"]);
export type NewMailPolicy = typeof NewMailPolicy.Type;

export const NEW_MAIL_POLICIES: ReadonlyArray<NewMailPolicy> = NewMailPolicy.literals;

export const AssistantNotificationSettings = Schema.Struct({
  finished: flag(true),
  approval: flag(true),
  question: flag(true),
  failed: flag(true),
});
export type AssistantNotificationSettings = typeof AssistantNotificationSettings.Type;

export const NotificationSettings = Schema.Struct({
  newMail: NewMailPolicy.pipe(Schema.withDecodingDefault(Effect.succeed("imbox" as const))),
  assistant: AssistantNotificationSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
});
export type NotificationSettings = typeof NotificationSettings.Type;

export const ASSISTANT_INSTRUCTIONS_MAX = 4000;

const AssistantInstructions = Schema.String.check(Schema.isMaxLength(ASSISTANT_INSTRUCTIONS_MAX));

export const ASSISTANT_WRITING_STYLE_MAX = 2000;

const AssistantWritingStyle = Schema.String.check(Schema.isMaxLength(ASSISTANT_WRITING_STYLE_MAX));

export const AssistantSettings = Schema.Struct({
  instructions: AssistantInstructions.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  writingStyle: AssistantWritingStyle.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  autoTriage: flag(false),
  autoDraft: flag(false),
  rules: MailRules.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type AssistantSettings = typeof AssistantSettings.Type;

export const ServerSettings = Schema.Struct({
  screener: ScreenerSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  notifications: NotificationSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  assistant: AssistantSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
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
  notifications: Schema.optionalKey(
    Schema.Struct({
      newMail: Schema.optionalKey(NewMailPolicy),
      assistant: Schema.optionalKey(
        Schema.Struct({
          finished: Schema.optionalKey(Schema.Boolean),
          approval: Schema.optionalKey(Schema.Boolean),
          question: Schema.optionalKey(Schema.Boolean),
          failed: Schema.optionalKey(Schema.Boolean),
        }),
      ),
    }),
  ),
  assistant: Schema.optionalKey(
    Schema.Struct({
      instructions: Schema.optionalKey(AssistantInstructions),
      writingStyle: Schema.optionalKey(AssistantWritingStyle),
      autoTriage: Schema.optionalKey(Schema.Boolean),
      autoDraft: Schema.optionalKey(Schema.Boolean),
      rules: Schema.optionalKey(MailRules),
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
  notifications: {
    newMail: patch.notifications?.newMail ?? settings.notifications.newMail,
    assistant: { ...settings.notifications.assistant, ...patch.notifications?.assistant },
  },
  assistant: { ...settings.assistant, ...patch.assistant },
});

export class SettingsError extends Schema.TaggedError<SettingsError>()("SettingsError", {
  message: Schema.String,
}) {}
