# Calamari

An open-source, command-line job-search assistant. Calamari keeps one verified career profile, finds and ranks job postings, drafts tailored resumes and cover letters from facts you have approved, and prefills applications in a browser window it launches, leaving the final submit to you.

> **Status:** early development (Phase 0, foundations). Nothing is usable yet.

## Principles

- **Accuracy:** every generated claim traces back to evidence you approved.
- **Human control:** Calamari prepares; you approve external messages and submissions.
- **Privacy:** your data stays on your machine, in a git-ignored data folder.
- **Modularity:** job providers, AI models, document renderers and autofill adapters are replaceable.
- **Transparency:** scores and decisions show their supporting evidence.

## Repository layout

| Package | Purpose |
| --- | --- |
| `packages/core` | Career profile, evidence ledger, verification |
| `packages/models` | AI model provider interface and adapters |
| `packages/providers` | Job-board fetchers |
| `packages/adapters` | Browser autofill adapters |
| `packages/cli` | The `calamari` command |

## Development

Requires Node.js 22 or newer and pnpm.

```bash
pnpm install
pnpm build
pnpm test
```

## License

[MIT](LICENSE)
