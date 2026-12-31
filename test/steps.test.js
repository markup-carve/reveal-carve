/**
 * The steps a slide offers, and the one key that walks them.
 *
 * This is what a speaker with a clicker actually presses, so the order and the
 * hand-back to the deck are worth pinning down: a step that stops working means
 * a slide that cannot be opened in front of an audience.
 */

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { moveDeck, setupSlideSteps, setupSpoilers, stepsOn } from '../src/steps.js';
import { fakeDeck, setupDom, teardownDom } from './helpers/dom.js';

afterEach(teardownDom);

const SLIDE = `<section>
<details><summary>More</summary><p>The long version.</p></details>
<p>Answer: <span class="spoiler">42</span></p>
<div class="code-group">
<input type="radio" class="code-group-radio" name="g" id="g1" checked>
<label class="code-group-label" for="g1">One</label>
<input type="radio" class="code-group-radio" name="g" id="g2">
<label class="code-group-label" for="g2">Two</label>
<div class="code-group-panel">one</div>
<div class="code-group-panel">two</div>
</div>
</section>`;

function deckOn(document) {
    const deck = fakeDeck(document);
    const slide = document.querySelector('section');

    deck.getCurrentSlide = () => slide;
    deck.moves = [];
    deck.getIndices = () => ({ h: 0, v: 0 });
    deck.next = () => deck.moves.push('next');
    deck.prev = () => deck.moves.push('prev');

    return deck;
}

function key(name) {
    const event = new globalThis.window.Event('keydown', { bubbles: true, cancelable: true });
    event.key = name;
    document.dispatchEvent(event);

    return event;
}

test('a slide lists its steps in the order they are written', () => {
    const { document } = setupDom(SLIDE);
    const steps = stepsOn(document.querySelector('section'));

    // details, spoiler, and one step for the code group's second panel.
    assert.equal(steps.length, 3);
    assert.deepEqual(steps.map((step) => step.done), [false, false, false]);
});

test('down takes the next step and leaves the deck alone', () => {
    const { document } = setupDom(SLIDE);
    const deck = deckOn(document);

    setupSlideSteps(deck);

    assert.equal(key('ArrowDown').defaultPrevented, true);
    assert.equal(document.querySelector('details').open, true);

    key('ArrowDown');
    assert.equal(document.querySelector('.spoiler').classList.contains('revealed'), true);

    key('ArrowDown');
    assert.equal(
        [...document.querySelectorAll('input[type="radio"]')].map((radio) => radio.checked)[1],
        true,
    );

    assert.deepEqual(deck.moves, [], 'the deck moved while the slide still had steps');
});

test('once the steps are taken the deck moves on', () => {
    const { document } = setupDom(SLIDE);
    const deck = deckOn(document);

    deck.down = () => {};
    setupSlideSteps(deck);
    key('ArrowDown');
    key('ArrowDown');
    key('ArrowDown');

    assert.deepEqual(deck.moves, []);

    key('ArrowDown');

    // Reveal reads down as vertical navigation and does nothing at the end of a
    // stack, so the move is made here.
    assert.deepEqual(deck.moves, ['next']);
});

test('up takes the last step back, in reverse order', () => {
    const { document } = setupDom(SLIDE);
    const deck = deckOn(document);

    setupSlideSteps(deck);
    key('ArrowDown');
    key('ArrowDown');

    key('ArrowUp');
    assert.equal(document.querySelector('.spoiler').classList.contains('revealed'), false);

    key('ArrowUp');
    assert.equal(document.querySelector('details').open, false);

    // Nothing left to undo: the key goes back to walking the deck.
    deck.up = () => {};
    key('ArrowUp');
    assert.deepEqual(deck.moves, ['prev']);
});

test('a spoiler still answers to a click', () => {
    const { document } = setupDom(SLIDE);

    setupSpoilers(fakeDeck(document));

    const spoiler = document.querySelector('.spoiler');
    spoiler.dispatchEvent(new globalThis.window.Event('click', { bubbles: true }));

    assert.equal(spoiler.classList.contains('revealed'), true);
});

test('a deck with no vertical stack falls back to linear navigation', () => {
    const { document } = setupDom(SLIDE);
    const deck = deckOn(document);

    deck.down = () => {};
    moveDeck(deck, 'down');
    assert.deepEqual(deck.moves, ['next']);

    deck.up = () => {};
    moveDeck(deck, 'up');
    assert.deepEqual(deck.moves, ['next', 'prev']);
});

test('a deck that did move is not moved twice', () => {
    const { document } = setupDom(SLIDE);
    const deck = deckOn(document);
    let v = 0;

    deck.getIndices = () => ({ h: 0, v });
    deck.down = () => { v += 1; };

    moveDeck(deck, 'down');

    assert.deepEqual(deck.moves, []);
});

test('a step inside a panel nobody can see is not offered', () => {
    const { document } = setupDom(`<section><div class="tabs" role="tablist">
<button type="button" role="tab" aria-selected="true" class="tabs-label">One</button>
<button type="button" role="tab" aria-selected="false" class="tabs-label">Two</button>
<div role="tabpanel" class="tabs-panel">shown</div>
<div role="tabpanel" class="tabs-panel" hidden><details><summary>Later</summary><p>Hidden.</p></details></div>
</div></section>`);

    // One step for the second tab, and none for the details in the panel that
    // is not on show.
    assert.equal(stepsOn(document.querySelector('section')).length, 1);
});

test('a written role on a tab does not offer the steps of its hidden panel', () => {
    const folded = '<details><summary>Later</summary><p>Hidden.</p></details>';

    for (const role of ['region', 'tab']) {
        const { document } = setupDom(`<section><div class="tabs" role="tablist">
<button type="button" role="tab" aria-selected="true" aria-controls="p1">One</button>
<button type="button" role="tab" aria-selected="false" aria-controls="p2">Two</button>
<div class="tab-panel tabs-panel" id="p1" role="${role}">shown</div>
<div class="tab-panel tabs-panel" id="p2" role="${role}" hidden>${folded}</div>
</div></section>`);

        assert.equal(stepsOn(document.querySelector('section')).length, 1, role);
    }

    for (const role of ['tabpanel', 'tab']) {
        const { document } = setupDom(`<section><div class="tabs" role="group">
<input type="radio" class="tabs-radio" name="t" checked><input type="radio" class="tabs-radio" name="t">
<div class="tab-panel tabs-panel" role="${role}">shown</div>
<div class="tab-panel tabs-panel" role="${role}">${folded}</div>
</div></section>`);

        assert.equal(stepsOn(document.querySelector('section')).length, 1, `radio group, ${role}`);
        stepsOn(document.querySelector('section'))[0].take();
        assert.equal(document.querySelectorAll('input')[1].checked, true, `radio group, ${role}`);
    }
});

test('a group driven by reveal fragments is left to reveal', () => {
    const { document } = setupDom(`<section><div class="tabs" role="tablist">
<button type="button" role="tab" aria-selected="true" class="tabs-label">One</button>
<button type="button" role="tab" aria-selected="false" class="tabs-label">Two</button>
<div role="tabpanel" class="tabs-panel">one</div>
<div role="tabpanel" class="tabs-panel" hidden>two</div>
<span class="fragment carve-tab-step" data-tab-index="1"></span>
</div></section>`);

    assert.deepEqual(stepsOn(document.querySelector('section')), []);
});

test('a spoiler is a control, not a span nobody can reach', () => {
    const { document } = setupDom(SLIDE);

    setupSpoilers(fakeDeck(document));

    const spoiler = document.querySelector('.spoiler');

    assert.equal(spoiler.getAttribute('role'), 'button');
    assert.equal(spoiler.getAttribute('tabindex'), '0');
    assert.equal(spoiler.getAttribute('aria-expanded'), 'false');
    assert.match(spoiler.getAttribute('aria-label'), /hidden/i);

    const press = (key) => {
        const event = new globalThis.window.Event('keydown', { bubbles: true, cancelable: true });
        event.key = key;
        spoiler.dispatchEvent(event);

        return event;
    };

    const enter = press('Enter');

    assert.equal(spoiler.getAttribute('aria-expanded'), 'true');
    assert.match(spoiler.getAttribute('aria-label'), /shown/i);
    assert.equal(enter.defaultPrevented, true, 'space and enter must not also reach the deck');

    press(' ');
    assert.equal(spoiler.getAttribute('aria-expanded'), 'false');
});

test('the step model and the control agree on the state', () => {
    const { document } = setupDom(SLIDE);
    const deck = deckOn(document);

    setupSpoilers(deck);
    setupSlideSteps(deck);

    key('ArrowDown');
    key('ArrowDown');

    const spoiler = document.querySelector('.spoiler');

    assert.equal(spoiler.classList.contains('revealed'), true);
    assert.equal(spoiler.getAttribute('aria-expanded'), 'true');
});

const group = (name, ...panels) => `<div class="tabs">${panels.map((_, at) => (
    `<input type="radio" class="tabs-radio" name="${name}" id="${name}-${at}"${at ? '' : ' checked'}>`)).join('')}${
    panels.map((panel) => `<div class="tab-panel tabs-panel" role="group">${panel}</div>`).join('')}</div>`;

/** The ids of the checked radios, with the open details and spoilers. */
const state = (document) => [
    ...[...document.querySelectorAll('input')].filter((radio) => radio.checked ?? radio.hasAttribute('checked')).map(({ id }) => id),
    ...[...document.querySelectorAll('details[open]')].map(() => 'details'),
    ...[...document.querySelectorAll('.revealed')].map(() => 'spoiler'),
].join(' ');

/** Take every step of the slide, then undo them all, and list the states on the way. */
function walk(document) {
    const slide = document.querySelector('section');
    const down = [state(document)];
    const up = [];

    for (let step; (step = stepsOn(slide).find(({ done }) => !done)) && down.length < 20;) {
        step.take();
        down.push(state(document));
    }
    for (let step; (step = stepsOn(slide).reverse().find(({ done }) => done)) && up.length < 20;) {
        up.push(state(document));
        step.undo();
    }

    return { down, up: [...up, state(document)].reverse() };
}

test('nested tab groups show every panel once, down and up', () => {
    const inner = group('in', 'in1', 'in2');
    const { document } = setupDom(`<section>${group('out', inner, 'bee', group('last', 'l1', 'l2'))}</section>`);
    const { down, up } = walk(document);

    assert.deepEqual(down, [
        'out-0 in-0 last-0', 'out-0 in-1 last-0', 'out-1 in-1 last-0', 'out-2 in-1 last-0', 'out-2 in-1 last-1',
    ]);
    assert.deepEqual(up, down);
});

test('a panel opens its details and spoilers before the next panel', () => {
    const { document } = setupDom(`<section>${group('g',
        '<details><summary>M</summary><span class="spoiler">42</span></details>', 'two')}</section>`);
    const { down, up } = walk(document);

    assert.deepEqual(down, ['g-0', 'g-0 details', 'g-0 details spoiler', 'g-1 details spoiler']);
    assert.deepEqual(up, down);
});

test('a slide or a page element that looks like a group itself keeps the steps', () => {
    for (const [before, after] of [['<section class="tabs">', '</section>'],
        ['<details open><section>', '</section></details>']]) {
        const { document } = setupDom(`${before}${group('g', 'one', 'two')}${after}`);

        assert.equal(stepsOn(document.querySelector('section')).length, 1, before);
        teardownDom();
    }
});
