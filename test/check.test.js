import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { maskSeparators, separatorLines } from '../src/lint.js';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '..', 'src', 'cli.js');
const temporaries = [];

after(() => {
    for (const dir of temporaries) {
        rmSync(dir, { recursive: true, force: true });
    }
});

function check(source, flags = []) {
    const dir = mkdtempSync(join(tmpdir(), 'reveal-carve-check-test-'));
    temporaries.push(dir);
    const file = join(dir, 'deck.crv');
    writeFileSync(file, source);

    return { file, result: spawnSync(process.execPath, [cli, 'check', file, ...flags], { encoding: 'utf8' }) };
}

test('separator lines are found outside the frontmatter only', () => {
    const source = '---\ntitle: Deck\n---\n# One\n\n---\n\n# Two\n\n--\n\n# Three\n';

    assert.deepEqual([...separatorLines(source)], []);
    assert.deepEqual([...separatorLines(source, { legacyDashSeparator: true })], [6]);
    assert.deepEqual([...separatorLines('# One\n\n***\n\n# Two\n')], [3]);
    assert.deepEqual([...separatorLines('# One\n\n===\n\n# Two\n', { separator: '\\n===\\n' })], [3]);
});

test('masking writes a separator as *** and keeps a CRLF line end', () => {
    assert.equal(maskSeparators('# One\r\n\r\n---\r\n\r\n# Two\r\n', new Set([3])), '# One\r\n\r\n***\r\n\r\n# Two\r\n');
});

test('check accepts the --- slide separator', () => {
    // C2-W-035, C2-W-085: a clean deck is canonical 0.2, `=` headings and a bare `---` frontmatter opener.
    const { result } = check('---\ntitle: Deck\n---\n\n= One\n\n---\n\n= Two\n\n--\n\n= Three\n', ['--legacy-dash-separator']);

    assert.equal(result.status, 0, result.stdout);
    assert.doesNotMatch(result.stdout, /thematic-break-spelling|\*\*\*/);
});

test('check accepts the canonical *** slide separator', () => {
    const { result } = check('= One\n\n***\n\n= Two\n');

    assert.equal(result.status, 0, result.stdout);
});

test('check reads the 0.1 separator setting from deck frontmatter', () => {
    const source = '---\nreveal:\n  legacyDashSeparator: true\n---\n\n= One\n\n---\n\n= Two\n';
    const { result } = check(source);
    assert.equal(result.status, 0, result.stdout);
    assert.doesNotMatch(result.stdout, /legacy-dash-separator/);
});

test('build warns once for 0.1 dash boundaries without the legacy setting', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reveal-carve-dash-test-'));
    temporaries.push(dir);
    const file = join(dir, 'deck.crv');
    const target = join(dir, 'deck.html');
    writeFileSync(file, '= One\n\n---\n\n= Two\n\n---\n\n= Three\n');
    const result = spawnSync(process.execPath, [cli, 'build', file, target], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal((result.stderr.match(/carve upgrade/g) || []).length, 1);
    assert.match(result.stderr, /--legacy-dash-separator/);
});

test('check still reports a slide that carve fmt would change, under the deck path', () => {
    const { file, result } = check('# One\ntext\n\n---\n\n# Two\n');

    assert.equal(result.status, 1, result.stdout);
    assert.ok(result.stdout.includes(`${file}:`), result.stdout);
    assert.doesNotMatch(result.stdout, /reveal-carve-check-[^t]/);
});

test('check passes --rules to carve lint: a style rule turns on, a default rule turns off', () => {
    const mixed = check('= One\n\ntext\n\n***\n\n= Two\n\n# Three\n', ['--rules', '{"heading-marker-mixed":"on"}']);
    assert.match(mixed.result.stdout, /heading-marker-mixed/);

    const plain = check('= One\n\ntext\n\n***\n\n= Two\n\n# Three\n');
    assert.doesNotMatch(plain.result.stdout, /heading-marker-mixed/);

    const emptyLink = '= One\n\nSee [the docs]().\n';
    assert.match(check(emptyLink).result.stdout, /empty-link-destination/);
    const off = check(emptyLink, ['--rules', '{"empty-link-destination":"off"}']);
    assert.equal(off.result.status, 0, off.result.stdout);
});

test('check fails on a rule id Carve does not know', () => {
    const { result } = check('= One\n', ['--rules', '{"no-such-rule":"on"}']);

    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout + result.stderr, /no-such-rule/);
});
