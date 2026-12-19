/**
 * Both package entries, as a consumer gets them: pack the tarball, install it
 * into an empty project with a fresh npm cache, then `require()` and `import`
 * the package name. The bundled grammars once overwrote the CJS module.exports,
 * so `require()` returned only { csv, tsv }; no test reading dist/ in place
 * could see that the installed package was broken.
 *
 * Needs a built dist/ and registry access, so it runs only when
 * REVEAL_CARVE_PACKED=1 (the CI "packed entries" job sets it).
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const enabled = process.env.REVEAL_CARVE_PACKED === '1';
const skip = !enabled && 'set REVEAL_CARVE_PACKED=1 to pack and install the package';

function declaredExports() {
    const source = readFileSync(join(root, 'types', 'plugin.d.ts'), 'utf8');
    const names = new Set();

    for (const match of source.matchAll(/^export declare (?:function|const|class) (\w+)/gm)) {
        names.add(match[1]);
    }
    for (const match of source.matchAll(/^export \{([^}]+)\}/gm)) {
        for (const part of match[1].split(',')) {
            names.add(part.trim().split(/\s+as\s+/).pop());
        }
    }
    if (/^export default /m.test(source)) {
        names.add('default');
    }

    return [...names].sort();
}

const probe = `
const shape = (m) => {
    const factory = m.default;
    const instance = typeof factory === 'function' ? factory() : {};
    return {
        keys: Object.keys(m).sort(),
        types: Object.fromEntries(Object.keys(m).sort().map((k) => [k, typeof m[k]])),
        defaultIsRevealCarve: m.default === m.RevealCarve,
        instanceRenderDeck: instance.renderDeck === m.renderDeck,
        instanceConvert: instance.convert === m.convert,
        instanceId: instance.id,
    };
};
`;

test('require() and import of the packed package expose the declared plugin API', { skip, timeout: 600_000 }, (t) => {
    for (const artifact of ['reveal-carve.cjs', 'reveal-carve.mjs']) {
        assert.ok(existsSync(join(root, 'dist', artifact)), `dist/${artifact} is missing; run npm run build`);
    }

    const work = mkdtempSync(join(tmpdir(), 'reveal-carve-packed-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const cache = join(work, 'npm-cache');
    const consumer = join(work, 'consumer');
    const npm = (args, cwd) => execFileSync('npm', [...args, '--cache', cache], { cwd, encoding: 'utf8' });

    const packed = JSON.parse(npm(['pack', '--json', '--pack-destination', work], root));
    // npm 10 prints an array, npm 12 an object keyed by package name.
    const tarball = join(work, Object.values(packed)[0].filename);

    mkdirSync(consumer);
    writeFileSync(join(consumer, 'package.json'), '{"name":"consumer","private":true}\n', 'utf8');
    npm(['install', '--prefer-online', '--no-audit', '--no-fund', tarball], consumer);

    writeFileSync(
        join(consumer, 'probe.cjs'),
        `${probe}\nprocess.stdout.write(JSON.stringify(shape(require('@markup-carve/reveal-carve'))));\n`,
        'utf8',
    );
    writeFileSync(
        join(consumer, 'probe.mjs'),
        `${probe}\nprocess.stdout.write(JSON.stringify(shape(await import('@markup-carve/reveal-carve'))));\n`,
        'utf8',
    );

    const fromRequire = JSON.parse(execFileSync(process.execPath, ['probe.cjs'], { cwd: consumer, encoding: 'utf8' }));
    const fromImport = JSON.parse(execFileSync(process.execPath, ['probe.mjs'], { cwd: consumer, encoding: 'utf8' }));
    const declared = declaredExports();

    for (const [entry, shape] of [['require()', fromRequire], ['import', fromImport]]) {
        assert.deepEqual(shape.keys, declared, `${entry} exports differ from types/plugin.d.ts`);
        for (const name of declared) {
            assert.equal(shape.types[name], 'function', `${entry}: ${name} is not a function`);
        }
        assert.ok(shape.defaultIsRevealCarve, `${entry}: default and RevealCarve are different functions`);
        assert.ok(shape.instanceRenderDeck, `${entry}: plugin().renderDeck is not the exported renderDeck`);
        assert.ok(shape.instanceConvert, `${entry}: plugin().convert is not the exported convert`);
        assert.equal(shape.instanceId, 'carve', `${entry}: plugin().id`);
    }

    assert.deepEqual(fromRequire, fromImport, 'require() and import return different shapes');
});
