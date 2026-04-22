import BetterSqlite3 from "better-sqlite3";
import { mkdirSync } from "fs";
import { join } from "path";
import type { ProviderLock, RecallChunk, ReindexStats, StoredChunk } from "./types.js";

type Database = InstanceType<typeof BetterSqlite3>;

const SCHEMA_VERSION = 1;
const PROVIDER_LOCK_KEY = "provider_lock";
const SCHEMA_VERSION_KEY = "schema_version";
const LAST_REINDEX_KEY = "last_reindex";
const LAST_REINDEX_STATS_KEY = "last_reindex_stats";

export interface IndexedFileRecord {
    path: string;
    hash: string;
    mtime: number;
    size: number;
    indexed_at: number;
}

export function getRecallDirectory(scopeRoot: string): string {
    return join(scopeRoot, ".recall");
}

export function getIndexPath(scopeRoot: string): string {
    return join(getRecallDirectory(scopeRoot), "index.db");
}

export function openRecallDatabase(scopeRoot: string): Database {
    mkdirSync(getRecallDirectory(scopeRoot), { recursive: true });
    const db = new BetterSqlite3(getIndexPath(scopeRoot));
    db.pragma("foreign_keys = ON");
    migrateDatabase(db);
    return db;
}

export function closeRecallDatabase(db: Database): void {
    if (db.open) {
        db.close();
    }
}

export function migrateDatabase(db: Database): void {
    db.exec(
        [
            "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, mtime INTEGER NOT NULL, size INTEGER NOT NULL, indexed_at INTEGER NOT NULL)",
            "CREATE TABLE IF NOT EXISTS chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, heading TEXT, start_line INTEGER NOT NULL, end_line INTEGER NOT NULL, text TEXT NOT NULL, embedding BLOB NOT NULL, FOREIGN KEY (path) REFERENCES files(path) ON DELETE CASCADE)",
            "CREATE INDEX IF NOT EXISTS chunks_path ON chunks(path)",
        ].join(";\n"),
    );

    const version = getSchemaVersion(db);
    if (version === null) {
        setMetaValue(db, SCHEMA_VERSION_KEY, String(SCHEMA_VERSION));
        return;
    }

    if (version > SCHEMA_VERSION) {
        throw new Error(`Unsupported schema version ${version}.`);
    }

    if (version < SCHEMA_VERSION) {
        setMetaValue(db, SCHEMA_VERSION_KEY, String(SCHEMA_VERSION));
    }
}

export function getSchemaVersion(db: Database): number | null {
    const raw = getMetaValue(db, SCHEMA_VERSION_KEY);
    if (!raw) {
        return null;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isInteger(parsed) ? parsed : null;
}

export function getMetaValue(db: Database, key: string): string | null {
    const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? null;
}

export function setMetaValue(db: Database, key: string, value: string): void {
    db.prepare(
        "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(key, value);
}

export function deleteMetaValue(db: Database, key: string): void {
    db.prepare("DELETE FROM meta WHERE key = ?").run(key);
}

export function getProviderLock(db: Database): ProviderLock | null {
    const raw = getMetaValue(db, PROVIDER_LOCK_KEY);
    if (!raw) {
        return null;
    }
    return JSON.parse(raw) as ProviderLock;
}

export function setProviderLock(db: Database, lock: ProviderLock): void {
    setMetaValue(db, PROVIDER_LOCK_KEY, JSON.stringify(lock));
}

export function clearProviderLock(db: Database): void {
    deleteMetaValue(db, PROVIDER_LOCK_KEY);
}

export function getLastReindex(db: Database): string | null {
    return getMetaValue(db, LAST_REINDEX_KEY);
}

export function setLastReindex(db: Database, isoTimestamp: string): void {
    setMetaValue(db, LAST_REINDEX_KEY, isoTimestamp);
}

export function getLastReindexStats(db: Database): ReindexStats | null {
    const raw = getMetaValue(db, LAST_REINDEX_STATS_KEY);
    if (!raw) {
        return null;
    }
    return JSON.parse(raw) as ReindexStats;
}

export function setLastReindexStats(db: Database, stats: ReindexStats): void {
    setMetaValue(db, LAST_REINDEX_STATS_KEY, JSON.stringify(stats));
}

export function clearIndexedData(db: Database): void {
    const transaction = db.transaction(() => {
        db.prepare("DELETE FROM chunks").run();
        db.prepare("DELETE FROM files").run();
        clearProviderLock(db);
        deleteMetaValue(db, LAST_REINDEX_KEY);
        deleteMetaValue(db, LAST_REINDEX_STATS_KEY);
    });
    transaction();
}

export function listIndexedFiles(db: Database): IndexedFileRecord[] {
    return db
        .prepare("SELECT path, hash, mtime, size, indexed_at FROM files ORDER BY path")
        .all() as IndexedFileRecord[];
}

export function deleteIndexedFile(db: Database, relativePath: string): void {
    db.prepare("DELETE FROM files WHERE path = ?").run(relativePath);
}

export function replaceFileChunks(db: Database, file: IndexedFileRecord, chunks: Array<Omit<RecallChunk, "path"> & { embedding: number[] }>): void {
    const transaction = db.transaction(() => {
        db.prepare(
            "INSERT INTO files (path, hash, mtime, size, indexed_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET hash = excluded.hash, mtime = excluded.mtime, size = excluded.size, indexed_at = excluded.indexed_at",
        ).run(file.path, file.hash, file.mtime, file.size, file.indexed_at);
        db.prepare("DELETE FROM chunks WHERE path = ?").run(file.path);

        const insertChunk = db.prepare(
            "INSERT INTO chunks (path, heading, start_line, end_line, text, embedding) VALUES (?, ?, ?, ?, ?, ?)",
        );

        for (const chunk of chunks) {
            insertChunk.run(
                file.path,
                chunk.heading,
                chunk.start_line,
                chunk.end_line,
                chunk.text,
                serializeEmbedding(chunk.embedding),
            );
        }
    });

    transaction();
}

export function countIndexedFiles(db: Database): number {
    const row = db.prepare("SELECT COUNT(*) AS count FROM files").get() as { count: number };
    return row.count;
}

export function countIndexedChunks(db: Database): number {
    const row = db.prepare("SELECT COUNT(*) AS count FROM chunks").get() as { count: number };
    return row.count;
}

export function readStoredChunks(db: Database): StoredChunk[] {
    const rows = db
        .prepare("SELECT id, path, heading, start_line, end_line, text, embedding FROM chunks ORDER BY id")
        .all() as Array<{
            id: number;
            path: string;
            heading: string | null;
            start_line: number;
            end_line: number;
            text: string;
            embedding: Buffer;
        }>;

    return rows.map((row) => ({
        id: row.id,
        path: row.path,
        heading: row.heading,
        start_line: row.start_line,
        end_line: row.end_line,
        text: row.text,
        embedding: deserializeEmbedding(row.embedding),
    }));
}

export function serializeEmbedding(embedding: number[]): Buffer {
    const vector = Float32Array.from(embedding);
    return Buffer.from(vector.buffer.slice(vector.byteOffset, vector.byteOffset + vector.byteLength));
}

export function deserializeEmbedding(buffer: Buffer): number[] {
    const copied = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    return Array.from(new Float32Array(copied));
}
