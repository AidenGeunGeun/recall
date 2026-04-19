import { execFile } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { promisify } from "util";
import { afterEach, describe, expect, test } from "vitest";
import { fileURLToPath } from "url";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const distCli = join(packageRoot, "dist", "cli.js");

afterEach(() => {
    while (tempDirs.length > 0) {
        const directory = tempDirs.pop();
        if (directory) {
            rmSync(directory, { recursive: true, force: true });
        }
    }
});

describe("cli", () => {
    test("returns a valid status envelope when journal_root is provided", async () => {
        const journalRoot = mkdtempSync(join(tmpdir(), "recall-cli-"));
        tempDirs.push(journalRoot);

        const { stdout } = await execFileAsync(process.execPath, [distCli, JSON.stringify({ intent: "status", journal_root: journalRoot })], {
            cwd: packageRoot,
        });

        expect(JSON.parse(stdout)).toMatchObject({
            ok: true,
            files_indexed: 0,
            chunks_indexed: 0,
            journal_root: journalRoot,
        });
    });

    test("returns NO_JOURNAL when status has no journal root yet", async () => {
        // Use an empty package-root override so the user's live config.jsonc doesn't leak in.
        const emptyPackageRoot = mkdtempSync(join(tmpdir(), "recall-pkg-"));
        tempDirs.push(emptyPackageRoot);

        const { stdout } = await execFileAsync(process.execPath, [distCli, JSON.stringify({ intent: "status" })], {
            cwd: packageRoot,
            env: { ...process.env, RECALL_PACKAGE_ROOT: emptyPackageRoot },
        });

        expect(JSON.parse(stdout)).toEqual({
            ok: false,
            error: {
                code: "NO_JOURNAL",
                message: "No journal root configured. Pass journal_root or add it to config.jsonc.",
            },
        });
    });
});
