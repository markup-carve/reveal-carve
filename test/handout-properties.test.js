import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handoutOfUsed } from '../src/handout-includes.js';
import { buildHandout } from '../src/handout.js';
import { expandIncludes } from '../src/include.js';
import { markdownWriter } from '../src/markdown.js';
import { carve } from './helpers/engine.js';

const DECKS = 120;
const toMarkdown = await markdownWriter(carve);

/** Random decks that are the same in every run. */
function deckMaker(seed) {
    let state = seed;
    let count = 0;
    const random = (below) => {
        state = (state * 1103515245 + 12345) % 2147483648;

        return Math.floor(state / 65536) % below;
    };
    const pick = (values) => values[random(values.length)];
    const label = () => pick(['a', 'b', 'c', 'd']);
    const word = (kind) => `${kind}${count += 1}`;
    const use = () => pick([
        `[^${label()}]`, `[t][${label()}]`, `![i][${label()}]`, `{{ $${label()} }}`, 'HTML', 'CSS', 'plain', '^[inline]',
    ]);
    const text = (kind = 'text') => `${word(kind)} ${use()} ${use()}`;
    const block = () => pick([
        text(), `> ${text()}`, `- ${text()}\n- ${text()}`, `1. ${text()}`, `| ${text()} |\n^ ${text()}`,
        `::: note "${text()}"\n${text()}\n:::`,
    ]);
    const definition = (kind) => pick([
        `[^${label()}]: ${text(kind)}`, `[${label()}]: /${word(kind)}`, `{$${label()}}: ${text(kind)}`,
        `*[${pick(['HTML', 'CSS'])}]: ${word(kind)}`,
    ]);
    const some = (make, most) => Array.from({ length: random(most + 1) }, () => make());
    const include = (file) => `{{ ${file} ${pick(['#One', '#Two', '#Three', '@region:r', '@lines:1-9'])} }}`;
    const file = (next) => [
        ...['One', 'Two', 'Three'].flatMap((name) => [
            ...(name === 'Two' ? ['%% #region r'] : []),
            `= ${name}`, block(), ...some(block, 2), ...(next && random(2) ? [include(next)] : []), ...some(definition, 1),
            ...(name === 'Two' ? ['%% #endregion'] : []),
        ]),
        ...some(definition, 9),
    ].join('\n\n');
    const chapter = () => [
        ...some(definition, 1), text(), include('x'), ...some(() => include('x'), 1), ...some(block, 2), ...some(definition, 2),
        ...(random(2) ? ['%% notes', text('hidden'), ...some(() => definition('hidden'), 3)] : []),
    ].join('\n\n');

    return { files: { x: `${pick(['', '\uFEFF'])}${file('y')}\n`, y: `${file()}\n` }, chapters: [chapter(), ...some(chapter, 2)] };
}

/** The handout as it was before, and the one without the definitions that only an include brought. */
function handouts({ files, chapters }, options) {
    const resolver = () => ({ path }) => (Object.hasOwn(files, path) ? { text: files[path], id: path } : { error: 'not_found' });
    const read = (added = {}) => chapters.map((text) => {
        added.authored?.push(text);

        return expandIncludes(text, { from: '/deck/main.crv', engine: carve, resolver, ...added }).source;
    }).join('\n\n***\n\n');
    const build = (source) => buildHandout(source, toMarkdown, options);

    let full;

    try {
        full = build(read());
    } catch {
        return null; // The writer refuses what these random references resolve to.
    }

    return [full, handoutOfUsed(read, build)].map((text) => text.split('\n').filter(Boolean));
}

/** The lines of `full` that `short` lacks; `short` may hold no other line and no other order. */
function lostLines(full, short, message) {
    let at = 0;
    const lost = full.filter((line) => line !== short[at] || (at += 1) === 0);
    assert.equal(at, short.length, message);

    return lost;
}

test('a handout only loses lines, and only definitions that an include brought and no text uses', () => {
    let count = 0;

    for (let seed = 1; seed <= DECKS; seed += 1) {
        const deck = deckMaker(seed);
        const built = handouts(deck);

        if (!built) {
            continue;
        }

        const [full, short] = built;
        const authored = deck.chapters.join('\n');

        for (const line of lostLines(full, short, `deck ${seed}`)) {
            const [, mark, label] = /^(\[\^|\[|\*\[)([^\]]+)\]: /.exec(line) ?? [];
            const reference = mark === '*[' ? label : `${mark}${label}]`;

            assert.ok(label, `deck ${seed}: ${line}`);
            assert.ok(!authored.includes(reference), `deck ${seed}: ${line}`);
            assert.ok(!short.some((kept) => !/^\*?\[[^\]]+\]: /.test(kept) && kept.includes(reference)), `deck ${seed}: ${line}`);
            count += 1;
        }
    }

    assert.ok(count > 20, `${count} lines lost`);
});

test('a handout without notes prints no line of them that it did not print before', () => {
    let hidden = 0;

    for (let seed = 1; seed <= DECKS; seed += 1) {
        const built = handouts(deckMaker(seed), { notes: false });

        if (!built) {
            continue;
        }

        const [full, short] = built;

        lostLines(full, short, `deck ${seed}`);
        hidden += full.filter((line) => /hidden\d/.test(line)).length;
        assert.deepEqual(short.filter((line) => /hidden\d/.test(line) && !full.includes(line)), []);
    }

    assert.ok(hidden > 0);
});
