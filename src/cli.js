#!/usr/bin/env node
/**
 * reveal-carve - Carve sources to reveal.js decks.
 *
 *   reveal-carve build <source> <target.html> [options]
 *   reveal-carve watch <source> <target.html> [--port 8800] [options]
 *   reveal-carve lint <source...>
 *   reveal-carve handout <source> <target.md> [--no-notes]
 *   reveal-carve import <deck.md> <target.crv>
 *   reveal-carve upgrade <source...> [--write]
 *
 * `build` is the default, so the verb may be left out.
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';

import { readFrontmatter, mergeDeckOptions, FrontmatterError } from './frontmatter.js';
import { buildPage, buildSlides, readSource } from './build.js';
import { includesOf, IncludeError } from './include.js';
import { buildHandout } from './handout.js';
import { handoutOfUsed } from './handout-includes.js';
import { formatFindings, lintSource, maskSeparators, separatorLines } from './lint.js';
import { serve } from './dev.js';
import { carveRenderer, extensionSpec, missingRenderers, resolveExtensions } from './extensions.js';
import { deckMinutes, hasLegacyDashBoundary } from './slice.js';
import { exportPdf } from './pdf.js';
import { importMarkdownDeck } from './import.js';
import { vendorAssets } from './vendor.js';
import { initDeck } from './init.js';
import { markdownWriter } from './markdown.js';
import { upgradeDeck } from './upgrade.js';
import { absoluteAsset, locateCarveCli, parseArgs, usage, VERBS } from './args.js';


// The Carve package publishes ESM only, so this is a dynamic import rather than
// a require: `require('@markup-carve/carve')` fails with ERR_PACKAGE_PATH_NOT_EXPORTED.
// The standard extensions and the Markdown importer live in entries of their own in Carve 0.2.
async function loadCarve() {
    try {
        const [core, standard, formats] = await Promise.all([
            import('@markup-carve/carve'),
            import('@markup-carve/carve/extensions').catch(() => ({})),
            import('@markup-carve/carve/import').catch(() => ({})),
        ]);

        // The import entry's importDocument also reads Markdown, GFM and Djot.
        return { ...standard, ...core, ...formats };
    } catch (error) {
        if (error.code === 'ERR_MODULE_NOT_FOUND') {
            throw new Error(
                'reveal-carve: @markup-carve/carve is not installed. Run `npm install @markup-carve/carve`.',
            );
        }

        throw error;
    }
}

const argv = process.argv.slice(2);
const verb = VERBS.includes(argv[0]) ? argv.shift() : 'build';
let positional, options;
try {
    ({ positional, options } = parseArgs(argv));
} catch (error) {
    console.error(`reveal-carve: ${error.message}`);
    process.exit(1);
}
const [source, target] = positional;

if (options.help || (!source && !['lint', 'check', 'upgrade'].includes(verb))) {
    usage();
    process.exit(options.help ? 0 : 1);
}

// A scaffold needs no engine, so it is handled before the rest is loaded.
if (verb === 'init') {
    let written;
    try {
        written = initDeck(source, options);
    } catch (error) {
        console.error(`reveal-carve: ${error.message}`);
        process.exit(1);
    }

    for (const file of written) {
        console.log(`  ${file}`);
    }

    const next = options.preset === 'training'
        ? '  npm install\n  npm start\n'
        : '  npx reveal-carve vendor vendor\n'
            + '  npx reveal-carve watch slides deck.html --reveal-base vendor/reveal'
            + ' --css vendor/reveal-carve.css --js vendor/reveal-carve.js\n';
    console.log(written.length
        ? `\n${source}: ${written.length} file(s). Next:\n  cd ${source}\n${next}`
            + '\nThe README in there has the rest.'
        : `${source}: nothing written, the files are already there.`);
    process.exit(0);
}

const carve = await loadCarve();
const { fileSystemResolver } = await import('@markup-carve/carve/node');

options.engine = carve;
options.resolver = fileSystemResolver;
options.dependencies = new Set();

const explicitOptions = { ...options, extensions: [...options.extensions] };
let extensions = [];
function optionsForFile(file) {
    try {
        return mergeDeckOptions(readFrontmatter(readFileSync(file, 'utf8')).options, options);
    } catch {
        return options;
    }
}
function refreshSettings() {
    const metadata = ['build', 'watch', 'pdf', 'agenda', 'handout'].includes(verb)
        && source && !source.endsWith('.html') && statSync(source).isFile()
        ? readFrontmatter(readFileSync(source, 'utf8')).options : {};
    options = mergeDeckOptions(metadata, explicitOptions);
    const requested = [...options.extensions, ...(options.renderers || []).map((name) => name === 'katex' ? 'mathBlock' : name)];
    const spec = extensionSpec(options.coreOnly ? false : requested, options.withoutExtensions);
    extensions = resolveExtensions(spec, carve);
    const managed = (options.renderers || []).map((name) => name === 'katex' ? 'mathBlock' : name);
    const pending = missingRenderers(spec).filter((name) => !managed.includes(name));
    if (pending.length && !options.scripts.length) {
        console.warn(`[reveal-carve] ${pending.join(', ')} need a renderer. Add it with --js.`);
    }
}
const render = (text) => carveRenderer(carve, extensions, { sections: false, ...options.carveOptions })(text);

function buildOnce() {
    refreshSettings();
    if (hasLegacyDashBoundary(readSource(source, options), options)) {
        console.warn('[reveal-carve] A --- line is prose in Carve 0.2. Run carve upgrade for 0.1 decks, or use --legacy-dash-separator.');
    }
    if (options.slidesOnly) {
        writeFileSync(target, `${buildSlides(source, render, options)}\n`, 'utf8');

        return 0;
    }

    return buildPage({ source, target, render, ...options });
}

// An unresolved include is a mistake in the deck, not a crash: it is reported
// like any other finding, with the flag that usually fixes it.
try {
    // `upgrade` renders nothing, and its 0.1 extension names (`samp`) have no 0.2 factory.
    if (verb !== 'upgrade') {
        refreshSettings();
    }
    switch (verb) {
        case 'lint': {
            const files = (positional.length ? positional : ['.']).flatMap((file) =>
                statSync(file).isDirectory()
                    ? readdirSync(file).filter((name) => name.endsWith(options.extension || '.crv')).map((name) => join(file, name))
                    : [file]);
            let failed = false;

            for (const file of files) {
                const findings = lintSource(readSource(file, options), optionsForFile(file));
                console.log(formatFindings(file, findings));
                failed = failed || findings.some((finding) => finding.level === 'error');
            }

            process.exit(failed ? 1 : 0);
            break;
        }

        case 'agenda': {
            const plan = deckMinutes(readSource(source, options), options);

            for (const slide of plan.slides) {
                const minutes = slide.minutes ? `${String(slide.minutes).padStart(3)} min` : '      -';
                console.log(`${minutes}  ${slide.heading || '(no heading)'}`);
            }

            console.log(`\nTotal: ${plan.total} min over ${plan.planned} planned slides.`);

            if (options.budget !== undefined && plan.total > options.budget) {
                console.error(`Over budget by ${plan.total - options.budget} min.`);
                process.exit(1);
            }

            break;
        }

        case 'vendor': {
            const { copied, missing } = vendorAssets(source || 'vendor', {
                only: options.renderers ? ['reveal.js', '@markup-carve/carve', '@markup-carve/reveal-carve', ...options.renderers] : undefined,
            });

            for (const entry of copied) {
                console.log(`  ${entry.target.padEnd(20)} from ${entry.name}`);
            }

            if (missing.length) {
                console.log('\nNot installed, so not copied:');

                for (const entry of missing) {
                    console.log(`  ${entry.name.padEnd(22)} ${entry.what}`);
                }

                console.log(`\nInstall what you need: npm install ${missing.map((e) => e.name).join(' ')}`);
            }

            console.log(`\n${copied.length} file(s) in ${source || 'vendor'}`);
            break;
        }

        case 'check': {
            const files = (positional.length ? positional : ['.']).flatMap((file) =>
                statSync(file).isDirectory()
                    ? readdirSync(file).filter((name) => name.endsWith(options.extension || '.crv')).map((name) => join(file, name))
                    : [file]);
            // Carve's own CLI is found through the package, not by a path relative
            // to this file: installed as a dependency it sits beside this package
            // rather than under it.
            const carveCli = locateCarveCli();
            const { spawnSync } = await import('node:child_process');
            let failed = false;

            if (!carveCli) {
                console.log(
                    'check: @markup-carve/carve has no CLI here, so carve lint and carve fmt are skipped. '
                    + 'The deck rules below still ran.',
                );
            }

            for (const file of files) {
                const text = readFileSync(file, 'utf8');
                const separators = separatorLines(text, options);

                if (carveCli) {
                    const includeRoot = options.includeRoot ? resolve(options.includeRoot) : dirname(resolve(file));
                    const rules = options.lintRules ? ['--rules', JSON.stringify(options.lintRules)] : [];
                    const linted = spawnSync(process.execPath, [carveCli, 'lint', '--json', ...rules, '--include-root', includeRoot, file], { encoding: 'utf8' });
                    let warnings = null;

                    try {
                        // Carve 0.2 writes { files: [{ file, diagnostics }] }, each entry with its line and column.
                        warnings = linted.status > 1 ? null : JSON.parse(linted.stdout).files
                            .flatMap((entry) => entry.diagnostics)
                            .map((entry) => ({ ...entry, rule: entry.code }));
                    } catch {
                        warnings = null;
                    }

                    if (!warnings) {
                        failed = true;
                        console.log((linted.stderr || linted.stdout).trim());
                    }

                    // A slide separator is not a thematic break, whatever Carve calls it. A finding in an
                    // included file is measured against that file's own separators.
                    const separatorsOf = (entry) => {
                        if (!entry.file) {
                            return separators;
                        }

                        try {
                            return separatorLines(readFileSync(resolve(includeRoot, entry.file), 'utf8'), options);
                        } catch {
                            return new Set();
                        }
                    };
                    const kept = (warnings || []).filter((warning) =>
                        !(warning.rule === 'thematic-break-spelling' && separatorsOf(warning).has(warning.line)));

                    for (const warning of kept) {
                        failed = true;
                        const where = warning.file ? join(includeRoot, warning.file) : file;
                        console.log(`${where}:${warning.line}:${warning.column ?? 1} ${warning.rule ?? warning.code} - ${warning.message}`);
                    }

                    const dir = mkdtempSync(join(tmpdir(), 'reveal-carve-check-'));
                    const masked = join(dir, basename(file));

                    try {
                        writeFileSync(masked, maskSeparators(text, separators));
                        const formatted = spawnSync(process.execPath, [carveCli, 'fmt', '--check', masked], { encoding: 'utf8' });

                        if (formatted.status !== 0) {
                            failed = true;
                            console.log((formatted.stdout || formatted.stderr).split(masked).join(file).trim());
                        }
                    } finally {
                        rmSync(dir, { recursive: true, force: true });
                    }
                }

                const findings = lintSource(readSource(file, options), optionsForFile(file));
                console.log(formatFindings(file, findings));
                failed = failed || findings.some((finding) => finding.level === 'error');
            }

            console.log(failed ? '\ncheck: problems found' : '\ncheck: clean');
            process.exit(failed ? 1 : 0);
            break;
        }

        case 'upgrade': {
            const { upgrade } = await import('@markup-carve/carve/upgrade');
            const queue = (positional.length ? positional : ['.']).flatMap((file) =>
                statSync(file).isDirectory()
                    ? readdirSync(file).filter((name) => name.endsWith(options.extension || '.crv')).map((name) => join(file, name))
                    : [file])
                .map((file) => ({ file, root: resolve(options.includeRoot || dirname(file)) }));
            const seen = new Set();
            let blocked = false;
            const changed = [];

            // A deck's includes are upgraded with it: they are spliced into the deck as written.
            while (queue.length) {
                const { file, root } = queue.shift();

                if (seen.has(resolve(file))) {
                    continue;
                }

                seen.add(resolve(file));
                const text = readFileSync(file, 'utf8');
                const deck = mergeDeckOptions(readFrontmatter(text).options, explicitOptions);
                const result = upgradeDeck(text, {
                    upgrade,
                    separator: deck.separator,
                    verticalSeparator: deck.verticalSeparator,
                    extensions: deck.extensions,
                });

                // U-011 says 0.2 leaves `{{ path }}` as text; a deck build expands it itself.
                const records = result.records
                    .filter((record) => options.includes === false || record.entry !== 'U-011');

                for (const record of records) {
                    console.log(`${file}:${record.line ?? 1} ${record.entry} (${record.class}) - ${record.message}`);
                }

                if (result.check === 'mismatch') {
                    blocked = true;
                    console.log(`${file}: not upgraded, a slide would render differently in 0.2; rewrite the lines above by hand`);
                } else if (!result.changed) {
                    console.log(`${file}: nothing to upgrade`);
                } else {
                    changed.push({ file, output: result.output });
                    console.log(`${file}: ${options.write ? 'upgrades' : 'would be upgraded, run with --write'}`);
                }

                if (options.includes !== false) {
                    const document = carve.parse(result.output, {
                        includes: { resolver: fileSystemResolver(root), file: relative(root, resolve(file)) },
                    });

                    // A code include is literal source text (C2-N-042), whatever its extension.
                    for (const include of includesOf(document).filter((node) => !node.options?.code)) {
                        queue.push({ file: relative(process.cwd(), join(root, include.file)), root });
                    }
                }
            }

            // All or nothing: a deck is never left half upgraded because one of its files is blocked.
            if (options.write && changed.length) {
                if (blocked) {
                    console.log('\nupgrade: nothing written, a file above is blocked');
                } else {
                    for (const { file, output } of changed) {
                        writeFileSync(file, output, 'utf8');
                    }

                    console.log(`\nupgrade: ${changed.length} file(s) written`);
                }
            }

            process.exit(blocked || (changed.length && !options.write) ? 1 : 0);
            break;
        }

        case 'pdf': {
            // A deck source is printed from a copy of its own: Carve's static mode
            // unfolds tabs and code groups into sections, so every panel reaches the
            // page instead of only the selected one, and no renderer is pulled from
            // a CDN while headless Chrome is trying to print.
            const fromSource = !source.endsWith('.html');
            let deck = source;
            let expectedPages = 0;

            if (fromSource) {
                deck = join(tmpdir(), `reveal-carve-print-${Date.now()}.html`);
                expectedPages = buildPage({
                    source,
                    target: deck,
                    render: carveRenderer(carve, extensions, {
                        sections: false,
                        mode: 'static',
                        ...options.carveOptions,
                    }),
                    ...options,
                    // A handout cannot be clicked, so a spoiler gets its answer on
                    // a repeated slide.
                    revealSpoilers: options.revealSpoilers !== false,
                    revealBase: options.revealBase
                        ? resolve(options.revealBase)
                        : resolve('node_modules/reveal.js/dist'),
                    // The print copy is written to a temp directory, so a relative
                    // asset path would resolve against that directory and load
                    // nothing. Local paths are made absolute; URLs are left alone.
                    darkStylesheets: (options.darkStylesheets || []).map(absoluteAsset),
                    rendererDirectory: resolve('vendor'),
                    stylesheets: (options.stylesheets || []).map(absoluteAsset),
                    // Unfolded tabs make a slide taller than the screen version, so
                    // let an overlong one run onto a second page instead of being cut.
                    config: { pdfMaxPagesPerSlide: 3, ...options.config },
                    // The print copy loads the plugin as well: the highlighter
                    // rebuilds a code block and drops the callout badges and diff
                    // line markers with it, and the plugin is what puts them back.
                    scripts: [
                        ...(options.scripts || []).map(absoluteAsset),
                        new URL('../dist/reveal-carve.js', import.meta.url).pathname,
                    ],
                    plugins: ['RevealCarve()', 'RevealHighlight', 'RevealNotes'],
                });
            }

            try {
                const result = await exportPdf(deck, target, { expectedPages });
                console.log(`${target}: ${result.pages} pages from ${source}`);
            } finally {
                // The print copy is a temp file of this command's own making.
                if (fromSource) {
                    rmSync(deck, { force: true });
                }
            }
            break;
        }

        case 'import': {
            if (!target) {
                usage();
                process.exit(1);
            }

            const imported = importMarkdownDeck(readFileSync(source, 'utf8'), {
                engine: carve,
                ...(options.separator ? { separator: options.separator } : {}),
                ...(options.verticalSeparator !== undefined ? { verticalSeparator: options.verticalSeparator } : {}),
                ...(options.notesSeparator ? { notesSeparator: options.notesSeparator } : {}),
            });

            for (const warning of imported.warnings) {
                console.warn(`[reveal-carve] ${warning}`);
            }

            writeFileSync(target, imported.source, 'utf8');
            console.log(`${target}: ${imported.slides} slides from ${source}`);
            break;
        }

        case 'handout': {
            const toMarkdown = await markdownWriter(carve);
            const markdown = handoutOfUsed(
                (added) => readSource(source, { ...options, ...added }),
                (text) => buildHandout(text, toMarkdown, options),
            );
            writeFileSync(target, markdown, 'utf8');
            console.log(`${target}: handout from ${source}`);
            break;
        }

        case 'watch': {
            const root = resolve(dirname(target));
            const rebuild = () => {
                options.dependencies.clear();
                const count = buildOnce();
                const included = options.dependencies.size;
                console.log(
                    `[reveal-carve] rebuilt ${target} (${count} slides`
                    + `${included ? `, ${included} included file${included === 1 ? '' : 's'}` : ''})`,
                );
            };

            rebuild();

            // The engine reports which files a deck was actually built from, so an
            // edit to an included partial rebuilds the deck that pulls it in - even
            // when that partial lives outside the directory being served.
            const watched = new Set(['.']);

            for (const dependency of options.dependencies) {
                watched.add(dirname(dependency));
            }

            serve({
                root,
                port: options.port,
                watch: [...watched].filter((dir) => dir === '.' || resolve(dir).startsWith(root)),
                extraWatch: [...options.dependencies].filter((file) => !resolve(file).startsWith(root)),
                ignore: (filename) => filename.endsWith('.html') || /(^|[/\\])vendor([/\\]|$)/.test(filename),
                onChange: rebuild,
            });
            break;
        }

        default: {
            const count = buildOnce();
            console.log(`${target}: ${count} slides from ${source}`);
        }
    }
} catch (error) {
    if (!(error instanceof IncludeError) && !(error instanceof FrontmatterError)) {
        throw error;
    }

    console.error(`reveal-carve: ${error.message}`);

    // The flag only helps when the path pointed outside the root; a plain typo
    // in a file name is a different problem, and saying otherwise sends the
    // reader after the wrong thing.
    if (error.message.includes('..')) {
        console.error(
            'An include may not leave the source\'s own directory.'
            + ' Point --include-root at the directory they share.',
        );
    }

    process.exit(1);
}
