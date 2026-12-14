import * as Schema from "effect/Schema";
import type { OAuthProvider } from "./oauth.ts";

export const ConnectionSecurity = Schema.Literals(["tls", "starttls", "none"]);
export type ConnectionSecurity = typeof ConnectionSecurity.Type;

export const ServerEndpoint = Schema.Struct({
  host: Schema.String,
  port: Schema.Int,
  security: ConnectionSecurity,
});
export type ServerEndpoint = typeof ServerEndpoint.Type;

export const PresetId = Schema.Literals([
  "icloud",
  "gmail",
  "outlook",
  "yahoo",
  "fastmail",
  "custom",
]);
export type PresetId = typeof PresetId.Type;

export interface ProviderPreset {
  readonly id: PresetId;
  readonly label: string;
  readonly imap: ServerEndpoint | null;
  readonly smtp: ServerEndpoint | null;
  readonly passwordLabel: string;
  readonly passwordHelp: string;
  readonly passwordHelpUrl: string | null;
  readonly domains: ReadonlyArray<string>;
  readonly mxDomains: ReadonlyArray<string>;
  readonly storesSentCopy: boolean;
  readonly oauth: OAuthProvider | null;
}

export const providerPresets: ReadonlyArray<ProviderPreset> = [
  {
    id: "icloud",
    label: "iCloud Mail",
    imap: { host: "imap.mail.me.com", port: 993, security: "tls" },
    smtp: { host: "smtp.mail.me.com", port: 587, security: "starttls" },
    passwordLabel: "App-specific password",
    passwordHelp: "Create one at account.apple.com under Sign-In and Security.",
    passwordHelpUrl: "https://support.apple.com/102654",
    domains: ["icloud.com", "me.com", "mac.com"],
    mxDomains: ["icloud.com"],
    storesSentCopy: false,
    oauth: null,
  },
  {
    id: "gmail",
    label: "Gmail",
    imap: { host: "imap.gmail.com", port: 993, security: "tls" },
    smtp: { host: "smtp.gmail.com", port: 465, security: "tls" },
    passwordLabel: "App password",
    passwordHelp: "Requires 2-Step Verification. Create one at myaccount.google.com/apppasswords.",
    passwordHelpUrl: "https://myaccount.google.com/apppasswords",
    domains: ["gmail.com", "googlemail.com"],
    mxDomains: ["google.com", "googlemail.com"],
    storesSentCopy: true,
    oauth: "google",
  },
  {
    id: "outlook",
    label: "Outlook / Microsoft 365",
    imap: { host: "outlook.office365.com", port: 993, security: "tls" },
    smtp: { host: "smtp.office365.com", port: 587, security: "starttls" },
    passwordLabel: "App password",
    passwordHelp: "Only works where your organization still allows app passwords.",
    passwordHelpUrl:
      "https://support.microsoft.com/account-billing/5896ed9b-4263-e681-128a-a6f2979a7944",
    domains: ["outlook.com", "hotmail.com", "live.com", "msn.com"],
    mxDomains: ["outlook.com"],
    storesSentCopy: true,
    oauth: "microsoft",
  },
  {
    id: "yahoo",
    label: "Yahoo Mail",
    imap: { host: "imap.mail.yahoo.com", port: 993, security: "tls" },
    smtp: { host: "smtp.mail.yahoo.com", port: 465, security: "tls" },
    passwordLabel: "App password",
    passwordHelp: "Generate one under Account Security in your Yahoo account.",
    passwordHelpUrl: "https://help.yahoo.com/kb/SLN15241.html",
    domains: ["yahoo.com", "ymail.com"],
    mxDomains: ["yahoodns.net"],
    storesSentCopy: false,
    oauth: null,
  },
  {
    id: "fastmail",
    label: "Fastmail",
    imap: { host: "imap.fastmail.com", port: 993, security: "tls" },
    smtp: { host: "smtp.fastmail.com", port: 465, security: "tls" },
    passwordLabel: "App password",
    passwordHelp: "Create one under Settings → Privacy & Security → Integrations.",
    passwordHelpUrl: "https://www.fastmail.help/hc/en-us/articles/360058752854",
    domains: ["fastmail.com", "fastmail.fm"],
    mxDomains: ["messagingengine.com"],
    storesSentCopy: false,
    oauth: null,
  },
  {
    id: "custom",
    label: "Other IMAP",
    imap: null,
    smtp: null,
    passwordLabel: "Password",
    passwordHelp: "Your mail server's password for this account.",
    passwordHelpUrl: null,
    domains: [],
    mxDomains: [],
    storesSentCopy: false,
    oauth: null,
  },
];

export const findPreset = (id: PresetId): ProviderPreset =>
  providerPresets.find((preset) => preset.id === id) ??
  providerPresets[providerPresets.length - 1]!;

export const guessPreset = (email: string): PresetId => {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  return providerPresets.find((preset) => preset.domains.includes(domain))?.id ?? "custom";
};

export const DiscoverySource = Schema.Literals(["domain", "mx", "autoconfig", "none"]);
export type DiscoverySource = typeof DiscoverySource.Type;

export const AccountDiscovery = Schema.Struct({
  preset: PresetId,
  source: DiscoverySource,
  imap: Schema.NullOr(ServerEndpoint),
  smtp: Schema.NullOr(ServerEndpoint),
  username: Schema.String,
});
export type AccountDiscovery = typeof AccountDiscovery.Type;
