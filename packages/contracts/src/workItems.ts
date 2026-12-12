import type { MessageDetail } from "./mail.ts";

export type WorkItemKind =
  | "github-issue"
  | "github-pull"
  | "gitlab-issue"
  | "gitlab-merge-request"
  | "jira"
  | "linear";

export interface WorkItemLink {
  readonly kind: WorkItemKind;
  readonly label: string;
  readonly url: string;
}

export const WORK_ITEM_LIMIT = 8;

const URL_PATTERN = /https?:\/\/[^\s"'<>()[\]]+/gi;
const JIRA_KEY = /\b([A-Z][A-Z0-9]{1,9})-(\d{1,7})\b/g;
const NOT_JIRA = new Set(["UTF", "ISO", "SHA", "RFC", "CVE", "AES", "RSA", "HTTP", "TLS"]);

const fromUrl = (raw: string): WorkItemLink | null => {
  let url: URL;
  try {
    url = new URL(raw.replace(/[.,;:!?]+$/, "").replace(/&amp;/g, "&"));
  } catch {
    return null;
  }
  const origin = `${url.protocol}//${url.host}`;
  const path = url.pathname;
  if (url.hostname === "github.com") {
    const match = /^\/([\w.-]+)\/([\w.-]+)\/(issues|pull)\/(\d+)/.exec(path);
    if (match === null) return null;
    const [, owner, repo, type, number] = match;
    return {
      kind: type === "pull" ? "github-pull" : "github-issue",
      label: `${owner}/${repo}#${number}`,
      url: `https://github.com/${owner}/${repo}/${type}/${number}`,
    };
  }
  if (url.hostname === "linear.app") {
    const match = /^\/([\w-]+)\/issue\/([A-Z][A-Z0-9]*-\d+)/.exec(path);
    if (match === null) return null;
    const [, team, key] = match;
    return { kind: "linear", label: key ?? "", url: `https://linear.app/${team}/issue/${key}` };
  }
  const gitlab = /^\/(.+?)\/-\/(issues|merge_requests)\/(\d+)/.exec(path);
  if (gitlab !== null) {
    const [, project, type, number] = gitlab;
    return type === "issues"
      ? {
          kind: "gitlab-issue",
          label: `${project}#${number}`,
          url: `${origin}/${project}/-/issues/${number}`,
        }
      : {
          kind: "gitlab-merge-request",
          label: `${project}!${number}`,
          url: `${origin}/${project}/-/merge_requests/${number}`,
        };
  }
  const jira = /^((?:\/[\w.-]+)*)\/browse\/([A-Z][A-Z0-9]+-\d+)\/?$/.exec(path);
  if (jira !== null) {
    const [, prefix, key] = jira;
    return { kind: "jira", label: key ?? "", url: `${origin}${prefix}/browse/${key}` };
  }
  return null;
};

const visibleText = (html: string) => html.replace(/<[^>]+>/g, " ");

export const workItemLinks = (
  detail: Pick<MessageDetail, "text" | "html"> & {
    readonly summary: Pick<MessageDetail["summary"], "subject">;
  },
): ReadonlyArray<WorkItemLink> => {
  const html = detail.html ?? "";
  const scanned = [detail.summary.subject, detail.text ?? "", html].join("\n");
  const found = new Map<string, WorkItemLink>();
  for (const match of scanned.matchAll(URL_PATTERN)) {
    const link = fromUrl(match[0]);
    if (link !== null && !found.has(link.url)) found.set(link.url, link);
  }
  const jiraBase = [...found.values()]
    .find((link) => link.kind === "jira")
    ?.url.replace(/\/browse\/[^/]+$/, "/browse/");
  if (jiraBase !== undefined) {
    const prose = [detail.summary.subject, detail.text ?? "", visibleText(html)]
      .join("\n")
      .replace(URL_PATTERN, " ");
    const known = new Set([...found.values()].map((link) => link.label));
    for (const match of prose.matchAll(JIRA_KEY)) {
      const key = match[0];
      if (NOT_JIRA.has(match[1] ?? "") || known.has(key)) continue;
      known.add(key);
      const url = `${jiraBase}${key}`;
      found.set(url, { kind: "jira", label: key, url });
    }
  }
  return [...found.values()].slice(0, WORK_ITEM_LIMIT);
};
