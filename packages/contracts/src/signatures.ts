export const ACCOUNT_SIGNATURE_MAX = 2000;

export const SIGNATURE_DELIMITER = "-- ";

const FORWARD_MARKER = "\n\n---------- Forwarded message ----------";

export const signatureBlock = (signature: string) => {
  const trimmed = signature.trim();
  return trimmed === "" ? "" : `\n\n${SIGNATURE_DELIMITER}\n${trimmed}`;
};

export const signedText = (body: string, signature: string, quoted = "") =>
  `${body}${signatureBlock(signature)}${quoted}`;

export const withSignature = (text: string, signature: string) => {
  const trimmed = signature.trim();
  const signed =
    text.includes(`${SIGNATURE_DELIMITER}\n${trimmed}`) || text.trimEnd().endsWith(trimmed);
  return trimmed === "" || signed ? text : `${text.trimEnd()}${signatureBlock(trimmed)}`;
};

export const swapSignature = (text: string, previous: string, next: string) => {
  const from = signatureBlock(previous);
  const to = signatureBlock(next);
  if (from === to) return text;
  if (from !== "") {
    const index = text.indexOf(from);
    return index === -1 ? text : `${text.slice(0, index)}${to}${text.slice(index + from.length)}`;
  }
  const forward = text.indexOf(FORWARD_MARKER);
  return forward === -1 ? `${text}${to}` : `${text.slice(0, forward)}${to}${text.slice(forward)}`;
};
