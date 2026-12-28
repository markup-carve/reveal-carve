import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import plugin, { convert, ensureFooter, protectCallouts } from '../src/plugin.js';
import { fakeDeck, fakeEngine, setupDom, teardownDom } from './helpers/dom.js';

afterEach(teardownDom);

test('converts an inline deck into slides', async () => {
    const { document } = setupDom(
        '<section data-carve><textarea data-template>one\n\n***\n\ntwo</textarea></section>',
    );
    const deck = fakeDeck(document, { carve: { carve: fakeEngine() } });

    await plugin().init(deck);

    const slides = document.querySelectorAll('.slides > section');
    assert.equal(slides.length, 2);
    assert.match(slides[0].innerHTML, /<p>one<\/p>/);
});

test('fetches an external source and renders it', async () => {
    const { document } = setupDom('<section data-carve="deck.crv"></section>');
    let requested = '';

    globalThis.fetch = async (url) => {
        requested = url;

        return { ok: true, text: async () => '# Title' };
    };

    await plugin().init(fakeDeck(document, { carve: { carve: fakeEngine() } }));

    assert.equal(requested, 'deck.crv');
    assert.match(document.querySelector('.slides > section').innerHTML, /Title/);
});

test('reports a source it could not load', async () => {
    const { document } = setupDom('<section data-carve="missing.crv"></section>');
    globalThis.fetch = async () => ({ ok: false, status: 404 });

    await assert.rejects(
        () => plugin().init(fakeDeck(document, { carve: { carve: fakeEngine() } })),
        /cannot load missing\.crv \(404\)/,
    );
});

test('forwards the source section attributes onto every generated slide', async () => {
    const { document } = setupDom(
        '<section data-carve data-background="#fff" class="wide">'
        + '<textarea data-template>one\n\n---\n\ntwo</textarea></section>',
    );

    await plugin().init(fakeDeck(document, { carve: { carve: fakeEngine() } }));

    for (const slide of document.querySelectorAll('.slides > section')) {
        assert.equal(slide.getAttribute('data-background'), '#fff');
        assert.ok(slide.classList.contains('wide'));
        assert.equal(slide.getAttribute('data-carve-parsed'), 'true');
    }
});

test('does not forward its own configuration attributes', async () => {
    const { document } = setupDom(
        '<section data-carve data-separator="\\n---\\n" data-charset="utf-8">'
        + '<textarea data-template>one</textarea></section>',
    );

    await plugin().init(fakeDeck(document, { carve: { carve: fakeEngine() } }));

    const slide = document.querySelector('.slides > section');
    assert.equal(slide.hasAttribute('data-separator'), false);
    assert.equal(slide.hasAttribute('data-charset'), false);
});

test('converts a second time without touching what it already did', async () => {
    const { document } = setupDom('<section data-carve><textarea data-template>one</textarea></section>');
    const deck = fakeDeck(document, { carve: { carve: fakeEngine() } });

    await plugin().init(deck);
    await plugin().init(deck);

    assert.equal(document.querySelectorAll('.slides > section').length, 1);
});

test('asks for an engine only when there is something to render', async () => {
    const { document } = setupDom('<section><h2>Already built</h2></section>');

    await plugin().init(fakeDeck(document, {}));

    assert.equal(document.querySelectorAll('.slides > section').length, 1);
});

test('names the missing engine when a source does need one', async () => {
    const { document } = setupDom('<section data-carve><textarea data-template>x</textarea></section>');

    await assert.rejects(
        () => plugin().init(fakeDeck(document, {})),
        /no Carve engine found/,
    );
});

test('takes a plain render function instead of an engine', async () => {
    const { document } = setupDom('<section data-carve><textarea data-template>x</textarea></section>');

    await plugin().init(fakeDeck(document, { carve: { render: () => '<p>rendered</p>' } }));

    assert.match(document.querySelector('.slides > section').innerHTML, /rendered/);
});

test('adds a footer when one is configured', () => {
    const { document } = setupDom('<section></section>');
    const deck = fakeDeck(document);

    ensureFooter(deck, { footer: '<a href="x">Overview</a>' });

    const footer = document.querySelector('.deck-footer');
    assert.ok(footer);
    assert.match(footer.innerHTML, /Overview/);
});

test('adds no footer without content, and never a second one', () => {
    const { document } = setupDom('<section></section>');
    const deck = fakeDeck(document);

    ensureFooter(deck, {});
    assert.equal(document.querySelectorAll('.deck-footer').length, 0);

    ensureFooter(deck, { footer: 'a' });
    ensureFooter(deck, { footer: 'a' });
    assert.equal(document.querySelectorAll('.deck-footer').length, 1);
});

test('passes the separators from the section through to the slicer', async () => {
    const { document } = setupDom(
        '<section data-carve data-separator="\\r?\\n===\\r?\\n">'
        + '<textarea data-template>one\n\n===\n\ntwo</textarea></section>',
    );

    await plugin().init(fakeDeck(document, { carve: { carve: fakeEngine() } }));

    assert.equal(document.querySelectorAll('.slides > section').length, 2);
});

test('takes the engine from the documented engine option', async () => {
    const { document } = setupDom('<section data-carve><textarea data-template>x</textarea></section>');

    await plugin().init(fakeDeck(document, { carve: { engine: fakeEngine() } }));

    assert.match(document.querySelector('.slides > section').innerHTML, /<p>x<\/p>/);
});

test('leaves footnote definitions alone when asked to', async () => {
    const { document } = setupDom('<section data-carve><textarea data-template>A[^n]\n\n***\n\nB\n\n[^n]: alpha</textarea></section>');

    await plugin().init(fakeDeck(document, { carve: { render: (text) => text, footnotes: false } }));

    const [first, second] = document.querySelectorAll('.slides > section');
    assert.equal(first.textContent.trim(), 'A[^n]');
    assert.match(second.textContent, /\[\^n\]: alpha/);
});

const callouts = (code) => `<section><pre><code class="language-js">${code}</code></pre></section>`;
const badge = (number) => `<b class="callout" data-callout="${number}">${number}</b>`;

test('a callout badge returns to its own place after highlighting', () => {
    const { document } = setupDom(callouts(`const a = 1\nconst b = 2;  ${badge(1)}\nrun(1) // see ${badge(12)}`));
    const deck = fakeDeck(document);
    const block = document.querySelector('code');

    protectCallouts(deck);
    block.innerHTML = '<span class="hljs-keyword">const</span> a = <span class="hljs-number">1</span>\n'
        + '<span class="hljs-keyword">const</span> b = <span class="hljs-number">2</span>;  <span class="hljs-number">1</span>\n'
        + 'run(<span class="hljs-number">1</span>) <span class="hljs-comment">// see 12</span>';
    deck.emit('ready');

    assert.equal(
        block.innerHTML,
        '<span class="hljs-keyword">const</span> a = <span class="hljs-number">1</span>\n'
        + `<span class="hljs-keyword">const</span> b = <span class="hljs-number">2</span>;  ${badge(1)}\n`
        + `run(<span class="hljs-number">1</span>) <span class="hljs-comment">// see ${badge(12)}</span>`,
    );
});

test('a callout badge returns to every step of a block with line steps', () => {
    const { document } = setupDom(callouts(`a = 1\nb = 2 ${badge(1)}`));
    const deck = fakeDeck(document);
    const block = document.querySelector('code');

    protectCallouts(deck);
    block.innerHTML = 'a = 1\nb = 2 1';
    block.after(block.cloneNode(true), block.cloneNode(true));
    [...document.querySelectorAll('code + code')].forEach((code) => code.classList.add('fragment'));
    block.parentNode.insertAdjacentHTML('beforeend', '<code>c = 3\nd = 4 1</code>');
    deck.emit('ready');

    assert.deepEqual(
        [...document.querySelectorAll('code')].map((code) => code.innerHTML),
        [...Array(3).fill(`a = 1\nb = 2 ${badge(1)}`), 'c = 3\nd = 4 1'],
    );
});

test('a callout badge returns to a numbered block, which has no line breaks', () => {
    const { document } = setupDom(callouts(`a = 1\n\nb = 2 ${badge(1)}`));
    const deck = fakeDeck(document);
    const block = document.querySelector('code');

    protectCallouts(deck);
    block.innerHTML = '<table><tr><td>a = 1</td></tr><tr><td> </td></tr><tr><td>b = 2 1</td></tr></table>';
    deck.emit('ready');

    assert.equal(block.querySelectorAll('td')[2].innerHTML, `b = 2 ${badge(1)}`);
    assert.equal(block.querySelectorAll('.callout').length, 1);
});

test('converting again keeps one timer, and destroying the plugin stops it', async () => {
    const { document } = setupDom('<section data-minutes="5"></section>');
    const deck = fakeDeck(document, { carve: { timer: 'always' } });
    const removed = [];
    deck.off = (name) => removed.push(name);
    const instance = plugin();

    await instance.init(deck);
    await instance.convert(deck);
    assert.equal(document.querySelectorAll('.deck-timer').length, 1);
    assert.deepEqual(removed, ['slidechanged']);

    instance.destroy();
    assert.equal(document.querySelectorAll('.deck-timer').length, 0);
    assert.deepEqual(removed, ['slidechanged', 'slidechanged']);
});

test('a deck destroyed while it loads starts no timer', async () => {
    const { document } = setupDom('<section data-carve="a.crv"></section><section data-minutes="5"></section>');
    globalThis.fetch = async () => ({ ok: true, text: async () => 'A' });
    const instance = plugin();
    const loading = instance.init(fakeDeck(document, { carve: { carve: fakeEngine(), timer: 'always' } }));

    instance.destroy();
    await loading;
    assert.equal(document.querySelectorAll('.deck-timer').length, 0);
});

test('a start that was destroyed adds nothing to the next one', async () => {
    const { document } = setupDom('<section data-carve="a.crv"></section><section data-minutes="5"></section>');
    const answers = [];
    globalThis.fetch = () => new Promise((resolve) => {
        answers.push(() => resolve({ ok: true, text: async () => 'A' }));
    });
    const instance = plugin();
    const old = instance.init(fakeDeck(document, { carve: { carve: fakeEngine(), timer: 'always' } }));

    instance.destroy();
    const next = instance.init(fakeDeck(document, { carve: { carve: fakeEngine() } }));
    answers[1]();
    await next;
    answers[0]();
    await old;
    assert.equal(document.querySelectorAll('.deck-timer').length, 0);
});

test('a slide that cannot be rendered does not stop the others, also beside a heading like a footnote id', async () => {
    const { document } = setupDom('<section data-carve><script type="text/template">= fn1\n\n***\n\n= fn2\n\nBAD</script></section>');
    const render = (text) => {
        if (text.includes('BAD')) {
            throw new Error('bad');
        }

        return `<h1 id="fn1">${text}</h1>`;
    };

    await plugin().init(fakeDeck(document, { carve: { render } }));
    assert.equal(document.querySelectorAll('.slides > section').length, 2);
    assert.equal(document.querySelectorAll('.carve-error').length, 1);
});

test('the timer waits until the deck is ready, which a destroyed deck never is', async () => {
    const { document } = setupDom('<section data-minutes="5"></section>');
    let isReady = false;
    const deck = { ...fakeDeck(document, { carve: { timer: 'always' } }), isReady: () => isReady };
    const instance = plugin();

    await instance.init(deck);
    assert.equal(document.querySelectorAll('.deck-timer').length, 0);
    deck.emit('ready');
    assert.equal(document.querySelectorAll('.deck-timer').length, 0, 'the event of another deck on the same element');
    isReady = true;
    // A later plugin adds slides, and the scroll view wraps them, before the deck is ready.
    const slides = document.querySelector('.slides');
    slides.insertAdjacentHTML('beforeend', '<section data-minutes="20"></section>');
    slides.innerHTML = [...slides.children].map((slide) => `<div class="scroll-page-content">${slide.outerHTML}</div>`).join('');
    deck.emit('ready');
    assert.match(document.querySelector('.deck-timer').textContent, /\/ 25 min/);

    instance.destroy();
    deck.emit('ready');
    assert.equal(document.querySelectorAll('.deck-timer').length, 0);
});

test('a destroyed deck that starts late leaves the timer of the next deck on its element alone', async () => {
    const { document } = setupDom('<section data-minutes="5"></section>');
    const gone = { ...fakeDeck(document, { carve: { timer: 'always' } }), isReady: () => false };
    let isReady = false;
    const deck = { ...fakeDeck(document, { carve: { timer: 'always' } }), isReady: () => isReady };
    const instance = plugin();

    await instance.init(deck);
    await plugin().init(gone);
    isReady = true;
    deck.emit('ready');
    assert.equal(document.querySelectorAll('.deck-timer').length, 1);
    instance.destroy();
    assert.equal(document.querySelectorAll('.deck-timer').length, 0);
});

test('a conversion that outlives the deck starts no timer', async () => {
    const { document } = setupDom('<section data-minutes="5"></section>');
    const deck = fakeDeck(document, { carve: { carve: fakeEngine(), timer: 'always' } });
    const instance = plugin();

    await instance.init(deck);
    document.querySelector('.slides').insertAdjacentHTML('beforeend', '<section data-carve="a.crv"></section>');
    globalThis.fetch = async () => ({ ok: true, text: async () => 'A' });
    assert.equal(instance.convert, convert);
    // Reveal hands plugins another object than the page has.
    const converting = instance.convert({ ...deck });

    instance.destroy();
    await converting;
    assert.equal(document.querySelectorAll('.deck-timer').length, 0);
});
