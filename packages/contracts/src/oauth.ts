import * as Schema from "effect/Schema";
import { AccountId } from "./ids.ts";

export const OAuthProvider = Schema.Literals(["google", "microsoft"]);
export type OAuthProvider = typeof OAuthProvider.Type;

export const oauthGuideUrl = "https://github.com/fgaens/kinglet#sign-in-with-googlemicrosoft";

export const oauthProviderLabels: Record<OAuthProvider, string> = {
  google: "Google",
  microsoft: "Microsoft",
};

export const OAuthClientSource = Schema.Literals(["env", "settings", "builtin", "none"]);
export type OAuthClientSource = typeof OAuthClientSource.Type;

export const OAuthProviderStatus = Schema.Struct({
  provider: OAuthProvider,
  configured: Schema.Boolean,
  source: OAuthClientSource,
  clientId: Schema.NullOr(Schema.String),
  editable: Schema.Boolean,
  missing: Schema.NullOr(Schema.String),
});
export type OAuthProviderStatus = typeof OAuthProviderStatus.Type;

export const GoogleClientInput = Schema.Struct({
  clientId: Schema.String.check(Schema.isMinLength(1)),
  clientSecret: Schema.String.check(Schema.isMinLength(1)),
});
export type GoogleClientInput = typeof GoogleClientInput.Type;

export const OAuthStartInput = Schema.Struct({
  provider: OAuthProvider,
  displayName: Schema.String,
  accountId: Schema.NullOr(AccountId),
  loginHint: Schema.optionalKey(Schema.String),
});
export type OAuthStartInput = typeof OAuthStartInput.Type;

export const OAuthLoginId = Schema.String.pipe(Schema.brand("OAuthLoginId"));
export type OAuthLoginId = typeof OAuthLoginId.Type;

export const OAuthStartResult = Schema.Struct({
  loginId: OAuthLoginId,
  authorizeUrl: Schema.String,
});
export type OAuthStartResult = typeof OAuthStartResult.Type;
