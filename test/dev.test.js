/**
 * The development server and the deck scaffold.
 *
 * Both run on a presenter's machine minutes before a talk, and neither is
 * covered by the DOM tests: a server that stops reloading, or a scaffold that
 * does not lint, is found at the worst possible moment.
 */

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

import { serve } from '../src/dev.js';
import { initDeck } from '../src/init.js';
import { KNOWN_DIRECTIVES } from '../src/lint.js';

const root = mkdtempSync(join(tmpdir(), 'reveal-carve-dev-'));
const temporaries = [root];

writeFileSync(join(root, 'index.html'), '<html><body>deck</body></html>', 'utf8');
writeFileSync(join(root, 'deck.crv'), '# Slide\n', 'utf8');

const port = 8900 + Math.floor(Math.random() * 90);
const server = serve({ root, port, watch: [root], log: () => {} });

await new Promise((done) => server.once('listening', done));

after(() => {
    server.close();

    // Without this every run leaves its scratch directories in /tmp; a few
    // hundred of them had piled up before anyone looked.
    for (const dir of temporaries) {
        rmSync(dir, { recursive: true, force: true });
    }
});

const get = (path) => fetch(`http://127.0.0.1:${port}${path}`);

test('serves the index and injects the reload listener', async () => {
    const response = await get('/');
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.match(body, /EventSource\('\/__reload'\)/);
});

test('says that the server runs at the address', async () => {
    const said = [];
    const other = serve({ root, port: port + 100, watch: [], log: (message) => said.push(message) });

    await new Promise((done) => other.once('listening', done));
    other.close();
    assert.deepEqual(said, [`server running at http://localhost:${port + 100} - watching, Ctrl+C to stop`]);
});

test('serves a deck source as text, and does not touch it', async () => {
    const response = await get('/deck.crv');

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/plain/);
    assert.equal(await response.text(), '# Slide\n');
});

test('answers a missing file with 404 rather than a stack trace', async () => {
    const response = await get('/nothing.html');

    assert.equal(response.status, 404);
});

test('refuses to serve a path outside the root', async () => {
    const response = await get('/../../etc/passwd');

    assert.ok(response.status === 403 || response.status === 404, `got ${response.status}`);
});

test('tells an open page to reload when a file changes', async () => {
    // node:http rather than fetch: the reload stream never ends, and a fetch
    // body left open keeps the test runner alive after the assertions pass.
    const { get: httpGet } = await import('node:http');

    const reload = await new Promise((done) => {
        httpGet({ host: '127.0.0.1', port, path: '/__reload' }, done);
    });

    assert.equal(reload.headers['content-type'], 'text/event-stream');

    const said = new Promise((done) => {
        let seen = '';

        reload.on('data', (chunk) => {
            seen += chunk.toString();

            if (seen.includes('data: reload')) {
                done(true);
            }
        });

        setTimeout(() => done(false), 4000);
    });

    writeFileSync(join(root, 'deck.crv'), '# Slide\n\n---\n\n# Another\n', 'utf8');

    const told = await said;

    reload.destroy();
    assert.equal(told, true, 'the page was never told to reload');
});

test('the scaffold writes a deck that lints and builds', async () => {
    const target = mkdtempSync(join(tmpdir(), 'reveal-carve-init-'));

    temporaries.push(target);
    const written = initDeck(target);

    assert.deepEqual(written, [
        'slides/010-opening.crv',
        'slides/020-chapter.crv',
        'slides/partials/thanks.crv',
        'README.md',
    ]);

    const opening = readFileSync(join(target, 'slides/010-opening.crv'), 'utf8');

    for (const directive of opening.matchAll(/^%%\s*([a-z]+)/gm)) {
        assert.ok(
            KNOWN_DIRECTIVES.includes(directive[1]),
            `the scaffold uses %% ${directive[1]}, which the linter does not know`,
        );
    }

    const { buildSlides } = await import('../src/build.js');
    const carve = await import('@markup-carve/carve');
    const { fileSystemResolver } = await import('@markup-carve/carve/node');
    const slides = buildSlides(join(target, 'slides'), (text) => carve.render(text, { sections: false }), {
        engine: carve,
        resolver: fileSystemResolver,
    });

    assert.match(slides, /<h2[^>]*>Thank you<\/h2>/, 'the included partial did not reach the deck');
    assert.equal(/\{\{/.test(slides), false, 'an include was left unexpanded');
});

for (const preset of [[], ['--preset', 'training']]) {
    test(`a fresh init${preset.length ? ' --preset training' : ''} deck passes check`, () => {
        const target = mkdtempSync(join(tmpdir(), 'reveal-carve-init-check-'));
        const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli.js');

        temporaries.push(target);
        const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: target, encoding: 'utf8' });

        assert.equal(run('init', 'talk', ...preset).status, 0);
        const result = run('check', 'talk/slides');

        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(result.stdout, /check: clean/);
    });
}

test('writes nothing over an existing file', () => {
    const target = mkdtempSync(join(tmpdir(), 'reveal-carve-init-'));

    temporaries.push(target);

    mkdirSync(join(target, 'slides'), { recursive: true });
    writeFileSync(join(target, 'slides/010-opening.crv'), 'mine\n', 'utf8');

    const written = initDeck(target);

    assert.equal(written.includes('slides/010-opening.crv'), false);
    assert.equal(readFileSync(join(target, 'slides/010-opening.crv'), 'utf8'), 'mine\n');
});
