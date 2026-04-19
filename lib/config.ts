import { existsSync, readFileSync, renameSync, writeFileSync } from "fs";
import { join } from "path";
import type { LoadedEnv, RecallConfig } from "./types.js";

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

export interface LoadedRecallConfig {
    config: RecallConfig;
    configPath: string;
    exists: boolean;
}

export function loadRecallConfig(packageRoot: string, overrides: { journalRoot?: string } = {}): LoadedRecallConfig {
    const configPath = join(packageRoot, "config.jsonc");
    if (!existsSync(configPath)) {
        return {
            config: {
                ...DEFAULT_RECALL_CONFIG,
                journal_root: overrides.journalRoot,
            },
            configPath,
            exists: false,
        };
    }

    const parsed = JSON.parse(stripJsonComments(readFileSync(configPath, "utf-8"))) as Partial<RecallConfig>;
    return {
        config: mergeConfig(DEFAULT_RECALL_CONFIG, parsed, overrides),
        configPath,
        exists: true,
    };
}

export function writeRecallConfig(packageRoot: string, config: RecallConfig): void {
    const configPath = join(packageRoot, "config.jsonc");
    const tempPath = `${configPath}.tmp`;
    writeFileSync(tempPath, `${JSON.stringify(config, null, 4)}\n`, "utf-8");
    renameSync(tempPath, configPath);
}

export function persistResolvedConfig(options: {
    packageRoot: string;
    current: RecallConfig;
    existed: boolean;
    observedDimensions?: number;
}): RecallConfig {
    const nextConfig: RecallConfig = {
        ...options.current,
        dimensions: options.observedDimensions ?? options.current.dimensions,
    };

    if (!options.existed || nextConfig.dimensions !== options.current.dimensions) {
        writeRecallConfig(options.packageRoot, nextConfig);
    }

    return nextConfig;
}

export function getProviderBaseUrl(config: RecallConfig): string {
    return config.provider === "omlx" ? config.omlx.base_url : config.openrouter.base_url;
}

export function hasRequiredProviderSecrets(config: RecallConfig, env: LoadedEnv): boolean {
    if (config.provider === "openrouter") {
        return Boolean(env.OPENROUTER_API_KEY?.trim());
    }
    // oMLX can run with or without an API key. If the server has one configured, recall
    // passes it through; if not, requests go unauthenticated and the server accepts them.
    return true;
}

export function getProviderApiKey(config: RecallConfig, env: LoadedEnv): string | undefined {
    if (config.provider === "openrouter") {
        return env.OPENROUTER_API_KEY?.trim() || undefined;
    }
    return env.OMLX_API_KEY?.trim() || undefined;
}

function mergeConfig(base: RecallConfig, parsed: Partial<RecallConfig>, overrides: { journalRoot?: string }): RecallConfig {
    return {
        provider: parsed.provider ?? base.provider,
        model: parsed.model ?? base.model,
        dimensions: parsed.dimensions ?? base.dimensions,
        omlx: {
            base_url: parsed.omlx?.base_url ?? base.omlx.base_url,
        },
        openrouter: {
            base_url: parsed.openrouter?.base_url ?? base.openrouter.base_url,
        },
        journal_root: overrides.journalRoot ?? parsed.journal_root ?? base.journal_root,
        chunking: {
            target_tokens: parsed.chunking?.target_tokens ?? base.chunking.target_tokens,
            max_tokens: parsed.chunking?.max_tokens ?? base.chunking.max_tokens,
            min_tokens: parsed.chunking?.min_tokens ?? base.chunking.min_tokens,
        },
        query_instruction: parsed.query_instruction ?? base.query_instruction,
    };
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
