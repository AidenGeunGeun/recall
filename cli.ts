#!/usr/bin/env node

import { existsSync, readFileSync, statSync } from "fs";
import { dirname, isAbsolute, join } from "path";
import { fileURLToPath } from "url";
import { getProviderApiKey, getProviderBaseUrl, hasRequiredProviderSecrets, loadRecallConfig, persistResolvedConfig } from "./lib/config.js";
import { closeRecallDatabase, openRecallDatabase } from "./lib/db.js";
import { createEmbeddingClient } from "./lib/embeddings.js";
import { RecallError, toRecallError } from "./lib/errors.js";
import { buildErrorEnvelope, buildSuccessEnvelope } from "./lib/json-envelope.js";
import { assertProviderLockMatches } from "./lib/provider-lock.js";
import { reindexJournal } from "./lib/reindex.js";
import { searchJournal } from "./lib/search.js";
import { getRecallStatus } from "./lib/status.js";

type CliRequest = Record<string, unknown> & { intent?: unknown };

interface LoadedEnvFile {
    OPENROUTER_API_KEY?: string;
    OMLX_API_KEY?: string;
}

function resolvePackageRoot(): string {
    const override = process.env.RECALL_PACKAGE_ROOT?.trim();
    if (override) {
        return override;
    }

    const moduleDir = dirname(fileURLToPath(import.meta.url));
    return moduleDir.endsWith("/dist") ? join(moduleDir, "..") : moduleDir;
}

function loadEnvFile(): LoadedEnvFile {
    const packageRoot = resolvePackageRoot();
    const envPath = join(packageRoot, ".env");
    const loaded: LoadedEnvFile = {};
    if (!existsSync(envPath)) return loaded;
    const lines = readFileSync(envPath, "utf-8").split("\n");
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        const value = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
        process.env[key] = value;
        if (key === "OPENROUTER_API_KEY") {
            loaded.OPENROUTER_API_KEY = value;
        }
        if (key === "OMLX_API_KEY") {
            loaded.OMLX_API_KEY = value;
        }
    }
    return loaded;
}

const loadedEnv = loadEnvFile();

async function main(): Promise<void> {
    try {
        const request = parseCliRequest(await readRawInput());
        const packageRoot = resolvePackageRoot();
        const loadedConfig = loadRecallConfig(packageRoot, {
            journalRoot: typeof request.journal_root === "string" ? request.journal_root : undefined,
        });
        const { config, configPath } = loadedConfig;

        if (request.intent === "status") {
            const journalRoot = config.journal_root ?? "";
            if (journalRoot.length === 0) {
                printJson(
                    buildErrorEnvelope({
                        code: "NO_JOURNAL",
                        message: "No journal root configured. Pass journal_root or add it to config.jsonc.",
                    }),
                );
                return;
            }

            assertJournalRootExists(journalRoot);

            const db = openRecallDatabase(journalRoot);
            try {
                printJson(
                    buildSuccessEnvelope(getRecallStatus({
                        db,
                        journalRoot,
                        configPath,
                    })),
                );
                return;
            } finally {
                closeRecallDatabase(db);
            }
        }

        if (request.intent === "search") {
            const journalRoot = config.journal_root ?? "";
            const query = typeof request.query === "string" ? request.query : "";
            if (journalRoot.length === 0) {
                printJson(
                    buildErrorEnvelope({
                        code: "NO_JOURNAL",
                        message: "No journal root configured. Pass journal_root or add it to config.jsonc.",
                    }),
                );
                return;
            }

            assertJournalRootExists(journalRoot);

            if (query.trim().length === 0) {
                printJson(
                    buildErrorEnvelope({
                        code: "INVALID_INPUT",
                        message: "search requires a non-empty query string.",
                    }),
                );
                return;
            }

            if (!hasRequiredProviderSecrets(config, loadedEnv)) {
                throw new RecallError("NO_PROVIDER", "No provider credentials configured for the active provider.");
            }

            const db = openRecallDatabase(journalRoot);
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
                    journalRoot,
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
                persistResolvedConfig({
                    packageRoot,
                    current: config,
                    existed: loadedConfig.exists,
                    observedDimensions: embeddingClient.dims(),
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

        if (request.intent === "reindex") {
            const journalRoot = config.journal_root ?? "";
            if (journalRoot.length === 0) {
                printJson(
                    buildErrorEnvelope({
                        code: "NO_JOURNAL",
                        message: "No journal root configured. Pass journal_root or add it to config.jsonc.",
                    }),
                );
                return;
            }

            assertJournalRootExists(journalRoot);

            if (!hasRequiredProviderSecrets(config, loadedEnv)) {
                throw new RecallError("NO_PROVIDER", "No provider credentials configured for the active provider.");
            }

            const db = openRecallDatabase(journalRoot);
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
                    journalRoot,
                    chunking: config.chunking,
                    embeddingClient,
                    providerConfig: {
                        provider: config.provider,
                        model: config.model,
                        dimensions: config.dimensions,
                    },
                    full: request.full === true,
                });
                persistResolvedConfig({
                    packageRoot,
                    current: config,
                    existed: loadedConfig.exists,
                    observedDimensions: embeddingClient.dims(),
                });
                printJson(
                    buildSuccessEnvelope(result),
                );
                return;
            } finally {
                closeRecallDatabase(db);
            }
        }

        printJson(
            buildErrorEnvelope({
                code: "INVALID_INPUT",
                message: "Unknown intent.",
            }),
        );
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

    return JSON.parse(raw) as CliRequest;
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

function printJson(value: unknown): void {
    process.stdout.write(`${JSON.stringify(value)}\n`);
}

function assertJournalRootExists(journalRoot: string): void {
    if (!isAbsolute(journalRoot)) {
        throw new RecallError("INVALID_INPUT", `Journal root must be an absolute path: ${journalRoot}`);
    }

    if (!existsSync(journalRoot)) {
        throw new RecallError("NO_JOURNAL", `Journal root does not exist: ${journalRoot}`);
    }

    if (!statSync(journalRoot).isDirectory()) {
        throw new RecallError("NO_JOURNAL", `Journal root is not a directory: ${journalRoot}`);
    }
}

void main();
