import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import * as carve from '@markup-carve/carve';

import { buildPage } from '../src/build.js';

const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const stacked = /\.reveal :is\(ul, ol, dl\) \+ :is\(ul, ol, dl\):not\(li > \*\) \{[^}]*display: table/;

test('a built page stacks a list that follows another', () => {
    const directory = mkdtempSync(join(tmpdir(), 'reveal-carve-lists-'));
    const source = join(directory, 'deck.crv');
    const target = join(directory, 'deck.html');
    writeFileSync(source, '= Two lists\n\n- Apples\n- Pears\n\n1. First\n2. Second\n');
    buildPage({ source, target, render: (text) => carve.render(text, { sections: false }) });
    const page = readFileSync(target, 'utf8');
    assert.match(page, /<ul>[\s\S]*<\/ul>\s*<ol>/);
    assert.match(page, stacked);
});

test('the theme stacks it too, at the list margin on a left-aligned slide', () => {
    assert.match(css, stacked);
    assert.match(css, /\.reveal section\.center :is\(ul, ol, dl\) \+ :is\(ul, ol, dl\):not\(li > \*\) \{[^}]*margin-left: auto/);
});

test('lists nested in an item keep their indent', async () => {
    const { parseHTML } = await import('linkedom');
    const html = carve.render('- Parent\n\n  - Child\n\n  1. Step\n', { sections: false });
    const { document } = parseHTML(`<div class="reveal">${html}</div>`);
    const nested = document.querySelector('li > ol');
    assert.ok(nested, html);
    assert.ok(!nested.matches('.reveal :is(ul, ol, dl) + :is(ul, ol, dl):not(li > *)'));
});
