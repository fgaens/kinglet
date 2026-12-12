import type { Address } from "./mail.ts";

const emailPattern = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

export const isValidEmail = (address: string) => emailPattern.test(address);

const splitList = (input: string) => {
  const parts: Array<string> = [];
  let current = "";
  let quoted = false;
  let angle = false;
  for (const char of input) {
    if (char === '"') quoted = !quoted;
    if (char === "<") angle = true;
    if (char === ">") angle = false;
    if ((char === "," || char === ";") && !quoted && !angle) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part !== "");
};

export const parseAddressList = (
  input: string,
): { readonly addresses: ReadonlyArray<Address>; readonly invalid: ReadonlyArray<string> } => {
  const addresses: Array<Address> = [];
  const invalid: Array<string> = [];
  for (const part of splitList(input)) {
    const match = /^(.*)<([^>]+)>$/.exec(part);
    const name = (match?.[1] ?? "").trim().replace(/^"|"$/g, "");
    const address = (match?.[2] ?? part).trim();
    if (isValidEmail(address)) addresses.push({ name, address });
    else invalid.push(part);
  }
  return { addresses, invalid };
};

export const formatAddress = (address: Address) =>
  address.name === ""
    ? address.address
    : `${address.name.includes(",") ? `"${address.name}"` : address.name} <${address.address}>`;

export const formatAddressInput = (addresses: ReadonlyArray<Address>) =>
  addresses.map(formatAddress).join(", ");
