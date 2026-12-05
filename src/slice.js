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

const METADATA = 'metadata';
// C2-B-164: three hyphens and one format word, glued or after one space.
const METADATA_OPENER = /^--- ?[A-Za-z0-9]+[ \t]*$/;

/**
 * The slide separators of `source`, as `[start, end)` string offsets: a separator inside a fence or right
 * below a `% in-slide-rule` comment is not one.
 */
export function slideSeparators(source, separator) {
    const fenced = [];
    let open = null;
    let offset = 0;
    let previous = '';

    for (const line of source.split('\n')) {
        const text = line.replace(/\r$/, '');
        const match = /^ {0,3}(`{3,})(.*)$/.exec(text);
        if (open === METADATA) {
            fenced.push([offset, offset + text.length]);
            if (/^---[ \t]*$/.test(text)) {
                open = null;
            }
        } else if (open) {
            fenced.push([offset, offset + text.length]);
            if (match && match[1][0] === open[0] && match[1].length >= open.length && !match[2].trim()) {
                open = null;
            }
        } else if (match) {
            open = match[1];
            fenced.push([offset, offset + text.length]);
        } else if (METADATA_OPENER.test(text) && (!previous.trim() || /^\{.*\}[ \t]*$/.test(previous))) {
            // C2-B-232: a typed metadata block after line 1; its `---` closer is no slide separator.
            open = METADATA;
            fenced.push([offset, offset + text.length]);
        }
        previous = text;
        offset += line.length + 1;
    }

    const found = [];
    let fenceIndex = 0;
    for (const match of source.matchAll(new RegExp(separator, 'gm'))) {
        const end = match.index + match[0].length;
        while (fenceIndex < fenced.length && fenced[fenceIndex][1] <= match.index) {
            fenceIndex += 1;
        }
        if (fenceIndex < fenced.length && match.index < fenced[fenceIndex][1] && end > fenced[fenceIndex][0]) {
            continue;
        }
        const before = source.slice(Math.max(0, match.index - 40), match.index);
        if (/(?:^|\r?\n)% in-slide-rule[ \t]*\r?\n?\r?$/.test(before)) {
            continue;
        }

        found.push([match.index, end]);
    }

    return found;
}

/** Split on deck separators only when their source span is outside code fences. */
export function splitSlidesSource(source, separator) {
    const chunks = [];
    let start = 0;
    for (const [index, end] of slideSeparators(source, separator)) {
        chunks.push(source.slice(start, index));
        start = end;
    }

    chunks.push(source.slice(start));

    return chunks;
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

function directive(pattern) {
    return new RegExp(pattern, 'm');
}

function takeDirective(source, pattern) {
    const match = source.match(directive(pattern));
    if (!match) {
        return { value: '', rest: source };
    }

    return {
        value: match[1].trim(),
        rest: source.replace(directive(pattern), ''),
    };
}

function takeFlag(source, pattern) {
    const expression = directive(pattern);

    if (!expression.test(source)) {
        return { present: false, rest: source };
    }

    return { present: true, rest: source.replace(expression, '') };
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
    const withFragments = takeFlag(withAttr.rest, config.fragmentDirective);
    const withAnimate = takeFlag(withFragments.rest, config.animateDirective);
    const tocMatch = withAnimate.rest.match(new RegExp(config.tocDirective, 'm'));
    const withToc = {
        present: Boolean(tocMatch),
        mode: tocMatch?.[1] || 'slides',
        rest: tocMatch
            ? withAnimate.rest.replace(new RegExp(config.tocDirective, 'm'), '')
            : withAnimate.rest,
    };
    const withMinutes = takeDirective(withToc.rest, config.minutesDirective);

    const [body, ...noteParts] = withMinutes.rest.split(directive(config.notesDirective));

    return {
        className: withClass.value,
        attributes: withAttr.value,
        animateLists: withFragments.present,
        autoAnimate: withAnimate.present,
        toc: withToc.present,
        tocMode: withToc.mode,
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
        let html = unwrapSections(render(stripInSlideRuleMarkers(text)));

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
    const marker = new RegExp(`^(?=(?:#{${level}}|={${level}})\\s)`, 'm');

    return source
        .split(marker)
        .map((chunk) => chunk.trim())
        .filter(Boolean);
}

/**
 * Footnote definitions are a property of the document, and canonical formatting
 * moves them to its end. A slide is a fragment of that document, so a reference
 * on slide three would look for a definition that now lives on slide twelve.
 *
 * Both halves are collected here and handed to whichever slide refers to them.
 */
export function extractFootnotes(source) {
    const definitions = new Map();
    const pattern = /^\[\^([^\]]+)\]:[ \t]*([\s\S]*?)(?=\n{2,}(?!\s)|\n*$)/gm;
    const body = source.replace(pattern, (match, id, text) => {
        definitions.set(id, `[^${id}]: ${text.trim()}`);

        return '';
    });

    return { body, definitions };
}

export function attachFootnotes(chunk, definitions) {
    if (!definitions.size) {
        return chunk;
    }

    const used = [...chunk.matchAll(/\[\^([^\]]+)\]/g)].map((match) => match[1]);
    const needed = [...new Set(used)].filter((id) => definitions.has(id));

    if (!needed.length) {
        return chunk;
    }

    return `${chunk.trimEnd()}\n\n${needed.map((id) => definitions.get(id)).join('\n\n')}\n`;
}

/**
 * The first heading of a slide, which is what an agenda lists.
 */
export function headingOf(source, options = {}) {
    const slide = parseSlide(source, options);
    const match = slide.body.match(/^(?:#{1,3}|={1,3})\s+(.+)$/m);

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
        .flatMap((chunk) => chunk.split(new RegExp(config.verticalSeparator, 'm')))
        .filter((chunk) => chunk.trim());

    const perSlide = slides.map((chunk) => ({
        heading: headingOf(chunk, config),
        minutes: parseSlide(chunk, config).minutes,
    }));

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
            const heading = headingOf(other, config);
            const minutes = parseSlide(other, config).minutes;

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
        const match = chunk.match(/^%%\s*chapter:\s*(.+)$/m);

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
    const { body, definitions } = config.footnotes === false
        ? { body: source, definitions: new Map() }
        : extractFootnotes(source);
    const chunks = config.splitAtHeading
        ? splitAtHeading(body, config.splitAtHeading)
        : splitSlidesSource(body, config.separator);
    const vertical = new RegExp(config.verticalSeparator, 'm');

    return chunks
        .flatMap((chunk) => (parseSlide(chunk, config).toc ? agendaSlides(chunk, chunks, config) : [chunk]))
        .map((chunk) => attachFootnotes(chunk, definitions))
        .map((chunk) => {
            const stack = chunk.split(vertical).filter((part) => part.trim());

            if (stack.length > 1) {
                const inner = stack.map((part) => renderSlide(part, render, config)).join('\n');

                return `<section>\n${inner}\n</section>`;
            }

            if (!stack.length) {
                return '';
            }

            const slide = renderSlide(stack[0], render, config);

            return config.revealSpoilers ? withRevealedSpoilers(slide) : slide;
        })
        .filter(Boolean);
}
