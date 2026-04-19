import { RecallError } from "./errors.js";
import type { ProviderName } from "./types.js";

const MAX_BATCH_ITEMS = 100;
const REQUEST_TIMEOUT_MS = 60_000;

export interface EmbeddingClient {
    embed(texts: string[]): Promise<{ embeddings: number[][]; usage: { total_tokens: number } }>;
    dims(): number;
}

export interface EmbeddingClientOptions {
    provider: ProviderName;
    model: string;
    dimensions: number;
    baseUrl: string;
    apiKey?: string;
    fetchImpl?: typeof fetch;
}

interface EmbeddingsResponse {
    data?: Array<{ embedding: number[]; index: number }>;
    usage?: { total_tokens?: number; prompt_tokens?: number };
}

export function createEmbeddingClient(options: EmbeddingClientOptions): EmbeddingClient {
    return new OpenAiCompatibleEmbeddingClient(options);
}

export function normalizeEmbedding(vector: number[]): number[] {
    const magnitude = Math.hypot(...vector);
    if (!Number.isFinite(magnitude) || magnitude === 0) {
        return vector.map(() => 0);
    }
    return vector.map((value) => value / magnitude);
}

function splitIntoBatches(texts: string[], maxItems: number): string[][] {
    const batches: string[][] = [];
    for (let index = 0; index < texts.length; index += maxItems) {
        batches.push(texts.slice(index, index + maxItems));
    }
    return batches;
}

function resolveEmbeddingsUrl(provider: ProviderName, baseUrl: string): string {
    const normalizedBaseUrl = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
    return provider === "omlx" ? `${normalizedBaseUrl}/v1/embeddings` : `${normalizedBaseUrl}/embeddings`;
}

class OpenAiCompatibleEmbeddingClient implements EmbeddingClient {
    private readonly fetchImpl: typeof fetch;
    private readonly options: EmbeddingClientOptions;
    private observedDimensions: number;

    constructor(options: EmbeddingClientOptions) {
        this.options = options;
        this.fetchImpl = options.fetchImpl ?? fetch;
        this.observedDimensions = options.dimensions;
    }

    dims(): number {
        return this.observedDimensions;
    }

    async embed(texts: string[]): Promise<{ embeddings: number[][]; usage: { total_tokens: number } }> {
        if (texts.length === 0) {
            return { embeddings: [], usage: { total_tokens: 0 } };
        }

        const batches = splitIntoBatches(texts, MAX_BATCH_ITEMS);
        const embeddings: number[][] = [];
        let totalTokens = 0;

        for (const batch of batches) {
            const payload = await this.requestEmbeddings(batch);
            const ordered = [...(payload.data ?? [])].sort((left, right) => left.index - right.index);
            if (ordered.length !== batch.length) {
                throw new RecallError(
                    "PROVIDER_UNREACHABLE",
                    `Embedding provider returned ${ordered.length} embeddings for ${batch.length} inputs.`,
                );
            }

            for (let index = 0; index < ordered.length; index += 1) {
                const item = ordered[index];
                if (item.index !== index) {
                    throw new RecallError("PROVIDER_UNREACHABLE", "Embedding provider returned non-contiguous embedding indexes.");
                }

                const normalized = normalizeEmbedding(item.embedding);
                if (index === 0 && normalized.length > 0) {
                    this.observedDimensions = normalized.length;
                }
                if (normalized.length !== this.observedDimensions) {
                    throw new RecallError(
                        "PROVIDER_UNREACHABLE",
                        `Embedding provider returned inconsistent dimensions (${normalized.length} !== ${this.observedDimensions}).`,
                    );
                }
                embeddings.push(normalized);
            }

            totalTokens += payload.usage?.total_tokens ?? payload.usage?.prompt_tokens ?? 0;
        }

        return {
            embeddings,
            usage: { total_tokens: totalTokens },
        };
    }

    private async requestEmbeddings(texts: string[]): Promise<EmbeddingsResponse> {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

        try {
            const headers: Record<string, string> = {
                "Content-Type": "application/json",
            };
            if (this.options.apiKey) {
                headers.Authorization = `Bearer ${this.options.apiKey}`;
            }

            const response = await this.fetchImpl(resolveEmbeddingsUrl(this.options.provider, this.options.baseUrl), {
                method: "POST",
                headers,
                signal: controller.signal,
                body: JSON.stringify({
                    model: this.options.model,
                    input: texts,
                }),
            });

            if (!response.ok) {
                throw new RecallError(
                    "PROVIDER_UNREACHABLE",
                    `Embedding provider error (${response.status}): ${await response.text()}`,
                );
            }

            return (await response.json()) as EmbeddingsResponse;
        } catch (error) {
            if (error instanceof RecallError) {
                throw error;
            }

            if (error instanceof Error) {
                throw new RecallError("PROVIDER_UNREACHABLE", error.message);
            }

            throw new RecallError("PROVIDER_UNREACHABLE", String(error));
        } finally {
            clearTimeout(timeout);
        }
    }
}
