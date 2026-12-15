import type { OAuthProvider, PresetId } from "@kinglet/contracts";

export const MICROSOFT_CLIENT_ID = "";

declare const __KINGLET_GOOGLE_CLIENT_ID__: string | undefined;
declare const __KINGLET_GOOGLE_CLIENT_SECRET__: string | undefined;

export interface BuiltinGoogleClient {
  readonly clientId: string;
  readonly clientSecret: string;
}

export const GOOGLE_CLIENT: BuiltinGoogleClient = {
  clientId: typeof __KINGLET_GOOGLE_CLIENT_ID__ === "string" ? __KINGLET_GOOGLE_CLIENT_ID__ : "",
  clientSecret:
    typeof __KINGLET_GOOGLE_CLIENT_SECRET__ === "string" ? __KINGLET_GOOGLE_CLIENT_SECRET__ : "",
};

export const CALLBACK_PATH = "/oauth/callback";

export interface OAuthProviderDefinition {
  readonly provider: OAuthProvider;
  readonly preset: PresetId;
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
  readonly scopes: ReadonlyArray<string>;
  readonly extraParams: Readonly<Record<string, string>>;
  readonly redirectHost: "127.0.0.1" | "localhost";
}

export const providerDefinitions: Record<OAuthProvider, OAuthProviderDefinition> = {
  google: {
    provider: "google",
    preset: "gmail",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scopes: ["https://mail.google.com/", "openid", "email"],
    extraParams: { access_type: "offline", prompt: "consent" },
    redirectHost: "127.0.0.1",
  },
  microsoft: {
    provider: "microsoft",
    preset: "outlook",
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scopes: [
      "offline_access",
      "https://outlook.office.com/IMAP.AccessAsUser.All",
      "https://outlook.office.com/SMTP.Send",
      "openid",
      "email",
    ],
    extraParams: { prompt: "select_account" },
    redirectHost: "localhost",
  },
};

export const redirectUriFor = (definition: OAuthProviderDefinition, port: number) =>
  `http://${definition.redirectHost}:${port}${CALLBACK_PATH}`;

export const buildAuthorizeUrl = (
  definition: OAuthProviderDefinition,
  request: {
    readonly clientId: string;
    readonly redirectUri: string;
    readonly state: string;
    readonly challenge: string;
    readonly loginHint: string | null;
  },
) => {
  const url = new URL(definition.authorizeUrl);
  const params: Record<string, string> = {
    response_type: "code",
    client_id: request.clientId,
    redirect_uri: request.redirectUri,
    scope: definition.scopes.join(" "),
    state: request.state,
    code_challenge: request.challenge,
    code_challenge_method: "S256",
    ...definition.extraParams,
  };
  if (request.loginHint !== null) params["login_hint"] = request.loginHint;
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
};
