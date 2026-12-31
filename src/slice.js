/**
 * Turning one Carve document into reveal.js slide markup.
 *
 * Pure string work: no file system, no DOM, no Carve engine. The caller passes a
 * render function, which is what lets the same code run in the browser plugin and
 * in the Node build step.
 */

import { splitFrontmatter } from './frontmatter-split.js';
import { unwrapSections, moveCodeAttributes, animateListItems, mapElements, flattenDiagramFences, restoreDataFences, markDiffLines, keepInlineCodeMarkup, hasNumberedHeading, pageIds, uniqueIds, copyWithOwnIds } from './slice-html.js';
export { unwrapSections, moveCodeAttributes, animateListItems, mapElements, flattenDiagramFences, restoreDataFences, markDiffLines, keepInlineCodeMarkup, pageIds, uniqueIds, CODE_ATTRIBUTES, DIAGRAM_CLASSES, DATA_CLASSES } from './slice-html.js';

export const DEFAULTS = {
    // An imported in-slide rule carries a canonical Carve comment immediately
    // above the separator line. The lookbehind keeps that rule on its slide.
    separator: '(?<!% in-slide-rule\\n)(?<!% in-slide-rule\\r\\n)\\r?\\n\\*\\*\\*\\r?\\n',
    legacyDashSeparator: false,
    verticalSeparator: '\\r?\\n--\\r?\\n',
    classDirective: '^%%\\s*class:\\s*(.+)$',
    attrDirective: '^%%\\s*attr:\\s*(.+)$',
    // Indented too: Carve 0.2 hands a comment below a list to its last item, so `carve fmt` indents it.
    notesDirective: '^[ \\t]*%%\\s*notes\\s*$',
    fragmentDirective: '^%%\\s*fragments\\s*$',
    animateDirective: '^%%\\s*animate\\s*$',
    minutesDirective: '^%%\\s*minutes:\\s*(\\d+)\\s*$',
    tocDirective: '^%%\\s*toc(?::\\s*(\\S+))?\\s*$',
    animateLists: false,
    revealSpoilers: false,
    splitAtHeading: 0,
    moveCodeAttributes: true,
};

export const LEGACY_SEPARATOR = '(?<!% in-slide-rule\\n)(?<!% in-slide-rule\\r\\n)\\r?\\n(?:---|\\*\\*\\*)\\r?\\n';

export function deckSeparator(options = {}) {
    return options.separator ?? (options.legacyDashSeparator ? LEGACY_SEPARATOR : DEFAULTS.separator);
}

export function hasLegacyDashBoundary(source, options = {}) {
    if (options.legacyDashSeparator || options.separator) {
        return false;
    }

    return slideSeparators(source, LEGACY_SEPARATOR)
        .some(([start, end]) => /\r?\n---\r?\n/.test(source.slice(start, end)));
}

// The marker of a list item, a definition or a footnote; the content below it is indented deeper than the marker.
const CONTAINER = /(?:(?:[-*+.]|(?:\d+|[A-Za-z]|[ivxlcdm]+|[IVXLCDM]+)[.)]) +(?:\[[ !/>?X_x-]\] +)?|(?::|\[\^[^\]\n]+\]:) +)/y;
const FENCE = /(`{3,}(?!.*`)|%{3,}|~{3,}).*/y;
// C2-B-164: three hyphens and one format word, glued or after one space.
const METADATA_OPENER = /^--- ?[A-Za-z0-9]+[ \t]*$/;
const MARK = /`{3}|%{3}|~{3}|^---/m;

/**
 * The literal spans of `source`, as `[start, end)` string offsets: code fences, `%%%` comments and metadata
 * blocks, delimiters included. A span ends with its closer or with the container it is in. A tilde run opens a
 * fence only in Carve 0.1.
 */
function literalSpans(source, { tildes = false } = {}) {
    const spans = [];

    if (!MARK.test(source)) {
        return spans;
    }

    // The columns of the container markers around the current line.
    const columns = [];
    let open = null;
    let previous = '';
    let textEnd = 0;
    // Whether the line above is paragraph text: no list starts right below it, and text there stays in its container.
    let text = false;
    let terms = false;

    for (let at = 0, next; at < source.length; at = next) {
        next = source.indexOf('\n', at) + 1 || source.length;
        const line = source.slice(at, next).trimEnd();
        const before = previous;
        previous = line;

        if (!line) {
            text = false;
            continue;
        }

        let column = line.search(/\S/);
        const tabs = indentOf(line) - column;
        const nested = columns.length > 0;

        // A comment also ends at an unindented closer; other content ends with its container.
        // A comment line stays with the item above it.
        if (!(open?.comment && open.closer.test(line)) && (open || !/^[ \t]*%%(?!%)/.test(line))
            && !(text && !BLOCK.test(line.slice(column)) && !(nested && LIST_ITEM.test(line.slice(column))))) {
            while (columns.length && column + tabs <= columns.at(-1)) {
                columns.pop();
            }
        }

        if (open && columns.length < open.depth) {
            spans.push([open.start, textEnd]);
            open = null;
        }

        textEnd = at + line.length;

        if (open) {
            if (open.closer.test(line)) {
                spans.push([open.start, textEnd]);
                open = null;
            }

            continue;
        }

        // C2-B-232: a typed metadata block after line 1; its `---` closer is no slide separator.
        if (METADATA_OPENER.test(line) && (!before || /^\{.*\}$/.test(before))) {
            open = { start: at, depth: 0, closer: /^---$/ };
            text = false;
            continue;
        }

        for (let marker; (nested || !text) && (marker = matchAt(CONTAINER, line, column)); column += marker[0].length) {
            // Without a term above, a colon is text.
            if (marker[0][0] === ':' && !terms) {
                break;
            }

            columns.push(column + tabs);
        }

        const content = line.slice(column);
        terms = content.startsWith(':: ') || (terms && (columns.length > 0 || /^%%(?!%)/.test(content)));
        const mark = matchAt(FENCE, content, 0)?.[1];
        text = !BLOCK.test(content) && (text || !/^(?:=+ |\{[^{}]*\}$|(?:> ?)+(?:`{3}|%{3}|$)|:: )/.test(content));

        if (mark && (mark[0] !== '~' || tildes)) {
            text = false;
            open = {
                start: at + column,
                depth: columns.length,
                comment: mark[0] === '%',
                closer: new RegExp(`^[ \\t]*${mark[0]}{${mark.length},}$`),
            };
        }
    }

    if (open) {
        spans.push([open.start, source.length]);
    }

    return spans;
}

/** The column of the first character that is no space or tab; tabs stop at every fourth one. */
function indentOf(line) {
    const indent = /^[ \t]*/.exec(line)[0];

    return indent.includes('\t') ? [...indent].reduce((at, char) => (char === '\t' ? at + 4 - (at % 4) : at + 1), 0) : indent.length;
}

function matchAt(sticky, text, index) {
    sticky.lastIndex = index;

    return sticky.exec(text);
}

/** Where the line above the one at `index` starts. */
function previousLine(source, index) {
    return index < 2 ? 0 : source.lastIndexOf('\n', index - 2) + 1;
}

const expressions = new Map();

/** The matches of `pattern` that touch no literal span of `source`. */
function* freeMatches(source, pattern, options) {
    const key = pattern?.source ?? pattern;

    if (!expressions.has(key)) {
        expressions.set(key, new RegExp(key, 'gm'));
    }

    const expression = expressions.get(key);
    let spans = null;
    let at = 0;
    let from = 0;

    for (;;) {
        expression.lastIndex = from;
        const match = expression.exec(source);

        if (!match) {
            return;
        }

        const end = match.index + match[0].length;
        from = Math.max(end, match.index + 1);
        spans ??= literalSpans(source, options);
        while (at < spans.length && spans[at][1] <= match.index) {
            at += 1;
        }
        if (at === spans.length || end <= spans[at][0]) {
            yield match;
        }
    }
}

/**
 * The slide separators of `source`, as `[start, end)` string offsets: a separator inside a literal span or right
 * below a `% in-slide-rule` comment is not one.
 */
export function slideSeparators(source, separator, options) {
    const found = [];
    for (const match of freeMatches(source, separator, options)) {
        const before = source.slice(Math.max(0, match.index - 40), match.index);
        if (/(?:^|\r?\n)% in-slide-rule[ \t]*\r?\n?\r?$/.test(before)) {
            continue;
        }

        found.push([match.index, match.index + match[0].length]);
    }

    return found;
}

/** Split on deck separators only when their source span is outside code fences, comments and metadata. */
export function splitSlidesSource(source, separator) {
    return splitAt(source, slideSeparators(source, separator));
}

/** The parts of `source` around `[start, end)` cuts. */
function splitAt(source, cuts) {
    const parts = [];
    let from = 0;
    for (const [start, end] of cuts) {
        parts.push(source.slice(from, start));
        from = end;
    }

    parts.push(source.slice(from));

    return parts;
}

/** The vertical slides of one horizontal chunk. */
export function verticalSlides(chunk, config) {
    return splitSlidesSource(chunk, config.verticalSeparator);
}

export function stripInSlideRuleMarkers(source) {
    if (!source.includes('% in-slide-rule')) {
        return source;
    }

    const lines = source.split('\n');
    const output = [];
    let open = null;

    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        const fence = /^ {0,3}(`{3,})(.*)$/.exec(line.replace(/\r$/, ''));
        if (open) {
            output.push(line);
            if (fence && fence[1][0] === open[0] && fence[1].length >= open.length && !fence[2].trim()) {
                open = null;
            }
            continue;
        }
        if (fence) {
            open = fence[1];
            output.push(line);
            continue;
        }
        const marker = /^% in-slide-rule[ \t]*\r?$/.test(line);
        const blank = /^\r?$/.test(lines[index + 1] || '');
        const rule = /^\*\*\*\r?$/.test(lines[index + (blank ? 2 : 1)] || '');
        if (marker && rule) {
            index += blank ? 1 : 0;
            continue;
        }
        output.push(line);
    }

    return output.join('\n');
}

function takeDirective(source, pattern) {
    const [match] = freeMatches(source, pattern);
    if (!match) {
        return { present: false, value: '', rest: source };
    }

    return {
        present: true,
        value: (match[1] ?? '').trim(),
        rest: source.slice(0, match.index) + source.slice(match.index + match[0].length),
    };
}

/** `text` without blank lines around it. The indentation of its first line stays: it decides what is in a list. */
function withoutBlankEnds(text) {
    return text.trimEnd().replace(/^(?:\uFEFF|[ \t]*\r?\n)+/, '');
}

/**
 * Split one slide's source into its body, its speaker notes and the attributes
 * declared through `%%` comment directives. The directives stay valid Carve
 * comments, so the document still renders correctly without this plugin.
 */
export function parseSlide(source, options = {}) {
    const config = { ...DEFAULTS, ...options, separator: deckSeparator(options) };

    const withClass = takeDirective(source, config.classDirective);
    const withAttr = takeDirective(withClass.rest, config.attrDirective);
    const withFragments = takeDirective(withAttr.rest, config.fragmentDirective);
    const withAnimate = takeDirective(withFragments.rest, config.animateDirective);
    const withToc = takeDirective(withAnimate.rest, config.tocDirective);
    const withMinutes = takeDirective(withToc.rest, config.minutesDirective);

    const notesCuts = Array.from(
        freeMatches(withMinutes.rest, config.notesDirective),
        (match) => [match.index, match.index + match[0].length],
    );
    const [body, ...noteParts] = splitAt(withMinutes.rest, notesCuts);

    return {
        className: withClass.value,
        attributes: withAttr.value,
        animateLists: withFragments.present,
        autoAnimate: withAnimate.present,
        toc: withToc.present,
        tocMode: withToc.value || 'slides',
        minutes: withMinutes.value ? Number(withMinutes.value) : 0,
        body: withoutBlankEnds(body),
        notes: withoutBlankEnds(noteParts.join('\n')),
    };
}

function openingTag(slide) {
    const parts = [];

    if (slide.className) {
        parts.push(`class="${slide.className}"`);
    }

    if (slide.autoAnimate) {
        parts.push('data-auto-animate');
    }

    if (slide.minutes) {
        parts.push(`data-minutes="${slide.minutes}"`);
    }

    if (slide.attributes) {
        parts.push(slide.attributes);
    }

    return parts.length ? `<section ${parts.join(' ')}>` : '<section>';
}

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * A slide that failed to render becomes a visible diagnostic rather than a
 * silently missing slide. On a projector, a short deck is the worst way to learn
 * about a typo.
 */
export function errorSlide(error, source) {
    const excerpt = source.trim().split('\n').slice(0, 5).join('\n');

    return `<section class="carve-error" data-carve-error>
<h2>Carve could not render this slide</h2>
<p><strong>${escapeHtml(error.message || error)}</strong></p>
<pre><code>${escapeHtml(excerpt)}</code></pre>
</section>`;
}

/**
 * Render one slide to a `<section>`; `render` takes Carve source and returns HTML.
 */
export function renderSlide(source, render, options = {}) {
    const config = { ...DEFAULTS, ...options, separator: deckSeparator(options) };
    const slide = parseSlide(source, config);

    const clean = (text) => {
        // The import marker only guides slide splitting; it is not deck content.
        let html = unwrapSections(render(stripInSlideRuleMarkers(attachFootnotes(text, config.definitions))));

        if (config.moveCodeAttributes !== false) {
            html = moveCodeAttributes(html);
        }

        // Order matters: the diff markers have to exist before the block is
        // exempted from the highlighter's escaping, or they arrive on the slide
        // as visible <span> text.
        html = markDiffLines(html);
        html = keepInlineCodeMarkup(html);
        html = flattenDiagramFences(html);
        html = restoreDataFences(html);

        html = animateListItems(html, { all: config.animateLists || slide.animateLists });

        // Before the elements change: a panel is found by the tag the engine wrote.
        if (config.ids) {
            html = uniqueIds(html, config.ids);
        }

        return config.elements ? mapElements(html, config.elements) : html;
    };

    try {
        const body = slide.body ? clean(slide.body) : '';
        const notes = slide.notes ? `\n<aside class="notes">\n${clean(slide.notes)}\n</aside>` : '';

        return `${openingTag(slide)}\n${body}${notes}\n</section>`;
    } catch (error) {
        if (config.onError) {
            config.onError(error, source);
        }

        if (config.throwOnError) {
            throw error;
        }

        return errorSlide(error, source);
    }
}

/**
 * A printed deck cannot be clicked, so a spoiler stays blacked out on paper and
 * the reader never gets the answer. This repeats the slide with the spoilers
 * open, which is what a handout should carry. `ids` from `pageIds` keeps the ids
 * of the copy apart from those on the page.
 */
export function withRevealedSpoilers(sectionHtml, ids = pageIds('')) {
    if (!/class="[^"]*\bspoiler\b/.test(sectionHtml)) {
        return sectionHtml;
    }

    const opened = copyWithOwnIds(sectionHtml, ids).replace(
        /^<section([^>]*)>/,
        (match, attrs) => (/\bclass="/.test(attrs)
            ? `<section${attrs.replace(/class="([^"]*)"/, 'class="$1 spoilers-open"')}>`
            : `<section${attrs} class="spoilers-open">`),
    );

    return `${sectionHtml}\n${opened}`;
}

/**
 * Split a document at headings of the given level, for prose-shaped sources that
 * would otherwise need a separator line between every slide.
 */
export function splitAtHeading(source, level) {
    // Carve 0.2 writes headings with `=` (C2-W-035); `#` is still read.
    // Attribute lines right above belong to the heading.
    const heading = `^(?=(?:#{${level}}|={${level}})\\s)`;
    const cuts = Array.from(freeMatches(source, heading), ({ index }) => {
        const start = attributesAbove(source, index);

        return [start, start];
    });

    return splitAt(source, cuts)
        .map((chunk) => chunk.trim())
        .filter(Boolean);
}

/** Where the attribute lines directly above the line at `index` start; `index` itself without one. */
function attributesAbove(source, index) {
    let start = index;

    while (start > 0) {
        const above = previousLine(source, start);

        if (!/^\{[^{}%][^\n]*\}[ \t]*\r?\n$/.test(source.slice(above, start))) {
            break;
        }

        start = above;
    }

    return start;
}

// Names Carve accepts. One with an escaped `]` or a comment in it is left to the slide that holds it.
const NAME = '\\[\\^(?![^\\]\\n]*[ \\t]%%)((?:\\\\[^\\]\\n]|[^[\\]\\\\\\n])+)\\]';
export const REFERENCE = new RegExp(NAME, 'g');
const DEFINITION = new RegExp(`^${NAME}:[ \\t]+(?=\\S)`);
// What starts a block below a line of text. A `%%` line is a deck directive first, so it ends a definition too.
const BLOCK = new RegExp([
    '`{3,}(?!.*`)', '%%', ':::', '\\*{3,}$',
    '\\|.*\\|[ \\t]*(?:\\{[^{}]*\\})?[ \\t]*(?:%%.*)?$',
    '\\[\\^[^\\]]+\\]:[ \\t]', '\\*\\[[^\\]]+\\]:', '\\[[^\\]]+\\]:[ \\t]+\\S+(?:[ \\t]+(?:"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'|\\{[^{}]*\\}))*$',
].map((block) => `^${block}`).join('|'));
const LIST_ITEM = /^(?:[-*+.]|(?:\d+|[A-Za-z])[.)]) /;
const NOTES = /^[ \t]*%%[ \t]*notes$/;

/** The offset after the definition that starts at `start`: its text and its indented continuation. */
function definitionEnd(source, start, spans, span) {
    let end = start;
    let blank = false;
    // Whether the line above is text that an unindented line carries on, and the column of the list item around it.
    let text = false;
    let list = null;

    for (let from = start, next; from < source.length; from = next) {
        next = source.indexOf('\n', from) + 1 || source.length;
        const line = source.slice(from, next).trimEnd();

        while (span < spans.length && spans[span][1] <= from) {
            span += 1;
        }

        const literal = span < spans.length && spans[span][0] < from + line.length;

        if (!line) {
            blank = true;
            continue;
        }

        const inside = literal && spans[span][0] < from;
        const lazy = !blank && text && !BLOCK.test(line) && !(list !== null && LIST_ITEM.test(line));

        if (from > start && !inside && (NOTES.test(line) || !(lazy || /^[ \t]/.test(line)))) {
            break;
        }

        const content = from === start ? line.replace(DEFINITION, '') : line.trimStart();
        const indent = from === start ? 0 : indentOf(line);

        if (LIST_ITEM.test(content) && (from === start || indent > 0 || !text)) {
            list = indent;
        } else if (blank && list !== null && indent <= list) {
            list = null;
        }

        text = !literal && !BLOCK.test(content) && (text || !/^(?:=+ |\{[^{}]*\}$)/.test(content));
        blank = false;
        end = next;
    }

    return end;
}

/**
 * Footnote definitions are a property of the document, and canonical formatting
 * moves them to its end. A slide is a fragment of that document, so a reference
 * on slide three would look for a definition that now lives on slide twelve.
 *
 * Both halves are collected here and handed to whichever slide refers to them.
 * The first definition of a name wins (C2-B-085), across calls sharing `definitions`.
 * The line that starts the speaker notes, `notesDirective`, ends a definition.
 */
export function extractFootnotes(source, definitions = new Map(), notesDirective = DEFAULTS.notesDirective) {
    const notes = Array.from(freeMatches(source, notesDirective), ({ index }) => index);
    const cuts = [];
    let end = 0;
    let spans = null;
    let span = 0;

    for (const match of freeMatches(source, DEFINITION)) {
        if (match.index < end) {
            continue;
        }

        spans ??= literalSpans(source);
        while (span < spans.length && spans[span][1] <= match.index) {
            span += 1;
        }
        end = Math.min(
            definitionEnd(source, match.index, spans, span),
            notes.find((index) => index > match.index) ?? source.length,
        );
        cuts.push([match.index, end]);

        if (!definitions.has(match[1])) {
            definitions.set(match[1], source.slice(match.index, end).trimEnd());
        }
    }

    return { body: cuts.length ? splitAt(source, cuts).join('') : source, definitions };
}

const withoutBlocks = (text) => splitAt(text, literalSpans(text)).join('\n');

/** The names of the definitions `text` refers to, also through another one. */
function footnotesOf(text, definitions) {
    const referenced = (part) => (part.includes('[^')
        ? Array.from(withoutBlocks(part).matchAll(REFERENCE), (match) => match[1]).filter((id) => definitions.has(id))
        : []);
    const needed = new Set(definitions.size ? referenced(text) : []);

    for (const id of needed) {
        referenced(definitions.get(id)).forEach((nested) => needed.add(nested));
    }

    return needed;
}

export function attachFootnotes(chunk, definitions = new Map()) {
    const needed = footnotesOf(chunk, definitions);

    if (!needed.size) {
        return chunk;
    }

    return `${chunk.trimEnd()}\n\n${[...needed].map((id) => definitions.get(id)).join('\n\n')}\n`;
}

/**
 * The first heading of a slide, which is what an agenda lists.
 */
export function headingOf(source, options = {}) {
    return firstHeading(parseSlide(source, options));
}

function firstHeading(slide) {
    const [match] = freeMatches(slide.body, /(?:^|(?<![\s\S])[ \t]+)(?:#{1,3}|={1,3})\s+(.+)$/);

    return match ? match[1].trim() : '';
}

/**
 * Every slide's planned minutes, and their total. A two-hour block is then
 * something you planned rather than something you discovered at minute 90.
 */
export function deckMinutes(source, options = {}) {
    source = splitFrontmatter(source).source;
    const config = { ...DEFAULTS, ...options, separator: deckSeparator(options) };
    const slides = splitSlidesSource(source, config.separator)
        .flatMap((chunk) => verticalSlides(chunk, config))
        .filter((chunk) => chunk.trim());

    const perSlide = slides
        .map((chunk) => parseSlide(chunk, config))
        .map((slide) => ({ heading: firstHeading(slide), minutes: slide.minutes }));

    return {
        slides: perSlide,
        total: perSlide.reduce((sum, slide) => sum + slide.minutes, 0),
        planned: perSlide.filter((slide) => slide.minutes).length,
    };
}

/**
 * Turn a slide carrying `%% toc` into an agenda of the other slides' headings,
 * so the running order cannot drift away from the deck it describes.
 *
 * A deck of any size overruns one slide with this, and reveal then leaves the
 * heading alone on its own page with the list on the next. So the entries are
 * set in columns, and a list too long for that is split across as many agenda
 * slides as it needs.
 */
function agendaSlides(chunk, chunks, config) {
    const slide = parseSlide(chunk, config);

    if (slide.tocMode === 'chapters') {
        return chapterAgenda(chunk, chunks, config);
    }

    const entries = chunks
        .filter((other) => other !== chunk)
        .map((other) => {
            const parsed = parseSlide(other, config);
            const heading = firstHeading(parsed);
            const { minutes } = parsed;

            if (!heading) {
                return '';
            }

            const text = asListItemText(heading);

            return minutes ? `${text} [${minutes} min]` : text;
        })
        .filter(Boolean);

    if (!entries.length) {
        return [chunk];
    }

    // Each class needs its own dot: `{.a b}` makes b an attribute, not a class.
    const columns = entries.length > (config.tocColumnsFrom || 6) ? ' .columns-2' : '';
    const limit = config.tocPerSlide || (columns ? 24 : 12);
    // Spread the entries evenly instead of filling every page to the limit -
    // 25 entries over a limit of 24 would otherwise leave a slide with one.
    const perSlide = Math.ceil(entries.length / Math.ceil(entries.length / limit));
    const pages = [];

    for (let start = 0; start < entries.length; start += perSlide) {
        const page = entries.slice(start, start + perSlide);
        const text = start === 0 ? chunk : continuationOf(chunk, config);

        pages.push(withList(text, `{.toc-list${columns}}\n${page.map((entry) => `- ${entry}`).join('\n')}\n`, config));
    }

    return pages;
}

/**
 * An agenda of chapters: one entry per source file, with the minutes of every
 * slide in it added up. For a training deck that is the useful gliederung -
 * nobody wants forty slide titles on the wall.
 */
function chapterAgenda(chunk, chunks, config) {
    const titles = chapterTitles(chunks);
    const totals = new Map();

    chunks.forEach((other, index) => {
        const title = titles.get(index);

        if (!title || other === chunk) {
            return;
        }

        totals.set(title, (totals.get(title) || 0) + parseSlide(other, config).minutes);
    });

    if (!totals.size) {
        return [chunk];
    }

    const entries = [...totals.entries()].map(
        ([title, minutes]) => (minutes ? `${asListItemText(title)} [${minutes} min]` : asListItemText(title)),
    );

    return [withList(chunk, `{.toc-list}\n${entries.map((entry) => `- ${entry}`).join('\n')}\n`, config)];
}

/** `chunk` with an agenda list at the end of its body, above the speaker notes. */
function withList(chunk, list, config) {
    const [notes] = freeMatches(chunk, config.notesDirective);
    const end = notes?.index ?? chunk.length;

    return `${chunk.slice(0, end).trimEnd()}\n\n${list}${notes ? `\n${chunk.slice(end)}` : ''}`;
}

/**
 * A heading becomes the text of a list item, so anything in it that Carve reads
 * as a block marker has to be escaped first. "1. Code, unescaped" otherwise
 * opens an ordered list inside the bullet, which is what an agenda of numbered
 * section titles looked like: empty bullets with indented numbers beside them.
 */
export function asListItemText(heading) {
    return heading
        .replace(/^(\s*)(\d+)([.)])/, '$1$2\\$3')
        .replace(/^(\s*)([-*+>#])/, '$1\\$2');
}

/**
 * The heading a continued agenda slide carries, so page two is not a headless
 * list of titles.
 */
function continuationOf(chunk, config) {
    const heading = headingOf(chunk, config);

    return heading ? `## ${heading}` : '';
}

/**
 * Render a whole document to the slide markup that goes inside `.reveal .slides`.
 */
/** The slides of a deck, grouped by vertical stack. Their footnote definitions move to `definitions`. */
function slideStacks(source, config, definitions) {
    const chunks = config.splitAtHeading
        ? splitAtHeading(source, config.splitAtHeading)
        : splitSlidesSource(source, config.separator);

    return chunks
        .map((chunk) => verticalSlides(chunk, config)
            .map((part) => (config.footnotes === false
                ? part
                : extractFootnotes(part, definitions, config.notesDirective).body))
            .filter((part) => part.trim()))
        .filter((stack) => stack.length);
}

/** The heading ids of the slides on which one may read like an id of the engine or a prefixed one. */
function headingIds(parts, render, config) {
    return parts.filter(hasNumberedHeading).flatMap((part) => {
        const { body, notes } = parseSlide(part, config);

        try {
            return [body, notes].filter(Boolean).flatMap((text) => Array.from(
                render(stripInSlideRuleMarkers(text)).matchAll(/<(?:h[1-6]|section)\b[^>]*\sid="([^"]+)"/g),
                ([, id]) => id,
            ));
        } catch {
            // `renderSlide` reports it.
            return [];
        }
    });
}

/** The ids that headings of a deck take from those that `uniqueIds` may give, for a page made of several decks. */
export function deckHeadingIds(source, render, options = {}) {
    source = splitFrontmatter(source).source;
    const config = { ...DEFAULTS, ...options, separator: deckSeparator(options) };

    return headingIds(slideStacks(source, config, new Map()).flat(), render, config);
}

/**
 * A marker the build step can put between chapters, so an agenda can list the
 * chapters rather than every slide in them. Invisible to Carve: it is a comment.
 */
export const CHAPTER_MARKER = '%% chapter:';

export function chapterTitles(chunks) {
    const titles = new Map();
    let current = '';

    chunks.forEach((chunk, index) => {
        const [match] = freeMatches(chunk, /^%%\s*chapter:\s*(.+)$/);

        if (match) {
            current = match[1].trim();
        }

        titles.set(index, current);
    });

    return titles;
}

export function renderDeck(source, render, options = {}) {
    source = splitFrontmatter(source).source;
    const config = { ...DEFAULTS, ...options, separator: deckSeparator(options) };
    const definitions = new Map();
    const stacks = slideStacks(source, config, definitions);
    const parts = stacks.flat();
    config.definitions = definitions;
    config.ids ??= pageIds(source, headingIds(parts, render, config));

    const withAgenda = (part) => (takeDirective(part, config.tocDirective).present
        ? agendaSlides(part, parts, config)
        : [part]);

    return stacks
        // The pages of an agenda that stands alone stay side by side; in a stack they stay in it.
        .flatMap((stack) => (stack.length > 1
            ? [stack.flatMap(withAgenda)]
            : withAgenda(stack[0]).map((page) => [page])))
        .map((stack) => {
            if (stack.length > 1) {
                const inner = stack.map((part) => renderSlide(part, render, config)).join('\n');

                return `<section>\n${inner}\n</section>`;
            }

            const slide = renderSlide(stack[0], render, config);

            return config.revealSpoilers ? withRevealedSpoilers(slide, config.ids) : slide;
        });
}
