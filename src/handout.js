/**
 * Handout export: the same deck source as a readable document.
 *
 * Attendees ask for the slides, and slides are a bad document - the speaker
 * notes carry what was actually said. This joins body and notes per slide and
 * renders through Carve's Markdown writer.
 */

import { splitFrontmatter } from './frontmatter-split.js';

import {
    asListItemText, attachFootnotes, chapterTitles, DEFAULTS, deckMinutes, deckSeparator, extractFootnotes,
    footnotesOf, parseSlide, splitSlidesSource, stripInSlideRuleMarkers, verticalSlides,
} from './slice.js';

/**
 * @param {string} source Carve source of a whole deck
 * @param {(text: string) => string} toMarkdown Carve's Markdown renderer
 * @param {object} [options]
 * @param {boolean} [options.notes] Include speaker notes, default true
 * @param {string} [options.notesLabel] Prefix for the notes block
 */
export function buildHandout(source, toMarkdown, options = {}) {
    source = splitFrontmatter(source).source;
    const config = { ...DEFAULTS, ...options, separator: deckSeparator(options) };
    const includeNotes = config.notes !== false;
    const label = config.notesLabel || '**Spoken:**';

    const slides = splitSlidesSource(source, config.separator)
        .flatMap((chunk) => verticalSlides(chunk, config))
        .filter((chunk) => chunk.trim());

    const definitions = new Map();
    const bodies = config.footnotes === false
        ? slides
        : slides.map((chunk) => extractFootnotes(chunk, definitions).body);

    const parsed = bodies.map((chunk) => parseSlide(chunk, config));
    // The writer escapes a reference as long as it has no definition, and nothing else changes with one. Names
    // that occur nowhere else keep the writer's own numbers out of it.
    let stem = 'unlisted';
    while (source.includes(stem)) {
        stem += 'x';
    }
    const referred = (text) => {
        const names = [...definitions.keys()].filter((id) => text.includes(`[^${id}]`));

        if (!names.length) {
            return names;
        }

        const pattern = names.map((id) => id.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|');
        const renamed = text.replace(new RegExp(`\\[\\^(${pattern})\\]`, 'g'), (_, id) => `[^${stem}${names.indexOf(id)}]`);
        const bare = toMarkdown(renamed);
        const defined = toMarkdown(`${names.map((_, index) => `[^${stem}${index}]: x`).join('\n')}\n\n${renamed}`);
        const escaped = (markdown, index) => markdown.split(`\\[^${stem}${index}\\]`).length;

        return names.filter((_, index) => escaped(bare, index) > escaped(defined, index));
    };
    // Without the notes, a definition that no visible slide uses may belong to them.
    const listed = new Set(includeNotes ? definitions.keys() : parsed.flatMap((slide) => referred(slide.body)));

    if (!includeNotes) {
        listed.forEach((id) => referred(definitions.get(id).replace(/^.*?\]:/, '')).forEach((nested) => listed.add(nested)));
    }

    const shown = new Map([...listed].map((id) => [id, definitions.get(id)]));

    // For the same reason each fragment is converted with the definitions it uses; the document carries
    // them once, at its end. The writer's own definitions, of inline footnotes, stay with the fragment.
    const convert = (text) => {
        const used = config.footnotes === false ? new Set() : footnotesOf(text, shown);
        const markdown = toMarkdown(stripInSlideRuleMarkers(attachFootnotes(text, shown))).trim();

        if (!used.size) {
            return markdown;
        }

        const { body, definitions: own } = extractFootnotes(markdown);
        const inline = [...own].filter(([id]) => !used.has(id)).map(([, note]) => note);

        return [body.trim(), ...inline].join('\n\n');
    };

    // `%% toc` fills a slide in the deck; in a document the same directive has to
    // produce the list itself, or the handout carries an empty Agenda heading.
    const plan = deckMinutes(source, config);
    const titles = chapterTitles(slides);

    const entry = (text, minutes) => `- ${asListItemText(text)}${minutes ? ` (${minutes} min)` : ''}`;

    const slideAgenda = (index) => plan.slides
        .filter((slide, position) => slide.heading && position !== index)
        .map((slide) => entry(slide.heading, slide.minutes));

    // `%% toc: chapters` lists the chapter files, the way the deck does, so the
    // handout and the screen agree on what the agenda says.
    const chapterAgendaList = (index) => {
        const totals = new Map();

        slides.forEach((chunk, position) => {
            const title = titles.get(position);

            if (!title || position === index) {
                return;
            }

            totals.set(title, (totals.get(title) || 0) + parseSlide(chunk, config).minutes);
        });

        return [...totals].map(([title, minutes]) => entry(title, minutes));
    };

    const agenda = (index, mode) => (mode === 'chapters' ? chapterAgendaList(index) : slideAgenda(index)).join('\n');

    const pages = parsed
        .map((slide, index) => {
            const parts = [];

            if (slide.body) {
                parts.push(convert(slide.body));
            }

            if (slide.toc) {
                const list = agenda(index, slide.tocMode);

                if (list) {
                    parts.push(list);
                }
            }

            if (includeNotes && slide.notes) {
                const notes = convert(slide.notes)
                    .split('\n')
                    .map((line) => (line ? `> ${line}` : '>'))
                    .join('\n');

                parts.push(`${label}\n\n${notes}`);
            }

            return parts.join('\n\n');
        })
        .filter(Boolean)
        .join('\n\n---\n\n');
    const footnotes = shown.size
        ? toMarkdown([...shown.values()].join('\n\n')).trim()
        : '';

    return `${[pages, footnotes].filter(Boolean).join('\n\n')}\n`;
}
