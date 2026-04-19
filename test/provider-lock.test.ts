import { writeFileSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, test } from "vitest";
import { closeRecallDatabase, getProviderLock, openRecallDatabase } from "../lib/db.js";
import { RecallError } from "../lib/errors.js";
import { assertProviderLockMatches } from "../lib/provider-lock.js";
import { reindexJournal } from "../lib/reindex.js";

const tempDirs: string[] = [];

function createJournalRoot(): string {
    const directory = mkdtempSync(join(tmpdir(), "recall-lock-"));
    tempDirs.push(directory);
    return directory;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const directory = tempDirs.pop();
        if (directory) {
            rmSync(directory, { recursive: true, force: true });
        }
    }
});

describe("provider lock", () => {
    test("sets the lock on first successful reindex", async () => {
        const journalRoot = createJournalRoot();
        writeFileSync(join(journalRoot, "2026-04-17.md"), "## Note\nAlpha.", "utf-8");
        const db = openRecallDatabase(journalRoot);

        await reindexJournal({
            db,
            journalRoot,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            providerConfig: { provider: "omlx", model: "bge-m3", dimensions: 1024 },
            embeddingClient: {
                dims: () => 2,
                embed: async (texts) => ({
                    embeddings: texts.map(() => [1, 0]),
                    usage: { total_tokens: texts.length },
                }),
            },
        });

        expect(getProviderLock(db)).toEqual({
            provider: "omlx",
            model: "bge-m3",
            dimensions: 2,
        });

        closeRecallDatabase(db);
    });

    test("detects provider mismatches", () => {
        const journalRoot = createJournalRoot();
        const db = openRecallDatabase(journalRoot);
        db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run(
            "provider_lock",
            JSON.stringify({ provider: "omlx", model: "bge-m3", dimensions: 1024 }),
        );

        expect(() =>
            assertProviderLockMatches(db, {
                provider: "omlx",
                model: "text-embedding-3-large",
                dimensions: 3072,
                omlx: { base_url: "http://localhost:8000" },
                openrouter: { base_url: "https://openrouter.ai/api/v1" },
                chunking: { target_tokens: 500, max_tokens: 1000, min_tokens: 100 },
            }),
        ).toThrowError(RecallError);

        closeRecallDatabase(db);
    });

    test("full reindex overrides the old lock", async () => {
        const journalRoot = createJournalRoot();
        writeFileSync(join(journalRoot, "2026-04-17.md"), "## Note\nAlpha.", "utf-8");
        const db = openRecallDatabase(journalRoot);

        await reindexJournal({
            db,
            journalRoot,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            providerConfig: { provider: "omlx", model: "bge-m3", dimensions: 1024 },
            embeddingClient: {
                dims: () => 2,
                embed: async (texts) => ({
                    embeddings: texts.map(() => [1, 0]),
                    usage: { total_tokens: texts.length },
                }),
            },
        });

        await reindexJournal({
            db,
            journalRoot,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            providerConfig: { provider: "omlx", model: "new-model", dimensions: 4096 },
            embeddingClient: {
                dims: () => 3,
                embed: async (texts) => ({
                    embeddings: texts.map(() => [1, 0, 0]),
                    usage: { total_tokens: texts.length },
                }),
            },
            full: true,
        });

        expect(getProviderLock(db)).toEqual({
            provider: "omlx",
            model: "new-model",
            dimensions: 3,
        });

        closeRecallDatabase(db);
    });
});
