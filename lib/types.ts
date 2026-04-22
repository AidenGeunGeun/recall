export type RecallIntent = "search" | "reindex" | "status" | "init";

export type ProviderName = "omlx" | "openrouter";

export interface ChunkingConfig {
    target_tokens: number;
    max_tokens: number;
    min_tokens: number;
}

export interface RecallConfig {
    provider: ProviderName;
    model: string;
    dimensions: number;
    omlx: {
        base_url: string;
    };
    openrouter: {
        base_url: string;
    };
    chunking: ChunkingConfig;
    /**
     * Prefix applied to queries before embedding. Only used by `search`, never by indexing.
     * Qwen3-Embedding recommends `Instruct: <task>\nQuery:<text>`. Set to empty string to disable.
     */
    query_instruction?: string;
}

export interface RecallConfigOverrides {
    provider?: ProviderName;
    model?: string;
    dimensions?: number;
    omlx?: {
        base_url?: string;
    };
    openrouter?: {
        base_url?: string;
    };
    chunking?: Partial<ChunkingConfig>;
    query_instruction?: string;
}

export interface ConfigPathInfo {
    path: string;
    exists: boolean;
}

export interface RecallConfigPaths {
    global: ConfigPathInfo;
    scope: ConfigPathInfo;
}

export interface LoadedEnv {
    OPENROUTER_API_KEY?: string;
    OMLX_API_KEY?: string;
}

export interface ProviderLock {
    provider: ProviderName;
    model: string;
    dimensions: number;
}

export interface RecallChunk {
    path: string;
    heading: string | null;
    start_line: number;
    end_line: number;
    text: string;
}

export interface StoredChunk extends RecallChunk {
    id: number;
    embedding: number[];
}

export interface ReindexStats {
    mode: "incremental" | "full";
    files_scanned: number;
    files_changed: number;
    chunks_upserted: number;
    elapsed_ms: number;
}

export interface SearchHit {
    path: string;
    lines: [number, number];
    heading: string | null;
    snippet: string;
    score: number;
}

export type JsonErrorCode =
    | "NO_MEMORY"
    | "NO_PROVIDER"
    | "PROVIDER_UNREACHABLE"
    | "PROVIDER_MISMATCH"
    | "INVALID_INPUT"
    | "DB_ERROR";

export interface JsonError {
    code: JsonErrorCode;
    message: string;
    details?: Record<string, unknown>;
}
