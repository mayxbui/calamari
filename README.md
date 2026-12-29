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

## Your data

Everything is stored as plain text in `~/calamari/` (or the folder in `CALAMARI_DATA_DIR`), so you can read, edit and back it up by hand. It holds personal data, so keep it out of cloud-synced folders and repositories. Run `calamari setup` to enter your details, then `calamari apply <url>` to fill an application in Chrome or Edge. It saves the questions it could not answer, if you let it, and records each application in `pipeline/applications.yml`. You check the form and click Submit yourself. It picks from Greenhouse-style dropdowns; Yes/No buttons are left to you for now.

| File | Contents | Format |
| --- | --- | --- |
| `config/profile.yml` | Your details and saved application answers | YAML |
| `preferences.yml` | Search preferences | YAML |
| `sources.yml`, `facts.yml` | Evidence sources and career facts | YAML |
| `jobs/`, `scores/`, `documents/` | One record per job, score or document | JSON |
| `pipeline/applications.yml`, `follow-ups.yml` | Your pipeline and reminders | YAML |
| `events.jsonl`, `ai-calls.jsonl` | Append-only history and model usage | JSON lines |

**Approved facts are sealed.** Approving a fact stores a hash of its content. If you later edit an approved fact by hand, the hash no longer matches, the fact stops being usable, and it must be approved again. Generated documents may only cite facts that are approved and unchanged.

Writes are atomic and guarded by a lock file, so a scheduled run and an interactive session cannot corrupt each other's data.

## Development

Requires Node.js 22 or newer and pnpm.

```bash
pnpm install
pnpm build
pnpm test
```

## License

[MIT](LICENSE)
