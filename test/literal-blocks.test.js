import assert from 'node:assert/strict';
import { test } from 'node:test';

import { upgrade } from '@markup-carve/carve/upgrade';

import { buildHandout } from '../src/handout.js';
import { lintSource } from '../src/lint.js';
import { findMarkdownWriter } from '../src/markdown.js';
import { deckMinutes, extractFootnotes, headingOf, renderDeck, splitAtHeading } from '../src/slice.js';
import { upgradeDeck } from '../src/upgrade.js';
import { carve } from './helpers/engine.js';

const render = (text) => carve.render(text, { sections: false });
const deck = (source, options) => renderDeck(source, render, options);
const FENCE = '```';

test('a separator inside a block comment starts no slide', () => {
    const slides = deck('= A\n\n%%%\n***\nHidden text\n%%%\n\n= B');

    assert.equal(slides.length, 1);
    assert.match(slides[0], /<h1 id="A">A<\/h1>\s*<h1 id="B">B<\/h1>/);
    assert.doesNotMatch(slides[0], /Hidden/);
});

test('directives inside a block comment stay hidden', () => {
    assert.doesNotMatch(deck('= A\n\n%%%\n%% class: x\n%% notes\n%%%\n\nText')[0], /class="x"|notes/);
});

for (const [what, content, options] of [
    ['a vertical separator', 'foo\n--\nbar'],
    ['a notes directive', '%% notes\nhi'],
    ['a class directive', '%% class: x\nhi'],
    ['a footnote definition', '[^a]: demo'],
    ['a heading', '= Code', { splitAtHeading: 1 }],
]) {
    test(`${what} inside a code fence stays code`, () => {
        assert.deepEqual(deck(`${FENCE}txt\n${content}\n${FENCE}`, options), [
            `<section>\n<pre><code class="language-txt">${content}\n</code></pre>\n</section>`,
        ]);
    });
}

test('a fence nested in a list item hides its content and nothing after it', () => {
    assert.match(deck(`- a\n\n      ${FENCE}\n      %% notes\n      ${FENCE}\n`)[0], /<code>%% notes/);
    assert.equal(deck(`- ${FENCE}js\n  a\n  ${FENCE}\n\n***\n\n= B`).length, 2);
});

test('a literal block ends with its container, so nothing after it is hidden', () => {
    const [first, second] = deck('- %%%\n  hidden\n\n***\n\n= B\n\n%% notes\nSpeaker');

    assert.doesNotMatch(first, /hidden/);
    assert.match(second, /<aside class="notes">\s*<p>Speaker/);

    for (const marker of ['- ', '- [ ] ', '- [!] ', 'a. ', 'iv. ', '1) ', '. ', '- - ', '[^n]: ', '- a\n\n  ', ':: t\n: ']) {
        for (const closer of ['', `    ${FENCE}\n`]) {
            const source = `x\n\n${marker}${FENCE}js\n    %% class: x\n${closer}\n***\n\n= B`;

            assert.equal(deck(source).length, 2, source);
            assert.doesNotMatch(deck(source)[0], /<section class/, source);
        }
    }
});

test('text that only looks like a container hides nothing', () => {
    // The engine knows no task state `a`, and a colon without a term is text.
    assert.match(deck('- [a] %%%\n  %% notes\n  private')[0], /<aside class="notes">\s*<p>private/);
    assert.equal(deck(`- a\n  - ${FENCE}\n\t%% notes\n\t${FENCE}\n\n***\n\n= B`).length, 2);
});

test('a list marker below paragraph text opens no container, as in the engine', () => {
    assert.equal(deck(`text\n- ${FENCE}\n  a\n\n***\n\n= B`).length, 2);
});

test('a backtick run with a backtick in its info is text, as in the engine', () => {
    assert.equal(deck(`${FENCE}a\`b\n\n***\n\n= B`).length, 2);
});

test('the agenda and the minutes ignore a heading and a separator inside a fence', () => {
    assert.equal(headingOf(`${FENCE}\n= Code\n${FENCE}\n\n= Real`), 'Real');
    assert.equal(deckMinutes(`= A\n\n${FENCE}\n--\n${FENCE}`).slides.length, 1);
});

test('upgrading keeps the content of a 0.1 tilde fence', () => {
    for (const separator of ['---', '--']) {
        const { output, check } = upgradeDeck(`~~~yaml\none\n${separator}\ntwo\n~~~\n`, { upgrade });

        assert.equal(output, `${FENCE}yaml\none\n${separator}\ntwo\n${FENCE}\n`);
        assert.equal(check, 'pass');
    }
});

test('a footnote keeps its continuation paragraphs', () => {
    for (const eol of ['\n', '\r\n']) {
        const source = 'A[^n]\n\n[^n]: first\n  continuation\nlazy\n\n  second\n\nAfter'.replaceAll('\n', eol);
        const [slide] = deck(source);

        assert.match(slide, /<li id="fn1">\s*<p>first\s+continuation\s+lazy<\/p>\s*<p>second</);
        assert.match(slide, /<\/p>\s*<p>After<\/p>\s*<aside/);
    }
});

test('a definition stops where the engine starts a new block', () => {
    for (const next of ['***\n\nNext', '::: note\nNext\n:::', '%% notes\nNext', '| Next |', '| Next | {.hi}', `${FENCE}\nNext\n${FENCE}`]) {
        const html = deck(`A[^n]\n\n[^n]: first\n${next}`).join('\n');

        assert.match(html, /<li id="fn1">\s*<p>first<a/, next);
        assert.match(html, /Next/, next);
    }
});

test('a definition keeps the lines the engine reads as its text', () => {
    assert.equal(extractFootnotes('[^a]: alpha\n[l]: /url "A \\"b\\" t"\nAfter').body.split('\n').length, 2);

    for (const line of ['***important***', '| plain text', '- x', '- x\n- y', '[Action]: make a plan']) {
        assert.equal(extractFootnotes(`[^a]: alpha\n${line}\nmore\n\nAfter`).body.trim(), 'After');
    }
});

test('a definition holds a whole nested fence and no text after it', () => {
    const { body, definitions } = extractFootnotes(`[^a]: alpha\n\n  ${FENCE}\n  %% notes\n  x\n  ${FENCE}\nAfter`);

    assert.equal(body, 'After');
    assert.equal(definitions.get('a'), `[^a]: alpha\n\n  ${FENCE}\n  %% notes\n  x\n  ${FENCE}`);
});

test('the first definition of a footnote wins, across slides', () => {
    assert.match(deck('A[^n]\n\n[^n]: first\n\n[^n]: second')[0], /<p>first</);
    assert.match(deck('A[^n]\n\n***\n\nB\n\n[^n]: first\n\n***\n\n[^n]: second')[0], /<p>first</);
});

test('a footnote that refers to another one brings it along', () => {
    assert.match(deck('A[^a]\n\n***\n\nB\n\n[^a]: see [^b]\n\n[^b]: deep')[0], /<p>deep</);
});

test('a slide with speaker notes or a vertical neighbor gets its footnote', () => {
    const [noted] = deck('A[^x]\n\n%% notes\nSpeaker\n\n[^x]: note');
    assert.match(noted, /<p>note<.*<aside class="notes">\s*<p>Speaker<\/p>\s*<\/aside>/s);

    const [stack] = deck('A[^x]\n\n--\n\nB\n\n[^x]: note');
    assert.match(stack, /<li id="fn1">\s*<p>note<.*<section>\s*<p>B<\/p>\s*<\/section>/s);
});

test('heading splitting keeps attribute lines with their heading', () => {
    assert.deepEqual(
        splitAtHeading('{#slide}\n{.big}\n= New\n\ntext\n\n{#part}\n= Second', 1),
        ['{#slide}\n{.big}\n= New\n\ntext', '{#part}\n= Second'],
    );
});

test('the agenda lists vertical slides with their minutes', () => {
    const slides = deck('%% toc\n= Menu\n\n***\n\n%% minutes: 1\n= A\n\n--\n\n%% minutes: 2\n= B');

    assert.equal(slides.length, 2);
    assert.match(slides[0], /<li>A \[1 min\]<\/li>\s*<li>B \[2 min\]<\/li>/);
});

test('an agenda inside a stack fills its own slide', () => {
    const [stack] = deck('= Cover\n\n--\n\n%% toc\n= Menu\n\n--\n\n= Last');

    assert.match(stack, /Menu<\/h1>\s*<ul class="toc-list">\s*<li>Cover<\/li>\s*<li>Last<\/li>\s*<\/ul>\s*<\/section>/);
});

test('the handout keeps references whose definition is on another slide', async () => {
    const toMarkdown = await findMarkdownWriter(carve);

    assert.equal(
        buildHandout('A[^a]\n\n%% notes\nSaid[^a]\n\n***\n\nB[^a]^[here]\n\n[^a]: alpha\n  beta\n\n[^z]: unused', toMarkdown),
        'A[^a]\n\n**Spoken:**\n\n> Said[^a]\n\n---\n\nB[^a][^1]\n\n[^1]: here\n\n[^a]: alpha\n    beta\n[^z]: unused\n',
    );
});

test('a handout without notes leaves out their footnotes', async () => {
    const toMarkdown = await findMarkdownWriter(carve);
    const source = 'Public[^a] `[^p]`\n\n%% notes\nPrivate[^p]\n\n[^p]: secret\n\n[^a]: see [^b]\n\n[^b]: shown';
    const markdown = buildHandout(source, toMarkdown, { notes: false });

    assert.doesNotMatch(markdown, /secret|Private/);
    assert.match(markdown, /\[\^b\]: shown/);
    assert.match(buildHandout(source, toMarkdown), /secret/);
});

test('inline footnotes stay with their slide in the handout', async () => {
    const toMarkdown = await findMarkdownWriter(carve);

    assert.equal(
        buildHandout('A[^a]^[hello]\n\n***\n\nShow `[^` B[^a]^[there]\n\n[^a]: alpha', toMarkdown),
        'A[^a][^1]\n\n[^1]: hello\n\n---\n\nShow `[^` B[^a][^1]\n\n[^1]: there\n\n[^a]: alpha\n',
    );
});

test('a handout without notes tells a reference from code and comments', async () => {
    const toMarkdown = await findMarkdownWriter(carve);
    const listed = (body) => /secret/.test(
        buildHandout(`${body}\n\n%% notes\nPrivate[^p]\n\n[^p]: secret ^[secret]`, toMarkdown, { notes: false }),
    );

    for (const body of ['Text %% [^p]', '%%hidden [^p]', 'Code `[^p]`', 'Escaped \\[^p]', '[x](/url "a %% [^p]")', 'A [^q %% b] [^p]', '![^q](/img "a [^p]")', '![text [^p]](/src)']) {
        assert.equal(listed(body), false, body);
    }

    assert.doesNotMatch(
        buildHandout('Show `[^1]` A^[inline]\n\n%% notes\nPrivate[^1]\n\n[^1]: secret', toMarkdown, { notes: false }),
        /secret/,
    );
    assert.doesNotMatch(
        buildHandout('A\n\n%% notes\nPrivate[^p]\n\n[^p]: secret\n\n***\n\nCode `[^p]`\n\n```\nopen', toMarkdown, { notes: false }),
        /secret/,
    );

    assert.match(
        buildHandout('A[^a] B[^unlisted0]\n\n[^a]: first\n\n[^unlisted0]: second', toMarkdown, { notes: false }),
        /^A\[\^a\] B\[\^unlisted0\]\n[\s\S]*first[\s\S]*second/,
    );

    assert.match(
        buildHandout('A[^b\\[c]\n\n[^b\\[c]: see [^d]\n\n[^d]: detail', toMarkdown, { notes: false }),
        /^A\[\^[\s\S]*detail/,
    );
    assert.match(
        buildHandout('A[^b\\]]\n\n[^b\\]]: detail', toMarkdown, { notes: false }),
        /^A\[\^[\s\S]*detail/,
    );

    for (const name of ['b[c', 'b %% c', 'b\\]', 'b %% \\]']) {
        assert.doesNotMatch(
            buildHandout(`A [^${name}] [^a\\]]\n\n%% notes\nHidden\n\n[^a\\]]: public\n[^${name}]: private`, toMarkdown, { notes: false }),
            /private/,
            name,
        );
    }

    for (const body of ['See[^p]', '% See [^p]', 'a ` b\n\nSee[^p]\n\nc ` d', '`%% x` See[^p]', 'See[^p](also)', 'See [^q](also [^p])', '`value`%%%\n\n***\n\nSee[^p]', '[x](/url "a %% b") See[^p]']) {
        assert.equal(listed(body), true, body);
    }
});

test('a comment between a term and its description hides nothing', () => {
    assert.equal(deck(`:: t\n%% c\n: ${FENCE}\n  %% notes\n  ${FENCE}\n\n***\n\n= B`).length, 2);
});

test('a reference in a fence left open attaches no definition', () => {
    assert.doesNotMatch(deck(`A\n\n%% notes\nS[^p]\n\n[^p]: secret\n\n***\n\n${FENCE}\n[^p]`)[1], /secret/);
});

test('a fence at the column of the list marker above is outside the list', () => {
    assert.match(deck(`= A\n\n  - item\n  ${FENCE}\n  code\n  ${FENCE}\nSee[^p]\n\n***\n\n= B\n\n[^p]: note`)[0], /note/);
});

test('an indented first line keeps its place, so a comment below it stays closed', () => {
    const [slide] = deck('  - item\n  %%%\n%% notes\nPrivate\n  %%%\n\nShow');

    assert.doesNotMatch(slide, /Private/);
    assert.match(slide, /Show/);
});

test('an indented first heading or fence still counts', () => {
    const lint = (body) => lintSource(`= A\n\n***\n\n${body}`).map(({ code }) => code);

    assert.equal(headingOf('  = Topic\n\nText'), 'Topic');
    assert.equal(headingOf('\uFEFF= Topic'), 'Topic');
    assert.equal(headingOf('\n\n\uFEFF= Topic'), 'Topic');
    assert.equal(headingOf('\uFEFF\n  = Topic\n\n= Other'), 'Topic');
    assert.equal(headingOf('\u00A0= Text\n\n= Topic'), 'Topic');
    assert.equal(headingOf('  - item\n  %%%\n= Secret\n  %%%\n\n= Real'), 'Real');
    assert.deepEqual(lint(`  = Topic\n\n${'word '.repeat(60)}`), []);
    assert.deepEqual(lint(`  \`\`\`js\n${'x'.repeat(90)}\n\`\`\``), ['code-too-wide']);
});
