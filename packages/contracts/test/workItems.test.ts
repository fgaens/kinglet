import { describe, expect, it } from "vitest";
import { workItemLinks } from "../src/workItems.ts";

const message = (subject: string, text: string | null, html: string | null = null) => ({
  summary: { subject },
  text,
  html,
});

describe("workItemLinks", () => {
  it("collapses links to the same pull request", () => {
    expect(
      workItemLinks(
        message(
          "[acme/api] Add retries (PR #42)",
          "View it on GitHub: https://github.com/acme/api/pull/42#issuecomment-1\nFiles: https://github.com/acme/api/pull/42/files.",
        ),
      ),
    ).toEqual([
      { kind: "github-pull", label: "acme/api#42", url: "https://github.com/acme/api/pull/42" },
    ]);
  });

  it("reads HTML links, GitLab, Linear and issues", () => {
    const html = [
      '<a href="https://gitlab.example.com/team/app/-/merge_requests/7?tab=diffs">MR</a>',
      '<a href="https://gitlab.example.com/team/app/-/issues/3">issue</a>',
      '<a href="https://linear.app/acme/issue/ENG-12/fix-login">ENG-12</a>',
      '<a href="https://github.com/acme/web/issues/9">#9</a>',
      '<a href="https://github.com/acme/web">repo</a>',
    ].join("");
    expect(workItemLinks(message("Weekly digest", null, html))).toEqual([
      {
        kind: "gitlab-merge-request",
        label: "team/app!7",
        url: "https://gitlab.example.com/team/app/-/merge_requests/7",
      },
      {
        kind: "gitlab-issue",
        label: "team/app#3",
        url: "https://gitlab.example.com/team/app/-/issues/3",
      },
      { kind: "linear", label: "ENG-12", url: "https://linear.app/acme/issue/ENG-12" },
      { kind: "github-issue", label: "acme/web#9", url: "https://github.com/acme/web/issues/9" },
    ]);
  });

  it("links bare Jira keys to the site of a Jira link in the same message", () => {
    expect(
      workItemLinks(
        message(
          "FOR-212 is ready for review",
          "Follows https://example.atlassian.net/browse/FOR-210 (UTF-8 safe).",
        ),
      ),
    ).toEqual([
      { kind: "jira", label: "FOR-210", url: "https://example.atlassian.net/browse/FOR-210" },
      { kind: "jira", label: "FOR-212", url: "https://example.atlassian.net/browse/FOR-212" },
    ]);
  });

  it("ignores bare keys without a Jira link and caps the list", () => {
    expect(workItemLinks(message("FOR-212 and UTF-8", "ISO-8601 dates"))).toEqual([]);
    const many = Array.from(
      { length: 12 },
      (_, n) => `https://github.com/acme/api/issues/${n + 1}`,
    ).join(" ");
    expect(workItemLinks(message("Digest", many))).toHaveLength(8);
  });

  it("keeps a self-hosted Jira context path", () => {
    expect(workItemLinks(message("Update", "https://jira.example.com/jira/browse/OPS-5"))).toEqual([
      { kind: "jira", label: "OPS-5", url: "https://jira.example.com/jira/browse/OPS-5" },
    ]);
  });
});
