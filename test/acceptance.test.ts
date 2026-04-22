import { execFile } from "child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { promisify } from "util";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { fileURLToPath } from "url";
import { buildCliEnv, createScopeRoot, createTempDir, getJournalRoot, writeGlobalConfig, writeScopeConfig } from "./helpers.js";

const execFileAsync = promisify(execFile);
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const distCli = join(packageRoot, "dist", "cli.js");
const tempDirs: string[] = [];

let server: ReturnType<typeof createServer> | null = null;
let serverBaseUrl = "";

beforeAll(async () => {
    server = createServer(async (request, response) => {
        await handleEmbeddingsRequest(request, response);
    });

    await new Promise<void>((resolve) => {
        server?.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address();
    if (!address || typeof address === "string") {
        throw new Error("Expected HTTP server to bind to a TCP port.");
    }
    serverBaseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
        if (!server) {
            resolve();
            return;
        }
        server.close((error) => {
            if (error) {
                reject(error);
                return;
            }
            resolve();
        });
    });
});

afterEach(() => {
    while (tempDirs.length > 0) {
        const directory = tempDirs.pop();
        if (directory) {
            rmSync(directory, { recursive: true, force: true });
        }
    }
});

describe("acceptance flow", () => {
    test("covers the cwd-scoped v2 flow end-to-end with a mocked provider", async () => {
        const homeDir = createTempDir("recall-home-", tempDirs);
        writeGlobalConfig(homeDir, {
            provider: "omlx",
            model: "global-model",
            dimensions: 2,
            omlx: { base_url: serverBaseUrl },
            openrouter: { base_url: "https://openrouter.ai/api/v1" },
            chunking: { target_tokens: 500, max_tokens: 1000, min_tokens: 100 },
            query_instruction: "Query:",
        });

        const scopeRoot = createScopeRoot("recall-acceptance-scope-", tempDirs);
        const journalRoot = getJournalRoot(scopeRoot);
        mkdirSync(join(scopeRoot, "memory", "core"), { recursive: true });

        writeFileSync(join(scopeRoot, "memory", "core", "identity.md"), "## Core\nThis should never be indexed.", "utf-8");
        writeFileSync(
            join(journalRoot, "2026-03-12.md"),
            [
                "## Pathtent onboarding decision",
                "Decided to scrap the existing signup flow because the onboarding felt brittle.",
                "",
                "## Meal prep",
                "Picked rice and chicken for the week.",
            ].join("\n"),
            "utf-8",
        );
        writeFileSync(
            join(journalRoot, "2026-03-13.md"),
            [
                "## Fitness",
                "Kept a slow recovery run and mobility session.",
                "",
                "## Project note",
                "Looked at a semantic memory search CLI for journals.",
            ].join("\n"),
            "utf-8",
        );

        const freshStatus = await runCli({ intent: "status" }, { cwd: scopeRoot, homeDir });
        expect(freshStatus.stderr).toBe("");
        expect(freshStatus.json).toMatchObject({
            ok: true,
            scope: scopeRoot,
            memory_root: journalRoot,
            index_path: join(scopeRoot, ".recall", "index.db"),
            files_indexed: 0,
            chunks_indexed: 0,
            provider_lock: null,
            last_reindex: null,
            config_paths: {
                global: {
                    path: join(homeDir, ".config", "recall", "config.jsonc"),
                    exists: true,
                },
                scope: {
                    path: join(scopeRoot, ".recall", "config.jsonc"),
                    exists: false,
                },
            },
        });
        expect(existsSync(join(scopeRoot, ".recall", "index.db"))).toBe(true);

        const startedFirstSearch = Date.now();
        const firstSearch = await runCli({ intent: "search", query: "onboarding decision" }, { cwd: scopeRoot, homeDir });
        const firstSearchElapsed = Date.now() - startedFirstSearch;
        expect(firstSearch.stderr).toBe("");
        expect(firstSearchElapsed).toBeLessThan(5_000);
        expect(firstSearch.json).toMatchObject({
            ok: true,
            provider: "omlx",
            model: "global-model",
        });
        expect(firstSearch.json.hits[0]).toMatchObject({
            heading: "Pathtent onboarding decision",
            path: join(journalRoot, "2026-03-12.md"),
        });

        const statusAfterFirstSearch = await runCli({ intent: "status" }, { cwd: scopeRoot, homeDir });
        const firstReindexTimestamp = statusAfterFirstSearch.json.last_reindex;
        expect(statusAfterFirstSearch.json.provider_lock).toEqual({
            provider: "omlx",
            model: "global-model",
            dimensions: 2,
        });
        expect(statusAfterFirstSearch.json.last_reindex_stats).toMatchObject({
            files_scanned: 2,
            files_changed: 2,
        });

        const secondSearch = await runCli({ intent: "search", query: "onboarding decision" }, { cwd: scopeRoot, homeDir });
        expect(secondSearch.json.ok).toBe(true);

        const statusAfterSecondSearch = await runCli({ intent: "status" }, { cwd: scopeRoot, homeDir });
        expect(statusAfterSecondSearch.json.last_reindex).toBe(firstReindexTimestamp);

        writeFileSync(
            join(journalRoot, "2026-03-13.md"),
            [
                "## Fitness",
                "Kept a slow recovery run and mobility session.",
                "",
                "## Project note",
                "Recorded a sharper semantic recall workflow decision for the journal tool.",
            ].join("\n"),
            "utf-8",
        );

        const thirdSearch = await runCli({ intent: "search", query: "recall workflow decision" }, { cwd: scopeRoot, homeDir });
        expect(thirdSearch.json.ok).toBe(true);

        const statusAfterChange = await runCli({ intent: "status" }, { cwd: scopeRoot, homeDir });
        expect(statusAfterChange.json.last_reindex_stats).toMatchObject({
            files_changed: 1,
        });

        writeScopeConfig(scopeRoot, {
            model: "other-model",
        });

        const mismatchSearch = await runCli({ intent: "search", query: "onboarding decision" }, { cwd: scopeRoot, homeDir });
        expect(mismatchSearch.json).toMatchObject({
            ok: false,
            error: {
                code: "PROVIDER_MISMATCH",
            },
        });

        const fullReindex = await runCli({ intent: "reindex", full: true }, { cwd: scopeRoot, homeDir });
        expect(fullReindex.json).toMatchObject({
            ok: true,
            mode: "full",
        });

        const recoveredSearch = await runCli({ intent: "search", query: "onboarding decision" }, { cwd: scopeRoot, homeDir });
        expect(recoveredSearch.json.ok).toBe(true);
        expect(recoveredSearch.json.model).toBe("other-model");
    });
});

async function handleEmbeddingsRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== "POST" || request.url !== "/v1/embeddings") {
        response.statusCode = 404;
        response.end("not found");
        return;
    }

    const body = await readRequestBody(request);
    const payload = JSON.parse(body) as { input?: string[] | string };
    const inputs = Array.isArray(payload.input) ? payload.input : [String(payload.input ?? "")];
    const data = inputs.map((input, index) => ({
        index,
        embedding: embeddingForText(input),
    }));

    response.statusCode = 200;
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ data, usage: { total_tokens: inputs.length } }));
}

function embeddingForText(text: string): number[] {
    const normalized = text.toLowerCase();
    if (normalized.includes("onboarding") || normalized.includes("signup")) {
        return [1, 0];
    }
    if (normalized.includes("semantic") || normalized.includes("recall") || normalized.includes("journal tool")) {
        return [0.8, 0.2];
    }
    return [0, 1];
}

function readRequestBody(request: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        request.on("data", (chunk) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        request.on("error", reject);
        request.on("end", () => {
            resolve(Buffer.concat(chunks).toString("utf-8"));
        });
    });
}

async function runCli(
    payload: Record<string, unknown>,
    options: { cwd: string; homeDir: string },
): Promise<{ json: any; stderr: string }> {
    const { stdout, stderr } = await execFileAsync(process.execPath, [distCli, JSON.stringify(payload)], {
        cwd: options.cwd,
        env: buildCliEnv(options.homeDir),
    });

    return {
        json: JSON.parse(stdout),
        stderr,
    };
}
