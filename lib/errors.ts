import type { JsonErrorCode } from "./types.js";

export class RecallError extends Error {
    readonly code: JsonErrorCode;
    readonly details?: Record<string, unknown>;

    constructor(code: JsonErrorCode, message: string, details?: Record<string, unknown>) {
        super(message);
        this.name = "RecallError";
        this.code = code;
        this.details = details;
    }
}

export function toRecallError(error: unknown, fallbackCode: JsonErrorCode): RecallError {
    if (error instanceof RecallError) {
        return error;
    }
    if (error instanceof Error) {
        return new RecallError(classifyErrorCode(error, fallbackCode), error.message);
    }
    return new RecallError(fallbackCode, String(error));
}

function classifyErrorCode(error: Error, fallbackCode: JsonErrorCode): JsonErrorCode {
    const name = error.name.toLowerCase();
    const message = error.message.toLowerCase();

    if (name.includes("sqlite") || message.includes("sql") || message.includes("database")) {
        return "DB_ERROR";
    }

    if (
        message.includes("embedding provider") ||
        message.includes("fetch failed") ||
        message.includes("econnrefused") ||
        message.includes("network") ||
        message.includes("timed out") ||
        message.includes("aborted")
    ) {
        return "PROVIDER_UNREACHABLE";
    }

    return fallbackCode;
}
