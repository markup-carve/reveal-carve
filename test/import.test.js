import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { carve } from './helpers/engine.js';
import { fileSystemResolver } from '@markup-carve/carve/node';

import { importMarkdownDeck } from '../src/import.js';
import { readSource } from '../src/build.js';
import { renderDeck } from '../src/slice.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, 'fixtures', 'markdown-deck.md');
const render = (text) => carve.render(text, { sections: false });

const temporaries = [];

after(() => {
    for (const dir of temporaries) {
        rmSync(dir, { recursive: true, force: true });
    }
});

function tempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'reveal-carve-import-'));
    temporaries.push(dir);

    return dir;
}

test('converts each slide and keeps the separators', () => {
    const { source, slides, warnings } = importMarkdownDeck(readFileSync(fixture, 'utf8'), { engine: carve });

    assert.equal(slides, 3);
    assert.match(source, /Some \*bold\* and \/emphasized\/ text\./);
    // C2-W-035: the 0.2 writer spells headings with `=`. C2-W-085: the deck is written in
    // canonical form, with no blank line between a break and the comment under it.
    assert.match(source, /\n\n\*\*\*\n%% attr: data-background="#ff0000"\n\n== Second/);
    // C2-W-035
    assert.match(source, /```\n\n--\n\n== Down/);
    assert.match(source, /%% notes\n\nSay \/hello\/ first\./);
    // C2-W-085: the canonical 0.2 spelling of the value needs no escaped pipe.
    assert.match(source, /\{data-line-numbers="1\|2"\}\n```js\nconst a = 1/);
    assert.match(source, /\n\n```\nplain\n```/);
    assert.doesNotMatch(source, /Note:/);
    assert.deepEqual(warnings, [
        'slide 3: a .element comment stays an HTML comment; move it to a Carve attribute such as {.fragment}',
    ]);
});

test('the converted deck renders the same slides, notes and attributes', () => {
    const { source } = importMarkdownDeck(readFileSync(fixture, 'utf8'), { engine: carve });
    const deck = renderDeck(source, render);

    // U-044: an imported in-slide rule stays on its slide under the host marker.
    assert.equal(deck.length, 2);
    assert.match(deck[0], /<hr>/);
    assert.doesNotMatch(deck[0], /in-slide-rule/);
    assert.match(deck[0], /<aside class="notes">\n<p>Say <em>hello<\/em> first\.<\/p>/);
    assert.match(deck[1], /<section data-background="#ff0000">\n<h2 id="Second">/);
    assert.match(deck[1], /<code data-line-numbers="1\|2" class="language-js">/);
    assert.equal((deck[1].match(/<section/g) || []).length, 3, 'the vertical stack was lost');
});

test('drops line steps it cannot place, and says so', () => {
    const markdown = '- item\n\n  ```js [2]\n  a\n  ```\n\n```js [1]\nb\n```\n';
    const { source, warnings } = importMarkdownDeck(markdown, { engine: carve });

    // C2-W-085: the canonical 0.2 spelling leaves a plain value unquoted.
    assert.match(source, /\{data-line-numbers=1\}\n```js\nb/);
    assert.deepEqual(warnings, [
        'slide 1: line highlights on a code fence were dropped; add a {data-line-numbers} attribute line',
    ]);
});

test('a notes separator inside a code sample stays code', () => {
    const markdown = '# Code\n\n```text\nNote: literal\n```\n\nNote: spoken\n';
    const { source } = importMarkdownDeck(markdown, { engine: carve });

    // C2-W-035: `=` headings. C2-W-085: no blank line between the fence and the comment under it.
    assert.equal(source, '= Code\n\n```text\nNote: literal\n```\n%% notes\n\nspoken\n');
});

test('a --- line inside code stays code, and is reported as a separator', () => {
    const markdown = '# Rules\n\n***\n\n```yaml\n---\nkey: value\n```\n';
    const { source, warnings } = importMarkdownDeck(markdown, { engine: carve, separator: '^===$' });

    // C2-W-035
    assert.equal(source, '= Rules\n\n% in-slide-rule\n\n***\n\n```yaml\n---\nkey: value\n```\n');
    assert.deepEqual(warnings, []);
});

test('slide and element comments inside code stay code', () => {
    const markdown = '# Comments\n\n```html\n<!-- .slide: data-state="x" -->\n<!-- .element: class="fragment" -->\n```\n';
    const { source, warnings } = importMarkdownDeck(markdown, { engine: carve });

    // C2-W-035
    assert.equal(source, '= Comments\n\n```html\n<!-- .slide: data-state="x" -->\n<!-- .element: class="fragment" -->\n```\n');
    assert.deepEqual(warnings, []);
});

test('honors custom separators and drops empty slides', () => {
    const markdown = '===\n# One\n\nNOTES: spoken\n===\n# Two\n';
    const { source, slides } = importMarkdownDeck(markdown, {
        engine: carve,
        separator: '^===$',
        verticalSeparator: null,
        notesSeparator: '^NOTES:',
    });

    assert.equal(slides, 2);
    // C2-W-035
    assert.equal(source, '= One\n\n%% notes\n\nspoken\n\n***\n\n= Two\n');
});

test('the import verb writes a Carve deck and reports what it could not convert', () => {
    const dir = tempDir();
    const target = join(dir, 'deck.crv');
    const result = spawnSync(process.execPath, [join(here, '..', 'src', 'cli.js'), 'import', fixture, target], {
        encoding: 'utf8',
    });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /3 slides from/);
    assert.match(result.stderr, /slide 3: a \.element comment/);
    assert.equal(readFileSync(target, 'utf8'), importMarkdownDeck(readFileSync(fixture, 'utf8'), { engine: carve }).source);

    const check = spawnSync(process.execPath, [join(here, '..', 'src', 'cli.js'), 'check', target], { encoding: 'utf8' });

    assert.equal(check.status, 0, check.stdout);
});

test('a deck includes one named region of a partial', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'partial.crv'), 'Before.\n\n%% #region rules\n## House rules\n%% #endregion\n\nAfter.\n');
    writeFileSync(join(dir, 'deck.crv'), '# Deck\n\n---\n\n{{ partial.crv @region:rules }}\n');
    const warnings = [];
    const source = readSource(join(dir, 'deck.crv'), {
        engine: carve,
        resolver: fileSystemResolver,
        onWarning: (message) => warnings.push(message),
    });

    // C2-W-035: a region include is written back by the 0.2 writer, which spells headings with `=`.
    assert.match(source, /== House rules/);
    assert.doesNotMatch(source, /Before\.|After\./);
    assert.deepEqual(warnings, []);
});

test('a missing region is reported, not dropped silently', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'partial.crv'), 'No regions here.\n');
    writeFileSync(join(dir, 'deck.crv'), '{{ partial.crv @region:rules }}\n');
    const warnings = [];
    readSource(join(dir, 'deck.crv'), {
        engine: carve,
        resolver: fileSystemResolver,
        onWarning: (message) => warnings.push(message),
    });

    assert.equal(warnings.length, 1);
    // C2-N-041: the 0.2 diagnostic of a region the file does not open.
    assert.match(warnings[0], /deck\.crv: Include "partial\.crv" was not expanded: the region rules is not opened in the file/);
});

test('a separator inside a fence stays code', () => {
    for (const eol of ['\n', '\r\n']) {
        for (const [fence, line] of [['```', '---'], ['~~~', '---'], ['```', '--']]) {
            const markdown = `${fence}yaml\none\n${line}\ntwo\n${fence}\n\n---\n\n## Next\n`.replaceAll('\n', eol);
            const { source, slides, warnings } = importMarkdownDeck(markdown, { engine: carve });

            assert.equal(source, `\`\`\`yaml\none\n${line}\ntwo\n\`\`\`\n\n***\n\n== Next\n`);
            assert.equal(slides, 2);
            assert.deepEqual(warnings, []);
        }
    }
});

test('a fence left open does not swallow the slides after it', () => {
    assert.equal(importMarkdownDeck('```\ncode\n\n---\n\n## Next\n', { engine: carve }).slides, 2);
});

test('a fence ends where GFM ends it, so the next separator still splits', () => {
    const next = '\n---\n\n```\nb\n```\n';

    for (const slide of [
        '```\na\n```',
        '  ```\na\n```\n',
        '```inline``` code\n',
        '- ```\n  a\n  ```\n',
        '- ```\n  a\n\ntext\n',
        '> ```\n> a\n\ntext\n',
        '1. a\n\n   ```\n   b\n   ```\n',
        '- a\n\n  ```\n  b\n\ntext\n',
        '- a\n  - ```\n    b\n\n  c\n',
    ]) {
        for (const eol of ['\n', '\r\n']) {
            const { slides } = importMarkdownDeck(`${slide}${next}`.replaceAll('\n', eol), { engine: carve });

            assert.equal(slides, 2, JSON.stringify(slide));
        }
    }
});

test('a line GFM reads as code closes no fence', () => {
    for (const line of ['> ```', '    ```', '``']) {
        assert.equal(importMarkdownDeck(`\`\`\`md\n${line}\n\n---\n\nx\n\`\`\`\n`, { engine: carve }).slides, 1, line);
    }
});

test('notes below a list item with an open fence stay notes', () => {
    const { source } = importMarkdownDeck('- item\n\n  ```js\n  demo\n\nNote: private\n', { engine: carve });

    assert.match(source, /%% notes\n\nprivate/);
    assert.match(
        importMarkdownDeck('- ~~~\n  sample\n\u00a0\u00a0Note: private\n', { engine: carve }).source,
        /%% notes\n\nprivate/,
    );
});

test('a notes line in a nested or tabbed fence stays code', () => {
    for (const slide of ['- > ~~~md\n  > Note: x\n  > ~~~', '-\t~~~js\n    Note: x\n    ~~~', '~~~\n~~~\u00a0\nNote: x\n~~~', '  > - ~~~\n>   Note: x\n>   ~~~']) {
        assert.doesNotMatch(importMarkdownDeck(slide, { engine: carve }).source, /%% notes/, slide);
    }
});
