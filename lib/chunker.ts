import type { ChunkingConfig, RecallChunk } from "./types.js";

export interface ChunkDraft extends Omit<RecallChunk, "path"> {}

interface Section {
    heading: string | null;
    start_line: number;
    end_line: number;
    content_start_line: number;
    lines: string[];
}

interface ParagraphBlock {
    start_line: number;
    end_line: number;
    text: string;
}

export function estimateTokenCount(text: string): number {
    if (text.trim().length === 0) {
        return 0;
    }
    return Math.max(1, Math.ceil(text.length / 3));
}

export function chunkMarkdown(content: string, options: ChunkingConfig): ChunkDraft[] {
    if (content.trim().length === 0) {
        return [];
    }

    const sections = buildSections(content);
    const splitChunks = sections.flatMap((section) => splitSection(section, options));
    return mergeSmallChunks(splitChunks, options.min_tokens);
}

function buildSections(content: string): Section[] {
    const lines = content.split(/\r?\n/);
    const headingIndexes: Array<{ index: number; heading: string }> = [];

    for (let index = 0; index < lines.length; index += 1) {
        const match = /^##(?!#)\s+(.*\S)\s*$/.exec(lines[index] ?? "");
        if (match) {
            headingIndexes.push({
                index,
                heading: match[1],
            });
        }
    }

    if (headingIndexes.length === 0) {
        return [
            {
                heading: null,
                start_line: 1,
                end_line: lines.length,
                content_start_line: 1,
                lines,
            },
        ];
    }

    const sections: Section[] = [];
    const firstHeading = headingIndexes[0];
    if (firstHeading.index > 0) {
        sections.push({
            heading: null,
            start_line: 1,
            end_line: firstHeading.index,
            content_start_line: 1,
            lines: lines.slice(0, firstHeading.index),
        });
    }

    for (let index = 0; index < headingIndexes.length; index += 1) {
        const current = headingIndexes[index];
        const next = headingIndexes[index + 1];
        const endIndex = next ? next.index - 1 : lines.length - 1;
        sections.push({
            heading: current.heading,
            start_line: current.index + 1,
            end_line: endIndex + 1,
            content_start_line: current.index + 2,
            lines: lines.slice(current.index + 1, endIndex + 1),
        });
    }

    return sections;
}

function splitSection(section: Section, options: ChunkingConfig): ChunkDraft[] {
    const text = section.lines.join("\n").trim();
    if (text.length === 0) {
        return [];
    }

    if (estimateTokenCount(text) <= options.max_tokens) {
        return [
            {
                heading: section.heading,
                start_line: section.start_line,
                end_line: section.end_line,
                text,
            },
        ];
    }

    const paragraphBlocks = splitOversizedParagraphs(buildParagraphBlocks(section), options);
    if (paragraphBlocks.length === 0) {
        return [];
    }

    const chunks: ChunkDraft[] = [];
    let currentBlocks: ParagraphBlock[] = [];
    let currentTokens = 0;

    const flush = () => {
        if (currentBlocks.length === 0) {
            return;
        }

        const firstBlock = currentBlocks[0];
        const lastBlock = currentBlocks[currentBlocks.length - 1];
        chunks.push({
            heading: section.heading,
            start_line: chunks.length === 0 ? section.start_line : firstBlock.start_line,
            end_line: lastBlock.end_line,
            text: currentBlocks.map((block) => block.text).join("\n\n").trim(),
        });
        currentBlocks = [];
        currentTokens = 0;
    };

    for (const block of paragraphBlocks) {
        const blockTokens = estimateTokenCount(block.text);
        const exceedsTarget = currentBlocks.length > 0 && currentTokens + blockTokens > options.target_tokens;
        const exceedsMax = currentBlocks.length > 0 && currentTokens + blockTokens > options.max_tokens;

        if (exceedsTarget || exceedsMax) {
            flush();
        }

        currentBlocks.push(block);
        currentTokens += blockTokens;
    }

    flush();
    return chunks;
}

function buildParagraphBlocks(section: Section): ParagraphBlock[] {
    const blocks: ParagraphBlock[] = [];
    let currentLines: string[] = [];
    let currentStart = 0;

    const flush = (endLine: number) => {
        if (currentLines.length === 0) {
            return;
        }
        blocks.push({
            start_line: currentStart,
            end_line: endLine,
            text: currentLines.join("\n").trim(),
        });
        currentLines = [];
        currentStart = 0;
    };

    for (let index = 0; index < section.lines.length; index += 1) {
        const line = section.lines[index] ?? "";
        const absoluteLine = section.content_start_line + index;
        if (line.trim().length === 0) {
            flush(absoluteLine - 1);
            continue;
        }

        if (currentLines.length === 0) {
            currentStart = absoluteLine;
        }
        currentLines.push(line);
    }

    flush(section.end_line);
    return blocks;
}

function splitOversizedParagraphs(blocks: ParagraphBlock[], options: ChunkingConfig): ParagraphBlock[] {
    return blocks.flatMap((block) => splitOversizedParagraph(block, options));
}

function splitOversizedParagraph(block: ParagraphBlock, options: ChunkingConfig): ParagraphBlock[] {
    if (estimateTokenCount(block.text) <= options.max_tokens) {
        return [block];
    }

    const lines = block.text.split("\n");
    const splitBlocks: ParagraphBlock[] = [];
    let currentLines: string[] = [];
    let currentStartLine = block.start_line;
    let currentTokens = 0;

    const pushCurrent = (endLine: number) => {
        if (currentLines.length === 0) {
            return;
        }
        splitBlocks.push({
            start_line: currentStartLine,
            end_line: endLine,
            text: currentLines.join("\n").trim(),
        });
        currentLines = [];
        currentTokens = 0;
    };

    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? "";
        const lineNumber = block.start_line + index;
        const lineTokens = estimateTokenCount(line);

        if (lineTokens > options.max_tokens) {
            pushCurrent(lineNumber - 1);
            splitBlocks.push(...splitLongLine(line, lineNumber, options.target_tokens));
            currentStartLine = lineNumber + 1;
            continue;
        }

        const wouldOverflow = currentLines.length > 0 && currentTokens + lineTokens > options.target_tokens;
        if (wouldOverflow) {
            pushCurrent(lineNumber - 1);
            currentStartLine = lineNumber;
        }

        if (currentLines.length === 0) {
            currentStartLine = lineNumber;
        }
        currentLines.push(line);
        currentTokens += lineTokens;
    }

    pushCurrent(block.end_line);
    return splitBlocks;
}

function splitLongLine(line: string, lineNumber: number, targetTokens: number): ParagraphBlock[] {
    const chunkSize = Math.max(1, targetTokens * 3);
    const parts: ParagraphBlock[] = [];
    for (let index = 0; index < line.length; index += chunkSize) {
        parts.push({
            start_line: lineNumber,
            end_line: lineNumber,
            text: line.slice(index, index + chunkSize).trim(),
        });
    }
    return parts.filter((part) => part.text.length > 0);
}

function mergeSmallChunks(chunks: ChunkDraft[], minTokens: number): ChunkDraft[] {
    const merged = chunks.map((chunk) => ({ ...chunk }));
    let index = 0;

    while (index < merged.length) {
        const current = merged[index];
        const next = merged[index + 1];
        if (!next || estimateTokenCount(current.text) >= minTokens) {
            index += 1;
            continue;
        }

        merged[index] = {
            heading: current.heading,
            start_line: current.start_line,
            end_line: next.end_line,
            text: `${current.text.trim()}\n\n${next.text.trim()}`.trim(),
        };
        merged.splice(index + 1, 1);
    }

    return merged;
}
