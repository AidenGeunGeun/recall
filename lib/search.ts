import { join } from "path";
import { getLastReindex, readStoredChunks } from "./db.js";
import type { EmbeddingClient } from "./embeddings.js";
import { reindexJournal, getReindexPlan } from "./reindex.js";
import type { ChunkingConfig, SearchHit } from "./types.js";

interface RecallDatabaseLike {
    transaction<T>(fn: () => T): () => T;
}

export interface SearchJournalOptions {
    db: RecallDatabaseLike;
    journalRoot: string;
    query: string;
    limit: number;
    minScore: number;
    chunking: ChunkingConfig;
    embeddingClient: EmbeddingClient;
    providerConfig?: {
        provider: "omlx" | "openrouter";
        model: string;
        dimensions: number;
    };
    /**
     * Prefix prepended to the query string before embedding. Applied ONLY to queries,
     * never to indexed chunks (asymmetric instruction-aware embeddings).
     */
    queryInstruction?: string;
}

export async function searchJournal(options: SearchJournalOptions): Promise<SearchHit[]> {
    if (getLastReindex(options.db as never) === null || getReindexPlan({ db: options.db, journalRoot: options.journalRoot }).shouldReindex) {
        await reindexJournal({
            db: options.db,
            journalRoot: options.journalRoot,
            chunking: options.chunking,
            embeddingClient: options.embeddingClient,
            providerConfig: options.providerConfig,
        });
    }

    const instrumentedQuery = options.queryInstruction
        ? `${options.queryInstruction}${options.query}`
        : options.query;
    const queryEmbedding = (await options.embeddingClient.embed([instrumentedQuery])).embeddings[0] ?? [];
    const hits = readStoredChunks(options.db as never)
        .map((chunk) => ({
            path: join(options.journalRoot, chunk.path),
            lines: [chunk.start_line, chunk.end_line] as [number, number],
            heading: chunk.heading,
            snippet: buildSnippet(chunk.text),
            score: cosineSimilarity(queryEmbedding, chunk.embedding),
        }))
        .filter((hit) => hit.score >= options.minScore)
        .sort((left, right) => {
            if (right.score !== left.score) {
                return right.score - left.score;
            }
            if (left.path !== right.path) {
                return left.path.localeCompare(right.path);
            }
            return left.lines[0] - right.lines[0];
        })
        .slice(0, options.limit);

    return hits;
}

export function cosineSimilarity(left: number[], right: number[]): number {
    const limit = Math.min(left.length, right.length);
    let total = 0;
    for (let index = 0; index < limit; index += 1) {
        total += (left[index] ?? 0) * (right[index] ?? 0);
    }
    return Number(total.toFixed(6));
}

function buildSnippet(text: string): string {
    return text.replace(/\s+/g, " ").trim().slice(0, 200);
}
