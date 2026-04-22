#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { SCOPE_CONFIG_TEMPLATE, getProviderApiKey, getProviderBaseUrl, getScopeConfigPath, hasRequiredProviderSecrets, loadRecallConfig, loadRecallEnv } from "./lib/config.js";
import { closeRecallDatabase, openRecallDatabase } from "./lib/db.js";
import { createEmbeddingClient } from "./lib/embeddings.js";
import { RecallError, toRecallError } from "./lib/errors.js";
import { buildErrorEnvelope, buildSuccessEnvelope } from "./lib/json-envelope.js";
import { assertProviderLockMatches } from "./lib/provider-lock.js";
import { reindexJournal } from "./lib/reindex.js";
import { searchJournal } from "./lib/search.js";
import { getRecallStatus } from "./lib/status.js";
import type { RecallConfigOverrides, RecallIntent } from "./lib/types.js";

type CliRequest = Record<string, unknown> & { intent?: unknown };

const CONFIG_OVERRIDE_FIELDS = ["provider", "model", "dimensions", "omlx", "openrouter", "chunking", "query_instruction"];
const ALLOWED_REQUEST_FIELDS: Record<RecallIntent, Set<string>> = {
    init: new Set(["intent"]),
    status: new Set(["intent"]),
    search: new Set(["intent", "query", "limit", "min_score", ...CONFIG_OVERRIDE_FIELDS]),
    reindex: new Set(["intent", "full", ...CONFIG_OVERRIDE_FIELDS]),
};
const SCOPE_GITIGNORE = "index.db\n";

async function main(): Promise<void> {
    try {
        const request = parseCliRequest(await readRawInput());
        const intent = parseIntent(request.intent);
        validateRequestFields(intent, request);

        const scope = resolve(process.cwd());
        if (intent === "init") {
            printJson(buildSuccessEnvelope(initScope(scope)));
            return;
        }

        const memoryRoot = getScopeMemoryRoot(scope);
        assertMemoryRootExists(memoryRoot);

        const loadedEnv = loadRecallEnv();
        const { config, configPaths } = loadRecallConfig(scope, getRequestConfigOverrides(request));

        if (intent === "status") {
            const db = openRecallDatabase(scope);
            try {
                printJson(
                    buildSuccessEnvelope(getRecallStatus({
                        db,
                        scope,
                        memoryRoot,
                        configPaths,
                    })),
                );
                return;
            } finally {
                closeRecallDatabase(db);
            }
        }

        if (intent === "search") {
            const query = typeof request.query === "string" ? request.query : "";
            if (query.trim().length === 0) {
                throw new RecallError("INVALID_INPUT", "search requires a non-empty query string.");
            }

            if (!hasRequiredProviderSecrets(config, loadedEnv)) {
                throw new RecallError("NO_PROVIDER", "No provider credentials configured for the active provider.");
            }

            const db = openRecallDatabase(scope);
            try {
                assertProviderLockMatches(db, config);
                const embeddingClient = createEmbeddingClient({
                    provider: config.provider,
                    model: config.model,
                    dimensions: config.dimensions,
                    baseUrl: getProviderBaseUrl(config),
                    apiKey: getProviderApiKey(config, loadedEnv),
                });
                const hits = await searchJournal({
                    db,
                    journalRoot: memoryRoot,
                    query,
                    limit: coerceLimit(request.limit),
                    minScore: coerceMinScore(request.min_score),
                    chunking: config.chunking,
                    embeddingClient,
                    providerConfig: {
                        provider: config.provider,
                        model: config.model,
                        dimensions: config.dimensions,
                    },
                    queryInstruction: config.query_instruction,
                });

                printJson(
                    buildSuccessEnvelope({
                        hits,
                        provider: config.provider,
                        model: config.model,
                    }),
                );
                return;
            } finally {
                closeRecallDatabase(db);
            }
        }

        if (!hasRequiredProviderSecrets(config, loadedEnv)) {
            throw new RecallError("NO_PROVIDER", "No provider credentials configured for the active provider.");
        }

        const db = openRecallDatabase(scope);
        try {
            if (request.full !== true) {
                assertProviderLockMatches(db, config);
            }
            const embeddingClient = createEmbeddingClient({
                provider: config.provider,
                model: config.model,
                dimensions: config.dimensions,
                baseUrl: getProviderBaseUrl(config),
                apiKey: getProviderApiKey(config, loadedEnv),
            });
            const result = await reindexJournal({
                db,
                journalRoot: memoryRoot,
                chunking: config.chunking,
                embeddingClient,
                providerConfig: {
                    provider: config.provider,
                    model: config.model,
                    dimensions: config.dimensions,
                },
                full: request.full === true,
            });
            printJson(buildSuccessEnvelope(result));
        } finally {
            closeRecallDatabase(db);
        }
    } catch (error) {
        const recallError = toRecallError(error, error instanceof RecallError ? error.code : "INVALID_INPUT");
        printJson(
            buildErrorEnvelope({
                code: recallError.code,
                message: recallError.message,
                details: recallError.details,
            }),
        );
    }
}

async function readRawInput(): Promise<string> {
    if (process.argv[2]) {
        return process.argv[2];
    }

    return await new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        process.stdin.on("data", (chunk) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        process.stdin.on("error", reject);
        process.stdin.on("end", () => {
            resolve(Buffer.concat(chunks).toString("utf-8"));
        });
    });
}

function parseCliRequest(raw: string): CliRequest {
    if (!raw.trim()) {
        throw new Error("Expected a JSON request as argv[2] or stdin.");
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new RecallError("INVALID_INPUT", "Request body must be a JSON object.");
    }
    return parsed as CliRequest;
}

function parseIntent(value: unknown): RecallIntent {
    if (value === "search" || value === "reindex" || value === "status" || value === "init") {
        return value;
    }
    throw new RecallError("INVALID_INPUT", "Unknown intent.");
}

function validateRequestFields(intent: RecallIntent, request: CliRequest): void {
    const allowed = ALLOWED_REQUEST_FIELDS[intent];
    const unknownFields = Object.keys(request).filter((key) => !allowed.has(key));
    if (unknownFields.length > 0) {
        throw new RecallError("INVALID_INPUT", `Unknown request fields for ${intent}: ${unknownFields.join(", ")}.`);
    }
}

function getScopeMemoryRoot(scope: string): string {
    return join(scope, "memory", "journal");
}

function assertMemoryRootExists(memoryRoot: string): void {
    if (!existsSync(memoryRoot) || !statSync(memoryRoot).isDirectory()) {
        throw new RecallError(
            "NO_MEMORY",
            "Expected ./memory/journal/ in the current directory. Run {\"intent\":\"init\"} to scaffold it.",
        );
    }
}

function initScope(scope: string): { scope: string; created: string[]; existing: string[] } {
    const created: string[] = [];
    const existing: string[] = [];
    const memoryRoot = getScopeMemoryRoot(scope);
    const recallDir = join(scope, ".recall");
    const scopeConfigPath = getScopeConfigPath(scope);
    const gitignorePath = join(recallDir, ".gitignore");

    ensureDirectory(memoryRoot, "./memory/journal/", created, existing);
    ensureDirectory(recallDir, "./.recall/", created, existing);
    ensureFile(scopeConfigPath, SCOPE_CONFIG_TEMPLATE, "./.recall/config.jsonc", created, existing);
    ensureFile(gitignorePath, SCOPE_GITIGNORE, "./.recall/.gitignore", created, existing);

    return {
        scope,
        created,
        existing,
    };
}

function ensureDirectory(path: string, label: string, created: string[], existing: string[]): void {
    if (existsSync(path)) {
        if (!statSync(path).isDirectory()) {
            throw new RecallError("INVALID_INPUT", `${label} exists but is not a directory.`);
        }
        existing.push(label);
        return;
    }

    mkdirSync(path, { recursive: true });
    created.push(label);
}

function ensureFile(path: string, content: string, label: string, created: string[], existing: string[]): void {
    if (existsSync(path)) {
        if (!statSync(path).isFile()) {
            throw new RecallError("INVALID_INPUT", `${label} exists but is not a file.`);
        }
        existing.push(label);
        return;
    }

    writeFileSync(path, content, "utf-8");
    created.push(label);
}

function getRequestConfigOverrides(request: CliRequest): RecallConfigOverrides {
    const overrides: RecallConfigOverrides = {};

    if (request.provider !== undefined) {
        if (request.provider !== "omlx" && request.provider !== "openrouter") {
            throw new RecallError("INVALID_INPUT", "provider must be \"omlx\" or \"openrouter\".");
        }
        overrides.provider = request.provider;
    }

    if (request.model !== undefined) {
        if (typeof request.model !== "string") {
            throw new RecallError("INVALID_INPUT", "model must be a string.");
        }
        overrides.model = request.model;
    }

    if (request.dimensions !== undefined) {
        if (!isPositiveInteger(request.dimensions)) {
            throw new RecallError("INVALID_INPUT", "dimensions must be a positive integer.");
        }
        overrides.dimensions = request.dimensions;
    }

    if (request.omlx !== undefined) {
        overrides.omlx = parseBaseUrlOverride(request.omlx, "omlx");
    }

    if (request.openrouter !== undefined) {
        overrides.openrouter = parseBaseUrlOverride(request.openrouter, "openrouter");
    }

    if (request.chunking !== undefined) {
        overrides.chunking = parseChunkingOverride(request.chunking);
    }

    if (request.query_instruction !== undefined) {
        if (typeof request.query_instruction !== "string") {
            throw new RecallError("INVALID_INPUT", "query_instruction must be a string.");
        }
        overrides.query_instruction = request.query_instruction;
    }

    return overrides;
}

function parseBaseUrlOverride(value: unknown, label: "omlx" | "openrouter"): { base_url?: string } {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new RecallError("INVALID_INPUT", `${label} must be an object.`);
    }

    const baseUrl = (value as { base_url?: unknown }).base_url;
    if (baseUrl !== undefined && typeof baseUrl !== "string") {
        throw new RecallError("INVALID_INPUT", `${label}.base_url must be a string.`);
    }

    return {
        base_url: baseUrl,
    };
}

function parseChunkingOverride(value: unknown): RecallConfigOverrides["chunking"] {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new RecallError("INVALID_INPUT", "chunking must be an object.");
    }

    const chunking = value as { target_tokens?: unknown; max_tokens?: unknown; min_tokens?: unknown };
    const parsed: RecallConfigOverrides["chunking"] = {};

    if (chunking.target_tokens !== undefined) {
        if (!isPositiveInteger(chunking.target_tokens)) {
            throw new RecallError("INVALID_INPUT", "chunking.target_tokens must be a positive integer.");
        }
        parsed.target_tokens = chunking.target_tokens;
    }

    if (chunking.max_tokens !== undefined) {
        if (!isPositiveInteger(chunking.max_tokens)) {
            throw new RecallError("INVALID_INPUT", "chunking.max_tokens must be a positive integer.");
        }
        parsed.max_tokens = chunking.max_tokens;
    }

    if (chunking.min_tokens !== undefined) {
        if (!isPositiveInteger(chunking.min_tokens)) {
            throw new RecallError("INVALID_INPUT", "chunking.min_tokens must be a positive integer.");
        }
        parsed.min_tokens = chunking.min_tokens;
    }

    return parsed;
}

function coerceLimit(value: unknown): number {
    if (typeof value !== "number" || !Number.isInteger(value)) {
        return 5;
    }
    return Math.max(1, Math.min(20, value));
}

function coerceMinScore(value: unknown): number {
    if (typeof value !== "number" || Number.isNaN(value)) {
        return 0;
    }
    return Math.max(0, Math.min(1, value));
}

function isPositiveInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function printJson(value: unknown): void {
    process.stdout.write(`${JSON.stringify(value)}\n`);
}

void main();
