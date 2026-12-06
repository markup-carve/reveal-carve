# reveal-carve

[![CI](https://img.shields.io/github/actions/workflow/status/markup-carve/reveal-carve/ci.yml?branch=main&label=CI)](https://github.com/markup-carve/reveal-carve/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@markup-carve/reveal-carve)](https://www.npmjs.com/package/@markup-carve/reveal-carve)
[![License](https://img.shields.io/github/license/markup-carve/reveal-carve)](LICENSE)

reveal-carve lets presenters write reveal.js slide decks in Carve. It provides a browser plugin and a Node build command; see the [reveal-carve site](https://markup-carve.github.io/reveal-carve/).

## Install

```sh
npm install @markup-carve/reveal-carve@^0.2 @markup-carve/carve@^0.2 reveal.js
```

Requires Node.js 20 or newer, `@markup-carve/carve` 0.2, and reveal.js 4 or newer. PDF export requires Node.js 22 or newer and Chrome or Chromium.

## Usage

Create a starter deck. Separate slides with `***`, the Carve 0.2 thematic break.
For a 0.1 deck with `---` boundaries, run `carve upgrade` or enable
`--legacy-dash-separator` while migrating.


```sh
npx reveal-carve init talk
```

## Documentation

- [reveal-carve site](https://markup-carve.github.io/reveal-carve/)
- [Carve documentation](https://markup-carve.github.io/carve/)
- [Setup and full guide](docs/guide.md)
- [Documentation index](docs/README.md)
