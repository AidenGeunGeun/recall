import { getProviderLock, setProviderLock } from "./db.js";
import { RecallError } from "./errors.js";
import type { EmbeddingClient } from "./embeddings.js";
import type { ProviderLock, RecallConfig } from "./types.js";

interface RecallDatabaseLike {
    transaction<T>(fn: () => T): () => T;
}

export function createProviderLock(config: RecallConfig, dimensions: number): ProviderLock {
    return {
        provider: config.provider,
        model: config.model,
        dimensions,
    };
}

export function assertProviderLockMatches(db: RecallDatabaseLike, config: RecallConfig): void {
    const lock = getProviderLock(db as never);
    if (!lock) {
        return;
    }

    if (lock.provider === config.provider && lock.model === config.model && lock.dimensions === config.dimensions) {
        return;
    }

    throw new RecallError(
        "PROVIDER_MISMATCH",
        `Index was built with ${lock.provider}/${lock.model} (${lock.dimensions}d) but current config is ${config.provider}/${config.model} (${config.dimensions}d). Run {"intent":"reindex","full":true} to rebuild.`,
        {
            existing: lock,
            configured: {
                provider: config.provider,
                model: config.model,
                dimensions: config.dimensions,
            },
        },
    );
}

export function ensureProviderLock(
    db: RecallDatabaseLike,
    provider: Pick<RecallConfig, "provider" | "model">,
    client: EmbeddingClient,
): ProviderLock {
    const lock: ProviderLock = {
        provider: provider.provider,
        model: provider.model,
        dimensions: client.dims(),
    };
    setProviderLock(db as never, lock);
    return lock;
}
