/**
 * Deck linting: Carve's own diagnostics plus the mistakes a deck source can make
 * that the language itself cannot see.
 *
 * The one that matters most is a mistyped directive. `%% notez` is a perfectly
 * valid Carve comment, so nothing complains - the speaker notes simply never
 * appear, and you find out while presenting.
 *
 * Carve's own diagnostics are NOT part of this: `reveal-carve lint` runs the
 * deck rules below and nothing else. The `check` verb runs `carve lint` and
 * `carve fmt --check` alongside them, which is why the demo gate uses it.
 */

import { readFrontmatter } from './frontmatter.js';
import { splitFrontmatter } from './frontmatter-split.js';

import { DEFAULTS, deckSeparator, hasLegacyDashBoundary, parseSlide, splitSlidesSource } from './slice.js';

// `chapter` is not written by hand: the build step puts it at the head of every
// chapter file so an agenda can list chapters. It is linted as known all the
// same, because linting a directory means linting text the build step wrote.
export const KNOWN_DIRECTIVES = ['class', 'attr', 'notes', 'fragments', 'animate', 'minutes', 'toc', 'chapter'];

const DIRECTIVE_LINE = /^%%\s*([a-z-]+)\s*(:)?/i;

function slideLines(source, separator) {
    const lines = source.split('\n');
    const boundaries = [];
    let position = 0;

    for (const [index, line] of lines.entries()) {
        boundaries.push({ line: index + 1, text: line, offset: position });
        position += line.length + 1;
    }

    return { lines: boundaries, separator };
}

/**
 * The 1-based lines a deck splits on, outside its frontmatter.
 *
 * A legacy `---` boundary may need masking for the 0.1 compatibility setting.
 *
 * @param {string} source
 * @param {{separator?: string}} [options]
 * @returns {Set<number>}
 */
export function separatorLines(source, options = {}) {
    let config = options;
    try {
        config = { ...readFrontmatter(source).options, ...options };
    } catch {
        // The caller reports malformed frontmatter separately.
    }
    const separator = new RegExp(`^(?:${deckSeparator(config)})$`);
    const { block, source: body } = splitFrontmatter(source);
    const skip = block === null ? 0 : source.slice(0, source.length - body.length).split('\n').length - 1;
    const found = new Set();

    for (const [index, line] of source.split('\n').entries()) {
        if (index >= skip && separator.test(`\n${line}\n`)) {
            found.add(index + 1);
        }
    }

    return found;
}

/**
 * The source with every slide separator written as `***`, the thematic break
 * `carve fmt` keeps, so a format check compares only the slides.
 *
 * @param {string} source
 * @param {Set<number>} lines from `separatorLines`
 */
export function maskSeparators(source, lines) {
    return source
        .split('\n')
        .map((line, index) => (lines.has(index + 1) ? line.replace(/^[^\r]*/, '***') : line))
        .join('\n');
}

/**
 * @returns {Array<{level: 'error'|'warning', line: number, code: string, message: string}>}
 */
export function lintSource(source, options = {}) {
    try {
        const deck = readFrontmatter(source);
        source = deck.source;
        options = { ...deck.options, ...options };
    } catch (error) {
        return [{ level: 'error', line: 1, code: 'frontmatter', message: error.message }];
    }
    const config = { ...DEFAULTS, ...options, separator: deckSeparator(options) };
    const findings = [];
    if (hasLegacyDashBoundary(source, options)) {
        findings.push({ level: 'warning', line: 0, code: 'legacy-dash-separator',
            message: 'A --- line is prose in Carve 0.2. Run carve upgrade for 0.1 decks, or use --legacy-dash-separator.' });
    }
    const { lines } = slideLines(source, config.separator);

    for (const { line, text } of lines) {
        const match = text.match(DIRECTIVE_LINE);

        if (!match) {
            continue;
        }

        const name = match[1].toLowerCase();

        if (!KNOWN_DIRECTIVES.includes(name)) {
            // A colon is the shape of a directive someone meant to write, so an
            // unknown name there is a typo and fails the check. Without one the
            // line is indistinguishable from an ordinary `%%` comment, which is
            // what `%%` is for, so it stays a warning.
            findings.push({
                level: match[2] ? 'error' : 'warning',
                line,
                code: 'unknown-directive',
                message: `"%% ${name}" is not a reveal-carve directive, so it stays a plain comment. `
                    + `Known: ${KNOWN_DIRECTIVES.map((known) => `%% ${known}`).join(', ')}.`,
            });
        }
    }

    const slides = splitSlidesSource(source, config.separator);

    for (const [index, chunk] of slides.entries()) {
        if (!chunk.trim()) {
            continue;
        }

        const slide = parseSlide(chunk, config);
        const body = slide.body.trimStart();
        const number = index + 1;

        if (!/^(?:#{1,6}|={1,6})\s/m.test(body) && body.length > 200) {
            findings.push({
                level: 'warning',
                line: 0,
                code: 'slide-without-heading',
                message: `Slide ${number} has no heading and more than 200 characters of text.`,
            });
        }

        const words = body.replace(/```[\s\S]*?```/g, '').split(/\s+/).filter(Boolean).length;

        if (words > (config.wordBudget || 90)) {
            findings.push({
                level: 'warning',
                line: 0,
                code: 'slide-too-long',
                message: `Slide ${number} carries ${words} words of prose. Audiences read or listen, not both.`,
            });
        }

        // Only lines inside a fence count: a sentence with brackets in it is prose,
        // and an earlier heuristic that guessed from punctuation flagged exactly that.
        const fences = body.match(/^(`{3,})[^\n]*\n([\s\S]*?)^\1[^\n]*$/gm) || [];
        const longest = fences
            .flatMap((block) => block.split('\n').slice(1, -1))
            .reduce((max, text) => Math.max(max, text.length), 0);

        if (longest > (config.codeWidth || 78)) {
            findings.push({
                level: 'warning',
                line: 0,
                code: 'code-too-wide',
                message: `Slide ${number} has a code line of ${longest} characters; it will overflow or shrink the slide.`,
            });
        }
    }

    return findings;
}

export function formatFindings(file, findings) {
    if (!findings.length) {
        return `${file}: ok`;
    }

    return findings
        .map((finding) => {
            const where = finding.line ? `${file}:${finding.line}` : file;

            return `${where}: ${finding.level}: ${finding.message} [${finding.code}]`;
        })
        .join('\n');
}
