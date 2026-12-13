const externalProtocols = new Set(["http:", "https:", "mailto:"]);

const parse = (url: string) => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

export const isAppUrl = (url: string, appOrigin: string) => parse(url)?.origin === appOrigin;

export const canOpenExternally = (url: string) => {
  const parsed = parse(url);
  return parsed !== null && externalProtocols.has(parsed.protocol);
};

export type NavigationDecision = "allow" | "external" | "block";

export const decideNavigation = (url: string, appOrigin: string): NavigationDecision => {
  if (isAppUrl(url, appOrigin)) return "allow";
  return canOpenExternally(url) ? "external" : "block";
};
