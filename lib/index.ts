import { createHash } from "crypto";
import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { chunkMarkdown } from "./chunker.js";
import {
    deleteIndexedFile,
    listIndexedFiles,
    replaceFileChunks,
    setLastReindex,
    setLastReindexStats,
    type IndexedFileRecord,
} from "./db.js";
import type { EmbeddingClient } from "./embeddings.js";
import { ensureProviderLock } from "./provider-lock.js";
import type { ChunkingConfig, ReindexStats } from "./types.js";

interface RecallDatabaseLike {
    transaction<T>(fn: () => T): () => T;
}

export interface IndexJournalOptions {
    db: RecallDatabaseLike;
    journalRoot: string;
    chunking: ChunkingConfig;
    embeddingClient: EmbeddingClient;
    providerConfig?: {
        provider: "omlx" | "openrouter";
        model: string;
        dimensions: number;
    };
    mode?: "incremental" | "full";
    now?: () => Date;
}

export function listMarkdownFiles(root: string): string[] {
    const files: string[] = [];
    const visit = (directory: string) => {
        const entries = readdirSync(directory, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.name.startsWith(".")) {
                continue;
            }

            const absolutePath = join(directory, entry.name);
            if (entry.isDirectory()) {
                visit(absolutePath);
                continue;
            }

            if (entry.isFile() && entry.name.endsWith(".md")) {
                files.push(absolutePath);
            }
        }
    };

    visit(root);
    return files.sort();
}

export function hashFileContent(content: string): string {
    return createHash("sha256").update(content).digest("hex");
}

export async function indexJournal(options: IndexJournalOptions): Promise<ReindexStats> {
    const startedAt = Date.now();
    const mode = options.mode ?? "incremental";
    const now = options.now ?? (() => new Date());
    const absoluteFiles = listMarkdownFiles(options.journalRoot);
    const diskPaths = new Set(absoluteFiles.map((absolutePath) => toRelativeJournalPath(options.journalRoot, absolutePath)));
    const indexedFiles = new Map(listIndexedFiles(options.db as never).map((file) => [file.path, file]));

    for (const storedPath of indexedFiles.keys()) {
        if (!diskPaths.has(storedPath)) {
            deleteIndexedFile(options.db as never, storedPath);
        }
    }

    let filesChanged = 0;
    let chunksUpserted = 0;

    for (const absolutePath of absoluteFiles) {
        const content = readFileSync(absolutePath, "utf-8");
        const stats = statSync(absolutePath);
        const relativePath = toRelativeJournalPath(options.journalRoot, absolutePath);
        const hash = hashFileContent(content);
        const existing = indexedFiles.get(relativePath);

        if (mode !== "full" && existing && existing.hash === hash) {
            continue;
        }

        const chunkDrafts = chunkMarkdown(content, options.chunking).filter((chunk) => chunk.text.trim().length > 0);
        const embeddings = await options.embeddingClient.embed(chunkDrafts.map((chunk) => chunk.text));
        if (options.providerConfig && chunkDrafts.length > 0) {
            ensureProviderLock(options.db, options.providerConfig, options.embeddingClient);
        }
        const enrichedChunks = chunkDrafts.map((chunk, index) => ({
            ...chunk,
            embedding: embeddings.embeddings[index] ?? [],
        }));

        replaceFileChunks(
            options.db as never,
            {
                path: relativePath,
                hash,
                mtime: Math.trunc(stats.mtimeMs),
                size: stats.size,
                indexed_at: Math.trunc(now().getTime() / 1000),
            },
            enrichedChunks,
        );

        filesChanged += 1;
        chunksUpserted += enrichedChunks.length;
    }

    const completedAt = now().toISOString();
    const result: ReindexStats = {
        mode,
        files_scanned: absoluteFiles.length,
        files_changed: filesChanged,
        chunks_upserted: chunksUpserted,
        elapsed_ms: Date.now() - startedAt,
    };

    setLastReindex(options.db as never, completedAt);
    setLastReindexStats(options.db as never, result);
    return result;
}

export function toRelativeJournalPath(journalRoot: string, absolutePath: string): string {
    return relative(journalRoot, absolutePath).split("\\").join("/");
}

export function toIndexedFileRecord(file: IndexedFileRecord): IndexedFileRecord {
    return { ...file };
}
