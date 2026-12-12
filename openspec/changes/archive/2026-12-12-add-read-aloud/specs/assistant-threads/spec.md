## ADDED Requirements

### Requirement: Read a reply aloud
Each finished assistant reply SHALL have a speaker button that reads it aloud without Markdown
syntax; pressing it again stops.

#### Scenario: Markdown
- **WHEN** the user plays a reply "**Linus** asks about `lunch`, see [the doc](https://example.com)"
- **THEN** the browser says "Linus asks about lunch, see the doc"
