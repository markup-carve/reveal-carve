/**
 * Handout export: the same deck source as a readable document.
 *
 * Attendees ask for the slides, and slides are a bad document - the speaker
 * notes carry what was actually said. This joins body and notes per slide and
 * renders through Carve's Markdown writer.
 */

import { splitFrontmatter } from './frontmatter-split.js';

import { convertParts } from './handout-footnotes.js';

import {
    asListItemText, chapterTitles, DEFAULTS, deckMinutes, deckSeparator, parseSlide, splitSlidesSource,
    stripInSlideRuleMarkers, verticalSlides,
} from './slice.js';

/**
 * @param {string} source Carve source of a whole deck
 * @param {(text: string) => string} toMarkdown Carve's Markdown renderer; with the `parse` and `write` of
 *     `markdownWriter`, footnotes are resolved and numbered for the whole deck, otherwise per slide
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

    // `%% toc` fills a slide in the deck; in a document the same directive has to
    // produce the list itself, or the handout carries an empty Agenda heading.
    const parsed = slides.map((chunk) => parseSlide(chunk, config));
    const hasAgenda = parsed.some((slide) => slide.toc);
    const plan = hasAgenda ? deckMinutes(source, config) : null;
    const titles = hasAgenda ? chapterTitles(slides) : null;

    const entry = (text, minutes) => `- ${asListItemText(text)}${minutes ? ` (${minutes} min)` : ''}`;

    const slideAgenda = (index) => plan.slides
        .filter((slide, position) => slide.heading && position !== index)
        .map((slide) => entry(slide.heading, slide.minutes));

    // `%% toc: chapters` lists the chapter files, the way the deck does, so the
    // handout and the screen agree on what the agenda says.
    const chapterAgendaList = (index) => {
        const totals = new Map();

        parsed.forEach(({ minutes }, position) => {
            const title = titles.get(position);

            if (!title || position === index) {
                return;
            }

            totals.set(title, (totals.get(title) || 0) + minutes);
        });

        return [...totals].map(([title, minutes]) => entry(title, minutes));
    };

    const agenda = (index, mode) => (mode === 'chapters' ? chapterAgendaList(index) : slideAgenda(index)).join('\n');

    const converted = convertSlides(parsed, toMarkdown, { includeNotes, footnotes: config.footnotes });

    return parsed
        .map((slide, index) => {
            const { body, notes } = converted[index];
            const parts = [];

            if (body) {
                parts.push(body);
            }

            if (slide.toc) {
                const list = agenda(index, slide.tocMode);

                if (list) {
                    parts.push(list);
                }
            }

            if (notes) {
                const quoted = notes.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');

                parts.push(includeNotes ? `${label}\n\n${quoted}` : notes);
            }

            return parts.join('\n\n');
        })
        .filter(Boolean)
        .join('\n\n---\n\n')
        .concat('\n');
}

/** The Markdown of every slide's body and notes. Notes that are left out give the definitions visible text uses. */
function convertSlides(slides, toMarkdown, { includeNotes, footnotes }) {
    const parts = slides.flatMap(({ body, notes }) => [
        { text: stripInSlideRuleMarkers(body), visible: true },
        { text: stripInSlideRuleMarkers(notes), visible: includeNotes },
    ]);
    const markdown = footnotes !== false && toMarkdown.parse && toMarkdown.write
        ? convertParts(parts, toMarkdown)
        : parts.map(({ text, visible }) => (visible && text ? toMarkdown(text).trim() : ''));

    return slides.map((_, index) => ({ body: markdown[index * 2], notes: markdown[index * 2 + 1] }));
}
