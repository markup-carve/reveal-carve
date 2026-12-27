import assert from 'node:assert/strict';
import { test } from 'node:test';

import { expandIncludes, hasIncludes } from '../src/include.js';
import { carve } from './helpers/engine.js';

const FILES = {
    'rules.crv': '---\ntitle: Own\n---\n\n= Rules\n\n- one\n- two\n',
    'nested.crv': 'before\n\n{{ rules.crv }}\n',
    'box.crv': '::: tip\nx\n:::\n',
    'code.js': 'const a = 1;\n',
    'topics.crv': '= Intro\n\ni\n\n= Tabs\n\n%% minutes: 5\n\nt\n\n--\n\nmore\n\n{{ rules.crv }}\n\n= Other\n\no\n',
};
const resolver = () => ({ path }) => (Object.hasOwn(FILES, path)
    ? { text: FILES[path], id: path }
    : { error: 'not_found' });
const expand = (source) => expandIncludes(source, { from: '/deck/main.crv', engine: carve, resolver });

test('a section include brings only that section, as written', () => {
    const { source, dependencies } = expand('{{ topics.crv #Tabs }}\n');

    assert.equal(source, '= Tabs\n\n%% minutes: 5\n\nt\n\n--\n\nmore\n\n= Rules\n\n- one\n- two\n');
    assert.deepEqual(dependencies.map(({ path }) => path), ['topics.crv', 'rules.crv']);
});

for (const source of [
    '- {{ rules.crv }}',
    '> {{ rules.crv }}',
    '1. > {{ rules.crv }}',
    '- a\n\n  {{ nested.crv }}\n\nafter',
    '- {{ code.js @code:js }}\n- {{ topics.crv #Tabs }}',
    '::: note\n{{ box.crv }}\n:::',
    ':: term\n: {{ rules.crv }}',
    'a. {{ rules.crv }}',
    '- [!] {{ box.crv }}',
]) {
    test(`${JSON.stringify(source)} resolves inside its container`, () => {
        const expanded = expand(source);

        assert.ok(hasIncludes(source));
        assert.doesNotMatch(expanded.source, /\{\{/);
        assert.ok(expanded.dependencies.length);
        assert.equal(
            carve.render(expanded.source),
            carve.render(source, { includes: { resolver: resolver(), file: 'main.crv' } }),
        );
    });
}

test('a missing include inside a container is reported like any other', () => {
    assert.throws(() => expand('- {{ gone.crv }}'), /could not be resolved: gone\.crv/);
});

test('deck directives below a container stay where they are', () => {
    assert.equal(expand('> {{ rules.crv }}\n%% notes\n\nprivate').source, '> = Rules\n>\n> - one\n> - two\n%% notes\n\nprivate');
    assert.equal(expand('- {{ box.crv }}\n%% minutes: 5\n').source, '- ::: tip\n  x\n  :::\n%% minutes: 5\n');
});

test('an include in a sentence or in a code fence stays text', () => {
    assert.equal(expand('see {{ rules.crv }}').source, 'see {{ rules.crv }}');
    assert.equal(expand('```\n- {{ rules.crv }}\n```').source, '```\n- {{ rules.crv }}\n```');
});
