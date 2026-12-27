import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { plannedSeconds, setupTimer, stopTimer } from '../src/timer.js';
import { fakeDeck, setupDom, teardownDom } from './helpers/dom.js';

afterEach(teardownDom);

const PLANNED = '<section data-minutes="5"></section><section data-minutes="10"></section>'
    + '<section data-minutes="3"></section>';

test('adds up the minutes planned before a slide', () => {
    const { document } = setupDom(PLANNED);
    const slides = [...document.querySelectorAll('.slides > section')];

    assert.equal(plannedSeconds(slides, 0), 300);
    assert.equal(plannedSeconds(slides, 2), 1080);
});

test('shows the plan against the clock', () => {
    const { document } = setupDom(PLANNED);
    const deck = fakeDeck(document, {});
    deck.getCurrentSlide = () => document.querySelector('.slides > section');

    const timer = setupTimer(deck, { timer: true });

    assert.ok(timer);
    assert.match(timer.element.textContent, /0 \/ 18 min\s+\+5:00/);
    timer.stop();
});

test('says when the speaker is behind', () => {
    const { document } = setupDom(PLANNED);
    const deck = fakeDeck(document, {});
    deck.getCurrentSlide = () => document.querySelector('.slides > section');

    const timer = setupTimer(deck, { timer: true });
    // Pretend the talk started twenty minutes ago.
    timer.element.dataset.state = '';
    const realNow = Date.now;
    Date.now = () => realNow() + 20 * 60 * 1000;
    timer.tick();
    Date.now = realNow;

    assert.equal(timer.element.dataset.state, 'behind');
    timer.stop();
});

test('stays away unless asked for', () => {
    const { document } = setupDom(PLANNED);

    assert.equal(setupTimer(fakeDeck(document, {}), {}), null);
    assert.equal(document.querySelectorAll('.deck-timer').length, 0);
});

test('stays away when no slide carries a plan', () => {
    const { document } = setupDom('<section></section>');

    assert.equal(setupTimer(fakeDeck(document, {}), { timer: true }), null);
});

test('counts the slides inside a vertical stack', () => {
    const { document } = setupDom('<section><section data-minutes="1"></section><section data-minutes="2"></section></section>');
    const deck = fakeDeck(document, {});
    deck.getCurrentSlide = () => document.querySelectorAll('.slides section section')[1];

    const timer = setupTimer(deck, { timer: true });

    assert.match(timer.element.textContent, /0 \/ 3 min\s+\+3:00/);
    timer.stop();
});

test('is shown in the speaker view and hidden on the projector', () => {
    // The speaker view asks for events from its current slide, not from its preview of the next one.
    for (const [speaker, postMessageEvents] of [[true, true], [true, false], [false, true]]) {
        const { document, window } = setupDom(PLANNED);
        window.location = { search: postMessageEvents ? '?receiver&postMessageEvents=true' : '?postMessageEvents=true&receiver&controls=false' };
        const deck = { ...fakeDeck(document, { postMessageEvents: true }), isSpeakerNotes: () => speaker };
        const timer = setupTimer(deck, { timer: true });

        assert.equal(timer.element.classList.contains('deck-timer-always'), speaker && postMessageEvents);
        timer.stop();
    }
});

test('a timer that is started again keeps its clock', () => {
    const { document } = setupDom(PLANNED);
    const deck = fakeDeck(document, {});
    const realNow = Date.now;
    const first = setupTimer(deck, { timer: true });

    Date.now = () => realNow() + 10 * 60 * 1000;
    try {
        assert.equal(setupTimer(deck, { timer: true }).started, first.started);
        assert.match(document.querySelector('.deck-timer').textContent, /^10 \//);
        setupTimer(deck, {});
        assert.equal(document.querySelectorAll('.deck-timer').length, 0);
    } finally {
        Date.now = realNow;
    }
});

test('another API object of the same deck reaches the running timer', () => {
    const { document } = setupDom(PLANNED);
    const deck = fakeDeck(document, {});

    setupTimer(deck, { timer: true });
    setupTimer({ ...deck }, { timer: true });
    assert.equal(document.querySelectorAll('.deck-timer').length, 1);

    stopTimer({ ...deck });
    assert.equal(document.querySelectorAll('.deck-timer').length, 0);
});

test('hidden slides are not part of the plan', () => {
    const { document } = setupDom('<section><section data-visibility="hidden" data-minutes="10"></section>'
        + '<section data-minutes="2"></section></section><section data-visibility="hidden" data-minutes="4"></section>');
    const timer = setupTimer(fakeDeck(document, {}), { timer: true });

    assert.match(timer.element.textContent, /0 \/ 2 min/);
    timer.stop();
});
