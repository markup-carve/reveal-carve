#!/usr/bin/env node
/**
 * Open every built deck in a browser and check what a reader would see.
 *
 * This exists because eyeballing one deck and assuming the rest match is how a
 * broken agenda reached the published site: the deck that was checked had no
 * numbered headings, the one that was not did, and a heading like "1. Code"
 * turned into an empty bullet with a nested list beside it.
 *
 *   node scripts/check-decks.mjs [siteDir]
 *
 * Exits 1 on any finding, so CI can run it.
 */

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createReadStream, readdirSync } from 'node:fs';
import { extname } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { findChrome, sandboxFlags } from '../src/chrome.js';

const site = resolve(process.argv[2] || 'site');
const port = 9500 + Math.floor(Math.random() * 400);

// What a slide must never show. Each entry is checked against the rendered DOM.
// The same rules run three times per deck: on screen, in print layout, and in
// the dark theme. Two of the three only exist because bugs lived there - an
// empty flowchart and a blank trailing page both printed fine on screen.
const CHECKS = (mode) => `
(() => {
    const mode = ${JSON.stringify(mode)};
    const findings = [];
    const slides = [...document.querySelectorAll('.slides section')]
        .filter((slide) => !slide.querySelector('section'));

    const title = (slide) => (slide.querySelector('h1, h2, h3') || {}).textContent || '(untitled)';

    slides.forEach((slide, index) => {
        const report = (issue, detail) => findings.push({ index, title: title(slide), issue, detail });

        // Carve syntax that reached the screen as text. Code and the notes
        // under a slide quote that syntax on purpose, so they are skipped:
        // without this the check flags every slide that documents a directive.
        const prose = [...slide.querySelectorAll('p, li, td, th, h1, h2, h3')]
            .filter((node) => !node.closest('code, pre, .note'))
            .map((node) => {
                const clone = node.cloneNode(true);
                clone.querySelectorAll('code, pre').forEach((code) => code.remove());

                return clone.textContent;
            })
            .join('\\n');

        const raw = prose.match(/\\{\\.[a-z-]+\\}|^:::|^%% [a-z]+|:color\\[|:spoiler\\[/m);
        if (raw) {
            report('unrendered markup', raw[0]);
        }

        // A list item whose entire content is another list: the text that
        // should have been the entry was parsed away as a marker. This is what
        // "1. Code" did to an agenda bullet.
        slide.querySelectorAll('li').forEach((item) => {
            const nested = item.firstElementChild;
            const isList = nested && /^(UL|OL)$/.test(nested.tagName);
            const ownText = item.textContent.replace(nested ? nested.textContent : '', '').trim();

            if (isList && item.children.length === 1 && !ownText) {
                report('list item holds only a nested list', nested.textContent.trim().slice(0, 40));
            }
        });

        // A diagram or chart whose renderer never ran.
        slide.querySelectorAll('.mermaid, .chart, .math').forEach((holder) => {
            const drawn = holder.querySelector('svg, canvas, .katex');

            if (!drawn) {
                report('renderer did not draw', holder.className);
            }
        });

        slide.querySelectorAll('[data-carve-error]').forEach(() => report('error slide', ''));

        // On screen a slide has one screen. In print layout reveal gives an
        // overlong slide several pages, so the page it sits in is the limit.
        const page = slide.closest('.pdf-page');
        const room = page ? page.offsetHeight : 800;

        if (slide.scrollHeight > room + 2) {
            report('slide overflows', slide.scrollHeight + 'px in ' + room + 'px');
        }

        // A diagram that came out as an empty box. Mermaid lays a flowchart out
        // in the slide it lives in, so a hidden slide measures its labels as
        // zero and the SVG is a few pixels wide with nothing in it. Only a
        // visible slide can be measured: a slide reveal keeps hidden reports
        // zero for everything in it.
        (slide.offsetHeight ? slide.querySelectorAll('.mermaid svg, .chart canvas') : []).forEach((drawn) => {
            const box = drawn.getBoundingClientRect();

            if (box.width < 40 || box.height < 40) {
                report('diagram drawn empty', Math.round(box.width) + 'x' + Math.round(box.height));
            }
        });

        if (slide.textContent.includes('Syntax error in text')) {
            report('a renderer printed its own error', '');
        }

        if (mode === 'dark') {
            const luminance = (color) => {
                const parts = (color.match(/[\\d.]+/g) || []).map(Number);

                return (0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]) / 255;
            };
            const backgroundOf = (node) => {
                for (let el = node; el; el = el.parentElement) {
                    const color = getComputedStyle(el).backgroundColor;
                    const parts = (color.match(/[\\d.]+/g) || []).map(Number);

                    if (parts.length === 3 || (parts[3] || 0) > 0.6) {
                        return color;
                    }
                }

                return getComputedStyle(document.body).backgroundColor;
            };

            slide.querySelectorAll('p, li, td, th, h1, h2, h3, h4, dt, dd, figcaption, .tag').forEach((node) => {
                if (!node.textContent.trim() || node.closest('pre')) {
                    return;
                }

                const style = getComputedStyle(node);

                if (style.visibility === 'hidden' || style.opacity === '0') {
                    return;
                }

                const contrast = Math.abs(luminance(style.color) - luminance(backgroundOf(node)));

                if (contrast < 0.12) {
                    report('too little contrast in the dark theme', node.textContent.trim().slice(0, 40));
                }
            });
        }
    });

    if (mode === 'print') {
        // Anything below the last page becomes a blank page in the PDF. A six
        // pixel tooltip host left on the body was enough.
        // The pages are not all one page tall: a slide that needs more room gets
        // a taller one, so the heights are added up rather than counted.
        const pages = [...document.querySelectorAll('.pdf-page')];
        const used = pages.reduce((sum, page) => sum + page.offsetHeight, 0);
        const past = pages.length ? document.body.scrollHeight - used : 0;

        if (past > 2) {
            findings.push({
                index: pages.length - 1,
                title: '(document)',
                issue: 'content sits past the last page, so the PDF gains a blank one',
                detail: past + 'px',
            });
        }
    }

    return { slides: slides.length, findings };
})()
`;

class Devtools {
    constructor(socket) {
        this.socket = socket;
        this.id = 0;
        this.pending = new Map();
        socket.addEventListener('message', (event) => {
            const message = JSON.parse(event.data);
            const waiting = this.pending.get(message.id);

            if (!waiting) {
                return;
            }

            this.pending.delete(message.id);
            message.error ? waiting.fail(new Error(message.error.message)) : waiting.done(message.result);
        });
    }

    send(method, params = {}) {
        this.id += 1;
        const id = this.id;

        return new Promise((done, fail) => {
            this.pending.set(id, { done, fail });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }

    async evaluate(expression) {
        const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });

        return result.result?.value;
    }
}

// Mermaid, KaTeX and Chart.js come from a CDN, so how long a deck takes to draw
// is up to the network. A renderer that never draws runs into the deadline and
// is reported by the check.
const RENDERED = `(async () => {
    const holders = [...document.querySelectorAll('.slides :is(.mermaid, .chart, .math)')];
    const ready = document.readyState === 'complete' && window.Reveal?.isReady?.()
        && (!location.search.includes('print-pdf') || document.querySelector('.pdf-page'))
        && holders.every((holder) => holder.querySelector('svg, canvas, .katex'));

    return Boolean(ready && await document.fonts.ready);
})()`;

async function rendered(devtools) {
    const deadline = Date.now() + 20_000;

    while (Date.now() < deadline && !(await devtools.evaluate(RENDERED))) {
        await new Promise((done) => setTimeout(done, 100));
    }

    // Layout settles after the last renderer has drawn.
    await new Promise((done) => setTimeout(done, 500));
}

async function endpoint(debugPort, detail = () => '') {
    for (let attempt = 0; attempt < 60; attempt += 1) {
        try {
            const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
            const page = targets.find((target) => target.type === 'page');

            if (page) {
                return page.webSocketDebuggerUrl;
            }
        } catch {
            // still starting
        }

        await new Promise((done) => setTimeout(done, 150));
    }

    throw new Error(`check-decks: the browser never opened a debugging port.${detail()}`);
}

const decks = readdirSync(site).filter((name) => name.endsWith('.html') && name !== 'index.html');

if (!decks.length) {
    console.error(`check-decks: no decks in ${site}. Run the site build first.`);
    process.exit(1);
}

// The runtime deck fetches its source, and file:// refuses that, so the check
// serves the directory the way the published site does.
const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.crv': 'text/plain; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
};

const httpPort = port + 1;
const server = createServer((request, response) => {
    const path = join(site, decodeURIComponent(request.url.split('?')[0]));
    const stream = createReadStream(path);

    stream.on('error', () => response.writeHead(404).end());
    stream.on('open', () => {
        response.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream' });
        stream.pipe(response);
    });
});

await new Promise((done) => server.listen(httpPort, done));

const profile = await mkdtemp(join(tmpdir(), 'reveal-carve-check-'));
const chrome = spawn(await findChrome(), [
    '--headless=new',
    ...sandboxFlags(),
    '--disable-gpu',
    '--no-first-run',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

// A browser that refuses to start used to surface as a bare timeout, which says
// nothing about why. Its own stderr says it in one line.
let chromeSaid = '';
for (const stream of [chrome.stdout, chrome.stderr]) {
    stream?.on('data', (chunk) => {
        chromeSaid += chunk;
    });
}
chrome.on('error', (error) => {
    chromeSaid += `${error.message}\n`;
});

const whyNoBrowser = () => (chromeSaid.trim() ? `\n${chromeSaid.trim()}` : ' It printed nothing.');

let failed = false;

try {
    const socket = new WebSocket(await endpoint(port, whyNoBrowser));
    await new Promise((done) => socket.addEventListener('open', done, { once: true }));

    const devtools = new Devtools(socket);
    await devtools.send('Page.enable');
    await devtools.send('Runtime.enable');

    const PASSES = [
        { mode: 'screen', query: '', label: '' },
        { mode: 'print', query: '?print-pdf', label: ' [print]' },
        { mode: 'dark', query: '', label: ' [dark]', theme: 'dark' },
    ];

    for (const deck of decks) {
        for (const pass of PASSES) {
            const url = `http://127.0.0.1:${httpPort}/${deck}${pass.query}`;

            await devtools.send('Page.navigate', { url });
            await new Promise((done) => setTimeout(done, 400));
            // The theme is a stored choice, so it is set on the deck's own
            // origin and the page is loaded again with it in place.
            await devtools.evaluate(
                `localStorage.setItem('reveal-carve-theme', ${JSON.stringify(pass.theme || 'light')})`,
            );
            await devtools.send('Page.navigate', { url: `${url}${pass.query ? '&' : '?'}pass=${pass.mode}` });
            await rendered(devtools);

            const result = await devtools.evaluate(CHECKS(pass.mode));
            const findings = result?.findings || [];

            if (!findings.length) {
                console.log(`${deck}${pass.label}: ${result?.slides ?? 0} slides, clean`);
                continue;
            }

            failed = true;
            console.log(`${deck}${pass.label}: ${findings.length} finding(s)`);

            for (const finding of findings) {
                console.log(`  slide ${finding.index + 1} "${finding.title}": ${finding.issue} ${finding.detail}`);
            }
        }
    }

    socket.close();
} finally {
    // SIGKILL rather than SIGTERM: a browser asked politely writes its
    // profile out on the way down, and those files outlive the delete below.
    chrome.kill('SIGKILL');
    server.close();

    // Chrome writes to its profile while it shuts down, so the directory goes
    // after the process does. Otherwise every run leaves one in /tmp, and CI and
    // a laptop both keep what is left there.
    await new Promise((done) => {
        const timer = setTimeout(done, 1000);

        chrome.once('exit', () => {
            clearTimeout(timer);
            done();
        });
    });
    await rm(profile, { recursive: true, force: true }).catch(() => {});
}

process.exit(failed ? 1 : 0);
