import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseHTML } from 'linkedom';

import { carveRenderer, extensionSpec, resolveExtensions } from '../src/extensions.js';
import { animateListItems, mapElements, moveCodeAttributes, pageIds, renderDeck } from '../src/slice.js';
import { convert } from '../src/plugin.js';
import { carve } from './helpers/engine.js';
import { fakeDeck, setupDom, teardownDom } from './helpers/dom.js';

const render = carveRenderer(carve, resolveExtensions(extensionSpec(), carve), { sections: false });
const dom = (html) => parseHTML(`<!DOCTYPE html><html><body>${html}</body></html>`).document;
const deck = (source, options) => dom(renderDeck(source, render, options).join('\n'));
const TABS = ':::: tabs\n::: tab "One"\nA\n:::\n::: tab "Two"\nB\n:::\n::::';

test('a diagram label keeps its markup as text', () => {
    const block = deck('{.mermaid}\n```\ngraph TD\nA["<b>Label</b> &amp; &lt;"]\n```').querySelector('pre.mermaid');

    assert.equal(block.children.length, 0);
    assert.equal(block.textContent, 'graph TD\nA["<b>Label</b> &amp; &lt;"]');
});

test('chart JSON survives a closing script tag and a comment opener in a string', () => {
    const data = { label: '</script>', other: '<!-- <script>' };
    const html = renderDeck(`{.chart}\n\`\`\`json\n${JSON.stringify(data)}\n\`\`\``, render)[0];
    const [, json] = /<script type="application\/json">(.*?)<\/script>/s.exec(html);

    assert.deepEqual(JSON.parse(json), data);
    assert.doesNotMatch(json, /<!--/);
});

test('list steps leave chart JSON alone', () => {
    const data = { label: '<ul><li>example</li></ul>' };
    const html = renderDeck(`%% fragments\n\n{.chart}\n\`\`\`json\n${JSON.stringify(data)}\n\`\`\``, render)[0];

    assert.deepEqual(JSON.parse(/<script type="application\/json">(.*?)<\/script>/s.exec(html)[1]), data);
});

test('every item of a nested list reveals on its own', () => {
    const steps = [...deck('%% fragments\n\n- A\n  - B\n- C\n').querySelectorAll('li')];

    assert.deepEqual(steps.map((item) => item.className), ['fragment', 'fragment', 'fragment']);
});

test('a marked list inside an ordinary one reveals alone', () => {
    assert.equal(
        animateListItems('<ul><li>A<ol class="fragments"><li>B</li></ol></li><li>C</li></ul>'),
        '<ul><li>A<ol><li class="fragment">B</li></ol></li><li>C</li></ul>',
    );
    assert.equal(
        animateListItems('<ul class="fragment"><li>A<ul><li>B</li></ul></li></ul><ul><li>C</li></ul>', { all: true }),
        '<ul class="fragment"><li>A<ul><li>B</li></ul></li></ul><ul><li class="fragment">C</li></ul>',
    );
});

test('only whole attribute names move to the code element', () => {
    for (const attribute of ['data-id-other="abc"', 'data-trimmed="abc"']) {
        const html = `<pre ${attribute}><code class="language-js">x</code></pre>`;

        assert.equal(moveCodeAttributes(html), html);
    }

    const figure = '<figure data-line-numbers-x="1"><pre><code>x</code></pre></figure>';
    assert.equal(moveCodeAttributes(figure), figure);
    assert.equal(
        moveCodeAttributes('<pre data-id-other="a" data-id="b" data-trim><code>x</code></pre>'),
        '<pre data-id-other="a"><code data-trim data-id="b">x</code></pre>',
    );
});

test('footnotes on two slides point at their own notes', () => {
    const page = deck('A[^x]\n\n***\n\nB[^y]\n\n[^x]: X\n\n[^y]: Y');
    const refs = [...page.querySelectorAll('[role="doc-noteref"]')];

    assert.deepEqual(refs.map((ref) => page.querySelector(ref.getAttribute('href')).textContent.trim()), ['X↩', 'Y↩']);
    assert.deepEqual(refs.map((ref) => ref.getAttribute('href')), ['#fn1', '#s2-fn1']);
    assert.equal(page.querySelector('#s2-fn1 [role="doc-backlink"]').getAttribute('href'), '#s2-fnref1');
});

test('only what points at a renamed id is renamed', () => {
    const source = '%% attr: id="fn22"\n\nA[^x]\n\n***\n\nB[^x] [there](#fn22) [file](fn1)\n\n[^x]: X';
    const page = deck(source);

    assert.ok(page.querySelector('#s2-fn1'));
    assert.ok(page.querySelector('a[href="#fn22"]'));
    assert.ok(page.querySelector('a[href="fn1"]'));
});

test('an id the author wrote is never taken or renamed', () => {
    const page = deck('{#s2-fn1}\nA[^x]\n\n***\n\nB[^x]\n\n***\n\n{#fnref1}\nC\n\n[^x]: X');
    const ids = [...page.querySelectorAll('[id]')].map((element) => element.id);

    assert.equal(new Set(ids).size, ids.length);
    assert.equal(page.querySelector('#s2-fn1').textContent.trim()[0], 'A');
    assert.equal(page.querySelector('#fnref1').textContent, 'C');
});

test('a link to an id of the author stays, next to a footnote with the same number', () => {
    const page = deck('%% attr: id="fn1"\n\nIntro\n\n***\n\nA[^x] [Intro](#fn1)\n\n***\n\n{data-id="fn1"}\nB[^x]\n\n[^x]: [n]{#fn22}');
    const ids = [...page.querySelectorAll('li[id]')].map((element) => element.id);

    assert.deepEqual(ids, ['s2-fn1', 's3-fn1']);
    assert.equal([...page.querySelectorAll('a')].find((link) => link.textContent === 'Intro').getAttribute('href'), '#fn1');
    assert.ok(page.querySelector('#fn22'));
});

test('a footnote after a heading that reads like its id gets another one', () => {
    const page = deck('= fn1\n\n***\n\n= s2 fn1\n\n***\n\nB[^x]\n\n[^x]: X');
    const [ref] = page.querySelectorAll('[role="doc-noteref"]');

    assert.equal(page.querySelector('#fn1').localName, 'h1');
    assert.equal(page.querySelectorAll(ref.getAttribute('href')).length, 1);
    assert.equal(page.querySelector(ref.getAttribute('href')).localName, 'li');
});

test('only the notes the engine lists at the end are renamed', () => {
    const own = '::: {role="doc-endnotes"}\nMine\n:::\n\n-{#fn22} Item\n\n[Jump](#fn22)';
    const page = deck(`A[^x]\n\n***\n\n${own}\n\nB[^x]\n\n***\n\nC[^x]\n\n[^x]: \`role="doc-endnotes"\``);
    const refs = [...page.querySelectorAll('[role="doc-noteref"]')];

    assert.ok(page.querySelector('#fn22'));
    assert.deepEqual(refs.map((ref) => page.querySelector(ref.getAttribute('href')).localName), ['li', 'li', 'li']);
    assert.equal(new Set(refs.map((ref) => ref.getAttribute('href'))).size, 3);
});

test('an item of an aside with the role of endnotes keeps its id', () => {
    const page = deck('::: {.wide role="doc-endnotes"}\nMine\n:::\n\n-{#fn22} Item\n\n[Jump](#fn22)', { elements: { wide: 'aside' } });

    assert.ok(page.querySelector('#fn22'));
});

test('attributes on lines of their own are renamed too', () => {
    const lines = (text) => render(text).replace(/ (id|href|role)=/g, '\n$1=');
    const page = dom(renderDeck('A[^x]\n\n***\n\nB[^x]\n\n[^x]: X', lines).join('\n'));
    const ids = [...page.querySelectorAll('li[id]')].map((element) => element.id);

    assert.deepEqual(ids, ['fn1', 's2-fn1']);
});

test('a radio button of the author keeps its id', () => {
    const radio = '<input\ntype="radio" name="poll" id="fn1"><label for="fn1">Yes</label><a href="#fn1">Vote</a>';
    const page = dom(renderDeck('A {data-id="fn1"}', () => radio).join('\n'));

    assert.ok(page.querySelector('input#fn1'));
    assert.ok(page.querySelector('label[for="fn1"]'));
});

test('a slide body and its notes keep their footnotes apart', () => {
    const page = deck('A[^x]\n\n%% notes\nS[^x]\n\n[^x]: X');
    const ids = [...page.querySelectorAll('[id]')].map((element) => element.id);

    assert.equal(new Set(ids).size, ids.length);
});

test('tab and code groups on two slides switch independently', () => {
    const group = ':::: code-group\n```js [a]\nx\n```\n```php [b]\ny\n```\n::::';
    const page = deck([TABS, TABS, group, group, 'Plain `<a id="tabs-1-0">`'].join('\n\n***\n\n'));
    const radios = [...page.querySelectorAll('input[type="radio"]')];

    assert.equal(new Set(radios.map((radio) => radio.id)).size, 8);
    assert.equal(new Set(radios.map((radio) => radio.getAttribute('name'))).size, 4);
    assert.ok(radios.every((radio) => page.querySelector(`label[for="${radio.id}"]`)));
    assert.match(page.querySelector('p > code').textContent, /^<a id="tabs-1-0">$/);
});

test('sections converted in the browser share one set of ids', async () => {
    const section = `<section data-carve><textarea data-template>${TABS}</textarea></section>`;
    const { document } = setupDom(section + section);

    try {
        await convert(fakeDeck(document, { carve: { carve } }));
        assert.equal(new Set([...document.querySelectorAll('input')].map((radio) => radio.id)).size, 4);
    } finally {
        teardownDom();
    }
});

test('a tab group with a class of its own keeps the theme classes', () => {
    const page = deck(`{.wide}\n${TABS}`);

    assert.equal(page.querySelectorAll('.tabs.wide > .tabs-radio').length, 2);
    assert.equal(page.querySelectorAll('.tabs-label').length, 2);
    assert.equal(page.querySelectorAll('.tabs-panel').length, 2);
});

test('the tab buttons of aria mode get the class the theme styles', () => {
    const aria = carveRenderer(carve, resolveExtensions([{ name: 'tabs', options: { mode: 'aria' } }], carve));
    const page = dom(renderDeck(`${TABS}\n\n***\n\n${TABS}`, aria).join('\n'));

    assert.deepEqual(
        [...page.querySelectorAll('button[role="tab"]')].map((tab) => [tab.className, tab.getAttribute('aria-selected')]),
        [['tabs-label', 'true'], ['tabs-label', 'false'], ['tabs-label', 'true'], ['tabs-label', 'false']],
    );
});

// The display each panel gets from the theme: of the rules that match, the most specific and then the last wins.
const DISPLAY_RULES = Array.from(
    readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/([^{}]+)\{([^{}]*)\}/g),
    ([, selectors, body]) => [selectors, /(?:^|[\s;])display:\s*([\w-]+)/.exec(body)?.[1]],
).filter(([selectors, display]) => display && /-panel/.test(selectors))
    .flatMap(([selectors, display]) => selectors.split(',').map((selector) => (
        [selector.trim(), display, selector.match(/\.[\w-]+|\[|:(?!has|not)[\w-]+/g).length])));

function shownPanels(root) {
    return [...root.querySelectorAll('.tabs-panel, .code-group-panel')].map((panel) => {
        const rules = DISPLAY_RULES.filter(([selector]) => panel.matches(selector));

        return rules.reduce((best, rule) => (rule[2] >= best[2] ? rule : best))[1];
    });
}

for (const mode of ['css', 'aria']) {
    test(`the theme shows one panel in ${mode} mode, whatever role the author wrote on the tabs or the group`, () => {
        const engine = carveRenderer(carve, resolveExtensions(
            [{ name: 'tabs', options: { mode } }, { name: 'codeGroup', options: { mode } }], carve), { sections: false });
        const roles = ['', '{role=tablist}\n', '{role=group}\n', '{role=region}\n'];

        for (const role of roles) {
            const code = `${role}:::: code-group\n\`\`\`js [a]\nx\n\`\`\`\n\`\`\`php [b]\ny\n\`\`\`\n::::`;
            const page = dom(`<div class="reveal">${engine(`${role}${TABS}\n\n${code}`)}</div>`);

            assert.deepEqual(shownPanels(page), ['block', 'none', 'block', 'none'], `group ${role}`);

            for (const tab of ['{role=tabpanel}\n', '{role=region}\n', '{role=tab}\n']) {
                const tabs = `${role}${TABS.replace(/^::: tab/gm, `${tab}::: tab`)}`;

                assert.deepEqual(shownPanels(dom(`<div class="reveal">${engine(tabs)}</div>`)), ['block', 'none'], role + tab);
            }
        }
    });
}

test('tabs inside tabs keep the text size of the outer panel', () => {
    const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const nested = `:::::: tabs\n::::: tab "Outer"\n${TABS}\n:::::\n::::: tab "Last"\nC\n:::::\n::::::`;

    for (const mode of ['css', 'aria']) {
        const engine = carveRenderer(carve, resolveExtensions([{ name: 'tabs', options: { mode } }], carve), { sections: false });
        const page = dom(`<div class="reveal">${engine(nested)}</div>`);
        const sizeOf = (element) => Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
            .filter(([, list, body]) => body.includes('font-size') && list.split(',').some((selector) => /^\.reveal [^@:]*-panel$/.test(selector.trim()) && element.matches(selector.trim())))
            .map(([, , body]) => /font-size:\s*([^;]+)/.exec(body)[1]).at(-1);
        const panels = [...page.querySelectorAll('.tabs-panel')];

        assert.equal(panels.length, 4, mode);
        assert.deepEqual(panels.map((panel) => [sizeOf(panel), Boolean(panel.parentNode.closest('.tabs-panel'))]).filter(([size, isInner]) => size !== (isInner ? 'inherit' : '0.62em')), [], mode);
    }
});

test('the buttons of a code group in aria mode look like those of tabs', () => {
    const engine = carveRenderer(carve, resolveExtensions(
        [{ name: 'tabs', options: { mode: 'aria' } }, { name: 'codeGroup', options: { mode: 'aria' } }], carve), { sections: false });
    const group = ':::: code-group\n```js [a]\nx\n```\n```php [b]\ny\n```\n::::';
    const page = dom(`<div class="reveal">${engine(`${TABS}\n\n${group}`)}</div>`);
    const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g), ([, list, body]) => [list.split(','), body])
        .filter(([selectors]) => selectors.some((selector) => selector.includes('-label')));
    // The rules of these buttons stand in the order of their specificity.
    const styleOf = (button, state = '') => Object.fromEntries(rules
        .filter(([selectors]) => selectors.map((selector) => selector.trim())
            .filter((selector) => selector.endsWith(state))
            .map((selector) => selector.slice(0, selector.length - state.length))
            .some((selector) => !selector.includes(':focus-visible') && button.matches(selector)))
        .flatMap(([, body]) => Array.from(body.matchAll(/([\w-]+):\s*([^;]+);/g), ([, name, value]) => [name, value])));
    const [tab, otherTab, code, otherCode] = page.querySelectorAll('button[role="tab"]');

    for (const name of ['appearance', 'border', 'font', 'background', 'color', 'font-weight', 'border-bottom', 'border-bottom-color']) {
        assert.equal(styleOf(code)[name], styleOf(tab)[name], `selected: ${name}`);
        assert.equal(styleOf(otherCode)[name], styleOf(otherTab)[name], `not selected: ${name}`);
    }

    assert.equal(styleOf(code)['border-bottom-color'], 'var(--carve-accent)');
    assert.equal(styleOf(otherCode)['border-bottom-color'], undefined);
    assert.match(styleOf(code, ':focus-visible').outline, /solid var\(--carve-accent\)/);
    assert.deepEqual(styleOf(code, ':focus-visible'), styleOf(tab, ':focus-visible'));
});

test('the padding of a panel stays inside its group', () => {
    const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8');
    const [, body] = /\n\.reveal \.tabs-panel,\n\.reveal \.code-group-panel \{([^}]*)\}/.exec(css);

    assert.match(body, /flex: 0 0 100%/);
    assert.match(body, /box-sizing: border-box/);
});

test('the theme shows every panel in static mode', () => {
    const page = dom(`<div class="reveal">${carveRenderer(carve, resolveExtensions(extensionSpec(), carve), { mode: 'static' })(
        `{role=tablist}\n${TABS.replace(/^::: tab/gm, '{role=tab}\n::: tab')}`)}</div>`);

    assert.deepEqual(shownPanels(page), ['block', 'block']);
});

test('static panels with a written role that hold tabs keep the next slide apart', () => {
    const engine = carveRenderer(carve, resolveExtensions(extensionSpec(), carve), { mode: 'static', sections: false });
    const tabs = (level, body) => {
        const fence = ':'.repeat(3 + 2 * level);

        return `${fence}: tabs\n{role=note}\n${fence} tab "A${level}"\n${body}\n${fence}\n${fence} tab "B${level}"\nb${level}\n${fence}\n${fence}:`;
    };
    const deck = `= One\n\n${tabs(3, tabs(2, tabs(1, 'Inner')))}\n\n= Two\n\nText two.`;
    const slides = renderDeck(deck.replace('= Two', '***\n\n= Two'), engine);
    const page = dom(slides.join('\n'));
    const panels = [...page.querySelectorAll('.tabs-panel')];

    assert.equal(slides.length, 2);
    assert.deepEqual(panels.map((panel) => [panel.localName, panel.querySelector('h3').textContent]), [
        ['aside', 'A3'], ['aside', 'A2'], ['aside', 'A1'], ['div', 'B1'], ['div', 'B2'], ['div', 'B3'],
    ]);
    assert.ok(panels.every((panel) => panel.parentElement.className === 'tabs'));

    const tags = [];

    for (const [, closing, name] of slides.join('').matchAll(/<(\/?)(section|aside|div)\b[^>]*>/g)) {
        if (closing) {
            assert.equal(tags.pop(), name);
        } else {
            tags.push(name);
        }
    }

    assert.deepEqual(tags, []);
});

test('aria groups on two slides have ids of their own, and the ids an author wrote stay', () => {
    const aria = carveRenderer(carve, resolveExtensions(
        [{ name: 'tabs', options: { mode: 'aria' } }, { name: 'codeGroup', options: { mode: 'aria' } }], carve), { sections: false });
    const group = ':::: code-group\n```js [a]\nx\n```\n```php [b]\ny\n```\n::::';
    const mine = TABS.replace('::: tab "Two"', '{#mine}\n::: tab "Two"');
    const page = dom(renderDeck(
        [TABS, `${TABS}\n\n${group}`, `${mine}\n\n${group}`, '{#tabs-1-1-panel}\nText [link](#tabs-1-1-panel)'].join('\n\n***\n\n'),
        aria,
    ).join('\n'));
    const ids = [...page.querySelectorAll('[id]')].map((element) => element.id);
    const tabs = [...page.querySelectorAll('button[role="tab"]')];

    assert.equal(tabs.length, 10);
    assert.equal(new Set(ids).size, ids.length, ids.join(' '));
    assert.equal(page.querySelector('#tabs-1-1-panel').tagName.toUpperCase(), 'P');
    assert.equal(page.querySelector('p a').getAttribute('href'), '#tabs-1-1-panel');
    assert.ok(page.querySelector('.tabs-panel#mine'));

    for (const tab of tabs) {
        const panel = page.getElementById(tab.getAttribute('aria-controls'));

        assert.equal(panel.parentElement, tab.parentElement);
        assert.equal(panel.getAttribute('aria-labelledby'), tab.id);
    }
});

const inBothModes = (options) => ['css', 'aria'].map((mode) => [mode, carveRenderer(carve, resolveExtensions(
    [{ name: 'tabs', options: { mode } }, { name: 'codeGroup', options: { mode } }, 'spoiler'], carve), { sections: false, ...options })]);
const bothModes = inBothModes({});

test('a written id that reads like the name of a tab group stays, and so does its link', () => {
    for (const [mode, engine] of bothModes) {
        const second = `${TABS.replace('::: tab "Two"', '{#tabs-1}\n::: tab "Two"')}\n\n[link](#tabs-1)`;
        const page = dom(renderDeck(`${TABS}\n\n***\n\n${second}`, engine).join('\n'));

        assert.ok(page.querySelector('section + section .tabs-panel#tabs-1'), mode);
    }
});

test('a tab whose class maps to an element keeps its panel', () => {
    const card = TABS.replace('::: tab "Two"', '{.card role=region}\n::: tab "Two"');

    for (const [mode, engine] of bothModes) {
        const html = renderDeck(`${TABS}\n\n***\n\n${card}`, engine, { elements: { card: 'figure' } }).join('\n');
        const page = dom(`<div class="reveal">${html}</div>`);
        const ids = [...page.querySelectorAll('[id]')].map(({ id }) => id);

        assert.equal(new Set(ids).size, ids.length, mode);
        assert.ok([...page.querySelectorAll('button')].every((tab) => (
            page.getElementById(tab.getAttribute('aria-controls')).parentElement === tab.parentElement)), mode);
        assert.deepEqual(shownPanels(page), ['block', 'none', 'block', 'none'], mode);
    }
});

test('a container with the class of a panel still maps to its element', () => {
    const box = (name) => `{.card .tab-panel .code-group-panel role=region data-w=${name}}\n::: box\nBox\n:::`;
    const tab = (name, body) => `{.card data-w=${name}}\n:::::: tab "${name}"\n${body}\n::::::`;
    const inner = ':::: tabs\n{.card data-w=inner}\n::: tab "Inner"\nx\n:::\n::::';
    const source = [
        box('alone'),
        `${box('before')}\n\n::::::: tabs\n${tab('first', box('inside'))}\n${tab('second', `${inner}\n\n${box('below')}`)}\n:::::::\n\n${box('after')}`,
    ].join('\n\n***\n\n');

    for (const [mode, engine] of bothModes) {
        for (const elements of [{ card: 'figure' }, { tabs: 'section', card: 'figure' }]) {
            const page = dom(renderDeck(source, engine, { elements }).join('\n'));
            const mapped = [...page.querySelectorAll('[data-w]')].map((element) => [element.dataset.w, element.localName]);

            assert.deepEqual(mapped, [
                ['alone', 'figure'], ['before', 'figure'], ['first', 'div'], ['inside', 'figure'], ['second', 'div'],
                ['inner', 'div'], ['below', 'figure'], ['after', 'figure'],
            ], mode);
        }
    }
});

test('markup in the data of a chart does not hide the next panel from the mapping', () => {
    const chart = '{.chart}\n```json\n{"a": "<div></div>", "b": "<div>", "c": "<!-- <div>"}\n```';
    const source = `:::: tabs\n{.card}\n::: tab "One"\n${chart}\n:::\n{.card}\n::: tab "Two"\nB\n:::\n::::\n\n{.card}\n::: box\n${chart}\n:::`;

    for (const [mode, engine] of bothModes) {
        const page = dom(renderDeck(source, engine, { elements: { card: 'figure' } }).join('\n'));

        assert.deepEqual([...page.querySelectorAll('.card')].map(({ localName }) => localName), ['div', 'div', 'figure'], mode);
    }
});

test('tab panels stay a div with an id prefix', () => {
    const source = ':::: tabs\n{.card}\n::: tab "One"\nA\n:::\n{.card}\n::: tab "Two"\nB\n:::\n::::\n\n{.card}\n::: box\nC\n:::';

    for (const idPrefix of ['doc-', 'doc']) {
        for (const [mode, engine] of inBothModes({ idPrefix })) {
            const page = dom(renderDeck(source, engine, { elements: { card: 'figure' } }).join('\n'));

            assert.ok(page.querySelector(`[id^="${idPrefix}tabs-1"]`), mode);
            assert.deepEqual([...page.querySelectorAll('.card')].map(({ localName }) => localName), ['div', 'div', 'figure'], `${mode} ${idPrefix}`);
        }
    }
});

test('an element whose name starts with script or div does not shift the end of a container', () => {
    const html = '<div class="card"><script-example>a</script-example><div-x>b</div-x></div><div class="chart"><script type="application/json">{}</script></div>';

    assert.equal(mapElements(html, { card: 'figure' }), html.replace('<div class="card">', '<figure class="card">').replace('</div-x></div>', '</div-x></figure>'));
    assert.equal(
        mapElements('<div class="card"><div-x class="card">b</div-x></div>', { card: 'figure' }),
        '<figure class="card"><div-x class="card">b</div-x></figure>',
    );
});

test('a container behind a radio input or button of the author maps to its element', () => {
    const card = '<div class="card">x</div>';

    for (const html of [
        `<input type="radio" name="size"><label>S</label>${card}`,
        `<button type="button" role="tab" id="own">S</button>${card}`,
        `<input type="radio" name="tabs-1" id="tabs-1-0"><label for="tabs-1-0">S</label>${card}`,
        `<input type="radio" name="size"><label>S</label>${card.replace('card', 'card tab-panel')}`,
    ]) {
        assert.match(mapElements(html, { card: 'figure' }), /<figure class="card[^>]*>x<\/figure>$/, html);
    }
});

test('in generated decks every id is unique and every reference finds its element', () => {
    const written = [
        'tabs-1', 'tabs-1-0', 'tabs-1-1', 'tabs-1-0-panel', 'tabs-1-1-panel', 'tabs-2', 'tabs-2-0', 'codegroup-1',
        'codegroup-1-tab-1', 'codegroup-1-panel-1', 'codegroup-1-panel-2', 's2-tabs-1', 's2-tabs-1-0', 's2-tabs-1-1-panel',
        's3-tabs-1-0', 's2-codegroup-1-tab-1', 's3-codegroup-1-panel-1', 'fn1', 'fnref1', 's2-fn1', 'mine',
    ];
    const optionSets = [
        {}, { elements: { card: 'figure', wide: 'section' } }, { animateLists: true }, { revealSpoilers: true },
        { elements: { tabs: 'section', card: 'article' }, revealSpoilers: true, animateLists: true },
    ];
    let seed = 7;
    const random = (below) => {
        seed = (seed * 48271) % 2147483647;

        return seed % below;
    };

    for (let run = 0; run < 400; run += 1) {
        const [mode, engine] = bothModes[run % 2];
        const options = optionSets[random(optionSets.length)];
        const free = [...written];
        const links = [];
        const take = () => free.splice(random(free.length), 1)[0];
        const attributes = () => {
            const parts = [random(4) ? '' : '.card', random(4) ? '' : 'role=region', random(5) ? '' : '.wide'].filter(Boolean);

            if (!random(3) && free.length) {
                const id = take();
                links.push(id);
                parts.push(random(2) ? `#${id}` : `id=${id}`, `data-w=${id}`);
            }

            return parts.length ? `{${parts.join(' ')}}\n` : '';
        };
        const blocks = [
            () => `${attributes()}Text[^n]`,
            () => `${attributes()}- item\n- item`,
            () => `${attributes()}::: box\nBox\n:::`,
            () => `${attributes()}= Heading ${seed}`,
            () => `${attributes()}:::: code-group\n\`\`\`js [a]\nx\n\`\`\`\n\`\`\`js [b]\ny\n\`\`\`\n::::`,
            () => '[secret]{.spoiler}',
            () => (free.length ? `= ${take()}` : 'Text'),
            () => tabs(1),
            () => tabs(0),
        ];
        const tabs = (depth) => {
            const fence = ':'.repeat(5 + 2 * depth);
            const body = () => (depth && random(2) ? tabs(depth - 1) : blocks[random(3)]());

            return `${attributes()}${fence}: tabs\n${attributes()}${fence} tab "A"\n${body()}\n${fence}\n`
                + `${attributes()}${fence} tab "B"\n${body()}\n${fence}\n${fence}:`;
        };
        const slides = Array.from({ length: 2 + random(3) }, () => (
            Array.from({ length: 1 + random(4) }, () => blocks[random(blocks.length)]()).join(random(6) ? '\n\n' : '\n\n%% notes\n\n')));
        const body = slides.reduce((all, slide) => `${all}\n\n${random(4) ? '***' : '--'}\n\n${slide}`);
        const source = `${body}\n\n***\n\n${links.map((id) => `[to](#${id})`).join('\n')}\n\n[^n]: Note`;
        const page = dom(renderDeck(source, engine, options).join('\n'));
        const message = `run ${run} ${mode} ${JSON.stringify(options)}\n${source}`;
        const ids = [...page.querySelectorAll('[id]')].map(({ id }) => id);
        const find = (id) => page.querySelector(`[id="${id}"]`);
        const slideOf = (node) => {
            let slide = node;

            while (slide && slide.parentElement?.tagName !== 'BODY') {
                slide = slide.parentElement;
            }

            return slide;
        };

        assert.deepEqual(ids.filter((id, at) => ids.indexOf(id) !== at), [], message);

        for (const id of links) {
            assert.equal(find(id)?.getAttribute('data-w'), id, `${id} in ${message}`);
            assert.ok(page.querySelector(`a[href="#${id}"]`), `link to ${id} in ${message}`);
        }

        for (const tab of page.querySelectorAll('button[role="tab"]')) {
            const panel = find(tab.getAttribute('aria-controls'));

            assert.equal(panel?.parentElement, tab.parentElement, message);
            assert.equal(panel.getAttribute('aria-labelledby'), tab.id, message);
        }

        for (const label of page.querySelectorAll('label[for]')) {
            assert.equal(find(label.getAttribute('for'))?.parentElement, label.parentElement, message);
        }

        for (const radio of page.querySelectorAll('input[type="radio"]')) {
            const group = page.querySelectorAll(`input[name="${radio.getAttribute('name')}"]`);

            assert.ok([...group].every((other) => other.parentElement === radio.parentElement), message);
        }

        for (const note of page.querySelectorAll('a[role="doc-noteref"], a[role="doc-backlink"]')) {
            const target = find(note.getAttribute('href').slice(1));

            assert.ok(target, message);
            assert.equal(slideOf(target), slideOf(note), message);
        }
    }
});

test('the theme pairs up to twenty tabs with their panels', () => {
    const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8');

    for (const group of ['tabs', 'code-group']) {
        for (let at = 1; at <= 20; at += 1) {
            assert.ok(css.includes(`.${group}:has(> .${group}-radio:nth-of-type(${at}):checked) > .${group}-panel:nth-of-type(${at})`));
        }
    }
});

test('a footnote before a heading that reads like its id gets another one', () => {
    for (const heading of ['= fn1', '## *fn1*!', '- = [fn1](x)', '= fnref 1 %% x\n\n= fn1', '= [fn1]{.foo}', '= [fn1][r]\n\n[r]: x', '= fn1^[note]']) {
        const page = deck(`A[^x]\n\n***\n\n${heading}\n\n[^x]: X`);
        const ids = [...page.querySelectorAll('[id]')].map((element) => element.id);

        assert.equal(new Set(ids).size, ids.length, heading);
        assert.ok(['H1', 'H2'].includes(page.querySelector('#fn1').tagName.toUpperCase()), heading);
        assert.ok(page.querySelector('li#s2-fn1'), heading);
    }
});

test('the copy of a slide with a spoiler has ids of its own', () => {
    const spoiler = '[secret]{.spoiler}';
    const page = deck(
        `%% attr: id="me"\n\n= Head\n\n${spoiler} A[^x] [Head](#Head) [next](#Next)\n\n${TABS}\n\n***\n\n= Next\n\nB[^x]\n\n[^x]: X`,
        { revealSpoilers: true },
    );
    const ids = [...page.querySelectorAll('[id]')].map((element) => element.id);
    const [original, copy, next] = page.querySelectorAll('section');

    assert.equal(new Set(ids).size, ids.length);
    assert.equal(original.id, 'me');
    assert.ok(copy.classList.contains('spoilers-open'));
    assert.ok(original.querySelector('h1#Head'));
    assert.ok(copy.querySelector(copy.querySelector('[role="doc-noteref"]').getAttribute('href')));
    assert.equal(copy.querySelector('p a:not([role])').getAttribute('href'), `#${copy.querySelector('h1').id}`);
    assert.ok(copy.querySelector('a[href="#Next"]'));
    assert.ok(next.querySelector(next.querySelector('[role="doc-noteref"]').getAttribute('href')));

    const radios = [...copy.querySelectorAll('input[type="radio"]')];
    assert.equal(new Set(radios.map((radio) => radio.getAttribute('name'))).size, 1);
    assert.notEqual(radios[0].getAttribute('name'), original.querySelector('input').getAttribute('name'));
    assert.ok(radios.every((radio) => copy.querySelector(`label[for="${radio.id}"]`)));
});

test('a heading below a separator or a notes line counts for the ids', () => {
    for (const [text, options] of [
        ['T\n---\n= fn1', { legacyDashSeparator: true }],
        ['T\n+++\n= fn1', { separator: '\\n\\+\\+\\+\\n' }],
        ['B\nNOTES:\n= fn1', { notesDirective: '^NOTES:$' }],
    ]) {
        const page = deck(`A[^x]\n\n***\n\n${text}\n\n[^x]: X`, options);
        const ids = [...page.querySelectorAll('[id]')].map((element) => element.id);

        assert.ok(ids.includes('fn1'), text);
        assert.equal(new Set(ids).size, ids.length, text);
    }
});

test('the copy of a slide takes no id that a later slide has', () => {
    for (const next of ['= s2 Intro', '= [s2 Intro]{.x}', '= [](u) s2 Intro', '{#s2-Intro}\nText']) {
        const page = deck(`= Intro\n\n[x]{.spoiler}\n\n***\n\n${next}`, { revealSpoilers: true });
        const ids = [...page.querySelectorAll('[id]')].map((element) => element.id);

        assert.equal(new Set(ids).size, ids.length, next);
        assert.ok(ids.includes('s2-Intro'), next);
    }
});

test('a link in the copy of a slide is not taken for the name of a radio group', () => {
    const page = deck(`[x]{.spoiler} [jump](#tabs-1)\n\n${TABS}\n\n***\n\n{#tabs-1}\n= Other`, { revealSpoilers: true });

    for (const link of page.querySelectorAll('p > a')) {
        assert.equal(link.getAttribute('href'), '#tabs-1');
    }
});

test('an unquoted id in raw HTML is reserved', () => {
    assert.ok(pageIds('<p id=s2-fn1>x</p>').used.has('s2-fn1'));
});

test('the copy of a slide leaves text that looks like an id alone', () => {
    const html = '<b class="spoiler">x</b><p id="a" title=\'the id="a"\' data-id="a"></p>'
        + '<script type="application/json">{"x":"<i id=\\"a\\">"}</script>'
        + '<svg aria-labelledby="a b"></svg>';
    const [slide] = renderDeck('A', () => html, { revealSpoilers: true });
    const copy = slide.slice(slide.indexOf('<section', 1));

    assert.equal(copy, `<section class="spoilers-open">\n${html
        .replace('<p id="a"', '<p id="s2-a"').replace('"a b"', '"s2-a b"')}\n</section>`);
});
