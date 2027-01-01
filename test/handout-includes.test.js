import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const CLI = new URL('../src/cli.js', import.meta.url).pathname;
const SHARED = '= A\n\nHas[^a].\n\n= B\n\nb\n\n[^i]: Inside\n\n= C\n\nc\n\n'
    + '[^a]: Note A[^c]\n\n[^b]: Note B ![i][l]\n\n[^c]: Note C\n\n[l]: /l\n\n*[HTML]: Hyper\n\n{$s}: value[^b]\n';

/** The handout of `files`, whose deck is the directory `deck` or the file `deck.crv`. */
function handout(files) {
    const directory = mkdtempSync(join(tmpdir(), 'reveal-carve-handout-'));

    try {
        for (const [name, text] of Object.entries({ 'x.crv': SHARED, ...files })) {
            mkdirSync(dirname(join(directory, name)), { recursive: true });
            writeFileSync(join(directory, name), text);
        }

        const deck = files['deck.crv'] ? 'deck.crv' : 'deck';
        const run = spawnSync(process.execPath, [CLI, 'handout', deck, 'out.md', '--include-root', '.'], { cwd: directory, encoding: 'utf8' });
        assert.equal(run.status, 0, run.stderr);

        return readFileSync(join(directory, 'out.md'), 'utf8');
    } finally {
        rmSync(directory, { recursive: true });
    }
}

const definitions = (files) => (handout(files).match(/^(?:\[[^\]]+\]|\*\[[^\]]+\])(?=: )/gm) ?? []).sort();

test('a handout leaves out the definitions that a selected include brought and nothing uses', () => {
    assert.equal(handout({ 'deck.crv': '{{ x.crv #A }}\n' }), '# A\n\nHas[^a].\n\n[^a]: Note A[^c]\n[^c]: Note C\n');
    assert.deepEqual(definitions({ 'deck.crv': '{{ x.crv @lines:1-3 }}\n' }), ['[^a]', '[^c]']);
    assert.deepEqual(definitions({ 'deck.crv': '{{ x.crv #A }}\n\n***\n\n{{ x.crv #A }}\n' }), ['[^a]', '[^c]']);
});

test('a handout prints an unused definition of the author, also one inside the selection', () => {
    assert.deepEqual(definitions({ 'deck.crv': '{{ x.crv #B }}\n' }), ['[^i]']);
    assert.deepEqual(definitions({ 'deck.crv': '{{ x.crv @lines:5-9 }}\n' }), ['[^i]']);
    assert.deepEqual(definitions({ 'deck.crv': '{{ r.crv @region:r }}\n', 'r.crv': '%% #region r\nNotes\n\n[^n]: N\n%% #endregion\n\n[^o]: O\n' }), ['[^n]']);
    assert.deepEqual(definitions({ 'deck.crv': '{{ x.crv #B }}\n\n[^own]: Own\n\n[^b]: Mine\n' }), ['[^b]', '[^i]', '[^own]']);
    assert.ok(definitions({ 'deck.crv': '{{ x.crv }}\n' }).includes('*[HTML]'));
});

test('a file with a byte-order mark keeps the definitions inside the selection', () => {
    assert.deepEqual(definitions({ 'deck.crv': '{{ b.crv #A }}\n', 'b.crv': '\uFEFF= A\n\na[^u]\n\n[^i]: In\n\n= B\n\n[^u]: U\n\n[^o]: Out\n' }), ['[^i]', '[^u]']);
});

test('a handout keeps a footnote that another chapter uses', () => {
    assert.deepEqual(definitions({ 'deck/1.crv': '{{ ../x.crv #B }}\n', 'deck/2.crv': '= Two\n\nsee[^c]\n' }), ['[^c]', '[^i]']);
    assert.deepEqual(definitions({ 'deck/1.crv': '{{ ../x.crv #B }}\n', 'deck/2.crv': '= Two\n\n{{ $s }}\n' }), ['[^b]', '[^i]']);
});

test('a handout keeps what a shortcut link and an abbreviation in the text of the deck use', () => {
    const text = handout({ 'deck.crv': '= Deck\n\nsee [l] and HTML\n\n{{ x.crv #B }}\n' });

    assert.match(text, /see \[l\]\(\/l\) and <abbr title="Hyper">HTML<\/abbr>/);
    assert.match(text, /^\*\[HTML\]: Hyper$/m);
});

test('a handout follows a long chain of footnotes', () => {
    const chain = Array.from({ length: 3000 }, (_, index) => `[^n${index}]: N[^n${index + 1}]`).join('\n\n');

    assert.equal(definitions({ 'deck.crv': '{{ long.crv #A }}\n', 'long.crv': `= A\n\na[^n0]\n\n= B\n\n${chain}\n\n[^n3000]: end\n\n[^o]: O\n` }).length, 3001);
});

test('a handout in doubt prints a definition', () => {
    // The deck defines the name itself.
    assert.deepEqual(definitions({ 'deck.crv': '[^a]: real\n\nx[^a]\n\n{{ d.crv #A }}\n', 'd.crv': '= A\n\na\n\n= B\n\n[^a]: other[^b]\n\n[^b]: dep\n\n[^c]: unused\n' }), ['[^a]', '[^b]']);
    // Without the definition in between, the second list would go on with 2.
    const files = { 'deck.crv': '{{ l.crv #A }}\n\n1. b\n', 'l.crv': '= A\n\n1. a\n\n= B\n\n*[CSS]: C\n' };
    assert.equal(handout(files), '# A\n\n1. a\n\n*[CSS]: C\n\n1. b\n');
    // Without it, the two paragraphs would be one.
    const text = { 'deck.crv': '{{ p.crv #A }}\nNext.\n', 'p.crv': '= A\n\nFirst.\n\n= B\n\n[x]: /u\n' };
    assert.match(handout(text), /^First\.\n\n(.*\n\n?)*Next\.$/m);
});
