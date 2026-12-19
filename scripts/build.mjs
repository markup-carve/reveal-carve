#!/usr/bin/env node
// Two artifacts from one source, the way reveal.js ships its own plugins:
// an ESM module with a default-exported factory, and a UMD file that assigns the
// same factory to window.RevealCarve.

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { build } from 'esbuild';

const shared = {
    entryPoints: ['src/plugin.js'],
    bundle: true,
    target: ['es2020'],
    // The Carve engine is a peer dependency: a page should load one engine, no
    // matter how many plugins use it.
    external: ['@markup-carve/carve'],
    banner: { js: '/*! @markup-carve/reveal-carve - MIT */' },
    // Bundled ESM code (the carve-grammars highlight.js files) carries a UMD
    // tail that assigns the host's module.exports. In the CJS artifact that
    // free `module` is the package's own, so the grammars replaced the plugin
    // exports. Real CommonJS dependencies keep their wrapper bindings.
    define: { module: 'undefined', exports: 'undefined' },
};

await build({
    ...shared,
    format: 'esm',
    outfile: 'dist/reveal-carve.mjs',
});

await build({
    ...shared,
    format: 'cjs',
    outfile: 'dist/reveal-carve.cjs',
});

// The browser file is loaded by a <script> tag rather than by a bundler, so it
// is the one that gets minified here; a map keeps it debuggable. The ESM and CJS
// builds stay readable - whoever bundles them minifies them their own way.
await build({
    ...shared,
    format: 'iife',
    globalName: 'RevealCarve',
    minify: true,
    sourcemap: true,
    footer: {
        js: 'if (typeof RevealCarve !== "undefined" && RevealCarve.default) { RevealCarve = RevealCarve.default; }',
    },
    outfile: 'dist/reveal-carve.js',
});

// Git installs of the engine carry its public ESM entry but not the browser
// bundle made for npm publishing. Bundle that entry for offline decks, with the
// standard extensions of Carve 0.2 (code groups, diagrams, math), which live in
// an entry of their own.
await build({
    stdin: {
        contents: "export * from '@markup-carve/carve'; export * from '@markup-carve/carve/extensions';",
        resolveDir: process.cwd(),
        sourcefile: 'carve-browser.js',
    },
    bundle: true,
    format: 'iife',
    globalName: 'carve',
    minify: true,
    keepNames: true,
    target: ['es2020'],
    outfile: 'dist/carve.iife.min.js',
});

mkdirSync('dist', { recursive: true });
copyFileSync('src/theme.css', 'dist/reveal-carve.css');
// The dark theme imports the light one, and the file is renamed on the way
// into dist - without rewriting the import the dark deck loads twelve rules
// and none of the layout.
writeFileSync(
    'dist/reveal-carve-dark.css',
    readFileSync('src/theme-dark.css', 'utf8').replace('@import "./theme.css";', '@import "./reveal-carve.css";'),
    'utf8',
);

console.log('dist/: reveal-carve.mjs, .cjs, .js and both themes written');
