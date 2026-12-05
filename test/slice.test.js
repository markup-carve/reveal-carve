import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULTS, parseSlide, renderDeck, renderSlide, splitSlidesSource, unwrapSections } from '../src/slice.js';
import { carve } from './helpers/engine.js';

// A stand-in for the Carve engine: enough structure to assert on, no dependency.
const render = (text) => `<section id="x"><p>${text.trim()}</p></section>`;

test('strips the section wrappers Carve puts around headings', () => {
    assert.equal(unwrapSections('<section id="a"><h2>T</h2></section>'), '<h2>T</h2>');
});

test('reads the class directive and keeps it out of the body', () => {
    const slide = parseSlide('%% class: center title\n\n# Hello\n');

    assert.equal(slide.className, 'center title');
    assert.equal(slide.body, '# Hello');
});

test('splits speaker notes off the body', () => {
    const slide = parseSlide('Body text\n\n%% notes\n\nSay this out loud\n');

    assert.equal(slide.body, 'Body text');
    assert.equal(slide.notes, 'Say this out loud');
});

test('carries raw attributes onto the section', () => {
    const html = renderSlide('%% attr: data-background="#fff"\n\nHello\n', render);

    assert.match(html, /<section data-background="#fff">/);
});

test('renders notes into an aside', () => {
    const html = renderSlide('Body\n\n%% notes\n\nNote\n', render);

    assert.match(html, /<aside class="notes">\s*<p>Note<\/p>\s*<\/aside>/);
});

test('splits a document into slides', () => {
    const slides = renderDeck('One\n\n***\n\nTwo\n\n***\n\nThree\n', render);

    assert.equal(slides.length, 3);
    assert.match(slides[1], /<p>Two<\/p>/);
});

test('literal tilde runs do not hide a star slide boundary (#79)', () => {
    assert.equal(splitSlidesSource('A\n~~~\n***\nB', DEFAULTS.separator).length, 2);
    assert.equal(splitSlidesSource('A\n~~~~code\n***\nB', DEFAULTS.separator).length, 2);
});

test('dash boundaries need the 0.1 legacy setting (#80)', () => {
    const source = 'A\n\n---\n\nB\n\n***\n\nC';
    assert.equal(renderDeck(source, render).length, 2);
    assert.equal(renderDeck(source, render, { legacyDashSeparator: true }).length, 3);
});

test('Carve render shows a thematic break where the deck splits (#80)', () => {
    const source = '= One\n\n***\n\n= Two\n\n***\n\n= Three\n';
    assert.equal(renderDeck(source, (text) => carve.render(text, { sections: false })).length, 3);
    assert.equal((carve.render(source, { sections: false }).match(/<hr>/g) || []).length, 2);
});

test('splits on the canonical Carve 0.2 thematic break too', () => {
    const slides = renderDeck('One\n\n---\n\nTwo\n\n***\n\nThree\n', render, { legacyDashSeparator: true });

    assert.equal(slides.length, 3);
    assert.match(slides[2], /<p>Three<\/p>/);
});

test('keeps marked in-slide rules inside LF and CRLF decks', () => {
    for (const newline of ['\n', '\r\n']) {
        const source = ['One', '', '% in-slide-rule', '', '***', '', '***', '', 'Two'].join(newline);
        const slides = renderDeck(source, render);

        assert.equal(slides.length, 2, JSON.stringify(newline));
        assert.doesNotMatch(slides[0], /in-slide-rule/);
    }
});

test('keeps slide separators inside fenced code on their slide', () => {
    for (const fence of ['````']) {
        for (const indent of ['', '   ']) {
            const source = ['One', '', `${indent}${fence}text`, 'hello', '***', '---', 'world', `${indent}${fence}`, '', '***', '', 'Two'].join('\n');
            const slides = renderDeck(source, render);

            assert.equal(slides.length, 2, `${indent}${fence}`);
            assert.match(slides[0], /hello\n\*\*\*\n---\nworld/);
        }
    }
});

test('keeps a literal import marker inside fenced code', () => {
    const source = ['````text', '% in-slide-rule', '', '***', '````'].join('\n');
    const slide = renderSlide(source, render);

    assert.match(slide, /% in-slide-rule\n\n\*\*\*/);
});

test('nests a vertical stack in one outer section', () => {
    const slides = renderDeck('Top\n\n--\n\nBelow\n', render);

    assert.equal(slides.length, 1);
    assert.equal(slides[0].match(/<section>/g).length, 3);
});

test('leaves a three-dash separator out of the vertical split', () => {
    const slides = renderDeck('One\n\n---\n\nTwo\n', render, { legacyDashSeparator: true });

    assert.equal(slides.length, 2);
    assert.ok(!slides[0].includes('Two'));
});

test('honors custom separators', () => {
    const slides = renderDeck('One\n\n===\n\nTwo\n', render, { separator: '\\r?\\n===\\r?\\n' });

    assert.equal(slides.length, 2);
});

test('a slide without directives still renders', () => {
    const html = renderSlide('Just text\n', render);

    assert.equal(html, '<section>\n<p>Just text</p>\n</section>');
});

test('a typed metadata block keeps its closer out of the slide separators (C2-B-232)', () => {
    const source = '= One\n\n{#meta}\n---yaml\nauthor: Ada\n---\n\n::: note\nx\n:::\n\n***\n\n= Two\n';
    const slides = splitSlidesSource(source, DEFAULTS.separator);
    assert.equal(slides.length, 2);
    assert.match(slides[0], /---yaml\nauthor: Ada\n---\n\n::: note/);
});

test('a typed opener that a paragraph line glues to is text, so the next rule still separates', () => {
    const slides = splitSlidesSource('text\n---yaml\nmore\n\n***\n\nnext\n', DEFAULTS.separator);
    assert.equal(slides.length, 2);
});
