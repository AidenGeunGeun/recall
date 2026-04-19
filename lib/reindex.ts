import { listIndexedFiles, clearIndexedData, getLastReindex } from "./db.js";
import type { EmbeddingClient } from "./embeddings.js";
import { hashFileContent, indexJournal, listMarkdownFiles, toRelativeJournalPath } from "./index.js";
import type { ChunkingConfig, ReindexStats } from "./types.js";
import { readFileSync } from "fs";

interface RecallDatabaseLike {
    transaction<T>(fn: () => T): () => T;
}

export interface ReindexJournalOptions {
    db: RecallDatabaseLike;
    journalRoot: string;
    chunking: ChunkingConfig;
    embeddingClient: EmbeddingClient;
    providerConfig?: {
        provider: "omlx" | "openrouter";
        model: string;
        dimensions: number;
    };
    full?: boolean;
    now?: () => Date;
}

export interface ReindexPlan {
    shouldReindex: boolean;
    reason: "missing_index" | "content_changed" | "deleted_file" | "unchanged";
    changed_paths: string[];
    deleted_paths: string[];
}

export function getReindexPlan(options: { db: RecallDatabaseLike; journalRoot: string }): ReindexPlan {
    const indexedFiles = new Map(listIndexedFiles(options.db as never).map((file) => [file.path, file.hash]));
    const lastReindex = getLastReindex(options.db as never);
    const markdownFiles = listMarkdownFiles(options.journalRoot);
    const changedPaths: string[] = [];
    const remainingIndexedPaths = new Set(indexedFiles.keys());

    for (const absolutePath of markdownFiles) {
        const relativePath = toRelativeJournalPath(options.journalRoot, absolutePath);
        const currentHash = hashFileContent(readFileSync(absolutePath, "utf-8"));
        const storedHash = indexedFiles.get(relativePath);
        remainingIndexedPaths.delete(relativePath);
        if (!storedHash || storedHash !== currentHash) {
            changedPaths.push(relativePath);
        }
    }

    const deletedPaths = Array.from(remainingIndexedPaths).sort();
    if (indexedFiles.size === 0 && lastReindex === null) {
        return {
            shouldReindex: true,
            reason: "missing_index",
            changed_paths: changedPaths,
            deleted_paths: deletedPaths,
        };
    }
    if (changedPaths.length > 0) {
        return {
            shouldReindex: true,
            reason: "content_changed",
            changed_paths: changedPaths,
            deleted_paths: deletedPaths,
        };
    }
    if (deletedPaths.length > 0) {
        return {
            shouldReindex: true,
            reason: "deleted_file",
            changed_paths: changedPaths,
            deleted_paths: deletedPaths,
        };
    }
    return {
        shouldReindex: false,
        reason: "unchanged",
        changed_paths: [],
        deleted_paths: [],
    };
}

export async function reindexJournal(options: ReindexJournalOptions): Promise<ReindexStats> {
    if (options.full) {
        clearIndexedData(options.db as never);
    }

    return await indexJournal({
        db: options.db,
        journalRoot: options.journalRoot,
        chunking: options.chunking,
        embeddingClient: options.embeddingClient,
        providerConfig: options.providerConfig,
        mode: options.full ? "full" : "incremental",
        now: options.now,
    });
}
