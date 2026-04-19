import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, test } from "vitest";
import {
    clearIndexedData,
    closeRecallDatabase,
    countIndexedChunks,
    countIndexedFiles,
    getProviderLock,
    getSchemaVersion,
    openRecallDatabase,
    replaceFileChunks,
    setProviderLock,
} from "../lib/db.js";

const tempDirs: string[] = [];

function createJournalRoot(): string {
    const directory = mkdtempSync(join(tmpdir(), "recall-db-"));
    tempDirs.push(directory);
    return directory;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const directory = tempDirs.pop();
        if (directory) {
            rmSync(directory, { force: true, recursive: true });
        }
    }
});

describe("db schema", () => {
    test("initializes schema and provider lock storage", () => {
        const db = openRecallDatabase(createJournalRoot());

        expect(getSchemaVersion(db)).toBe(1);
        expect(countIndexedFiles(db)).toBe(0);
        expect(countIndexedChunks(db)).toBe(0);

        setProviderLock(db, {
            provider: "omlx",
            model: "bge-m3",
            dimensions: 1024,
        });

        expect(getProviderLock(db)).toEqual({
            provider: "omlx",
            model: "bge-m3",
            dimensions: 1024,
        });

        closeRecallDatabase(db);
    });

    test("replaces file chunks and clears indexed data", () => {
        const db = openRecallDatabase(createJournalRoot());

        replaceFileChunks(
            db,
            {
                path: "2026-04-17.md",
                hash: "abc",
                mtime: 1,
                size: 20,
                indexed_at: 2,
            },
            [
                {
                    heading: "Decision",
                    start_line: 1,
                    end_line: 4,
                    text: "Decision text",
                    embedding: [1, 0, 0],
                },
            ],
        );

        expect(countIndexedFiles(db)).toBe(1);
        expect(countIndexedChunks(db)).toBe(1);

        clearIndexedData(db);

        expect(countIndexedFiles(db)).toBe(0);
        expect(countIndexedChunks(db)).toBe(0);
        expect(getProviderLock(db)).toBeNull();

        closeRecallDatabase(db);
    });
});
