import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import * as carve from '@markup-carve/carve';
import { parseHTML } from 'linkedom';

import { buildPage } from '../src/build.js';
import { registerCarveLanguages } from '../src/highlight.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const parse = (body) => parseHTML(`<html><head></head><body>${body}</body></html>`);

const constructs = read('./fixtures/highlight-constructs.txt').replaceAll('\r\n', '\n').trimEnd().split('\n~~\n');
const monokai = read('../node_modules/reveal.js/dist/plugin/highlight/monokai.css');

// Scopes that stay at the code color on purpose.
const PLAIN = {
    'language-yaml': 'unquoted front matter values',
    'language-ini': 'unquoted front matter values',
};

function builtPageStyle() {
    const directory = mkdtempSync(join(tmpdir(), 'reveal-carve-colors-'));
    const source = join(directory, 'deck.crv');
    const target = join(directory, 'deck.html');
    writeFileSync(source, '# Deck\n');
    buildPage({ source, target, render: (text) => carve.render(text, { sections: false }) });

    return readFileSync(target, 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1];
}

const colorSelectors = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector, body]) => selector.includes('hljs-') && /(?:^|[;\s])color:/.test(body))
    .map(([, selector]) => selector.trim());

async function deckHighlighter() {
    const { window } = parse('');
    globalThis.window = window;
    globalThis.document = window.document;
    const { default: RevealHighlight } = await import('reveal.js/plugin/highlight');
    const { hljs } = RevealHighlight();
    registerCarveLanguages(hljs);

    return hljs;
}

/** Scopes over the construct list whose own text no selector colors, on them or on a scope around them. */
function plainScopes(hljs, selectors) {
    const plain = new Map();
    for (const source of constructs) {
        const { document } = parse(`<div class="reveal"><pre><code class="hljs language-carve">${hljs.highlight(source, { language: 'carve' }).value}</code></pre></div>`);
        for (const span of document.querySelectorAll('code span')) {
            const text = [...span.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data).join('');
            const around = [];
            for (let node = span; node.localName !== 'code'; node = node.parentElement) {
                around.push(node);
            }
            if (/\S/.test(text) && !around.some((node) => selectors.some((selector) => node.matches(selector)))) {
                plain.set(span.className, JSON.stringify(text));
            }
        }
    }

    return plain;
}

for (const [name, css] of [['theme.css', () => read('../src/theme.css')], ['a built page', builtPageStyle]]) {
    test(`every scope of a carve fence has a color with ${name}`, async () => {
        const plain = plainScopes(await deckHighlighter(), colorSelectors(monokai + css()));
        assert.deepEqual([...plain].filter(([scope]) => !Object.hasOwn(PLAIN, scope)), []);
        assert.deepEqual(Object.keys(PLAIN).filter((scope) => !plain.has(scope)), [], 'a scope on the plain list is colored or gone');
    });
}

test('a built page and theme.css carry the same highlight rules', () => {
    const rules = (css) => css.split('\n').filter((line) => line.includes('.hljs-'));
    assert.deepEqual(rules(builtPageStyle()), rules(read('../src/theme.css')));
});

test('a weight outranks the font reset reveal puts on every span', () => {
    const weights = read('../src/theme.css').split('\n').filter((line) => /hljs-table.*font-weight/.test(line));
    assert.equal(weights.length, 4);
    for (const line of weights) {
        assert.match(line, /^span:where\(/);
    }
});
