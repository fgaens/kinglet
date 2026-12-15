import type { Env } from "./signing.ts";

const ID_VARIABLE = "KINGLET_BUILTIN_GOOGLE_CLIENT_ID";
const SECRET_VARIABLE = "KINGLET_BUILTIN_GOOGLE_CLIENT_SECRET";

export const googleClient = (env: Env) => {
  const clientId = (env[ID_VARIABLE] ?? "").trim();
  const clientSecret = (env[SECRET_VARIABLE] ?? "").trim();
  if ((clientId === "") !== (clientSecret === "")) {
    throw new Error(`Set both ${ID_VARIABLE} and ${SECRET_VARIABLE}, or neither`);
  }
  return {
    builtIn: clientId !== "",
    define: {
      __KINGLET_GOOGLE_CLIENT_ID__: JSON.stringify(clientId),
      __KINGLET_GOOGLE_CLIENT_SECRET__: JSON.stringify(clientSecret),
    },
  };
};
