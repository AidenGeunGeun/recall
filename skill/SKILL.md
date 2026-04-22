---
name: recall
description: Semantic memory search over dated markdown journal entries. Use when finding past context — what was decided, why something was done, what was tried before, or whether notes exist on a topic — without knowing the exact words to grep. Use for both personal memory (what did I decide about X) and code-project context (did we hit this error before, how did we configure Y, what approach did we take on Z, is there prior context on this bug). `recall` returns ranked pointers to journal files with line ranges; the agent then reads those lines for full content. Use `rg` or `grep` when exact words are known — they are complementary. Also use when the user mentions "recall", "memory", "journal search", "past notes", "prior session", or "what did we say about".
---

# recall

Semantic search over a project's markdown journal. Finds pointers to past notes when exact keywords are unknown.

## Mental model

**cwd is the scope. Always.** `recall` indexes and searches `./memory/journal/` relative to the current working directory. No walking up, no walking down. To search a different project's memory, `cd` there first.

- Indexed content: `./memory/journal/*.md` (dated entries, usually `YYYY-MM-DD.md`)
- Not indexed: `./memory/core/*.md` (optional, hand-curated, read directly by agents — keep concise)
- Tool state: `./.recall/` (index.db, optional scope config, gitignore)

## When to use it

Use `recall` for:
- Finding past decisions, tradeoffs, or rationale
- Checking whether something was tried before and what happened
- Pulling context from prior sessions that current context doesn't have
- Cross-session continuity on long-running projects

Don't use `recall` when:
- The answer is clearly in the current turn's context
- You already know the exact words → use `rg` / `grep` instead
- The journal is known to be empty or the project was just initialized
- You need to write to memory — recall is read-only, use normal file-edit tools

## Workflow

Search returns pointers, not full content. The full flow is two tools:

1. `recall '{"intent":"search","query":"<natural language>"}'` → get ranked hits with `path` and `lines`
2. `read` each relevant hit at its line range for the actual content

Do not skip step 2. The `snippet` field is a preview, not the answer — real context lives in the surrounding lines.

### Example

```bash
recall '{"intent":"search","query":"why did we switch embedding providers"}'
```

Returns something like:

```json
{
  "ok": true,
  "hits": [
    {
      "path": "/abs/path/memory/journal/2026-04-17.md",
      "lines": [13, 22],
      "heading": "Qwen3-Embedding-4B setup",
      "snippet": "Picked model off current MTEB leaderboard...",
      "score": 0.65
    }
  ],
  "provider": "omlx",
  "model": "Qwen3-Embedding-4B-4bit-DWQ"
}
```

Then read `2026-04-17.md:13-22` to see the full reasoning.

## Writing journals well

Retrieval quality depends on how entries are written. The chunker splits by `##` (H2) headings, then by paragraph within each section. Rules:

- Use `##` headings for logical sections inside a day's entry (e.g., `## Bug fix`, `## Decision`, `## Meal log`). A wall of text with no headings chunks as one giant blob and retrieves worse.
- One file per day: `./memory/journal/YYYY-MM-DD.md`. Multiple same-day files are allowed when topics diverge meaningfully.
- Write the *why*, not just the *what*. "Decided to move the index to `./.recall/` because colocation with config simplifies the mental model" retrieves and informs better than "Moved index."
- Prefer concrete details over vague summaries. Past-you writing for future-you.

## Intents

```bash
recall '{"intent":"init"}'                              # scaffold ./memory/journal/ and ./.recall/
recall '{"intent":"search","query":"..."}'              # ranked semantic hits
recall '{"intent":"status"}'                            # index state + config paths
recall '{"intent":"reindex"}'                           # incremental refresh
recall '{"intent":"reindex","full":true}'               # rebuild from scratch
```

- `init` — creates `./memory/journal/`, `./.recall/config.jsonc`, and `./.recall/.gitignore`. Idempotent. Run once per new project.
- `search` — silently reindexes if journal changed since last run. Returns top-K hits.
- `status` — reports scope paths, file/chunk counts, provider lock, and which config files exist.
- `reindex` — incremental by default (hash-based). `full: true` drops and rebuilds — needed only when provider/model/dimensions change.

If `./memory/journal/` doesn't exist, non-`init` calls return `NO_MEMORY` with a message pointing at `init`.

## Request fields

- `query` — required for `search`. Natural language.
- `limit` — default 5, max 20.
- `min_score` — default 0. Drop hits below this cosine similarity.
- `full` — `reindex` only. Forces full rebuild.

No path-override field exists. Run from the repository whose memory you want.

## Config

Three layers, later wins:

1. Global: `~/.config/recall/config.jsonc` (+ `~/.config/recall/.env` for secrets)
2. Scope-local: `./.recall/config.jsonc` (optional, no secrets)
3. CLI request fields for that single call

Secrets only in the user-global `.env`. Never committed anywhere.

Typical config fields: `provider`, `model`, `dimensions`, `omlx.base_url`, `openrouter.base_url`, `chunking`, `query_instruction`.

When the user changes provider, model, or dimensions in config, the next call raises `PROVIDER_MISMATCH`. Resolve with `{"intent":"reindex","full":true}`.

## Error envelope

Failures return:

```json
{"ok": false, "error": {"code": "NO_MEMORY", "message": "...", "details": {...}}}
```

Codes: `NO_MEMORY`, `NO_PROVIDER`, `PROVIDER_UNREACHABLE`, `PROVIDER_MISMATCH`, `INVALID_INPUT`, `DB_ERROR`.
