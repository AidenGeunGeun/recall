# AGENTS.md - recall

## Overview

`recall` is a Node.js CLI for semantic search over project-local memory journals.
It is JSON in and JSON out. Scope is always the current working directory.

## Setup

```bash
npm install
npm run build
```

## Commands

```bash
npm run build
npm run typecheck
npm test
npm run test:watch
```

## Testing

- Run all tests with `npm test` or `npx vitest run`.
- Run one file with `npx vitest run test/cli.test.ts`.
- CLI tests execute `node dist/cli.js` from cwd-scoped fixtures.
- CLI tests must isolate global config with temp `HOME` and never touch the real `~/.config/recall/`.
- Prefer mocked embedding clients or mocked HTTP servers in tests.

## Code Style

- TypeScript strict mode, ESM, Node16 module resolution.
- Use 4-space indentation and semicolons.
- Use named exports only.
- Keep JSON envelopes stable. Agent callers depend on them.

## Architecture

```text
cli.ts                  # cwd scope resolution, init, request parsing, intent dispatch
lib/config.ts           # default config, global/scope layering, global .env loading
lib/db.ts               # SQLite schema and .recall/index.db storage
lib/chunker.ts          # markdown -> heading-aware chunks
lib/embeddings.ts       # OpenAI-compatible embeddings client for oMLX/OpenRouter
lib/provider-lock.ts    # provider/model/dimension lock checks
lib/index.ts            # journal file walking, hashing, chunking, upsert flow
lib/reindex.ts          # incremental/full rebuild and change detection
lib/search.ts           # query embeddings + in-memory cosine ranking
lib/status.ts           # status payload builder
lib/json-envelope.ts    # success/error envelope helpers
lib/errors.ts           # structured runtime errors
test/*.test.ts          # vitest coverage for chunking, indexing, config, CLI
skill/SKILL.md          # OCO/OpenCode skill source of truth
```

## Key Details

- Scope is always `process.cwd()`.
- Indexed content lives only under `./memory/journal/`.
- `./memory/core/` is optional and never indexed.
- The index lives at `./.recall/index.db`.
- Global config lives at `~/.config/recall/config.jsonc`; secrets live at `~/.config/recall/.env`.
- Scope config lives at `./.recall/config.jsonc` and overrides matching global values.
- The provider lock is authoritative. If provider/model/dimensions change, run `{"intent":"reindex","full":true}`.

## Skill

Install the local skill from `skill/SKILL.md` through the agent-tools symlink anchor.
