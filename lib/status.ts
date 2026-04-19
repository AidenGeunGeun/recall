import {
    countIndexedChunks,
    countIndexedFiles,
    getIndexPath,
    getLastReindex,
    getLastReindexStats,
    getProviderLock,
} from "./db.js";

interface RecallDatabaseLike {
    transaction<T>(fn: () => T): () => T;
}

export interface RecallStatus {
    index_path: string;
    files_indexed: number;
    chunks_indexed: number;
    provider_lock: { provider: string; model: string; dimensions: number } | null;
    last_reindex: string | null;
    last_reindex_stats: {
        mode: string;
        files_scanned: number;
        files_changed: number;
        chunks_upserted: number;
        elapsed_ms: number;
    } | null;
    journal_root: string;
    config_path: string;
}

export function getRecallStatus(options: {
    db: RecallDatabaseLike;
    journalRoot: string;
    configPath: string;
}): RecallStatus {
    return {
        index_path: getIndexPath(options.journalRoot),
        files_indexed: countIndexedFiles(options.db as never),
        chunks_indexed: countIndexedChunks(options.db as never),
        provider_lock: getProviderLock(options.db as never),
        last_reindex: getLastReindex(options.db as never),
        last_reindex_stats: getLastReindexStats(options.db as never),
        journal_root: options.journalRoot,
        config_path: options.configPath,
    };
}
