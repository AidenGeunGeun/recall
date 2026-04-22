import { countIndexedChunks, countIndexedFiles, getIndexPath, getLastReindex, getLastReindexStats, getProviderLock } from "./db.js";
import type { RecallConfigPaths } from "./types.js";

interface RecallDatabaseLike {
    transaction<T>(fn: () => T): () => T;
}

export interface RecallStatus {
    scope: string;
    memory_root: string;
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
    config_paths: RecallConfigPaths;
}

export function getRecallStatus(options: {
    db: RecallDatabaseLike;
    scope: string;
    memoryRoot: string;
    configPaths: RecallConfigPaths;
}): RecallStatus {
    return {
        scope: options.scope,
        memory_root: options.memoryRoot,
        index_path: getIndexPath(options.scope),
        files_indexed: countIndexedFiles(options.db as never),
        chunks_indexed: countIndexedChunks(options.db as never),
        provider_lock: getProviderLock(options.db as never),
        last_reindex: getLastReindex(options.db as never),
        last_reindex_stats: getLastReindexStats(options.db as never),
        config_paths: options.configPaths,
    };
}
