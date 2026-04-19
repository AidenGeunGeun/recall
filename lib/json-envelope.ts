import type { JsonError } from "./types.js";

export interface JsonErrorEnvelope {
    ok: false;
    error: JsonError;
}

export type JsonSuccessEnvelope<T extends object> = { ok: true } & T;

export type JsonEnvelope<T extends object> = JsonSuccessEnvelope<T> | JsonErrorEnvelope;

export function buildSuccessEnvelope<T extends object>(payload: T): JsonSuccessEnvelope<T> {
    return {
        ok: true,
        ...payload,
    };
}

export function buildErrorEnvelope(error: JsonError): JsonErrorEnvelope {
    return {
        ok: false,
        error,
    };
}

export function isJsonEnvelopeError(value: unknown): value is JsonErrorEnvelope {
    return Boolean(
        value &&
            typeof value === "object" &&
            "ok" in value &&
            (value as { ok?: unknown }).ok === false &&
            "error" in value,
    );
}
