import { describe, expect, test, vi } from "vitest";
import { createEmbeddingClient, normalizeEmbedding } from "../lib/embeddings.js";

describe("normalizeEmbedding", () => {
    test("normalizes vectors to unit length", () => {
        expect(normalizeEmbedding([3, 4])).toEqual([0.6, 0.8]);
    });

    test("returns a zero vector unchanged in shape", () => {
        expect(normalizeEmbedding([0, 0, 0])).toEqual([0, 0, 0]);
    });
});

describe("createEmbeddingClient", () => {
    test("calls the oMLX embeddings endpoint and normalizes the response", async () => {
        const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
            expect(String(input)).toBe("http://localhost:8000/v1/embeddings");
            expect(init?.method).toBe("POST");
            expect(init?.headers).toEqual({ "Content-Type": "application/json" });
            expect(JSON.parse(String(init?.body))).toEqual({
                model: "bge-m3",
                input: ["alpha", "beta"],
            });

            return new Response(
                JSON.stringify({
                    data: [
                        { index: 1, embedding: [0, 5] },
                        { index: 0, embedding: [3, 4] },
                    ],
                    usage: { total_tokens: 9 },
                }),
                {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                },
            );
        });

        const client = createEmbeddingClient({
            provider: "omlx",
            model: "bge-m3",
            dimensions: 1024,
            baseUrl: "http://localhost:8000",
            fetchImpl,
        });

        const result = await client.embed(["alpha", "beta"]);

        expect(result.usage.total_tokens).toBe(9);
        expect(result.embeddings).toEqual([
            [0.6, 0.8],
            [0, 1],
        ]);
        expect(client.dims()).toBe(2);
    });

    test("batches requests at 100 inputs", async () => {
        const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
            const body = JSON.parse(String(init?.body)) as { input: string[] };
            const data = body.input.map((_, index) => ({ index, embedding: [1, 0] }));

            return new Response(
                JSON.stringify({ data, usage: { total_tokens: body.input.length } }),
                {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                },
            );
        });

        const client = createEmbeddingClient({
            provider: "omlx",
            model: "bge-m3",
            dimensions: 1024,
            baseUrl: "http://localhost:8000",
            fetchImpl,
        });

        const result = await client.embed(Array.from({ length: 201 }, (_, index) => `entry-${index}`));

        expect(fetchImpl).toHaveBeenCalledTimes(3);
        expect(result.embeddings).toHaveLength(201);
        expect(result.usage.total_tokens).toBe(201);
    });

    test("rejects provider failures", async () => {
        const client = createEmbeddingClient({
            provider: "omlx",
            model: "bge-m3",
            dimensions: 1024,
            baseUrl: "http://localhost:8000",
            fetchImpl: vi.fn<typeof fetch>(async () => new Response("boom", { status: 500 })),
        });

        await expect(client.embed(["alpha"]))
            .rejects.toThrow("Embedding provider error (500): boom");
    });

    test("uses OpenRouter auth headers with the OpenAI-compatible endpoint", async () => {
        const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
            expect(String(input)).toBe("https://openrouter.ai/api/v1/embeddings");
            expect(init?.headers).toEqual({
                "Content-Type": "application/json",
                Authorization: "Bearer secret-key",
            });

            return new Response(
                JSON.stringify({
                    data: [{ index: 0, embedding: [5, 0] }],
                    usage: { total_tokens: 1 },
                }),
                {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                },
            );
        });

        const client = createEmbeddingClient({
            provider: "openrouter",
            model: "text-embedding-3-large",
            dimensions: 3072,
            baseUrl: "https://openrouter.ai/api/v1",
            apiKey: "secret-key",
            fetchImpl,
        });

        const result = await client.embed(["alpha"]);

        expect(result.embeddings).toEqual([[1, 0]]);
        expect(client.dims()).toBe(2);
    });
});
