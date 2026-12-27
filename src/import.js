/**
 * Convert a reveal.js Markdown deck into a Carve deck source.
 *
 * Each slide is converted on its own, so a construct can never run across a
 * slide boundary, and the separators are written back in the form this
 * package splits on. The defaults match reveal.js's Markdown plugin, with
 * `--` as the vertical separator most decks configure.
 */

import { separatorLines } from './lint.js';
import { DEFAULTS, slideSeparators } from './slice.js';

export const MARKDOWN_DEFAULTS = {
    separator: '\\r?\\n---\\r?\\n',
    verticalSeparator: '\\r?\\n--\\r?\\n',
    notesSeparator: '^\\s*notes?:',
};

const FENCE = /^(`{3,}|~{3,})(.*)$/;
// GFM: the info string of a backtick fence holds no backtick.
const FENCE_MARK = /^ *(`{3,}(?!.*`)|~{3,})/;
const LINE_STEPS = /^(\s*\S*)\s*\[([^\]]*)\]\s*$/;
const SLIDE_COMMENT = /<!--\s*\.slide:\s*([\s\S]*?)\s*-->[ \t]*\r?\n?/g;
const ELEMENT_COMMENT = /<!--\s*\.element:/;

/**
 * @param {string} markdown The deck's Markdown source
 * @param {object} options
 * @param {object} options.engine The Carve 0.2 module with the `importDocument` of `@markup-carve/carve/import`
 * @param {string} [options.separator] Horizontal slide separator, as a regular expression
 * @param {string|null} [options.verticalSeparator] Vertical slide separator; `null` for none
 * @param {string} [options.notesSeparator] Start of the speaker notes, matched case-insensitively
 * @returns {{ source: string, slides: number, warnings: string[] }}
 */
export function importMarkdownDeck(markdown, { engine, ...options } = {}) {
    if (typeof engine?.importDocument !== 'function') {
        throw new Error('reveal-carve: this Carve engine has no importDocument. Use the Carve 0.2 engine with @markup-carve/carve/import.');
    }

    const config = { ...MARKDOWN_DEFAULTS, ...options };
    const warnings = [];
    let count = 0;

    const stacks = splitOutsideFences(markdown.replace(/^\uFEFF/, ''), config.separator).map((stack) => {
        // An empty chunk (a deck opening with a separator) would leave a leading
        // `---` that reads as frontmatter, so it is dropped.
        const slides = (config.verticalSeparator ? splitOutsideFences(stack, config.verticalSeparator) : [stack])
            .filter((slide) => slide.trim())
            .map((slide) => {
                count += 1;

                return convertSlide(slide, count, config, engine, warnings);
            });

        return slides.join('\n\n--\n\n');
    }).filter(Boolean);

    return { source: canonicalDeck(`${stacks.join('\n\n***\n\n')}\n`, engine), slides: count, warnings };
}

/**
 * The deck in the spelling `carve fmt` writes, so `reveal-carve check` passes on it. The slide
 * separators are deck syntax: they are formatted as `***`, as `check` masks them, and put back.
 */
function canonicalDeck(source, engine) {
    if (typeof engine.format !== 'function') {
        return source;
    }

    const separators = separatorLines(source);
    const lines = source.split('\n');
    // fmt keeps every thematic break, in order, so the k-th `***` it writes is the k-th one masked.
    const kinds = [];
    const masked = lines.map((line, index) => {
        if (separators.has(index + 1)) {
            kinds.push(line);

            return '***';
        }

        if (line === '***') {
            kinds.push('***');
        }

        return line;
    });
    let next = 0;

    return engine.format(masked.join('\n'))
        .split('\n')
        .map((line) => (line === '***' ? kinds[next++] ?? line : line))
        .join('\n');
}

function convertSlide(markdown, number, config, engine, warnings) {
    const attributes = [];
    // reveal.js reads these comments from the rendered page, so one shown
    // inside a code sample is text, not an instruction.
    const withoutSlideComments = outsideFences(markdown, (text) => text.replace(SLIDE_COMMENT, (match, attrs) => {
        attributes.push(attrs.trim());

        return '';
    }));
    let elementComment = false;
    outsideFences(withoutSlideComments, (text) => {
        elementComment ||= ELEMENT_COMMENT.test(text);

        return text;
    });

    if (elementComment) {
        warnings.push(
            `slide ${number}: a .element comment stays an HTML comment; move it to a Carve attribute such as {.fragment}`,
        );
    }

    const [body, notesText] = splitNotes(withoutSlideComments, new RegExp(config.notesSeparator, 'i'));
    const parts = [];

    if (attributes.length) {
        parts.push(`%% attr: ${attributes.join(' ')}`);
    }

    parts.push(convertBlock(body, number, engine, warnings));

    if (notesText) {
        parts.push(`%% notes\n\n${convertBlock(notesText, number, engine, warnings)}`);
    }

    return parts.filter(Boolean).join('\n\n');
}

/**
 * Split at the first notes separator outside a fenced block, so a `Note:` line
 * in a code sample stays code.
 */
function splitNotes(markdown, separator) {
    const lines = markdown.split('\n');
    const fenced = fencedLines(lines);
    const at = lines.findIndex((line, index) => !fenced.has(index) && separator.test(line));

    if (at === -1) {
        return [markdown, ''];
    }

    const rest = lines[at].replace(separator, '');

    return [lines.slice(0, at).join('\n'), [rest, ...lines.slice(at + 1)].join('\n').trim()];
}

/** Apply `edit` to each run of lines outside fences. */
function outsideFences(markdown, edit) {
    const lines = markdown.split('\n');
    const fenced = fencedLines(lines);
    const out = [];
    let run = [];
    const flush = () => {
        if (run.length) {
            out.push(edit(run.join('\n')));
            run = [];
        }
    };

    lines.forEach((line, index) => {
        if (fenced.has(index)) {
            flush();
            out.push(line);
        } else {
            run.push(line);
        }
    });
    flush();

    return out.join('\n');
}

/** Split at the matches of `separator` that touch no closed fence. */
function splitOutsideFences(markdown, separator) {
    const lines = markdown.split('\n');
    const fenced = fencedLines(lines, { closedOnly: true });
    const spans = [];
    let offset = 0;

    lines.forEach((line, index) => {
        if (fenced.has(index)) {
            // The line ending belongs to the separator that may follow.
            spans.push([offset, offset + line.replace(/\r$/, '').length]);
        }

        offset += line.length + 1;
    });

    const parts = [];
    let from = 0;
    let at = 0;

    for (const match of markdown.matchAll(new RegExp(separator, 'gm'))) {
        const end = match.index + match[0].length;

        while (at < spans.length && spans[at][1] <= match.index) {
            at += 1;
        }

        if (at === spans.length || end <= spans[at][0]) {
            parts.push(markdown.slice(from, match.index));
            from = end;
        }
    }

    return [...parts, markdown.slice(from)];
}

/** Indices of lines inside a fence, its delimiters included, as GFM finds them in quotes and list items. */
function fencedLines(lines, { closedOnly = false } = {}) {
    const inside = new Set();
    // The content columns of the list items around the current line, inside `quotes` quote markers.
    let items = [];
    let quotes = 0;
    let open = null;

    lines.forEach((raw, index) => {
        const line = raw.trimEnd().replaceAll('\t', '    ');

        if (open) {
            const rest = unquoted(line, quotes);

            if (rest !== null && (!rest || indentOf(rest) >= open.column)) {
                inside.add(index);

                if (open.closer.test(rest)) {
                    open = null;
                }

                return;
            }

            // A fence ends with the quote or list item it is in.
            open = null;
        }

        const depth = /^(?: {0,3}> ?)*/.exec(line)[0].split('>').length - 1;

        if (depth !== quotes) {
            quotes = depth;
            items = [];
        }

        let rest = unquoted(line, quotes);

        if (!rest) {
            return;
        }

        items = items.filter((column) => column <= indentOf(rest));

        for (let item; (item = /^( *(?:[-*+]|\d{1,9}[.)]) {1,4})(?=[^ ])/.exec(rest)) && indentOf(rest) < (items.at(-1) ?? 0) + 4;) {
            items.push(item[1].length);
            rest = ' '.repeat(item[1].length) + rest.slice(item[1].length);
        }

        const column = items.at(-1) ?? 0;
        const mark = FENCE_MARK.exec(rest)?.[1];

        if (mark && indentOf(rest) < column + 4) {
            open = { index, column, closer: new RegExp(`^ {${column},${column + 3}}${mark[0]}{${mark.length},}$`) };
            inside.add(index);
        }
    });

    // Without a closer the fence ends with its slide, so it hides no separator.
    if (open && closedOnly) {
        return new Set([...inside].filter((index) => index < open.index));
    }

    return inside;
}

const indentOf = (line) => line.search(/[^ ]|$/);

/** `line` without `quotes` quote markers, or null when it has fewer. */
function unquoted(line, quotes) {
    let rest = line;

    for (let at = 0; at < quotes; at += 1) {
        const marker = /^ {0,3}> ?/.exec(rest);

        if (!marker) {
            return null;
        }

        rest = rest.slice(marker[0].length);
    }

    return rest;
}

/**
 * Column-0 fence openers, in order, skipping fence content.
 * @returns {Array<{ line: number, info: string }>}
 */
function topLevelFences(lines) {
    const openers = [];
    let open = null;

    lines.forEach((line, index) => {
        const match = FENCE.exec(line);

        if (!match) {
            return;
        }

        if (open) {
            if (match[1][0] === open[0] && match[1].length >= open.length && !match[2].trim()) {
                open = null;
            }

            return;
        }

        open = match[1];
        openers.push({ line: index, info: match[2] });
    });

    return openers;
}

/**
 * The Markdown plugin reads line steps from the info string (`js [1-3|5]`);
 * here they are a `data-line-numbers` attribute line above the fence.
 */
function moveLineSteps(markdownLines, carve, number, warnings) {
    const steps = topLevelFences(markdownLines).map(({ info }) => LINE_STEPS.exec(info)?.[2]);
    const nested = markdownLines.some((line) => /^[ \t]+(`{3,}|~{3,})/.test(line) && LINE_STEPS.test(line.trim().replace(/^(`+|~+)/, '')));

    const dropped = `slide ${number}: line highlights on a code fence were dropped; add a {data-line-numbers} attribute line`;

    if (nested) {
        warnings.push(dropped);
    }

    if (!steps.some(Boolean)) {
        return carve;
    }

    const lines = carve.split('\n');
    const fences = topLevelFences(lines);

    if (fences.length !== steps.length) {
        if (!nested) {
            warnings.push(dropped);
        }

        return carve;
    }

    for (let index = fences.length - 1; index >= 0; index -= 1) {
        if (steps[index]) {
            lines.splice(fences[index].line, 0, `{data-line-numbers="${steps[index]}"}`);
        }
    }

    return lines.join('\n');
}

function convertBlock(markdown, number, engine, warnings) {
    const markdownLines = markdown.trim().split(/\r?\n/);
    const stripped = markdownLines.map((line) => {
        const fence = FENCE.exec(line);
        const steps = fence && LINE_STEPS.exec(fence[2]);

        return steps ? `${fence[1]}${steps[1]}` : line;
    });
    // U-044 spells a thematic break `***`; both it and `---` are slide
    // separators. Mark an imported rule with a Carve comment so the deck slicer
    // keeps it on its slide without changing the rule's HTML.
    // The 0.2 importer keeps an HTML comment as a raw HTML block; a deck says it as a Carve comment.
    const imported = engine.importDocument(stripped.join('\n'), { from: 'gfm' }).source
        .replace(/^```=html\n<!--\s*([^\n]*?)\s*-->\n```$/gm, '%% $1');
    const convertedLines = imported.trim().split('\n');
    const fenced = fencedLines(convertedLines);
    const converted = convertedLines.map((line, index) => (
        (line === '---' || line === '***') && !fenced.has(index)
            ? '% in-slide-rule\n\n***' : line
    )).join('\n');
    const carve = moveLineSteps(markdownLines, converted, number, warnings);

    for (const separator of [DEFAULTS.separator, DEFAULTS.verticalSeparator]) {
        if (slideSeparators(`\n${carve}\n`, separator).length) {
            warnings.push(`slide ${number}: a converted line reads as a slide separator; check the slide boundaries`);
            break;
        }
    }

    return carve;
}
