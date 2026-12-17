const SIGN_IN_LINK = /http:\/\/[^\s"/]+\/sign-in\?key=[A-Za-z0-9_-]+/;

export const signInLink = (line: string) => SIGN_IN_LINK.exec(line)?.[0] ?? null;

export const lineSplitter = (onLine: (line: string) => void) => {
  let buffer = "";
  return (chunk: Buffer | string) => {
    buffer += chunk.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) onLine(line);
  };
};
