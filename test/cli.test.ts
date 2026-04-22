import { execFile } from "child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import { existsSync, readFileSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { promisify } from "util";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { fileURLToPath } from "url";
import { buildCliEnv, createScopeRoot, createTempDir, getJournalRoot, writeGlobalConfig, writeScopeConfig } from "./helpers.js";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const distCli = join(packageRoot, "dist", "cli.js");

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

describe("cli", () => {
    test("returns NO_MEMORY when search runs outside a memory scope", async () => {
        const homeDir = createTempDir("recall-home-", tempDirs);
        const scopeRoot = createTempDir("recall-empty-", tempDirs);

        const result = await runCli({ intent: "search", query: "x" }, { cwd: scopeRoot, homeDir });

        expect(result.json.ok).toBe(false);
        expect(result.json.error.code).toBe("NO_MEMORY");
        expect(result.json.error.message).toContain("./memory/journal/");
        expect(result.json.error.message).toContain('{"intent":"init"}');
    });

    test("init scaffolds the scope, stays idempotent, and status reports zeroed state", async () => {
        const homeDir = createTempDir("recall-home-", tempDirs);
        const scopeRoot = createTempDir("recall-scope-", tempDirs);

        const firstInit = await runCli({ intent: "init" }, { cwd: scopeRoot, homeDir });
        expect(firstInit.stderr).toBe("");
        expect(firstInit.json).toMatchObject({
            ok: true,
            created: [
                "./memory/journal/",
                "./.recall/",
                "./.recall/config.jsonc",
                "./.recall/.gitignore",
            ],
            existing: [],
        });

        const secondInit = await runCli({ intent: "init" }, { cwd: scopeRoot, homeDir });
        expect(secondInit.json).toMatchObject({
            ok: true,
            created: [],
            existing: [
                "./memory/journal/",
                "./.recall/",
                "./.recall/config.jsonc",
                "./.recall/.gitignore",
            ],
        });

        expect(readFileSync(join(scopeRoot, ".recall", ".gitignore"), "utf-8")).toContain("index.db");

        const status = await runCli({ intent: "status" }, { cwd: scopeRoot, homeDir });
        expect(status.json).toMatchObject({
            ok: true,
            scope: scopeRoot,
            memory_root: join(scopeRoot, "memory", "journal"),
            index_path: join(scopeRoot, ".recall", "index.db"),
            files_indexed: 0,
            chunks_indexed: 0,
            provider_lock: null,
            last_reindex: null,
            last_reindex_stats: null,
            config_paths: {
                global: {
                    path: join(homeDir, ".config", "recall", "config.jsonc"),
                    exists: false,
                },
                scope: {
                    path: join(scopeRoot, ".recall", "config.jsonc"),
                    exists: true,
                },
            },
        });
        expect(existsSync(join(scopeRoot, ".recall", "index.db"))).toBe(true);
    });

    test("applies global, then scope, then request config precedence", async () => {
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

        const globalScope = createScopeRoot("recall-global-scope-", tempDirs);
        writeFileSync(join(getJournalRoot(globalScope), "2026-04-20.md"), "## Alpha\nAlpha planning note.", "utf-8");
        const globalSearch = await runCli({ intent: "search", query: "alpha" }, { cwd: globalScope, homeDir });
        expect(globalSearch.json).toMatchObject({
            ok: true,
            provider: "omlx",
            model: "global-model",
        });

        const scopeOverrideScope = createScopeRoot("recall-scope-override-", tempDirs);
        writeFileSync(join(getJournalRoot(scopeOverrideScope), "2026-04-20.md"), "## Alpha\nAlpha planning note.", "utf-8");
        writeScopeConfig(scopeOverrideScope, {
            model: "scope-model",
        });
        const scopeSearch = await runCli({ intent: "search", query: "alpha" }, { cwd: scopeOverrideScope, homeDir });
        expect(scopeSearch.json).toMatchObject({
            ok: true,
            provider: "omlx",
            model: "scope-model",
        });

        const requestOverrideScope = createScopeRoot("recall-request-override-", tempDirs);
        writeFileSync(join(getJournalRoot(requestOverrideScope), "2026-04-20.md"), "## Alpha\nAlpha planning note.", "utf-8");
        writeScopeConfig(requestOverrideScope, {
            model: "scope-model",
        });
        const requestSearch = await runCli(
            {
                intent: "search",
                query: "alpha",
                model: "request-model",
                limit: 1,
            },
            { cwd: requestOverrideScope, homeDir },
        );
        expect(requestSearch.json).toMatchObject({
            ok: true,
            provider: "omlx",
            model: "request-model",
        });
        expect(requestSearch.json.hits).toHaveLength(1);
    });

    test("returns INVALID_INPUT when the global config file is malformed", async () => {
        const homeDir = createTempDir("recall-home-", tempDirs);
        const scopeRoot = createScopeRoot("recall-scope-", tempDirs);
        const globalConfigPath = writeGlobalConfig(homeDir, "{\n");

        const result = await runCli({ intent: "status" }, { cwd: scopeRoot, homeDir });

        expect(result.json).toMatchObject({
            ok: false,
            error: {
                code: "INVALID_INPUT",
            },
        });
        expect(result.json.error.message).toContain(globalConfigPath);
    });

    test("returns INVALID_INPUT when the scope config file is malformed", async () => {
        const homeDir = createTempDir("recall-home-", tempDirs);
        writeGlobalConfig(homeDir, {
            provider: "omlx",
            model: "global-model",
            dimensions: 2,
            omlx: { base_url: serverBaseUrl },
            openrouter: { base_url: "https://openrouter.ai/api/v1" },
            chunking: { target_tokens: 500, max_tokens: 1000, min_tokens: 100 },
        });

        const scopeRoot = createScopeRoot("recall-scope-", tempDirs);
        const scopeConfigPath = writeScopeConfig(scopeRoot, "{\n");

        const result = await runCli({ intent: "status" }, { cwd: scopeRoot, homeDir });

        expect(result.json).toMatchObject({
            ok: false,
            error: {
                code: "INVALID_INPUT",
            },
        });
        expect(result.json.error.message).toContain(scopeConfigPath);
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
    if (normalized.includes("alpha")) {
        return [1, 0];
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
