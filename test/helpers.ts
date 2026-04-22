import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

export function createTempDir(prefix: string, tempDirs: string[]): string {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
    tempDirs.push(directory);
    return directory;
}

export function createScopeRoot(prefix: string, tempDirs: string[]): string {
    const scopeRoot = createTempDir(prefix, tempDirs);
    mkdirSync(getJournalRoot(scopeRoot), { recursive: true });
    return scopeRoot;
}

export function getJournalRoot(scopeRoot: string): string {
    return join(scopeRoot, "memory", "journal");
}

export function writeGlobalConfig(homeDir: string, config: Record<string, unknown> | string): string {
    const directory = join(homeDir, ".config", "recall");
    mkdirSync(directory, { recursive: true });
    const filePath = join(directory, "config.jsonc");
    writeFileSync(filePath, typeof config === "string" ? config : `${JSON.stringify(config, null, 4)}\n`, "utf-8");
    return filePath;
}

export function writeGlobalEnv(homeDir: string, content: string): string {
    const directory = join(homeDir, ".config", "recall");
    mkdirSync(directory, { recursive: true });
    const filePath = join(directory, ".env");
    writeFileSync(filePath, content, "utf-8");
    return filePath;
}

export function writeScopeConfig(scopeRoot: string, config: Record<string, unknown> | string): string {
    const directory = join(scopeRoot, ".recall");
    mkdirSync(directory, { recursive: true });
    const filePath = join(directory, "config.jsonc");
    writeFileSync(filePath, typeof config === "string" ? config : `${JSON.stringify(config, null, 4)}\n`, "utf-8");
    return filePath;
}

export function buildCliEnv(homeDir: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    return {
        ...process.env,
        HOME: homeDir,
        USERPROFILE: homeDir,
        ...extra,
    };
}
