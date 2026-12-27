/**
 * Vendoring: put everything a deck loads next to the deck.
 *
 * A deck presented in a room with no wifi cannot fetch Mermaid from a CDN, and
 * the failure is silent - the slide simply shows the diagram source. This copies
 * what is installed into the deck's own directory and reports what is missing,
 * so the gap is found at the desk rather than at the lectern.
 */

import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const projectRequire = () => createRequire(join(process.cwd(), 'package.json'));

/**
 * Each entry: the package, the files to copy, and what it is for.
 */
export const VENDORABLE = [
    {
        name: 'reveal.js',
        from: 'reveal.js/package.json',
        copy: [{ source: 'dist', target: 'reveal' }],
        what: 'the presentation framework itself',
    },
    {
        name: '@markup-carve/carve',
        from: '@markup-carve/carve/package.json',
        copy: [{ source: 'dist/carve.iife.min.js', target: 'carve.iife.min.js' }],
        // The engine's own bundle has no standard extensions; this package's does.
        preferred: fileURLToPath(new URL('../dist/carve.iife.min.js', import.meta.url)),
        what: 'the Carve engine, for decks rendered in the browser',
    },
    {
        // The plugin's own files. A deck that renders Carve in the browser needs
        // the bundle; every deck needs the stylesheet.
        name: '@markup-carve/reveal-carve',
        from: '@markup-carve/reveal-carve/package.json',
        self: fileURLToPath(new URL('..', import.meta.url)),
        copy: [
            { source: 'dist/reveal-carve.js', target: 'reveal-carve.js' },
            { source: 'dist/reveal-carve.css', target: 'reveal-carve.css' },
            { source: 'dist/reveal-carve-dark.css', target: 'reveal-carve-dark.css' },
        ],
        what: 'the plugin and its theme',
    },
    {
        name: 'mermaid',
        from: 'mermaid/package.json',
        copy: [{ source: 'dist/mermaid.min.js', target: 'mermaid.min.js' }],
        what: 'diagrams',
    },
    {
        name: 'chart.js',
        from: 'chart.js/package.json',
        copy: [{ source: 'dist/chart.umd.js', target: 'chart.umd.js' }],
        what: 'charts',
    },
    {
        name: 'katex',
        from: 'katex/package.json',
        copy: [{ source: 'dist', target: 'katex' }],
        what: 'math',
    },
];

function locate(entry, resolver = projectRequire()) {
    // This package cannot resolve itself by name from inside itself, so it says
    // where it is.
    if (entry.self && existsSync(join(entry.self, 'dist'))) {
        return entry.self;
    }

    // Not every package exports its package.json, so fall back to walking up
    // from whatever entry point it does export.
    try {
        return dirname(resolver.resolve(entry.from));
    } catch {
        // continue
    }

    try {
        const main = resolver.resolve(entry.name);
        const marker = `node_modules/${entry.name}`;
        const cut = main.lastIndexOf(marker);

        return cut === -1 ? null : main.slice(0, cut + marker.length);
    } catch {
        return null;
    }
}

/**
 * @param {string} target Directory to copy into, e.g. `deck/vendor`
 * @param {object} [options]
 * @param {string[]} [options.only] Package names to vendor; default: whatever is installed
 * @returns {{copied: Array<object>, missing: Array<object>}}
 */
export function vendorAssets(target, options = {}) {
    mkdirSync(target, { recursive: true });

    const wanted = options.only?.length
        ? VENDORABLE.filter((entry) => options.only.includes(entry.name))
        : VENDORABLE;

    const copied = [];
    const missing = [];

    for (const entry of wanted) {
        const base = locate(entry) || locate(entry, require);

        if (!base) {
            missing.push(entry);
            continue;
        }

        for (const file of entry.copy) {
            const source = [entry.preferred, join(base, file.source)].find((path) => path && existsSync(path));

            if (!source) {
                missing.push({ ...entry, detail: file.source });
                continue;
            }

            cpSync(source, join(target, file.target), { recursive: true });
            copied.push({ name: entry.name, target: file.target });
        }
    }

    return { copied, missing };
}
