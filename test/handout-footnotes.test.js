import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as carve from '@markup-carve/carve';

import { buildHandout } from '../src/handout.js';
import { findMarkdownWriter } from '../src/markdown.js';

const toMarkdown = await findMarkdownWriter(carve);
const slides = (...parts) => parts.join('\n\n***\n\n');
const handout = (source, options) => buildHandout(source, toMarkdown, options);

test('a reference finds its definition on another slide', () => {
    assert.equal(
        handout(slides('= One\n\nText[^a].', '= Two\n\n[^a]: The note')),
        '# One\n\nText[^a].\n\n---\n\n# Two\n\n[^a]: The note\n',
    );
    assert.equal(handout('A[^a]\n\n--\n\n[^a]: note'), 'A[^a]\n\n---\n\n[^a]: note\n');
});

test('a reference without a definition in the deck stays text', () => {
    assert.equal(handout(slides('A[^a] [^b]', '[^b]: note')), 'A\\[^a\\] [^b]\n\n---\n\n[^b]: note\n');
});

test('body and speaker notes share their definitions', () => {
    assert.equal(
        handout('A[^a]\n\n%% notes\nSaid[^b]\n\n[^a]: alpha\n\n***\n\n[^b]: beta'),
        'A[^a]\n\n**Spoken:**\n\n> Said[^b]\n>\n> [^a]: alpha\n\n---\n\n[^b]: beta\n',
    );
});

test('the first definition in the deck counts', () => {
    assert.equal(handout(slides('A[^a]', 'B\n\n[^a]: one', 'C[^a]\n\n[^a]: two')), 'A[^a]\n\n---\n\nB\n\n[^a]: one\n\n---\n\nC[^a]\n');
});

test('inline footnotes are numbered through the deck, around the numbers in use', () => {
    assert.equal(
        handout(slides('A^[one]\n\n%% notes\nN^[two]', 'B[^b]^[three]\n\n[^b]: beta^[four]', 'C[^2]\n\n[^2]: mine')),
        'A[^1]\n\n[^1]: one\n\n**Spoken:**\n\n> N[^3]\n>\n> [^3]: two\n\n---\n\n'
        + 'B[^b][^4]\n\n[^4]: three\n[^b]: beta[^5]\n[^5]: four\n\n---\n\nC[^2]\n\n[^2]: mine\n',
    );
});

test('code keeps text that looks like a footnote', () => {
    assert.equal(
        handout(slides('`[^a]` ^[one]\n\n```\n[^1]: x ^[y]\n```', 'B^[two]\n\n[^a]: note')),
        '`[^a]` [^1]\n\n```\n[^1]: x ^[y]\n```\n\n[^1]: one\n\n---\n\nB[^2]\n\n[^2]: two\n[^a]: note\n',
    );
});

test('a handout without notes prints no definition that only the notes use', () => {
    const source = slides('A\n\n[^p]: secret [^q]\n\n[^q]: deeper\n\n%% notes\nPrivate[^p] ^[aside]', 'B^[open]');

    assert.equal(handout(source, { notes: false }), 'A\n\n---\n\nB[^1]\n\n[^1]: open\n');
    assert.match(handout(source), /\[\^p\]: secret \[\^q\]\n\[\^q\]: deeper/);
});

test('a definition in left-out notes is printed when visible text uses it, also through another one', () => {
    const source = slides(
        'A[^a]',
        'B\n\n%% notes\nPrivate ^[aside] [other][o]\n\n[^a]: see [^b] and [this][l]\n\n[^b]: deep ^[inner]\n\n[^c]: secret\n\n'
        + '[l]: https://example.com/\n\n[o]: https://example.com/private',
    );

    assert.equal(
        handout(source, { notes: false }),
        'A[^a]\n\n---\n\nB\n\n[^a]: see [^b] and [this](https://example.com/)\n[^b]: deep [^1]\n[^1]: inner\n',
    );
});

test('left-out notes change nothing about a definition that they do not use', () => {
    for (const notes of ['Private', 'Private ^[aside]', '`[^x]`', 'Private[^y]\n\n[^y]: y']) {
        assert.equal(handout(`A\n\n[^x]: unused\n\n%% notes\n${notes}`, { notes: false }), 'A\n\n[^x]: unused\n', notes);
    }
});

test('an unused definition keeps the ones it refers to, except those written in left-out notes', () => {
    const source = 'A\n\n[^x]: see [^y] [^z]\n\n[^y]: why\n\n%% notes\nSaid[^y]\n\n[^z]: private';

    assert.equal(handout(source, { notes: false }), 'A\n\n[^x]: see [^y] \\[^z\\]\n[^y]: why\n');
});

test('footnotes in a snippet definition, which the writer does not print, do not count', () => {
    assert.equal(handout('{$s}: Ref[^x] ^[aside]\n\nA^[one]\n\n%% notes\n[^x]: private', { notes: false }), 'A[^1]\n\n[^1]: one\n');
});

test('a custom notes directive below a definition starts the notes', () => {
    assert.equal(
        handout(slides('A[^a]', 'B\n\n[^a]: alpha\nNOTES:\nPrivate'), { notesDirective: '^NOTES:$', notes: false }),
        'A[^a]\n\n---\n\nB\n\n[^a]: alpha\n',
    );
});

test('a plain writer function and `footnotes: false` convert every slide on its own', () => {
    const source = slides('A[^a]', '[^a]: note');
    const alone = 'A\\[^a\\]\n\n---\n\n[^a]: note\n';

    assert.equal(buildHandout(source, (text) => toMarkdown(text)), alone);
    assert.equal(handout(source, { footnotes: false }), alone);
});
