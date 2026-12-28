/**
 * Speaker timer.
 *
 * `%% minutes: 5` already put a plan on every slide; this compares it with the
 * clock while you talk. The point is not a countdown - it is knowing, at slide
 * nine of twenty, whether you are eight minutes ahead or twelve behind, while
 * there is still room to act on it.
 *
 * Shown in the speaker view by default, because a number on the projector is
 * the audience's problem, not yours.
 */

function minutesOf(slide) {
    return Number(slide?.getAttribute('data-minutes')) || 0;
}

function format(seconds) {
    const sign = seconds < 0 ? '-' : '+';
    const total = Math.abs(Math.round(seconds));
    const minutes = Math.floor(total / 60);

    return `${sign}${minutes}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Minutes planned up to and including a slide, and for the deck as a whole.
 */
export function plannedSeconds(slides, upTo) {
    let elapsed = 0;

    for (let index = 0; index <= upTo && index < slides.length; index += 1) {
        elapsed += minutesOf(slides[index]) * 60;
    }

    return elapsed;
}

// By reveal element: reveal hands plugins another API object than the page has.
const running = new WeakMap();

/** Stop the timer of a deck, if it has one. */
export function stopTimer(deck) {
    running.get(deck.getRevealElement())?.stop();
}

/** The speaker view asks its current slide for events, after `receiver` in the address, and its next slide not. */
function isSpeakerSlide(deck) {
    return Boolean(deck.isSpeakerNotes?.())
        && /[?&]receiver(?:&.*)?&postMessageEvents=true/.test(window.location?.search ?? '');
}

/** The slides that a timer counts, in order. Reveal's scroll view wraps each of them. */
function timedSlides(deck) {
    // Reveal takes hidden slides out only after its plugins have started.
    const counted = (slide) => slide.matches('section')
        && (deck.getConfig().showHiddenSlides || slide.getAttribute('data-visibility') !== 'hidden');

    const sections = deck.getRevealElement().querySelectorAll('.slides > section, .scroll-page-content > section');

    return [...sections].filter(counted).flatMap((section) => (
        [...section.children].some((child) => child.matches('section')) ? [...section.children].filter(counted) : [section]));
}

/**
 * Start the timer of a deck. One that already runs is replaced and keeps its clock.
 *
 * @param {object} deck reveal instance
 * @param {object} config the `carve` config block
 */
export function setupTimer(deck, config = {}) {
    const element = deck.getRevealElement();
    const started = running.get(element)?.started ?? Date.now();
    stopTimer(deck);

    if (!config.timer) {
        return null;
    }

    const parent = element.parentNode || document.body;
    const slides = timedSlides(deck);
    const planned = slides.reduce((sum, slide) => sum + minutesOf(slide), 0);

    if (!planned) {
        return null;
    }

    const box = document.createElement('div');
    box.className = config.timerClass || 'deck-timer';
    box.setAttribute('aria-live', 'off');

    // The speaker view is a separate window that copies the deck; showing the
    // timer only there keeps it off the projector.
    if (config.timer === 'always' || isSpeakerSlide(deck)) {
        box.classList.add('deck-timer-always');
    }

    parent.appendChild(box);

    const tick = () => {
        const index = slides.indexOf(deck.getCurrentSlide?.() || slides[0]);
        const elapsed = (Date.now() - started) / 1000;
        const target = plannedSeconds(slides, index);
        const drift = target - elapsed;

        box.textContent = `${Math.round(elapsed / 60)} / ${planned} min  ${format(drift)}`;
        box.dataset.state = drift < -60 ? 'behind' : drift > 60 ? 'ahead' : 'onpace';
    };

    tick();
    const handle = setInterval(tick, 1000);
    deck.on?.('slidechanged', tick);

    const timer = {
        element: box,
        started,
        tick,
        stop() {
            clearInterval(handle);
            deck.off?.('slidechanged', tick);
            box.remove();
            running.delete(element);
        },
    };
    running.set(element, timer);

    return timer;
}
