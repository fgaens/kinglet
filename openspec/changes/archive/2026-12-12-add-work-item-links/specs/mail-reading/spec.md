## ADDED Requirements

### Requirement: Linked work items
The reader SHALL show a "Linked work" row when a message references work items: GitHub issues
and pull requests, GitLab issues and merge requests, Jira issues and Linear issues, found in the
subject, the text or HTML links. Each item SHALL appear once, at most eight SHALL show, and each
SHALL open its canonical URL in a new tab. A bare Jira key SHALL link only when the message also
holds a Jira browse link, to that link's site.

#### Scenario: GitHub notification
- **WHEN** a message links `https://github.com/acme/api/pull/42/files` and
  `https://github.com/acme/api/pull/42#issuecomment-1`
- **THEN** one chip "acme/api#42" opens `https://github.com/acme/api/pull/42`

#### Scenario: Jira key in the subject
- **WHEN** the subject is "FOR-212 is ready for review" and the body links
  `https://example.atlassian.net/browse/FOR-210`
- **THEN** chips "FOR-212" and "FOR-210" link to `https://example.atlassian.net/browse/…`

#### Scenario: Lookalike keys
- **WHEN** a message without Jira links mentions "UTF-8"
- **THEN** no chip is shown
