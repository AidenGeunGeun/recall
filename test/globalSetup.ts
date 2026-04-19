import { execFileSync } from "child_process";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

export default function globalSetup(): void {
    const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
    execFileSync("npm", ["run", "build"], {
        cwd: repoRoot,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
    });
}
