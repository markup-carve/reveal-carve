import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as carve from '@markup-carve/carve';
import * as standard from '@markup-carve/carve/extensions';

import { carveRenderer, extensionSpec, resolveExtensions } from '../src/extensions.js';

const engine = { ...carve, ...standard };
const renderWith = (names, options) => carveRenderer(engine, resolveExtensions(names, engine), options);
const fence = (word, body) => ['```' + word, body, '```', ''].join('\n');

test('static mode keeps a Mermaid diagram for the page renderer', () => {
    const html = renderWith(['mermaid'], { mode: 'static' })(fence('mermaid', 'graph LR\n  A --> B'));

    assert.match(html, /^<div class="mermaid" role="img" aria-label="mermaid">graph LR\n {2}A --&gt; B<\/div>/);
    assert.doesNotMatch(html, /language-mermaid/);
});

test('interactive mode output is unchanged', () => {
    const html = renderWith(['mermaid'], {})(fence('mermaid', 'graph LR'));

    assert.match(html, /^<pre class="mermaid" role="img" aria-label="mermaid">graph LR<\/pre>/);
});

test('static mode writes the JSON script element of chart and vegaLite', () => {
    for (const [name, word] of [['chart', 'chart'], ['vegaLite', 'vega-lite']]) {
        const source = fence(word, '{"a":"<!--<script></script> </SCRIPT"}');
        assert.equal(renderWith([name], { mode: 'static' })(source), renderWith([name], {})(source));
    }
});

test('a build function the deck passes wins', () => {
    const build = () => '<svg></svg>';
    const html = renderWith([{ name: 'mermaid', options: { build } }], { mode: 'static' })(fence('mermaid', 'graph LR'));

    assert.match(html, /<svg><\/svg>/);
});

test('naming one extension twice keeps the first entry', () => {
    const spec = extensionSpec([{ name: 'mermaid', options: { label: 'Diagram' } }, 'mermaid']);

    assert.deepEqual(spec.filter((entry) => (entry.name || entry) === 'mermaid'), [{ name: 'mermaid', options: { label: 'Diagram' } }]);
    assert.doesNotThrow(() => renderWith(spec, { mode: 'static' })(fence('mermaid', 'graph LR')));
});

test('repeated entries with options stay, as distinct instances', () => {
    const d2 = { name: 'fencedRender', options: { language: 'd2' } };
    const abc = { name: 'fencedRender', options: { language: 'abc' } };
    const spec = extensionSpec([d2, abc, 'fencedRender']);

    assert.deepEqual(spec.filter((entry) => entry.name === 'fencedRender' || entry === 'fencedRender'), [d2, abc]);
});

test('a custom function named like an extension does not hide that extension', () => {
    const mermaid = () => [];
    const spec = extensionSpec([mermaid, 'mermaid']);

    assert.ok(spec.includes(mermaid) && spec.includes('mermaid'));
});

test('static mode keeps display math for the page renderer', () => {
    const source = fence('math', 'T < E + P');

    assert.equal(renderWith(['mathBlock'], { mode: 'static' })(source), renderWith(['mathBlock'], {})(source));
    assert.match(renderWith(['mathBlock'], { mode: 'static' })(source), /class="math display"[^>]*>\\\[T &lt; E \+ P\\\]</);

    const build = () => '<math></math>';
    assert.match(renderWith([{ name: 'mathBlock', options: { build } }], { mode: 'static' })(source), /<math><\/math>/);
});
