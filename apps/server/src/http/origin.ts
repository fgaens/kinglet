export const isAllowedOrigin = (origin: string | undefined, host: string | undefined): boolean => {
  if (origin === undefined || origin === "") return true;
  if (host === undefined) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
};
