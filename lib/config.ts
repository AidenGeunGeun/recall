import { existsSync, readFileSync } from "fs";
import { homedir } from "os";
import { join, resolve } from "path";
import { RecallError } from "./errors.js";
import type { LoadedEnv, RecallConfig, RecallConfigOverrides, RecallConfigPaths } from "./types.js";

export const DEFAULT_RECALL_CONFIG: RecallConfig = {
    provider: "omlx",
    model: "Qwen3-Embedding-4B-4bit-DWQ",
    dimensions: 2560,
    omlx: {
        base_url: "http://localhost:8000",
    },
    openrouter: {
        base_url: "https://openrouter.ai/api/v1",
    },
    chunking: {
        target_tokens: 500,
        max_tokens: 1000,
        min_tokens: 100,
    },
    query_instruction:
        "Instruct: Given a query, retrieve relevant journal entries that answer it\nQuery:",
};

export const SCOPE_CONFIG_TEMPLATE = `{
    // Optional per-scope overrides for this repository.
    // Omit keys to use ~/.config/recall/config.jsonc or the built-in defaults.
    // Example:
    // "provider": "omlx",
    // "model": "Qwen3-Embedding-4B-4bit-DWQ",
    // "chunking": {
    //     "target_tokens": 500,
    //     "max_tokens": 1000,
    //     "min_tokens": 100
    // },
    // "query_instruction": "Instruct: Given a query, retrieve relevant journal entries that answer it\\nQuery:"
}
`;

export interface LoadedRecallConfig {
    config: RecallConfig;
    configPaths: RecallConfigPaths;
}

interface ConfigLayer {
    exists: boolean;
    config: RecallConfigOverrides;
}

export function resolveHomeDirectory(): string {
    return process.env.HOME?.trim() || process.env.USERPROFILE?.trim() || homedir();
}

export function getGlobalConfigPath(homeDir = resolveHomeDirectory()): string {
    return join(homeDir, ".config", "recall", "config.jsonc");
}

export function getGlobalEnvPath(homeDir = resolveHomeDirectory()): string {
    return join(homeDir, ".config", "recall", ".env");
}

export function getScopeConfigPath(scope: string): string {
    return join(resolve(scope), ".recall", "config.jsonc");
}

export function loadRecallEnv(homeDir = resolveHomeDirectory()): LoadedEnv {
    const envPath = getGlobalEnvPath(homeDir);
    if (!existsSync(envPath)) {
        return {};
    }

    const loaded: LoadedEnv = {};
    const lines = readFileSync(envPath, "utf-8").split("\n");
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) {
            continue;
        }

        const eqIdx = trimmed.indexOf("=");
        if (eqIdx === -1) {
            continue;
        }

        const key = trimmed.slice(0, eqIdx).trim();
        const value = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
        if (key === "OPENROUTER_API_KEY") {
            loaded.OPENROUTER_API_KEY = value;
        }
        if (key === "OMLX_API_KEY") {
            loaded.OMLX_API_KEY = value;
        }
    }

    return loaded;
}

export function loadRecallConfig(scope: string, overrides: RecallConfigOverrides = {}): LoadedRecallConfig {
    const resolvedScope = resolve(scope);
    const globalPath = getGlobalConfigPath();
    const scopePath = getScopeConfigPath(resolvedScope);
    const globalLayer = readConfigLayer(globalPath);
    const scopeLayer = readConfigLayer(scopePath);

    return {
        config: mergeConfig(DEFAULT_RECALL_CONFIG, globalLayer.config, scopeLayer.config, overrides),
        configPaths: {
            global: { path: globalPath, exists: globalLayer.exists },
            scope: { path: scopePath, exists: scopeLayer.exists },
        },
    };
}

export function getProviderBaseUrl(config: RecallConfig): string {
    return config.provider === "omlx" ? config.omlx.base_url : config.openrouter.base_url;
}

export function hasRequiredProviderSecrets(config: RecallConfig, env: LoadedEnv): boolean {
    if (config.provider === "openrouter") {
        return Boolean(env.OPENROUTER_API_KEY?.trim());
    }
    return true;
}

export function getProviderApiKey(config: RecallConfig, env: LoadedEnv): string | undefined {
    if (config.provider === "openrouter") {
        return env.OPENROUTER_API_KEY?.trim() || undefined;
    }
    return env.OMLX_API_KEY?.trim() || undefined;
}

function readConfigLayer(configPath: string): ConfigLayer {
    if (!existsSync(configPath)) {
        return {
            exists: false,
            config: {},
        };
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(stripJsonComments(readFileSync(configPath, "utf-8")));
    } catch {
        throw new RecallError("INVALID_INPUT", `Invalid JSONC in ${configPath}.`);
    }

    return {
        exists: true,
        config: normalizeConfigLayer(parsed, configPath),
    };
}

function normalizeConfigLayer(value: unknown, configPath: string): RecallConfigOverrides {
    if (!isPlainObject(value)) {
        throw new RecallError("INVALID_INPUT", `Invalid config object in ${configPath}.`);
    }

    const layer: RecallConfigOverrides = {};

    if ("provider" in value) {
        const provider = value.provider;
        if (provider !== "omlx" && provider !== "openrouter") {
            throw new RecallError("INVALID_INPUT", `Invalid provider in ${configPath}.`);
        }
        layer.provider = provider;
    }

    if ("model" in value) {
        if (typeof value.model !== "string") {
            throw new RecallError("INVALID_INPUT", `Invalid model in ${configPath}.`);
        }
        layer.model = value.model;
    }

    if ("dimensions" in value) {
        if (!isPositiveInteger(value.dimensions)) {
            throw new RecallError("INVALID_INPUT", `Invalid dimensions in ${configPath}.`);
        }
        layer.dimensions = value.dimensions;
    }

    if ("omlx" in value) {
        layer.omlx = normalizeBaseUrlConfig(value.omlx, configPath, "omlx");
    }

    if ("openrouter" in value) {
        layer.openrouter = normalizeBaseUrlConfig(value.openrouter, configPath, "openrouter");
    }

    if ("chunking" in value) {
        layer.chunking = normalizeChunkingConfig(value.chunking, configPath);
    }

    if ("query_instruction" in value) {
        if (typeof value.query_instruction !== "string") {
            throw new RecallError("INVALID_INPUT", `Invalid query_instruction in ${configPath}.`);
        }
        layer.query_instruction = value.query_instruction;
    }

    return layer;
}

function normalizeBaseUrlConfig(
    value: unknown,
    configPath: string,
    label: "omlx" | "openrouter",
): { base_url?: string } {
    if (!isPlainObject(value)) {
        throw new RecallError("INVALID_INPUT", `Invalid ${label} config in ${configPath}.`);
    }

    const result: { base_url?: string } = {};
    if ("base_url" in value) {
        if (typeof value.base_url !== "string") {
            throw new RecallError("INVALID_INPUT", `Invalid ${label}.base_url in ${configPath}.`);
        }
        result.base_url = value.base_url;
    }
    return result;
}

function normalizeChunkingConfig(value: unknown, configPath: string): Partial<RecallConfig["chunking"]> {
    if (!isPlainObject(value)) {
        throw new RecallError("INVALID_INPUT", `Invalid chunking config in ${configPath}.`);
    }

    const result: Partial<RecallConfig["chunking"]> = {};
    if ("target_tokens" in value) {
        if (!isPositiveInteger(value.target_tokens)) {
            throw new RecallError("INVALID_INPUT", `Invalid chunking.target_tokens in ${configPath}.`);
        }
        result.target_tokens = value.target_tokens;
    }
    if ("max_tokens" in value) {
        if (!isPositiveInteger(value.max_tokens)) {
            throw new RecallError("INVALID_INPUT", `Invalid chunking.max_tokens in ${configPath}.`);
        }
        result.max_tokens = value.max_tokens;
    }
    if ("min_tokens" in value) {
        if (!isPositiveInteger(value.min_tokens)) {
            throw new RecallError("INVALID_INPUT", `Invalid chunking.min_tokens in ${configPath}.`);
        }
        result.min_tokens = value.min_tokens;
    }

    return result;
}

function mergeConfig(base: RecallConfig, ...layers: RecallConfigOverrides[]): RecallConfig {
    const merged: RecallConfig = {
        provider: base.provider,
        model: base.model,
        dimensions: base.dimensions,
        omlx: { ...base.omlx },
        openrouter: { ...base.openrouter },
        chunking: { ...base.chunking },
        query_instruction: base.query_instruction,
    };

    for (const layer of layers) {
        if (layer.provider !== undefined) {
            merged.provider = layer.provider;
        }
        if (layer.model !== undefined) {
            merged.model = layer.model;
        }
        if (layer.dimensions !== undefined) {
            merged.dimensions = layer.dimensions;
        }
        if (layer.omlx?.base_url !== undefined) {
            merged.omlx.base_url = layer.omlx.base_url;
        }
        if (layer.openrouter?.base_url !== undefined) {
            merged.openrouter.base_url = layer.openrouter.base_url;
        }
        if (layer.chunking?.target_tokens !== undefined) {
            merged.chunking.target_tokens = layer.chunking.target_tokens;
        }
        if (layer.chunking?.max_tokens !== undefined) {
            merged.chunking.max_tokens = layer.chunking.max_tokens;
        }
        if (layer.chunking?.min_tokens !== undefined) {
            merged.chunking.min_tokens = layer.chunking.min_tokens;
        }
        if (layer.query_instruction !== undefined) {
            merged.query_instruction = layer.query_instruction;
        }
    }

    return merged;
}

function stripJsonComments(source: string): string {
    let result = "";
    let inString = false;
    let stringQuote = "";
    for (let index = 0; index < source.length; index += 1) {
        const current = source[index] ?? "";
        const next = source[index + 1] ?? "";

        if (inString) {
            result += current;
            if (current === stringQuote && source[index - 1] !== "\\") {
                inString = false;
                stringQuote = "";
            }
            continue;
        }

        if ((current === '"' || current === "'") && source[index - 1] !== "\\") {
            inString = true;
            stringQuote = current;
            result += current;
            continue;
        }

        if (current === "/" && next === "/") {
            while (index < source.length && source[index] !== "\n") {
                index += 1;
            }
            result += "\n";
            continue;
        }

        if (current === "/" && next === "*") {
            index += 2;
            while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
                index += 1;
            }
            index += 1;
            continue;
        }

        result += current;
    }

    return result.replace(/,\s*([}\]])/g, "$1");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value > 0;
}
