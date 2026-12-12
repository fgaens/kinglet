## Decisions

### Detection is a pure function over the message

`workItemLinks(detail)` scans the subject, the plain text and the raw HTML (so `href` targets
count) and returns `{ kind, label, url }` in order of first appearance.

| Kind | URL shape | Label |
|---|---|---|
| GitHub issue | `github.com/{owner}/{repo}/issues/{n}` | `owner/repo#n` |
| GitHub pull request | `github.com/{owner}/{repo}/pull/{n}` | `owner/repo#n` |
| GitLab issue | `{host}/{path}/-/issues/{n}` | `path#n` |
| GitLab merge request | `{host}/{path}/-/merge_requests/{n}` | `path!n` |
| Jira | `{host}/browse/{KEY-n}` | `KEY-n` |
| Linear | `linear.app/{team}/issue/{KEY-n}` | `KEY-n` |

The canonical URL drops query strings, fragments and sub-pages (`/files`, `#issuecomment-1`), so
a notification that links the same pull request three times shows one chip.

### Bare Jira keys

A bare key (`[A-Z][A-Z0-9]+-\d+`) is only linked when the message also contains a Jira browse
link; the key then links to that same site. Without such a link nothing proves the key belongs
to Jira (it might be `UTF-8` or `ISO-8601`), so it is ignored. Well-known standard prefixes
(`UTF`, `ISO`, `SHA`, `RFC`, `CVE`, ...) are never treated as Jira keys.

### No server or settings

Detection runs in the browser on the message the reader already loaded, so no storage, RPC or
tracker credentials are needed. Chips open with `rel="noopener noreferrer"`.
