import { rmSync, writeFileSync } from "fs";
import { join } from "path";
import { afterEach, describe, expect, test } from "vitest";
import { closeRecallDatabase, openRecallDatabase, readStoredChunks } from "../lib/db.js";
import { getReindexPlan, reindexJournal } from "../lib/reindex.js";
import { createScopeRoot, getJournalRoot } from "./helpers.js";

const tempDirs: string[] = [];

afterEach(() => {
    while (tempDirs.length > 0) {
        const directory = tempDirs.pop();
        if (directory) {
            rmSync(directory, { recursive: true, force: true });
        }
    }
});

describe("reindexJournal", () => {
    test("detects unchanged and changed journals", async () => {
        const scopeRoot = createScopeRoot("recall-reindex-", tempDirs);
        const journalRoot = getJournalRoot(scopeRoot);
        writeFileSync(join(journalRoot, "2026-04-17.md"), "## Note\nAlpha.", "utf-8");

        const db = openRecallDatabase(scopeRoot);
        expect(getReindexPlan({ db, journalRoot })).toMatchObject({
            shouldReindex: true,
            reason: "missing_index",
        });

        await reindexJournal({
            db,
            journalRoot,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            embeddingClient: {
                dims: () => 2,
                embed: async (texts) => ({
                    embeddings: texts.map(() => [1, 0]),
                    usage: { total_tokens: texts.length },
                }),
            },
        });

        expect(getReindexPlan({ db, journalRoot })).toEqual({
            shouldReindex: false,
            reason: "unchanged",
            changed_paths: [],
            deleted_paths: [],
        });

        writeFileSync(join(journalRoot, "2026-04-17.md"), "## Note\nAlpha changed.", "utf-8");

        expect(getReindexPlan({ db, journalRoot })).toMatchObject({
            shouldReindex: true,
            reason: "content_changed",
            changed_paths: ["2026-04-17.md"],
        });

        closeRecallDatabase(db);
    });

    test("supports full rebuilds", async () => {
        const scopeRoot = createScopeRoot("recall-reindex-", tempDirs);
        const journalRoot = getJournalRoot(scopeRoot);
        writeFileSync(join(journalRoot, "2026-04-17.md"), "## Note\nAlpha.", "utf-8");

        const db = openRecallDatabase(scopeRoot);
        const embeddingClient = {
            dims: () => 2,
            embed: async (texts: string[]) => ({
                embeddings: texts.map((text) => [text.length, 1]),
                usage: { total_tokens: texts.length },
            }),
        };

        await reindexJournal({
            db,
            journalRoot,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            embeddingClient,
        });

        writeFileSync(join(journalRoot, "2026-04-18.md"), "## Second\nBeta.", "utf-8");

        const result = await reindexJournal({
            db,
            journalRoot,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            embeddingClient,
            full: true,
        });

        expect(result).toMatchObject({
            mode: "full",
            files_scanned: 2,
            files_changed: 2,
        });
        expect(readStoredChunks(db).map((chunk) => chunk.path)).toEqual(["2026-04-17.md", "2026-04-18.md"]);

        closeRecallDatabase(db);
    });
});
