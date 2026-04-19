# AGENTS.md - recall

## Overview

`recall` is a Node.js CLI for semantic search over dated markdown journal entries.
It is JSON in and JSON out. It indexes markdown chunks into a local SQLite file and
returns ranked file/line pointers for follow-up reads.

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
- Run one file with `npx vitest run test/search.test.ts`.
- CLI tests compile with `npx tsc` and execute `node dist/cli.js`.
- Prefer mocked embedding clients in tests; the real oMLX integration is optional.

## Code Style

- TypeScript strict mode, ESM, Node16 module resolution.
- Use 4-space indentation and semicolons.
- Use named exports only.
- Keep JSON envelopes stable. Agent callers depend on them.

## Architecture

```text
cli.ts                  # JSON request parsing, .env loading, intent dispatch
lib/config.ts           # config.jsonc defaults, loading, persistence
lib/db.ts               # SQLite schema, metadata, chunk storage
lib/chunker.ts          # markdown -> heading-aware chunks
lib/embeddings.ts       # OpenAI-compatible embeddings client for oMLX/OpenRouter
lib/provider-lock.ts    # provider/model/dimension lock checks
lib/index.ts            # file walking, hashing, chunking, upsert flow
lib/reindex.ts          # incremental/full rebuild and change detection
lib/search.ts           # query embeddings + in-memory cosine ranking
lib/status.ts           # status payload builder
lib/json-envelope.ts    # success/error envelope helpers
lib/errors.ts           # structured runtime errors
test/*.test.ts          # vitest coverage for chunking, indexing, lock, CLI
skill/SKILL.md          # OCO/OpenCode skill source of truth
```

## Key Details

- Config lives in package-local `config.jsonc`; secrets live in package-local `.env`.
- The index lives at `<journal_root>/.recall.db`.
- Chunking is H2-first, then paragraph splitting by approximate token budget.
- The provider lock is authoritative. If provider/model/dimensions change, run `{"intent":"reindex","full":true}`.
- Adding a new provider should stay contained to `lib/embeddings.ts`, `lib/config.ts`, and related tests.

## Skill

Install the local skill from `skill/SKILL.md` through the agent-tools symlink anchor.
