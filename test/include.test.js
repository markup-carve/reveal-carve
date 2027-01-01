import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { fileSystemResolver } from '@markup-carve/carve/node';

import { readSource } from '../src/build.js';
import { expandIncludes, hasIncludes } from '../src/include.js';
import { carve } from './helpers/engine.js';

const CLI = new URL('../src/cli.js', import.meta.url).pathname;

const FILES = {
    'rules.crv': '---\ntitle: Own\n---\n\n= Rules\n\n- one\n- two\n',
    'noted.crv': '= First\n\n> q[^a]\n%% notes\n\nprivate\n\n- a\n%% minutes: 5\n\n= Other\n\no\n\n[^a]: note\n',
    'links.crv': '= A\n\n[t][l]\n\n= B\n\n[l]: /u\n',
    'quoted.crv': '> = A\n>\n> x\n\ny\n',
    'snippets.crv': '{$x}: hi\n\n= A\n\na\n\n= B\n\n{$y}: ho\n',
    'wide.crv': '= Größe 🎉\n\nä\n\n= Zwei\n\nüber\n\n= Drei\n',
    'topics.crv': '= Intro\n\ni\n\n= Tabs\n\n%% minutes: 5\n\nt\n\n--\n\nmore\n\n{{ rules.crv }}\n\n= Other\n\no\n',
};
const SHARED = '= A\n\nHas[^a] [t][l] HTML\n\n= B\n\nOther[^b] [u][m] CSS\n\n= C\n\n{{ $v }}\n\n= D\n\nd\n\n'
    + '[^a]: Note A[^c] ![i][n]\n\n[^b]: Note B\n\n[^c]: Note C XML\n\n[^d]: Note D[^b]\n\n[^v]: Note V\n\n'
    + '[l]: /l\n\n[m]: /m\n\n[n]: /n\n\n*[HTML]: Hyper\n\n*[CSS]: Casc\n\n*[XML]: Xtens\n\n{$v}: value[^v]\n';
Object.assign(FILES, {
    'shared.crv': SHARED,
    'quoted-notes.crv': '> = A\n>\n> x[^a]\n\ny[^b]\n\n[^a]: one\n\n[^b]: two\n',
    'outer.crv': '= A\n\n{{ inner.crv #In }}\n\n= B\n\nb[^y]\n\n[^x]: outer x\n\n[^y]: outer y\n',
    'inner.crv': '= In\n\nin[^x]\n\n= Out\n\nout\n\n[^z]: inner z[^y]\n',
    'only-definitions.crv': '%% #region notes\n[^a]: one\n\n[^b]: two\n%% #endregion\n\ntext\n',
});
const resolver = () => ({ path }) => (Object.hasOwn(FILES, path)
    ? { text: FILES[path], id: path }
    : { error: 'not_found' });
const expand = (source, options) => expandIncludes(source, { from: '/deck/main.crv', engine: carve, resolver, ...options });
const definitions = (source, options) => expand(source, options).source.match(/^(?:\[[^\]]+\]|\*\[\w+\]|\{\$\w+\})(?=: )/gm) ?? [];

test('a section include brings only that section, as written', () => {
    const { source, dependencies } = expand('{{ topics.crv #Tabs }}\n');

    assert.equal(source, '= Tabs\n\n%% minutes: 5\n\nt\n\n--\n\nmore\n\n\n= Rules\n\n- one\n- two\n');
    assert.deepEqual(dependencies.map(({ path }) => path), ['topics.crv', 'rules.crv']);
});

test('a section keeps its directives and brings the footnotes it uses', () => {
    const { source } = expand('{{ noted.crv #First }}\n');

    assert.equal(source, '= First\n\n> q[^a]\n%% notes\n\nprivate\n\n- a\n%% minutes: 5\n\n[^a]: note\n');
});

test('a section in a file with other scripts is cut at the right place', () => {
    assert.equal(expand('{{ wide.crv #Zwei }}').source, '= Zwei\n\nüber');
});

test('a section brings the links it uses, and a quoted one loses its markers', () => {
    assert.equal(expand('{{ links.crv #A }}').source, '= A\n\n[t][l]\n\n[l]: /u');
    assert.equal(expand('{{ quoted.crv #A }}').source, '= A\n\nx');
});

test('a definition elsewhere in the file does not move the bounds of a section', () => {
    const { source } = expand('{{ snippets.crv #A }}');

    assert.match(source, /^= A\n\na\n/);
    assert.doesNotMatch(source, /= B/);
});

test('a selection leaves out the definitions that it does not use, also through another one', () => {
    const used = ['[^a]', '[^c]', '[l]', '[n]', '*[HTML]', '*[XML]', '{$v}'];

    assert.deepEqual(definitions('{{ shared.crv #A }}'), used);
    assert.deepEqual(definitions('{{ shared.crv @lines:1-3 }}'), used);
    assert.deepEqual(definitions('{{ shared.crv #B }}'), ['[^b]', '[m]', '*[CSS]', '{$v}']);
    assert.deepEqual(definitions('{{ quoted-notes.crv #A }}'), ['[^a]']);
    assert.equal(definitions('{{ shared.crv }}').length, 12);
});

test('a snippet stays for the rest of the deck, with what it refers to where it is used', () => {
    assert.deepEqual(definitions('{{ shared.crv #D }}'), ['{$v}']);
    assert.deepEqual(definitions('{{ shared.crv #C }}'), ['[^v]', '{$v}']);
    assert.deepEqual(definitions('{{ shared.crv #D }}\n\n{{ $v }}'), ['[^v]', '{$v}']);
    assert.deepEqual(definitions('{{ shared.crv #D }}', { chapter: true }), ['[^v]', '{$v}']);
});

test('a section brings a definition that only a file included in it uses', () => {
    assert.deepEqual(definitions('{{ outer.crv #A }}'), ['[^x]']);
});

test('a region of definitions keeps them', () => {
    assert.deepEqual(definitions('{{ only-definitions.crv @region:notes }}'), ['[^a]', '[^b]']);
});

test('a chapter keeps what a snippet needs that another chapter uses', () => {
    const directory = mkdtempSync(join(tmpdir(), 'reveal-carve-chapters-'));

    try {
        writeFileSync(join(directory, 'parts.txt'), '= A\n\na\n\n= B\n\nb\n\n{$v}: value[^v]\n\n[^v]: Note\n\n[^w]: Unused\n');
        writeFileSync(join(directory, '1.crv'), '{{ parts.txt #A }}\n');
        writeFileSync(join(directory, '2.crv'), '= Two\n\n{{ $v }}\n');
        const source = readSource(directory, { engine: carve, resolver: fileSystemResolver });

        assert.match(source, /\[\^v\]: Note/);
        assert.doesNotMatch(source, /Unused/);
    } finally {
        rmSync(directory, { recursive: true });
    }
});

test('the handout prints only the definitions that an included section uses', () => {
    const directory = mkdtempSync(join(tmpdir(), 'reveal-carve-handout-'));

    try {
        writeFileSync(join(directory, 'x.crv'), '= A\n\nHas a note[^a].\n\n= B\n\nOther[^b].\n\n[^a]: Note A.\n\n[^b]: Note B.\n\n[u]: /u\n\n*[HTML]: Hyper\n');
        writeFileSync(join(directory, 'deck.crv'), '= Deck\n\n{{ x.crv #A }}\n');
        const run = spawnSync(process.execPath, [CLI, 'handout', 'deck.crv', 'deck.md'], { cwd: directory, encoding: 'utf8' });

        assert.equal(run.status, 0, run.stderr);
        assert.equal(readFileSync(join(directory, 'deck.md'), 'utf8'), '# Deck\n\n# A\n\nHas a note[^a].\n\n[^a]: Note A.\n');
    } finally {
        rmSync(directory, { recursive: true });
    }
});

test('an include in a sentence needs no engine', () => {
    assert.equal(hasIncludes('see {{ rules.crv }}'), false);
});
