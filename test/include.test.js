import assert from 'node:assert/strict';
import { test } from 'node:test';

import { expandIncludes, hasIncludes } from '../src/include.js';
import { carve } from './helpers/engine.js';

const FILES = {
    'rules.crv': '---\ntitle: Own\n---\n\n= Rules\n\n- one\n- two\n',
    'noted.crv': '= First\n\n> q[^a]\n%% notes\n\nprivate\n\n- a\n%% minutes: 5\n\n= Other\n\no\n\n[^a]: note\n',
    'links.crv': '= A\n\n[t][l]\n\n= B\n\n[l]: /u\n',
    'quoted.crv': '> = A\n>\n> x\n\ny\n',
    'snippets.crv': '{$x}: hi\n\n= A\n\na\n\n= B\n\n{$y}: ho\n',
    'region.crv': '%% #region rules\n\n{{ rules.crv }}\n\n%% #endregion rules\n',
    'wide.crv': '= Größe 🎉\n\nä\n\n= Zwei\n\nüber\n\n= Drei\n',
    'topics.crv': '= Intro\n\ni\n\n= Tabs\n\n%% minutes: 5\n\nt\n\n--\n\nmore\n\n{{ rules.crv }}\n\n= Other\n\no\n',
};
const resolver = () => ({ path }) => (Object.hasOwn(FILES, path)
    ? { text: FILES[path], id: path }
    : { error: 'not_found' });
const expand = (source) => expandIncludes(source, { from: '/deck/main.crv', engine: carve, resolver });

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

test('an include inside a region is expanded and followed', () => {
    const { source, dependencies } = expand('{{ region.crv @region:rules }}');

    assert.match(source, /= Rules/);
    assert.deepEqual(dependencies.map(({ path }) => path), ['region.crv', 'rules.crv']);
});

test('an include in a sentence needs no engine', () => {
    assert.equal(hasIncludes('see {{ rules.crv }}'), false);
});
