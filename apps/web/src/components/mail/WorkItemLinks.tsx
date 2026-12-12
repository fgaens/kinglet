import { workItemLinks, type MessageDetail, type WorkItemKind } from "@kinglet/contracts";
import { CircleDot, GitMerge, GitPullRequest, Ticket } from "lucide-react";
import { useMemo } from "react";

const ICONS: Record<WorkItemKind, typeof Ticket> = {
  "github-issue": CircleDot,
  "github-pull": GitPullRequest,
  "gitlab-issue": CircleDot,
  "gitlab-merge-request": GitMerge,
  jira: Ticket,
  linear: Ticket,
};

const TITLES: Record<WorkItemKind, string> = {
  "github-issue": "GitHub issue",
  "github-pull": "GitHub pull request",
  "gitlab-issue": "GitLab issue",
  "gitlab-merge-request": "GitLab merge request",
  jira: "Jira issue",
  linear: "Linear issue",
};

export function WorkItemLinks(props: { readonly detail: MessageDetail }) {
  const links = useMemo(() => workItemLinks(props.detail), [props.detail]);
  if (links.length === 0) return null;
  return (
    <nav aria-label="Linked work" className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-muted">Linked work</span>
      {links.map((link) => {
        const Icon = ICONS[link.kind];
        return (
          <a
            key={link.url}
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            title={`${TITLES[link.kind]} · ${link.url}`}
            className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 font-mono text-xs text-muted transition-colors hover:border-accent hover:text-foreground"
          >
            <Icon className="size-3.5" />
            {link.label}
          </a>
        );
      })}
    </nav>
  );
}
