import { rmSync, writeFileSync } from "fs";
import { join } from "path";
import { afterEach, describe, expect, test } from "vitest";
import { closeRecallDatabase, getLastReindex, openRecallDatabase } from "../lib/db.js";
import { searchJournal } from "../lib/search.js";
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

describe("searchJournal", () => {
    test("silently indexes on first search and ranks chunks by cosine similarity", async () => {
        const scopeRoot = createScopeRoot("recall-search-", tempDirs);
        const journalRoot = getJournalRoot(scopeRoot);
        writeFileSync(
            join(journalRoot, "2026-03-12.md"),
            [
                "## Pathtent onboarding decision",
                "Decided to scrap the existing signup flow because the onboarding felt brittle.",
                "",
                "## Meal prep",
                "Picked rice and chicken for the week.",
            ].join("\n"),
            "utf-8",
        );
        writeFileSync(
            join(journalRoot, "2026-03-13.md"),
            [
                "## Fitness",
                "Kept a slow recovery run and mobility session.",
                "",
                "## Project note",
                "Looked at a semantic memory search CLI for journals.",
            ].join("\n"),
            "utf-8",
        );

        const db = openRecallDatabase(scopeRoot);
        let embedCalls = 0;

        const hits = await searchJournal({
            db,
            journalRoot,
            query: "onboarding decision",
            limit: 2,
            minScore: 0,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            embeddingClient: {
                dims: () => 2,
                embed: async (texts) => {
                    embedCalls += 1;
                    return {
                        embeddings: texts.map((text) => {
                            const normalized = text.toLowerCase();
                            if (normalized.includes("onboarding") || normalized.includes("signup")) {
                                return [1, 0];
                            }
                            if (normalized.includes("semantic memory")) {
                                return [0.7, 0.3];
                            }
                            return [0, 1];
                        }),
                        usage: { total_tokens: texts.length },
                    };
                },
            },
        });

        expect(embedCalls).toBe(3);
        expect(hits).toHaveLength(2);
        expect(hits[0]).toMatchObject({
            heading: "Pathtent onboarding decision",
            score: 1,
        });
        expect(hits[0].path).toBe(join(journalRoot, "2026-03-12.md"));

        closeRecallDatabase(db);
    });

    test("applies limit and min_score filters", async () => {
        const scopeRoot = createScopeRoot("recall-search-", tempDirs);
        const journalRoot = getJournalRoot(scopeRoot);
        writeFileSync(join(journalRoot, "2026-03-12.md"), "## One\nAlpha text.", "utf-8");
        writeFileSync(join(journalRoot, "2026-03-13.md"), "## Two\nBeta text.", "utf-8");

        const db = openRecallDatabase(scopeRoot);
        const hits = await searchJournal({
            db,
            journalRoot,
            query: "alpha",
            limit: 1,
            minScore: 0.8,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            embeddingClient: {
                dims: () => 2,
                embed: async (texts) => ({
                    embeddings: texts.map((text) => (text.toLowerCase().includes("alpha") ? [1, 0] : [0.2, 0.8])),
                    usage: { total_tokens: texts.length },
                }),
            },
        });

        expect(hits).toHaveLength(1);
        expect(hits[0]?.heading).toBe("One");

        closeRecallDatabase(db);
    });

    test("does not reindex repeatedly for an empty journal after the first pass", async () => {
        const scopeRoot = createScopeRoot("recall-search-", tempDirs);
        const journalRoot = getJournalRoot(scopeRoot);
        const db = openRecallDatabase(scopeRoot);
        let embedCalls = 0;

        const options = {
            db,
            journalRoot,
            query: "anything",
            limit: 5,
            minScore: 0,
            chunking: { target_tokens: 100, max_tokens: 100, min_tokens: 1 },
            embeddingClient: {
                dims: () => 2,
                embed: async (texts: string[]) => {
                    embedCalls += 1;
                    return {
                        embeddings: texts.map(() => [1, 0]),
                        usage: { total_tokens: texts.length },
                    };
                },
            },
        };

        expect(await searchJournal(options)).toEqual([]);
        const firstReindex = getLastReindex(db);
        expect(firstReindex).not.toBeNull();

        expect(await searchJournal(options)).toEqual([]);
        expect(getLastReindex(db)).toBe(firstReindex);
        expect(embedCalls).toBe(2);

        closeRecallDatabase(db);
    });
});
