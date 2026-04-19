---
name: recall
description: Semantic search over dated markdown journal entries. Use when you need to find a past note but do not know the exact keywords. `recall` returns ranked snippets with file paths and line ranges. Use `rg` or `grep` when you already know the words. Use when the user asks what they decided about something, whether notes exist about a topic, or when they last talked about something.
---

# recall

Semantic search over journal markdown files. JSON in and JSON out.

## Basic use

```bash
recall '{"intent":"search","query":"pathtent onboarding"}'
```

Returns ranked hits with `path`, `lines`, `heading`, `snippet`, and `score`.
Use the `read` tool with the returned path and line range to inspect the full note.

Options:

- `limit` defaults to `5` and caps at `20`.
- `min_score` defaults to `0`.
- `journal_root` can override the configured journal root for a single request.

## Maintenance

Use these only when checking health or changing providers.

- `{"intent":"status"}` inspects the current index.
- `{"intent":"reindex"}` runs incremental reindexing.
- `{"intent":"reindex","full":true}` rebuilds from scratch after provider or model changes.

## Configuration

Config lives inside the tool package:

- `packages/recall/config.jsonc`
- `packages/recall/.env`

Agents should not edit these files automatically. If the user wants to switch
providers or models, they should edit `config.jsonc` and then run `{"intent":"reindex","full":true}`.
