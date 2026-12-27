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

    // The writer numbers inline footnotes per fragment; in the document their labels must stay apart.
    const labels = new Set(definitions.keys());
    const relabel = (markdown, attached) => {
        const { body, definitions: written } = extractFootnotes(markdown);
        const renamed = new Map();

        for (const id of written.keys()) {
            if (!attached.has(id)) {
                let label = id;

                for (let number = 1; labels.has(label); number += 1) {
                    label = String(number);
                }

                labels.add(label);
                renamed.set(id, label);
            }
        }

        // The first alternative keeps code as it is.
        const rename = (text) => text.replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|\[\^([^\]]+)\]/g, (match, ticks, id) => (
            renamed.has(id) ? `[^${renamed.get(id)}]` : match));
        const inline = [...footnotesOf(body, written)].filter((id) => renamed.has(id)).map((id) => written.get(id));

        return { whole: rename(markdown), fragment: rename([body.trim(), ...inline].join('\n\n')) };
    };

    // The writer escapes a reference without a definition, so each fragment is converted with the
    // definitions it uses; the document carries them once, at its end.
    const convert = (text) => {
        const markdown = toMarkdown(stripInSlideRuleMarkers(attachFootnotes(text, definitions))).trim();

        return config.footnotes === false || !markdown.includes('[^')
            ? markdown
            : relabel(markdown, footnotesOf(text, definitions)).fragment;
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

    const parsed = bodies.map((chunk) => parseSlide(chunk, config));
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
    // Without the notes, a definition that no visible slide uses may belong to them.
    const listed = includeNotes
        ? new Set(definitions.keys())
        : footnotesOf(parsed.map((slide) => slide.body).join('\n'), definitions);
    const footnotes = listed.size
        ? relabel(toMarkdown([...listed].map((id) => definitions.get(id)).join('\n\n')).trim(), listed).whole
        : '';

    return `${[pages, footnotes].filter(Boolean).join('\n\n')}\n`;
}
