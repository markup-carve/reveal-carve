/**
 * reveal.js plugin: write slides in Carve.
 *
 * Mirrors the built-in Markdown plugin. A section carrying `data-carve` is
 * replaced by the slides its Carve source describes, either inline:
 *
 *     <section data-carve>
 *         <textarea data-template>
 *             # Title
 *         </textarea>
 *     </section>
 *
 * or from a file:
 *
 *     <section data-carve="slides/deck.crv"></section>
 *
 * The Carve engine is taken from `window.carve` (the browser bundle shipped by
 * `@markup-carve/carve`) unless one is passed in through the plugin options.
 */

import { readLegacyDashSeparator, readRenderers, splitFrontmatter } from './frontmatter-split.js';
import { managedRenderers } from './renderer-runtime.js';
import { deckHeadingIds, renderDeck, DEFAULTS, deckSeparator, pageIds } from './slice.js';
import { carveRenderer, extensionSpec, missingRenderers, resolveExtensions } from './extensions.js';
import { setupTabs } from './tabs.js';
import { setupTimer, stopTimer } from './timer.js';
import { registerCarveLanguages } from './highlight.js';

function dedent(text) {
    const lines = text.replace(/^\n+/, '').replace(/\s+$/, '').split('\n');
    const indents = lines
        .filter((line) => line.trim())
        .map((line) => line.match(/^\s*/)[0].length);
    const shortest = indents.length ? Math.min(...indents) : 0;

    return lines.map((line) => line.slice(shortest)).join('\n');
}

function readOptions(section, config) {
    return {
        separator: section.getAttribute('data-separator') || deckSeparator(config),
        verticalSeparator:
            section.getAttribute('data-separator-vertical')
            || config.verticalSeparator
            || DEFAULTS.verticalSeparator,
        notesDirective:
            section.getAttribute('data-separator-notes')
            || config.notesDirective
            || DEFAULTS.notesDirective,
        classDirective: config.classDirective || DEFAULTS.classDirective,
        attrDirective: config.attrDirective || DEFAULTS.attrDirective,
        fragmentDirective: config.fragmentDirective || DEFAULTS.fragmentDirective,
        animateLists: section.hasAttribute('data-animate-lists') || Boolean(config.animateLists),
        splitAtHeading: Number(section.getAttribute('data-split-at-heading'))
            || config.splitAtHeading
            || DEFAULTS.splitAtHeading,
        elements: config.elements,
        footnotes: config.footnotes,
        moveCodeAttributes: config.moveCodeAttributes,
        throwOnError: config.throwOnError,
        onError: config.onError,
    };
}

async function sourceOf(section) {
    const file = section.getAttribute('data-carve');

    if (file) {
        const response = await fetch(file, {
            headers: { Accept: 'text/plain' },
        });

        if (!response.ok) {
            throw new Error(`reveal-carve: cannot load ${file} (${response.status})`);
        }

        const charset = section.getAttribute('data-charset');

        if (charset) {
            return new TextDecoder(charset).decode(await response.arrayBuffer());
        }

        return await response.text();
    }

    const template = section.querySelector('[data-template]');
    const raw = template ? template.textContent : section.textContent;

    return dedent(raw || '');
}

function rendererFrom(config) {
    if (typeof config.render === 'function') {
        return config.render;
    }

    const engine = config.carve || config.engine || (typeof window !== 'undefined' ? window.carve : undefined);

    if (!engine || typeof engine.render !== 'function') {
        throw new Error(
            'reveal-carve: no Carve engine found (the Carve 0.2 engine, with render()). Load the @markup-carve/carve '
            + 'browser bundle before this plugin, or pass { carve } / { render } in the plugin options.',
        );
    }

    // Carve wraps headings in <section id>, which reveal reads as a vertical
    // slide. The engine can leave that wrapper off, which is cleaner than
    // stripping it afterwards; unwrapSections stays as a net for engines or
    // custom renderers that ignore the option.
    const renderOptions = { sections: false, ...(config.carveOptions || {}) };
    // Same defaults as the build step: what needs no script on the page is on,
    // and `carve: { extensions: false }` is core Carve only.
    const requested = config.extensions === false ? false : [...(config.extensions || []),
        ...(config.renderers || []).map((name) => name === 'katex' ? 'mathBlock' : name)];
    const spec = extensionSpec(requested, config.withoutExtensions);
    const bundles = resolveExtensions(spec, engine);

    const managed = (config.renderers || []).map((name) => name === 'katex' ? 'mathBlock' : name);
    const pending = missingRenderers(spec).filter((name) => !managed.includes(name));

    if (pending.length) {
        console.info(
            `[reveal-carve] ${pending.join(', ')} need their own renderer on the page.`,
        );
    }

    return carveRenderer(engine, bundles, renderOptions);
}

// Attributes that configure this plugin rather than the slide, so they are not
// forwarded onto the generated sections.
const OWN_ATTRIBUTES = /^data-(carve|separator|separator-vertical|separator-notes|charset)$/i;

function forwardAttributes(from, to) {
    for (const attribute of from.attributes) {
        if (OWN_ATTRIBUTES.test(attribute.name) || to.hasAttribute(attribute.name)) {
            continue;
        }

        if (attribute.name === 'class') {
            to.classList.add(...attribute.value.split(/\s+/).filter(Boolean));
            continue;
        }

        to.setAttribute(attribute.name, attribute.value);
    }
}

/**
 * Colour the lines of a `{.diff}` block after highlighting.
 *
 * The lines are marked while rendering too, but highlight.js rebuilds the
 * element and throws those spans away, so the work is done again here - once
 * reveal reports ready, which is after every plugin has had its turn.
 */
export function markDiffs(deck) {
    const blocks = [...deck.getRevealElement().querySelectorAll('pre.diff > code, figure.diff > pre > code')];

    if (!blocks.length) {
        return;
    }

    const paint = () => {
        for (const block of blocks) {
            if (block.querySelector('.diff-add, .diff-del')) {
                continue;
            }

            const lines = block.innerHTML.replace(/\n$/, '').split('\n');
            const probe = document.createElement('div');

            block.innerHTML = lines
                .map((line) => {
                    probe.innerHTML = line;
                    const text = probe.textContent.trimStart();
                    const kind = text.startsWith('+') ? 'add' : text.startsWith('-') ? 'del' : '';

                    return kind ? `<span class="diff-${kind}">${line}</span>` : line;
                })
                .join('\n');
        }
    };

    deck.on?.('ready', paint);
    paint();
}

const solid = (text) => text.replace(/\s+/g, '').length;

/** The text nodes of a block, each with its range counted in characters that are not whitespace. */
function textRuns(block) {
    const walker = document.createTreeWalker(block, 4);
    const runs = [];
    let from = 0;

    while (walker.nextNode()) {
        const to = from + solid(walker.currentNode.data);
        runs.push({ node: walker.currentNode, from, to });
        from = to;
    }

    return runs;
}

/** Put a marker over its number, which a highlighter may have wrapped as a literal of its own. */
function placeMarker({ node, from }, at, element) {
    const number = element.textContent.trim();
    const start = [...node.data.matchAll(/\S/g)][at - from].index;

    if (!node.data.startsWith(number, start)) {
        return;
    }

    if (node.data === number && node.parentNode.matches('.hljs-number')) {
        node.parentNode.replaceWith(element);

        return;
    }

    node.after(element, document.createTextNode(node.data.slice(start + number.length)));
    node.data = node.data.slice(0, start);
}

/**
 * Keep callout markers through syntax highlighting.
 *
 * reveal's highlight plugin hands each block to highlight.js, which rebuilds the
 * element from its text - so the `<b class="callout">` Carve put inside the code
 * comes back as a bare number and loses its badge. The markers are remembered
 * before that happens and written back on `ready`, which is after every plugin,
 * including the highlighter, has run.
 *
 * A marker is found again by the characters before it. Whitespace does not count:
 * the highlighter trims it, and drops the line breaks of a numbered block.
 */
export function protectCallouts(deck) {
    const blocks = new Set(
        [...deck.getRevealElement().querySelectorAll('code .callout')]
            .map((marker) => marker.closest('code')),
    );

    if (!blocks.size) {
        return;
    }

    const remembered = [...blocks].map((block) => ({
        block,
        markers: [...block.querySelectorAll('.callout')].map((marker) => ({
            element: marker.cloneNode(true),
            at: textRuns(block).find(({ node }) => marker.contains(node))?.from,
        })),
    }));

    const restore = () => {
        // The highlighter repeats a block with line steps as fragments next to it, one for each later step.
        const copies = remembered.flatMap(({ block, markers }) => [block, ...[...block.parentNode.children].filter(
            (child) => child !== block && child.matches('code.fragment') && child.textContent === block.textContent,
        )].map((code) => ({ code, markers })));

        for (const { code, markers } of copies) {
            if (code.querySelector('.callout')) {
                continue;
            }

            const runs = textRuns(code);

            for (const { element, at } of [...markers].reverse()) {
                const run = runs.find(({ from, to }) => at >= from && at < to);

                if (run) {
                    placeMarker(run, at, element.cloneNode(true));
                }
            }
        }
    };

    deck.on?.('ready', restore);
    restore();
}

/**
 * An optional deck footer, configured as `carve: { footer: '<a ...>' }`.
 * It sits outside `.slides`, so it survives every transition. There is no
 * default content: what belongs down there is the deck author's business.
 */
export function ensureFooter(deck, config) {
    if (!config.footer) {
        return;
    }

    const element = deck.getRevealElement();
    const parent = element.parentNode || document.body;

    if (parent.querySelector(':scope > .deck-footer')) {
        return;
    }

    const footer = document.createElement('footer');
    footer.className = config.footerClass || 'deck-footer';
    footer.innerHTML = config.footer;
    parent.insertBefore(footer, element.nextSibling);
}

/** Reveal tells no plugin about a deck that is destroyed while it loads, so the timer waits until the deck is ready. */
function startTimer(deck, config, isAlive) {
    if (deck.isReady?.() !== false) {
        setupTimer(deck, config);

        return;
    }

    const start = () => {
        // The event comes from the element, which another deck may have taken over.
        if (deck.isReady() && isAlive()) {
            deck.off?.('ready', start);
            setupTimer(deck, config);
        }
    };
    deck.on('ready', start);
}

// The running start of each deck. Reveal hands plugins another object than the page has, and two decks can follow each
// other on one element, but this method is the same one for a deck everywhere. A conversion that outlives its start
// changes nothing more.
const starts = new WeakMap();

async function convert(deck) {
    const key = deck.getRevealElement;
    const start = starts.get(key);
    const isAlive = () => starts.get(key) === start;
    const hljs = deck.getPlugin?.('highlight')?.hljs;
    if (hljs) {
        registerCarveLanguages(hljs);
    }
    const config = deck.getConfig().carve || {};
    const sections = deck
        .getRevealElement()
        .querySelectorAll('[data-carve]:not([data-carve-parsed])');

    // The engine is only needed when there is Carve to render. A deck built
    // ahead of time can still load this plugin for the footer and the tabs.
    const renderers = new Set();
    const texts = [];

    for (const section of sections) {
        texts.push(await sourceOf(section));
    }

    const decks = [...sections].map((section, index) => {
        // The full parser stays in the build step. The browser reads the
        // renderer list and legacy boundary setting without a YAML library.
        const text = texts[index];
        const entry = splitFrontmatter(text);
        const selected = config.renderers ?? readRenderers(text);
        for (const name of selected) {renderers.add(name);}
        const render = rendererFrom({ ...config, renderers: selected });
        const deckConfig = {
            ...config,
            legacyDashSeparator: config.legacyDashSeparator ?? readLegacyDashSeparator(text),
        };

        return { section, source: entry.source, render, options: readOptions(section, deckConfig) };
    });
    const ids = pageIds(texts.join('\n'), [
        ...Array.from(deck.getRevealElement().querySelectorAll('[id]'), (element) => element.id),
        ...decks.flatMap(({ source, render, options }) => deckHeadingIds(source, render, options)),
    ]);

    for (const { section, source, render, options } of decks) {
        const html = renderDeck(source, render, { ...options, ids }).join('\n');
        const replacement = document.createElement('div');
        replacement.innerHTML = html;

        const generated = [...replacement.children];

        for (const slide of generated) {
            forwardAttributes(section, slide);
            slide.setAttribute('data-carve-parsed', 'true');
        }

        section.replaceWith(...generated);
    }

    if (renderers.size) {
        await managedRenderers([...renderers]).init({
            getSlidesElement: () => deck.getRevealElement().querySelector('.slides'),
        });
    }
    if (!isAlive()) {
        return;
    }

    ensureFooter(deck, config);
    setupTabs(deck, config);
    startTimer(deck, config, isAlive);
    protectCallouts(deck);
    markDiffs(deck);
}

const plugin = () => {
    let current = null;

    const end = () => {
        const key = current?.deck.getRevealElement;

        if (key && starts.get(key) === current) {
            starts.delete(key);
        }

        current = null;
    };

    return {
        id: 'carve',

        init(deck) {
            end();
            current = { deck };
            starts.set(deck.getRevealElement, current);

            return convert(deck);
        },

        destroy() {
            if (current) {
                stopTimer(current.deck);
                end();
            }
        },

        // Exposed through Reveal.getPlugin('carve') so slides added later can be
        // converted with the same settings.
        convert,
        renderDeck,
    };
};

export default plugin;
export { plugin as RevealCarve, convert, renderDeck };
