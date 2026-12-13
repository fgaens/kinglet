import * as NodeCrypto from "node:crypto";

export const randomToken = (bytes = 32) => NodeCrypto.randomBytes(bytes).toString("base64url");

export const challengeFor = (verifier: string) =>
  NodeCrypto.createHash("sha256").update(verifier).digest("base64url");

export const createPkce = () => {
  const verifier = randomToken(32);
  return { verifier, challenge: challengeFor(verifier), method: "S256" as const };
};
