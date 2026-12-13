export type Env = Readonly<Record<string, string | undefined>>;

const present = (env: Env, name: string) => (env[name] ?? "").trim() !== "";

export const notarizationCredentials = (env: Env) => {
  if (["APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"].every((name) => present(env, name)))
    return "api-key" as const;
  if (
    ["APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"].every((name) => present(env, name))
  )
    return "apple-id" as const;
  return null;
};

export const macSigning = (env: Env) => {
  if (!present(env, "CSC_LINK")) {
    return {
      signed: false,
      notarized: false,
      options: { identity: "-", hardenedRuntime: false, notarize: false },
    } as const;
  }
  const notarized = notarizationCredentials(env) !== null;
  return {
    signed: true,
    notarized,
    options: {
      hardenedRuntime: true,
      entitlements: "build/entitlements.mac.plist",
      entitlementsInherit: "build/entitlements.mac.plist",
      notarize: notarized,
    },
  } as const;
};
