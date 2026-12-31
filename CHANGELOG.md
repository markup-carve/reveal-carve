# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.2.4] - 2026-12-31

This patch fixes handouts, footnotes, includes and tabs in decks, and needs Node.js 20.19.

### Breaking

- The package requires Node.js 20.19 or later, as Carve 0.2.4 does. Update Node.js before you update the package; with `engine-strict`, installing on Node.js 20.0 to 20.18 fails (#110).

### Fixes

- A separator, directive, heading or footnote definition inside a code fence or a `%%%` comment is content and no longer starts a slide or changes one (#102).
- Footnotes keep their continuation lines and reach slides with speaker notes and vertical slides. The first definition of a name counts (#102).
- A handout resolves footnotes across all slides and numbers inline footnotes through the deck. With `--no-notes` it leaves out definitions that only the notes use, and it lists vertical slides one by one (#102, #104, #108).
- With a notes directive of your own, a footnote directly above that line no longer moves the speaker notes onto the slide (#104).
- The agenda lists vertical slides with their minutes, and stands on the slide instead of in its speaker notes (#102, #108).
- Splitting at headings keeps an attribute line with its heading (#102).
- Ids of footnotes, tab groups (also in `aria` mode) and repeated spoiler slides are unique on the page, also next to a heading or an id of yours that reads like one. From the second slide on, generated ids can have a prefix such as `s2-fn1`; ids you write stay (#103, #108, #111).
- Stepping through nested tabs shows every panel instead of an empty slide. A panel opens its own details and spoilers before the next panel shows (#110).
- Tab groups show the right panel for up to 20 tabs, also with a class on the group or an id, class or language on a tab (#103, #110).
- In `aria` mode, the theme styles the tab buttons and marks the selected one (#113).
- Tabs in `aria` mode switch when a tab or its group carries a role you wrote, such as `{role=region}` (#114).
- A tab group whose tabs carry `{role=tabpanel}` shows only the selected panel, and so does a code group in `aria` mode (#112).
- A wide block in a tab or code group panel, such as folded details, a table, a quote or nested tabs, is no longer cut off at the right edge (#111).
- List steps leave the data of charts and other scripts alone (#103).
- A section include (`{{ file.crv #Section }}`) brings in only that section, with the definitions it uses (#100).
- `reveal-carve upgrade` leaves files that a deck includes as code, and the content of tilde fences, alone (#100, #102).
- `reveal-carve import` keeps a fenced code block that contains `---` or `--` in one piece (#100).
- `agenda --budget 0` is enforced, and a budget that is not a number is an error (#100).
- The browser plugin honors `carve: { engine }` and `carve: { footnotes: false }`, and reads frontmatter with Windows line ends, comments and inline `reveal` settings (#101, #108).
- Callout badges return to the end of their line after highlighting, also in blocks with line steps (#101).
- The speaker timer counts vertical slides, shows on the current slide of the speaker view, runs once per deck and stops with it (#101, #108).
- Static decks and PDFs draw block math with KaTeX instead of printing its source (#101).
- `reveal-carve vendor` copies the engine bundle with the standard extensions (#101).

### Improvements

- `carve` code blocks color attribute blocks, extensions, description markers and table markers, also in decks without the theme. A highlight theme that styles these scopes still wins (#109).
- `reveal-carve watch` says that a server is running at the address it prints (#108).
- The docs write line steps as `"1|2-3"`, explain headings in speaker notes and name the 20-tab limit of the theme (#108, #110).

**Full Changelog**: https://github.com/markup-carve/reveal-carve/compare/0.2.3...0.2.4

## [0.2.3] - 2026-12-19

This patch moves decks to Carve 0.2.3 and lets `check` turn Carve lint rules on or off.

### Fixes

- `require('@markup-carve/reveal-carve')` returns the plugin. The bundled grammar code had replaced the CommonJS exports, so only `csv` and `tsv` came back (#98).

### Improvements

- The bundled highlight.js grammar is carve-grammars 0.2.9: fence and div attribute blocks are colored as attributes, and `<!--` and `>--<` color correctly (#96).
- `reveal-carve check --rules JSON` hands the rule settings to `carve lint --rules`. Carve 0.2.3 turns eight style rules off by default, such as `heading-marker-mixed`; `--rules '{"heading-marker-mixed":"on"}'` brings one back (#94).
- The offline browser bundle is built on Carve 0.2.3, and `check` runs its lint and formatter. With the style rules off by default, `check` reports fewer style findings (#93).

**Full Changelog**: https://github.com/markup-carve/reveal-carve/compare/0.2.2...0.2.3

## [0.2.2] - 2026-12-15

This patch updates the engine and syntax highlighting used in reveal-carve decks.

### Improvements

- The offline browser bundle is built on Carve 0.2.2, and code highlighting uses carve-grammars 0.2.5 (#92).
- Security reports now follow the organization’s shared policy (#91).

**Full Changelog**: https://github.com/markup-carve/reveal-carve/compare/0.2.1...0.2.2

## [0.2.1] - 2026-12-12

This patch keeps decks working with the published Carve 0.2.1 engine and fixes slide and theme behavior.

### Fixes

- Includes and the training scaffold work with the Carve 0.2.1 parser result, while remaining compatible with Carve 0.2.0 (#89).
- Slide boundaries follow Carve 0.2 syntax and backtick fences, including typed metadata closers (#81).
- `--static` keeps Mermaid and the other diagram renderers drawing on the page. Carve 0.2 writes a diagram as a plain code block in static mode unless the host gives it a build function, so reveal-carve now gives one that writes the source for the page script. Naming a renderer with both `--with` and `--extension` no longer fails every slide with a duplicate-name error (#84).
- Task lists in the theme: a plain item in a list with tasks keeps its bullet or number, task items in an ordered list keep their number, the box is drawn at the text size instead of the browser's control size, a loose item's text sits beside its box, and nested lists no longer squeeze into one row (#86).
- Two lists in a row on one slide stack instead of sitting side by side. reveal.js themes make lists inline-block so a short list centers; a list that follows another is now block-level, centered on a default slide and at the list margin on a left-aligned theme slide (#87).
- Mermaid diagrams sit on a white ground in the theme, so their dark ink stays readable on a dark slide; the managed renderer already did this inline.

**Full Changelog**: https://github.com/markup-carve/reveal-carve/compare/0.2.0...0.2.1

## [0.2.0] - 2026-12-04

Decks are written in Carve 0.2, and `reveal-carve upgrade` rewrites Carve 0.1 decks.

### Breaking

- Requires the Carve 0.2 engine (`@markup-carve/carve` 0.2): rendering goes through `render()`, includes through the 0.2 include resolver, and the browser bundle carries the standard extensions of `@markup-carve/carve/extensions` (#50, #51).
- A tab is written `::: tab "Label"`. The tabs render as 0.2 radio groups, not the 0.1 `aria` mode (#50).
- The 0.1 `headingLevelShift()` extension is gone; set the render option `headingShift` instead (#67).
- `import` writes canonical 0.2 Carve (`=` headings, `carve fmt` spacing), so `check` passes on its output; HTML comments still become Carve comments (#50).

### Fixes

- `check` passes the deck's include root to `carve lint` and filters separator hints in included files against their own separators (#50).
- Speaker notes are found when `carve fmt` indents `%% notes` under a list, as 0.2 does, and agendas and heading splits read `=` headings (#50).
- A slide separator inside a code fence no longer splits the slide, and an imported thematic rule under `***` separators stays a rule (#52).
- `tableOfContents`, `headingPermalinks`, `headingNumbers` and `externalLinks` take effect when asked for (#55).
- The closing `---` of a typed metadata block no longer splits the slide (#73).

### Improvements

- `reveal-carve upgrade` rewrites Carve 0.1 decks and their included files as 0.2, slide by slide; it only reports unless `--write`, and writes all files or none (#66).
- `imgFence` renders `img` and `image` fences with sanitized SVG content (#53).
- Code blocks map Carve line options to reveal.js line numbers and highlights; an explicit `data-line-numbers` keeps priority (#72).
- Pages render the late Carve 0.2 syntax: leaf extension lines (`::youtube[ID]`), glued div names (`:::note`) and snippets (#73).

**Full Changelog**: https://github.com/markup-carve/reveal-carve/compare/0.1.6...0.2.0


## [0.1.6] - 2026-11-12

A fresh `reveal-carve init` deck passes `reveal-carve check`.

### Fixes

- The `init` starter deck writes Carve italic (`/emphasis/`) instead of `_emphasis_`, which rendered as underline and failed `check` (#47).

**Full Changelog**: https://github.com/markup-carve/reveal-carve/compare/0.1.5...0.1.6

## [0.1.5] - 2026-11-12

Decks follow the Carve 0.1.16 engine: imported Markdown becomes current canonical Carve, and braced table alignment renders and highlights.

### Breaking

- Requires `@markup-carve/carve` 0.1.16 (peer `>=0.1.16 <0.2.0`) (#40).
- Lint rule `a11y/heading-jump` is no longer an alias; use `heading-level-skip`. `check` reports the old `|=>` cell alignment as `deprecated-cell-alignment` (write `|={>}`).

### Fixes

- A `{.diff}` fence with a caption gets its added and removed lines colored; the class sits on the `<figure>` then, not the `<pre>` (#36).
- `check` stays clean on decks that use the `---` slide separator (#37).
- A `::: note` admonition keeps the deck's text color instead of the muted `{.note}` style (#38).

### Improvements

- `import` turns GitHub alerts into admonitions, HTML comments into Carve comments, and writes braced table alignment (`|={<}`) (#40).
- Braced cell alignment renders in decks and gets the `table-alignment` highlight scope (#40).
- The `@markup-carve/carve-grammars` runtime dependency installs from npm (`^0.1.23`) instead of a git commit (#45).
- The offline engine bundle `dist/carve.iife.min.js` is carve-js 0.1.17, which parses and renders faster (#46).

**Full Changelog**: https://github.com/markup-carve/reveal-carve/compare/0.1.4...0.1.5

## [0.1.4] - 2026-10-26

Decks render the spec 0.1.13 task states and highlight Carve blocks with current grammar scopes.

### Fixes

- Progress `[/]`, blocked `[!]`, and open alias `[_]` task items render in decks built with the scaffolded engine floor (#30).

### Improvements

- Carve code blocks distinguish table marker roles and the new task states (#32).

**Full Changelog**: https://github.com/markup-carve/reveal-carve/compare/0.1.3...0.1.4

## [0.1.3] - 2026-10-24

Reveal decks highlight CSV and TSV blocks with separate field and separator colors.

### Improvements

- CSV and TSV blocks use their registered grammars in rendered decks (#21).
- Deck parsing and syntax highlighting follow Carve 0.1.14 and carve-grammars 0.1.20 (#27).

**Full Changelog**: https://github.com/markup-carve/reveal-carve/compare/0.1.2...0.1.3

## [0.1.2] - 2026-10-23

### Added

- `reveal-carve import <deck.md> <target.crv>` converts a reveal.js Markdown
  deck slide by slide, keeping the slide separators. Speaker notes, slide
  attribute comments and fence line steps are carried over; `.element`
  comments are reported for a manual move (#17).
- An include can take one named region of a partial or of a source file; a
  missing region is reported when the deck is built (#17).

### Fixed

- Include warnings (a missing region, a renamed id) were dropped. The build
  prints them now, or passes them to an `onWarning` option (#17).
- `init --preset training` wrote `@markup-carve/carve ^0.1.7` into the new
  deck, below the range this package needs. It now writes the package's own
  engine range (#18).

### Changed

- Requires `@markup-carve/carve` 0.1.13 or later. Task lists render with the
  engine's `task-list` class and `data-task-state` attributes (#17).

## [0.1.1] - 2026-10-08

### Fixed

- `{data-line-numbers="1\|2-3\|4"}` is the spelling the demo decks and docs
  carry now. An unquoted `|` in an attribute value stopped attaching the whole
  attribute block somewhere between engine 0.1.7 and 0.1.10: the line renders as
  visible text on the slide and the fence loses its attributes, with no lint
  finding either way. The golden deck caught it, and quoting plus the escape
  `carve fmt` writes restores the output the golden already recorded.
- `npm run lint:demos` works. It had never succeeded: the demo decks share a
  partial through `{{ ../partials/house-rules.crv }}` and the script passed no
  `--include-root`, so every run died on the include. No CI job ran it, so
  nothing noticed. It runs the `check` verb now, which adds `carve lint` and
  `carve fmt --check` to the deck rules, and CI runs it.
- A mistyped directive with a colon, such as `%% notez: ...`, is an error rather
  than a warning. `lint` and `check` exit non-zero on errors only, so the one
  finding this linter exists for printed and left the gate green. An unknown
  bare word stays a warning, because `%%` is also the comment syntax and
  `%% note to self` is not a directive attempt.
- `.reveal mark` sets its own ink instead of inheriting the browser's highlight
  color, in the light and dark themes (#7).
- The deck and PDF checks no longer depend on a browser starting sandboxed. The
  runner image carries Chrome but it refuses a sandboxed launch, so the
  debugging port never opened (#10).

### Changed

- The engine peer range is `>=0.1.7 <0.2.0`. It was open-ended, and on 0.x the
  minor is the breaking axis here, so it accepted a release that could break a
  deck.
- Tested against `@markup-carve/carve` 0.1.10. The peer range already allowed
  it, but the committed lockfile held 0.1.7, so CI had never run the engine a
  consumer installs.


## [0.1.0] - 2026-09-30

### Changed

- Tabs, code groups, folded details and spoilers answer to the keyboard, the
  spoiler as a real control: reachable by tab, operated by Enter and Space, and
  announced with its state rather than as an unlabelled button.
- An unknown flag is an error. `--tilte x` used to become a file name and fail
  somewhere else, or quietly build the wrong thing.
- Type declarations ship with the package, generated from the JSDoc, so every
  entry point has types.

- The browser bundle no longer carries a YAML parser. Frontmatter is parsed by
  the build step; the runtime reads the one setting a built page can still act
  on - the renderer list - with a few lines of string work. The bundle went from
  254 KB to 23 KB, and is minified now, with a source map beside it.


- The markup-only extensions are on by default: `tabs`, `codeGroup`, `details`,
  `spoiler`, `listTable`, `colorSwatch`, `semanticSpan` and `codeCallouts`. They
  need nothing from the page, and with them off a tab group rendered as stacked
  paragraphs with no error to read. Anything needing its own script stays off,
  as do `smartQuotes` (it needs a locale) and `imgFence`. Turn one off with
  `--no-extension NAME`, all of them with `--core-only`, or at runtime with
  `carve: { extensions: false }`.

### Added

- Entry-file frontmatter for title, language, theme names and managed renderers,
  with CLI overrides and fresh settings on watch rebuilds. Metadata no longer
  becomes an extra slide. The training starter keeps these settings in `deck.crv`.

- Training starter with chapter files, an exercise and solution, light and dark
  layouts, and npm commands for preview, HTML, PDF and Markdown handouts.
- `--with mermaid,katex` copies local renderer assets and initializes them before
  reveal.js measures the deck. Missing packages report an install command.

- Runtime reveal.js plugin: a `<section data-carve="file.crv">` or an inline
  `data-template` is replaced by the slides the Carve source describes.
- Build step and `reveal-carve` CLI with `build`, `watch`, `lint` and `handout`.
- Chapter directories as a deck source, ordered by file name.
- Include resolution for `{{ path }}`, bounded to a root directory and refusing
  cycles.
- Slide directives `%% class:`, `%% attr:`, `%% notes` and `%% fragments`, all
  ordinary Carve comments.
- `{.fragments}` on a list reveals it item by item; `{.fragment}` keeps reveal's
  own meaning of one step for the whole element.
- Fence attributes move from `<pre>` to `<code>` so reveal's stepwise line
  highlighting works on Carve code blocks.
- A slide that fails to render becomes a visible error slide; `--strict` fails
  the build instead.
- `--split-at-heading N` for prose-shaped sources.
- Handout export through Carve's Markdown writer, with speaker notes as quotes.
- Deck linting for mistyped directives, headless slides, text budget and code
  lines too wide for a slide.
- Theme helpers in `dist/reveal-carve.css`.
- Ships as ESM, CJS and a UMD bundle exposing the `RevealCarve` global.
- Optional deck footer, configured in the build step (`--footer`, `--footer-file`)
  or at runtime (`carve: { footer }`). No default content.
- Built pages now start from the same reveal defaults a hand-written page has
  (`hash`, `slideNumber`), overridable through `config`.
- Carve extensions by name (`--extension`, `carve: { extensions }`), including
  locale-aware quotation marks through `--smart-quotes`.
- `%% animate`, `%% minutes:` and `%% toc` directives; `reveal-carve agenda`
  reports the planned time and fails over `--budget`.
- `reveal-carve pdf` prints a built deck with headless Chrome.
- Container classes can render as other elements (`--element card=figure`,
  `carve: { elements }`), so a slide gets real semantics without raw HTML.
- Footnote definitions follow the slide that references them, instead of ending
  up on the last slide where canonical formatting puts them.
- Includes are expanded by the Carve engine itself (`expandIncludes` with the
  filesystem resolver from `@markup-carve/carve/node`), which brings root
  containment, a byte budget and the list of files a deck was built from.
- Theme styling for task lists, admonitions, definition lists, footnotes, tabs,
  folded details, spoilers, swatches, keyboard keys and block quotes.
- `reveal-carve pdf` builds a print copy in Carve's static mode when given a
  source, so tabs and code groups appear in full rather than one panel deep.
- PDF export drives Chrome over the DevTools protocol and waits for reveal's
  print layout, instead of trusting `--print-to-pdf` and a timer.
- `%% toc: chapters` lists chapter files with their summed minutes.
- Speaker timer from `%% minutes:`, shown in the speaker view.
- `reveal-carve vendor` copies reveal, Carve and the diagram renderers next to a
  deck; `reveal-carve check` runs carve lint, carve fmt and the deck rules.
- Dark theme, `{.diff}` line colouring, and `{data-line-numbers}` documented.
- Callout badges and diff markers survive reveal's highlighter.
- Code groups and css-mode tabs show exactly one panel again.
- `reveal-carve init <dir>` writes a starter deck: chapters, a shared partial and
  the commands to run it.
- A light/dark switch in the deck: `--dark-theme`, `--dark-css` and `--dark`
  ship both themes in one page, following the reader's system setting on the
  first visit and remembering the choice after that.
- Task list checkboxes are drawn by the theme - green when done, red while open -
  and keep their colour in print.
- `@markup-carve/reveal-carve/pdf` and `/init` are exported for use from Node.
- `reveal-carve vendor` copies the plugin's own bundle and both stylesheets too,
  so a vendored deck needs nothing from `node_modules`.
- A page that loads the plugin bundle through `--js` gets `RevealCarve()` in its
  plugin list without being told twice.
- Size classes `small`, `smaller` and `tiny`, on a block or a whole slide.
- Code inside a `two-col` column is set smaller and wrapped, instead of running
  under a horizontal scrollbar nobody can reach from the third row.
- Tabs, code groups, folded details and spoilers all step with up and down, on
  the current slide, without anything being focused first. Left and right stay
  with the deck, and nothing wraps: once the slide has no step left, the key
  moves the deck on. A spoiler still answers to a click, from the plugin now
  rather than from a snippet each page had to carry.
- Panels, folded details and the blocks inside them are set at a size that fits
  a box on a slide, aligned left, with list, table, quote and code spacing to
  match.
- The deck check runs three passes per deck - on screen, in print layout and in
  the dark theme - and fails on an empty diagram, a blank trailing page or text
  without contrast.
- Documentation: a getting-started walkthrough and a reference page under
  `docs/`.

### Fixed

- A deck that opens with `---` builds again. The block is only read as
  frontmatter when it looks like one - a mapping, or a block tagged `--- yaml` -
  so a leading separator followed by a heading is slide content, as it was
  before frontmatter existed.
- `reveal-carve pdf` removes the Chrome profile and the print copy it creates,
  and picks a debug port away from Chrome's own default, so it cannot attach to
  a browser someone opened for their own debugging.

- Tab panels in aria mode rendered empty: the rule that hides every panel for
  css mode had nothing to switch them back on, so the group was a strip of
  labels over nothing.
- A quote inside a panel had the opening mark printed on top of its first word.

- Mermaid diagrams came out empty, or as a syntax error in a printed deck: a
  flowchart laid out inside a hidden slide measures its labels as zero. Each
  block is rendered on its own now, and the demo pages show how.
- The published dark stylesheet imported a file name that does not exist in
  `dist`, so a dark deck loaded the colours and none of the layout.
- A printed deck gained a blank last page from the tooltip host Mermaid leaves
  on the body.
- A long agenda put a single entry on its continuation slide; the entries are
  spread evenly over as many slides as they need.
- `%% chapter:`, which the build step writes itself, no longer trips the linter.
- The development server stops watching when it is closed, so a process that
  served a deck can exit.
- `reveal-carve pdf` resolves `--css` and `--js` paths against the working
  directory rather than the temp directory it builds the print copy in.

[Unreleased]: https://github.com/markup-carve/reveal-carve/compare/0.1.0...HEAD
[0.1.0]: https://github.com/markup-carve/reveal-carve/releases/tag/0.1.0
