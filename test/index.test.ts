import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { afterEach, describe, expect, test } from "vitest";
import { closeRecallDatabase, countIndexedChunks, countIndexedFiles, openRecallDatabase, readStoredChunks } from "../lib/db.js";
import { indexJournal } from "../lib/index.js";
import { createScopeRoot, getJournalRoot } from "./helpers.js";

const tempDirs: string[] = [];

function writeJournalFile(root: string, relativePath: string, content: string): void {
    const absolutePath = join(root, relativePath);
    mkdirSync(join(absolutePath, ".."), { recursive: true });
    writeFileSync(absolutePath, content, "utf-8");
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const directory = tempDirs.pop();
        if (directory) {
            rmSync(directory, { force: true, recursive: true });
        }
    }
});

describe("indexJournal", () => {
    test("indexes markdown files and stores chunk embeddings", async () => {
        const scopeRoot = createScopeRoot("recall-index-", tempDirs);
        const journalRoot = getJournalRoot(scopeRoot);
        writeJournalFile(
            journalRoot,
            "2026-04-17.md",
            [
                "## Planning",
                "Alpha planning note.",
                "",
                "## Decision",
                "Beta decision note.",
            ].join("\n"),
        );
        writeJournalFile(journalRoot, "nested/2026-04-18.md", "Standalone nested note.");

        const db = openRecallDatabase(scopeRoot);
        const result = await indexJournal({
            db,
            journalRoot,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            embeddingClient: {
                dims: () => 2,
                embed: async (texts) => ({
                    embeddings: texts.map((text) => [text.length, 1]),
                    usage: { total_tokens: texts.length },
                }),
            },
            now: () => new Date("2026-04-17T12:00:00.000Z"),
        });

        expect(result).toMatchObject({
            mode: "incremental",
            files_scanned: 2,
            files_changed: 2,
            chunks_upserted: 3,
        });
        expect(countIndexedFiles(db)).toBe(2);
        expect(countIndexedChunks(db)).toBe(3);
        expect(readStoredChunks(db).map((chunk) => chunk.path)).toEqual([
            "2026-04-17.md",
            "2026-04-17.md",
            "nested/2026-04-18.md",
        ]);

        closeRecallDatabase(db);
    });

    test("skips unchanged files and removes deleted files on incremental runs", async () => {
        const scopeRoot = createScopeRoot("recall-index-", tempDirs);
        const journalRoot = getJournalRoot(scopeRoot);
        writeJournalFile(journalRoot, "2026-04-17.md", "First note.");
        writeJournalFile(journalRoot, "2026-04-18.md", "Second note.");

        const db = openRecallDatabase(scopeRoot);
        const embeddingClient = {
            dims: () => 2,
            embed: async (texts: string[]) => ({
                embeddings: texts.map(() => [1, 0]),
                usage: { total_tokens: texts.length },
            }),
        };

        await indexJournal({
            db,
            journalRoot,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            embeddingClient,
        });

        rmSync(join(journalRoot, "2026-04-18.md"));
        writeJournalFile(journalRoot, "2026-04-17.md", "First note changed.");

        const result = await indexJournal({
            db,
            journalRoot,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            embeddingClient,
        });

        expect(result).toMatchObject({
            files_scanned: 1,
            files_changed: 1,
            chunks_upserted: 1,
        });
        expect(countIndexedFiles(db)).toBe(1);
        expect(readStoredChunks(db).map((chunk) => chunk.path)).toEqual(["2026-04-17.md"]);

        closeRecallDatabase(db);
    });
});
