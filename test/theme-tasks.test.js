import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selectors, body]) => ({
    selectors: selectors.split(',').map((selector) => selector.trim()),
    body,
}));

test('a task list hides the marker of task items only, and never a number', () => {
    const hiding = rules.filter(({ body }) => /list-style(-type)?:\s*none/.test(body)).flatMap(({ selectors }) => selectors);
    const tasks = hiding.filter((selector) => selector.includes('checkbox'));
    const lists = tasks.filter((selector) => /\b(ul|ol):has\(/.test(selector) || /\bol\b/.test(selector));
    assert.deepEqual(lists, [], hiding.join(' | '));
    assert.ok(hiding.some((selector) => /ul > li:has\(> input\[type="checkbox"\]/.test(selector)), hiding.join(' | '));
});

test('the task box is sized by the text, not the control font', () => {
    const box = rules.find(({ selectors }) => selectors.some((selector) => /^\.reveal li > input\[type="checkbox"\](:first-child)?$/.test(selector)));
    assert.ok(box, 'task box rule');
    assert.match(box.body, /font-size:\s*inherit/);
    assert.doesNotMatch(css, /li:has\(> input\[type="checkbox"\][^{]*\{[^}]*display:\s*flex/);
});
