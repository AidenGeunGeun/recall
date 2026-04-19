import { describe, expect, test } from "vitest";
import { chunkMarkdown } from "../lib/chunker.js";

const baseOptions = {
    target_tokens: 12,
    max_tokens: 18,
    min_tokens: 1,
};

describe("chunkMarkdown", () => {
    test("splits by H2 headings and preserves heading metadata", () => {
        const content = [
            "Intro line.",
            "",
            "## First decision",
            "Alpha paragraph for the first section.",
            "",
            "## Second decision",
            "Beta paragraph for the second section.",
        ].join("\n");

        const chunks = chunkMarkdown(content, { ...baseOptions, max_tokens: 100, target_tokens: 50 });

        expect(chunks).toEqual([
            {
                heading: null,
                start_line: 1,
                end_line: 2,
                text: "Intro line.",
            },
            {
                heading: "First decision",
                start_line: 3,
                end_line: 5,
                text: "Alpha paragraph for the first section.",
            },
            {
                heading: "Second decision",
                start_line: 6,
                end_line: 7,
                text: "Beta paragraph for the second section.",
            },
        ]);
    });

    test("splits oversized sections at paragraph boundaries", () => {
        const content = [
            "## Weekly review",
            "First paragraph has enough content to stand alone in the first chunk.",
            "",
            "Second paragraph also carries enough detail to split cleanly.",
            "",
            "Third paragraph rounds out the section with another block of text.",
        ].join("\n");

        const chunks = chunkMarkdown(content, {
            target_tokens: 24,
            max_tokens: 30,
            min_tokens: 1,
        });

        expect(chunks).toHaveLength(3);
        expect(chunks[0]).toMatchObject({
            heading: "Weekly review",
            start_line: 1,
            end_line: 2,
            text: "First paragraph has enough content to stand alone in the first chunk.",
        });
        expect(chunks[1]).toMatchObject({
            heading: "Weekly review",
            start_line: 4,
            end_line: 4,
            text: "Second paragraph also carries enough detail to split cleanly.",
        });
        expect(chunks[2]).toMatchObject({
            heading: "Weekly review",
            start_line: 6,
            end_line: 6,
            text: "Third paragraph rounds out the section with another block of text.",
        });
    });

    test("merges undersized chunks forward and keeps the earlier heading", () => {
        const content = [
            "## Tiny note",
            "Short.",
            "",
            "## Larger note",
            "This section has enough words to absorb the short chunk before it.",
        ].join("\n");

        const chunks = chunkMarkdown(content, {
            target_tokens: 100,
            max_tokens: 100,
            min_tokens: 10,
        });

        expect(chunks).toEqual([
            {
                heading: "Tiny note",
                start_line: 1,
                end_line: 5,
                text: "Short.\n\nThis section has enough words to absorb the short chunk before it.",
            },
        ]);
    });

    test("returns no chunks for an empty file", () => {
        expect(chunkMarkdown("   \n\n", baseOptions)).toEqual([]);
    });

    test("treats files without headings as a single chunk", () => {
        const content = [
            "One continuous entry.",
            "It has no headings, so it stays whole.",
        ].join("\n");

        expect(chunkMarkdown(content, { ...baseOptions, target_tokens: 100, max_tokens: 100 })).toEqual([
            {
                heading: null,
                start_line: 1,
                end_line: 2,
                text: content,
            },
        ]);
    });
});
