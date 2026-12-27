/**
 * Turning one Carve document into reveal.js slide markup.
 *
 * Pure string work: no file system, no DOM, no Carve engine. The caller passes a
 * render function, which is what lets the same code run in the browser plugin and
 * in the Node build step.
 */

import { splitFrontmatter } from './frontmatter-split.js';
import { unwrapSections, moveCodeAttributes, animateListItems, mapElements, flattenDiagramFences, restoreDataFences, markDiffLines, keepInlineCodeMarkup } from './slice-html.js';
export { unwrapSections, moveCodeAttributes, animateListItems, mapElements, flattenDiagramFences, restoreDataFences, markDiffLines, keepInlineCodeMarkup, CODE_ATTRIBUTES, DIAGRAM_CLASSES, DATA_CLASSES } from './slice-html.js';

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

// A fence, also on the line of a list item or a definition, or a typed metadata block (C2-B-164).
const OPENER = /^[ \t]*(?:(?:[-*+:]|\d+[.)]|\[\^[^\]\n]+\]:)[ \t]+)*(`{3,}|%{3,}|~{3,})(.*)$|^(--- ?[A-Za-z0-9]+)[ \t]*$/gm;

const MARK = /`{3}|%{3}|~{3}|^---/m;

/**
 * The literal spans of `source`, as `[start, end)` string offsets: code fences, `%%%` comments and metadata
 * blocks, delimiters included. A tilde run opens a fence only in Carve 0.1.
 */
function literalSpans(source, { tildes = false } = {}) {
    const spans = [];
    let at = source.search(MARK) === -1 ? source.length : 0;

    for (;;) {
        OPENER.lastIndex = at;
        const match = OPENER.exec(source);

        if (!match) {
            return spans;
        }

        const [line, mark, info, metadata] = match;
        at = match.index + line.length;

        if (metadata
            // C2-B-232: a typed metadata block after line 1; its `---` closer is no slide separator.
            ? !/^(?:(?:\{.*\})?[ \t]*\r?\n)?$/.test(source.slice(previousLine(source, match.index), match.index))
            : (mark[0] === '`' && info.includes('`')) || (mark[0] === '~' && !tildes)) {
            continue;
        }

        const closer = metadata ? /^---[ \t]*$/gm : new RegExp(`^[ \\t]*${mark[0]}{${mark.length},}[ \\t]*$`, 'gm');
        closer.lastIndex = at;
        const start = metadata ? match.index : at - info.length - mark.length;
        at = closer.test(source) ? closer.lastIndex : source.length;
        spans.push([start, at]);
    }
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
        body: body.trim(),
        notes: noteParts.join('\n').trim(),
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

        if (config.elements) {
            html = mapElements(html, config.elements);
        }

        return html;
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
 * open, which is what a handout should carry.
 */
export function withRevealedSpoilers(sectionHtml) {
    if (!/class="[^"]*\bspoiler\b/.test(sectionHtml)) {
        return sectionHtml;
    }

    const opened = sectionHtml.replace(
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

const DEFINITION = /^\[\^([^\]\n]+)\]:[ \t]+(?=\S)/;
// What ends the unindented text of a definition without a blank line; the notes directive may be indented.
const ENDS_DEFINITION = /^(?:`{3}|%%|:::|\*\*\*|\||\[\^[^\]]+\]:|[ \t]+%%[ \t]*notes[ \t]*$)/;

/** The offset after the definition that starts at `start`: its text and its indented continuation. */
function definitionEnd(source, start) {
    const nextLine = (from) => source.indexOf('\n', from) + 1 || source.length;
    let end = nextLine(start);
    let blank = false;

    for (let from = end; from < source.length;) {
        const next = nextLine(from);
        const line = source.slice(from, next).trimEnd();

        if (!line) {
            blank = true;
        } else if (ENDS_DEFINITION.test(line) || (blank && !/^[ \t]/.test(line))) {
            break;
        } else {
            blank = false;
            end = next;
        }

        from = next;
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
 */
export function extractFootnotes(source, definitions = new Map()) {
    const cuts = [];
    let end = 0;

    for (const match of freeMatches(source, DEFINITION)) {
        if (match.index < end) {
            continue;
        }

        end = definitionEnd(source, match.index);
        cuts.push([match.index, end]);

        if (!definitions.has(match[1])) {
            definitions.set(match[1], source.slice(match.index, end).trimEnd());
        }
    }

    return { body: cuts.length ? splitAt(source, cuts).join('') : source, definitions };
}

export function attachFootnotes(chunk, definitions) {
    if (!definitions?.size) {
        return chunk;
    }

    const referenced = (text) => Array.from(text.matchAll(/\[\^([^\]]+)\]/g), (match) => match[1])
        .filter((id) => definitions.has(id));
    const needed = new Set(referenced(chunk));

    for (const id of needed) {
        referenced(definitions.get(id)).forEach((nested) => needed.add(nested));
    }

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
    const [match] = freeMatches(slide.body, /^(?:#{1,3}|={1,3})\s+(.+)$/);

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
        const body = start === 0 ? chunk.trimEnd() : `${continuationOf(chunk, config)}`;

        pages.push(`${body}\n\n{.toc-list${columns}}\n${page.map((entry) => `- ${entry}`).join('\n')}\n`);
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

    return [`${chunk.trimEnd()}\n\n{.toc-list}\n${entries.map((entry) => `- ${entry}`).join('\n')}\n`];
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
    const chunks = config.splitAtHeading
        ? splitAtHeading(source, config.splitAtHeading)
        : splitSlidesSource(source, config.separator);
    const stacks = chunks
        .map((chunk) => verticalSlides(chunk, config)
            .map((part) => (config.footnotes === false ? part : extractFootnotes(part, definitions).body))
            .filter((part) => part.trim()))
        .filter((stack) => stack.length);
    const parts = stacks.flat();
    config.definitions = definitions;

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

            return config.revealSpoilers ? withRevealedSpoilers(slide) : slide;
        });
}
