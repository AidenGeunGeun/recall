# recall

Semantic memory search for dated markdown journals.

`recall` helps agents and humans find relevant past notes when exact keywords are unknown.
It does not edit journals. It returns ranked file paths, line ranges, headings, snippets,
and similarity scores so the caller can read the source entry directly.

## What It Does

- indexes `*.md` files under a journal root into `<journal_root>/.recall.db`
- splits markdown by `##` headings and paragraph budget
- stores normalized embeddings plus chunk metadata in SQLite
- silently builds or incrementally refreshes the index before search when needed
- locks each index to one provider/model/dimension set

## Commands

```bash
recall '{"intent":"search","query":"pathtent onboarding"}'
recall '{"intent":"status"}'
recall '{"intent":"reindex"}'
recall '{"intent":"reindex","full":true}'
```

## Search Output

```json
{
    "ok": true,
    "hits": [
        {
            "path": "/abs/path/to/journal/2026-03-12.md",
            "lines": [14, 38],
            "heading": "Pathtent onboarding decision",
            "snippet": "Decided to scrap the existing signup flow because...",
            "score": 0.87
        }
    ],
    "provider": "omlx",
    "model": "bge-m3"
}
```

## Configuration

`recall` reads package-local config, not shell environment variables.

- `config.jsonc` stores provider choice, model, dimensions, journal root, and chunking defaults.
- `.env` stores secrets like `OPENROUTER_API_KEY`.
- `config.jsonc.example` and `.env.example` show the expected shape.

If `config.jsonc` is missing, `recall` uses defaults:

- provider: `omlx`
- model: `bge-m3`
- dimensions: `1024`
- oMLX base URL: `http://localhost:8000`
- OpenRouter base URL: `https://openrouter.ai/api/v1`

If `journal_root` is still unset, requests return a `NO_JOURNAL` error envelope.

## Local Install

This repo uses the shared anchor symlink pattern:

```text
~/.local/share/agent-tools -> <repo>/packages/
~/.local/bin/recall -> ~/.local/share/agent-tools/recall/dist/cli.js
~/.config/oco/skill/recall/SKILL.md -> ~/.local/share/agent-tools/recall/skill/SKILL.md
```

## Development

```bash
npm install
npm run build --workspace=packages/recall
npm test --workspace=packages/recall
```

## License

MIT. See `LICENSE`.
