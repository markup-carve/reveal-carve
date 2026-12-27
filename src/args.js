/**
 * The command line, as data.
 *
 * Argument parsing is the part of the CLI worth testing: every flag is a
 * promise to somebody's build script. It lives here so a test can call it
 * without spawning a process or building a deck.
 */

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

import { parseExtensionArgument } from './extensions.js';
import { rendererNames } from './renderers.js';

export const VERBS = ['init', 'build', 'watch', 'lint', 'handout', 'pdf', 'agenda', 'vendor', 'check', 'import', 'upgrade'];

export function parseArgs(argv) {
    const positional = [];
    const options = { stylesheets: [], scripts: [], carveOptions: {}, extensions: [], withoutExtensions: [] };

    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];

        switch (arg) {
            case '--preset':
                options.preset = argv[++index];
                break;
            case '--no-renderers':
                options.renderers = [];
                break;
            case '--with':
                options.renderers = rendererNames(argv[++index] ?? '');
                break;
            case '--title':
                options.title = argv[++index];
                break;
            case '--theme':
                options.theme = argv[++index];
                break;
            case '--dark-theme':
                options.darkTheme = argv[++index];
                break;
            case '--dark-css':
                options.darkStylesheets = [...(options.darkStylesheets || []), argv[++index]];
                break;
            case '--dark':
                options.defaultDark = true;
                break;
            case '--lang':
                options.lang = argv[++index];
                break;
            case '--reveal-base':
                options.revealBase = argv[++index];
                break;
            case '--css':
                options.stylesheets.push(argv[++index]);
                break;
            case '--js':
                options.scripts.push(argv[++index]);
                break;
            case '--footer':
                options.footer = argv[++index];
                break;
            case '--footer-file':
                options.footer = readFileSync(argv[++index], 'utf8').trim();
                break;
            case '--extension':
                options.extensions.push(parseExtensionArgument(argv[++index]));
                break;
            case '--no-extension':
                options.withoutExtensions.push(argv[++index]);
                break;
            case '--core-only':
                options.coreOnly = true;
                break;
            case '--smart-quotes':
                options.extensions.push({ name: 'smartQuotes', options: { locale: argv[++index] } });
                break;
            case '--element':
                {
                    const [name, element] = argv[++index].split('=');
                    options.elements = { ...(options.elements || {}), [name]: element };
                }
                break;
            case '--version':
                options.version = argv[++index];
                break;
            case '--budget':
                options.budget = parseBudget(argv[++index]);
                break;
            case '--port':
                options.port = Number(argv[++index]);
                break;
            case '--split-at-heading':
                options.splitAtHeading = Number(argv[++index]);
                break;
            case '--animate-lists':
                options.animateLists = true;
                break;
            case '--separator':
                options.separator = argv[++index];
                break;
            case '--legacy-dash-separator':
                options.legacyDashSeparator = true;
                break;
            case '--vertical-separator':
                options.verticalSeparator = argv[++index];
                break;
            case '--no-vertical-separator':
                options.verticalSeparator = null;
                break;
            case '--notes-separator':
                options.notesSeparator = argv[++index];
                break;
            case '--no-includes':
                options.includes = false;
                break;
            case '--include-root':
                options.includeRoot = argv[++index];
                break;
            case '--no-reveal-spoilers':
                options.revealSpoilers = false;
                break;
            case '--no-notes':
                options.notes = false;
                break;
            case '--slides-only':
                options.slidesOnly = true;
                break;
            case '--static':
                options.carveOptions.mode = 'static';
                break;
            case '--strict':
                options.throwOnError = true;
                break;
            case '--write':
                options.write = true;
                break;
            case '--rules':
                options.lintRules = parseRulesArgument(argv[++index]);
                break;
            case '--help':
            case '-h':
                options.help = true;
                break;
            default:
                // A typo in a flag used to become a file name, and the command
                // then failed somewhere else entirely - or worse, quietly built
                // the wrong thing.
                if (arg.startsWith('-') && arg !== '-') {
                    throw new Error(`unknown option ${arg}. Run reveal-carve --help for the list.`);
                }

                positional.push(arg);
        }
    }

    return { positional, options };
}

function parseBudget(value) {
    if (!/^\d+(?:\.\d+)?$/.test(value ?? '')) {
        throw new Error(`--budget takes a number of minutes; got ${value}`);
    }

    return Number(value);
}

// Handed to `carve lint --rules` as is; Carve checks the rule ids and states.
function parseRulesArgument(value) {
    let rules;

    try {
        rules = JSON.parse(value ?? '');
    } catch {
        rules = null;
    }

    if (!rules || typeof rules !== 'object' || Array.isArray(rules)) {
        throw new Error(`--rules takes a JSON object of rule ids, for example '{"heading-marker-mixed":"on"}'; got ${value}`);
    }

    return rules;
}

/**
 * Where Carve's own `carve` command lives, or null when it is not installed.
 */
export function locateCarveCli() {
    try {
        const require = createRequire(import.meta.url);
        const manifest = require.resolve('@markup-carve/carve/package.json');
        const { bin } = JSON.parse(readFileSync(manifest, 'utf8'));
        const entry = typeof bin === 'string' ? bin : Object.values(bin || {})[0];

        if (!entry) {
            return null;
        }

        const file = join(dirname(manifest), entry);

        return existsSync(file) ? file : null;
    } catch {
        return null;
    }
}

// A path that is not a URL is made absolute, for pages written somewhere else.
export function absoluteAsset(path) {
    return /^(https?:)?\/\/|^data:/.test(path) ? path : resolve(path);
}

export function usage() {
    console.log(`reveal-carve - Carve sources to reveal.js decks

  reveal-carve init    <dir>                    write a starter deck
  reveal-carve [build] <source> <target.html>   render a deck
  reveal-carve watch   <source> <target.html>   rebuild on save, reload the browser
  reveal-carve lint    <source...>              check deck sources
  reveal-carve handout <source> <target.md>     export slides plus speaker notes
  reveal-carve pdf     <deck.html> <out.pdf>    print the deck with headless Chrome
  reveal-carve agenda  <source>                 list the slides and their planned minutes
  reveal-carve vendor  <dir>                    copy reveal, Carve and the renderers next to a deck
  reveal-carve check   <source...>              carve lint, carve fmt and the deck rules in one go
  reveal-carve import  <deck.md> <target.crv>   convert a reveal.js Markdown deck to Carve
  reveal-carve upgrade <source...> [--write]    rewrite Carve 0.1 decks and their includes as 0.2

A source is a .crv file or a directory holding one file per chapter.

Options: --preset training --with mermaid,katex --no-renderers
         --title --theme --lang --reveal-base --css --js --port
         --dark-theme NAME --dark-css FILE --dark
         --extension NAME[:VALUE|:JSON] --no-extension NAME --core-only
         --smart-quotes LOCALE
         --element CLASS=ELEMENT
         --footer "<html>" --footer-file FILE --version MARKER
         --split-at-heading N --animate-lists --slides-only --strict --static
         --no-includes --include-root DIR --no-notes --no-reveal-spoilers
         --rules JSON (check: Carve lint rules on or off, as carve lint --rules)
         --legacy-dash-separator (read 0.1 --- slide boundaries)
Upgrade: --write (without it, only report what would change)
Import:  --separator RE --vertical-separator RE --no-vertical-separator
         --notes-separator RE`);
}
