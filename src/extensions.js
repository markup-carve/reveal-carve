/**
 * Carve extensions for a deck.
 *
 * Carve's richer features - diagrams, math, tabs, glossaries, locale-aware
 * typography - are opt-in extensions of the engine rather than core syntax. This
 * turns names into engine factories, so a deck enables them by name in one place
 * and the same spelling works in the browser and in the build step.
 */

import { scriptJson } from './slice-html.js';

/**
 * Extensions that produce markup a page must then activate with a renderer of
 * its own (Mermaid, Vega and friends ship their own JavaScript).
 */
export const NEEDS_RENDERER = new Set([
    'mermaid',
    'chart',
    'vegaLite',
    'd2',
    'graphviz',
    'plantuml',
    'wavedrom',
    'abc',
    'mathBlock',
]);

/**
 * On unless a deck says otherwise.
 *
 * These need nothing from the page - the stylesheet that ships with the plugin
 * already dresses all of them - and their off-state is the confusing one: a tab
 * group renders as stacked paragraphs with the labels as prose, which reads as
 * broken markup and reports no error. Measured on the demo decks, turning them
 * on costs no render time, and the browser bundle carries them either way.
 *
 * Deliberately not here: anything that needs its own script on the page
 * (mermaid, chart, math and the other diagram fences), because their off-state
 * is a readable code block and their on-state without the script is not;
 * `smartQuotes`, which needs a locale nobody can guess; and `imgFence`, which
 * changes what a fence is rather than how it looks.
 */
export const DEFAULT_EXTENSIONS = [
    'tabs',
    'codeGroup',
    'details',
    'spoiler',
    'listTable',
    'colorSwatch',
    'semanticSpan',
    'codeCallouts',
];

/**
 * Aliases for the names a deck author is likely to write.
 */
const ALIASES = {
    math: 'mathBlock',
    toc: 'tableOfContents',
    'smart-quotes': 'smartQuotes',
    smartquotes: 'smartQuotes',
    'code-group': 'codeGroup',
    'list-table': 'listTable',
    'heading-permalinks': 'headingPermalinks',
    'heading-numbers': 'headingNumbers',
    'external-links': 'externalLinks',
    'color-swatch': 'colorSwatch',
    'vega-lite': 'vegaLite',
    'table-of-contents': 'tableOfContents',
};

export function canonicalName(name) {
    return ALIASES[name] || ALIASES[name.toLowerCase()] || name;
}

/**
 * The names a deck ends up with: the defaults, plus whatever it asked for, minus
 * whatever it turned off. `false` for the whole spec means core Carve only.
 *
 * @param {Array<string|Function|{name: string, options?: object}>|false} [spec]
 * @param {string[]} [without] Names to leave out, from `--no-extension`
 */
export function extensionSpec(spec, without = []) {
    if (spec === false) {
        return [];
    }

    const asked = spec || [];
    const nameOf = (entry) => canonicalName(typeof entry === 'string' ? entry : entry?.name || '');
    const chosen = new Set(asked.map(nameOf));
    const off = new Set(without.map((name) => canonicalName(name)));
    // A default is optional: an older engine, or a trimmed browser build, may
    // not carry it, and that is not a reason to fail a deck nobody asked to use
    // it. A name the deck asked for by hand still fails loudly.
    const defaults = DEFAULT_EXTENSIONS
        .filter((name) => !chosen.has(name) && !off.has(name))
        .map((name) => ({ name, optional: true }));

    // `--with mermaid` and `--extension mermaid` name the same extension, which
    // the engine refuses twice. Only a bare repeated name is dropped: entries with
    // options may be distinct instances, such as two `fencedRender` languages.
    const seen = new Set();
    const unique = asked.filter((entry) => {
        const name = nameOf(entry);
        if (off.has(name) || (typeof entry === 'string' && seen.has(name))) {
            return false;
        }

        // A function's own name says nothing about the extension it supplies.
        if (typeof entry !== 'function') {
            seen.add(name);
        }

        return true;
    });

    return [...defaults, ...unique];
}

/** Diagram presets that a page script draws from the source text. */
const DIAGRAMS = new Set(['mermaid', 'd2', 'graphviz', 'plantuml', 'wavedrom', 'abc', 'chart', 'vegaLite']);

const JSON_DIAGRAMS = new Set(['chart', 'vegaLite']);

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * In `static` mode a diagram renders through its build function and falls back
 * to a plain code block without one (C2-X-061), which no page script draws. The
 * deck draws diagrams on the page in both modes, so this build function writes
 * the source text into the element the engine wraps it in, as interactive mode
 * does. A `math` fence works the same way, with the delimiters KaTeX reads. The
 * engine calls it only in static mode (C2-X-052); a build function the deck
 * passes itself wins.
 */
function withPageBuild(name, options) {
    if (options.build !== undefined) {
        return options;
    }

    if (name === 'mathBlock') {
        return { ...options, build: (source) => `\\[${escapeHtml(source)}\\]` };
    }

    if (!DIAGRAMS.has(name)) {
        return options;
    }

    // chart and vegaLite read their spec from a JSON script element, escaped as interactive mode escapes it.
    const build = JSON_DIAGRAMS.has(name)
        ? (source) => `<script type="application/json">${scriptJson(source)}</script>`
        : escapeHtml;

    return { ...options, build };
}

/**
 * The 0.2 engine ships tabs as definitions plus a renderer rather than a factory.
 */
function builtinBundle(name, engine) {
    if (name === 'tabs' && engine?.tabsExtensions && engine?.tabsRenderer) {
        return { extensions: engine.tabsExtensions, renderers: { 'carve.tabs': engine.tabsRenderer } };
    }

    return null;
}

/**
 * The navigation extensions return a bare definition, the others a bundle.
 */
function asBundle(result) {
    if (Array.isArray(result)) {
        return { extensions: result };
    }

    if (result && !result.extensions && typeof result.name === 'string' && result.version !== undefined) {
        return { extensions: [result] };
    }

    return result;
}

/**
 * @param {Array<string|Function|{name: string, options?: object}>} spec
 * @param {object} engine The Carve module or browser global, with the standard extensions
 *   of `@markup-carve/carve/extensions` merged in
 * @returns {Array<object>} extension bundles (`{ extensions, renderers, transforms? }`)
 */
export function resolveExtensions(spec, engine) {
    if (!spec || !spec.length) {
        return [];
    }

    return spec.map((entry) => {
        if (typeof entry === 'function') {
            return asBundle(entry());
        }

        if (entry && typeof entry === 'object' && !entry.name) {
            return entry;
        }

        const name = canonicalName(typeof entry === 'string' ? entry : entry.name);
        const options = typeof entry === 'object' ? entry.options || {} : {};
        const builtin = builtinBundle(name, engine);

        if (builtin) {
            return builtin;
        }

        const factory = engine?.[name];

        if (typeof factory !== 'function') {
            if (entry?.optional) {
                return null;
            }

            throw new Error(
                `reveal-carve: unknown Carve extension "${name}". `
                + 'Check the name against the engine\'s exports.',
            );
        }

        return asBundle(factory(withPageBuild(name, options)));
    }).filter(Boolean);
}

/**
 * Render options for resolved bundles: the definitions, the renderers and the document transforms.
 *
 * @param {Array<object>} bundles from `resolveExtensions`
 */
export function bundleOptions(bundles) {
    const extensions = [];
    const renderers = {};
    const transforms = [];

    for (const bundle of bundles || []) {
        extensions.push(...(bundle.extensions || []));
        Object.assign(renderers, bundle.renderers || {});
        transforms.push(...(bundle.transforms || []));
    }

    return { extensions, renderers, transforms };
}

/**
 * A render function over the Carve 0.2 engine (`render`, `renderWithDocumentTransforms`).
 *
 * @param {object} engine
 * @param {Array<object>} bundles from `resolveExtensions`
 * @param {object} [options] Carve render options
 * @returns {(text: string) => string}
 */
export function carveRenderer(engine, bundles, options = {}) {
    if (typeof engine?.render !== 'function') {
        throw new Error(
            'reveal-carve: this Carve engine has no render(). reveal-carve 0.2 needs the Carve 0.2 engine.',
        );
    }

    const { extensions, renderers, transforms } = bundleOptions(bundles);
    const renderOptions = {
        ...options,
        extensions: [...(options.extensions || []), ...extensions],
        renderers: { ...(options.renderers || {}), ...renderers },
    };

    if (transforms.length && typeof engine.renderWithDocumentTransforms === 'function') {
        return (text) => themeTabs(engine.renderWithDocumentTransforms(text, transforms, renderOptions).html);
    }

    return (text) => themeTabs(engine.render(text, renderOptions));
}

const TAB_PANEL = /<div(?: [^\s=">]+(?:="[^"]*")?)*? class="tab-panel(?=(?:\s[^"]*)?"(?: [^\s=">]+(?:="[^"]*")?)*? role=")/g;

/**
 * The 0.2 tabs are radio groups, or buttons in `aria` mode, without classes; the
 * theme styles them by `tabs-radio`, `tabs-label` and `tabs-panel`, so those are
 * added. From Carve 0.2.4 on, a panel carries the id, classes and language of
 * its tab. A panel always has a role, which tells it from a box with the class
 * `tab-panel`.
 */
export function themeTabs(html) {
    if (!/class="(?:[^"]*\s)?tabs[\s"]/.test(html)) {
        return html;
    }

    return html
        .replace(/<input type="radio" name="(tabs-\d+)"/g, '<input type="radio" class="tabs-radio" name="$1"')
        .replace(/<label for="(tabs-\d+-\d+)"/g, '<label class="tabs-label" for="$1"')
        .replace(/<button type="button" role="tab" id="(tabs-\d+-\d+)"/g, '<button type="button" role="tab" class="tabs-label" id="$1"')
        .replace(TAB_PANEL, '$& tabs-panel');
}

/**
 * Parse a CLI spelling: `mermaid`, `smartQuotes:de`, or `tableOfContents:{"maxLevel":2}`.
 */
export function parseExtensionArgument(argument) {
    const separator = argument.indexOf(':');

    if (separator === -1) {
        return argument;
    }

    const name = argument.slice(0, separator);
    const rest = argument.slice(separator + 1);

    if (rest.startsWith('{')) {
        return { name, options: JSON.parse(rest) };
    }

    // A bare value is the option the extension is usually configured with.
    const key = canonicalName(name) === 'smartQuotes' ? 'locale' : 'value';

    return { name, options: { [key]: rest } };
}

/**
 * Scripts a page needs for the extensions it enabled, so the build step can warn
 * rather than produce a deck with a blank rectangle where a diagram belongs.
 */
export function missingRenderers(spec) {
    return (spec || [])
        .map((entry) => canonicalName(typeof entry === 'string' ? entry : entry?.name || ''))
        .filter((name) => NEEDS_RENDERER.has(name));
}
