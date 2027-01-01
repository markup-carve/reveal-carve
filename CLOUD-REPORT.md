# Report: reveal-carve, three tickets

Base: `origin/main` (83542a6). Branch: `cloud/b15-reveal`. Node 22.24, Carve engine 0.2.5.
All three cases still existed on the base. None was fixed already.

## What changed

1. **Handout prints unused definitions (115)**, `src/include.js`, `src/build.js`.
   The engine lists every other definition of the file behind a selection (C2-N-020, C2-N-031), and all of them were
   spliced into the deck. Only those that the selection uses stay now, directly, through another definition or from
   a file included in the selection. This covers footnotes, link definitions and abbreviations, for sections, `@lines`
   and `@region`. Whole-file includes are unchanged.
2. **Static panels close with the wrong tag (116)**, `src/slice-html.js`.
   `unwrapSections` took the first `</section>` after a panel. It pairs the tags now, at every level.
3. **Code groups in aria mode (117)**, `src/theme.css`.
   The buttons have no browser border or font, the selected one is marked, and the focus ring is the one of tabs.
   `theme-dark.css` imports this file, so both themes have it.

One commit per cause, each with tests that fail without the fix.

## Changelog lines

- A handout no longer prints footnotes, links and abbreviations that an included section, region or line range does not use.
- Static decks close every tab and code group panel with its own tag, so nested groups no longer pull the next slide into theirs.
- Code groups in `aria` mode mark the selected button and have the same look and focus ring as tabs.

## Repro

115, `reveal-carve handout deck.crv deck.md` with the files of the ticket:

```
before                      after
# Deck                      # Deck

# A                         # A

Has a note[^a].             Has a note[^a].

[^a]: Note A.               [^a]: Note A.
[^b]: Note B.
```

116, `reveal-carve build deck.crv deck.html --static`, the deck of the ticket with a `***` line before `= Two`, read
from the page in Chromium:

```
before: 1 top-level slide,  Reveal.getTotalSlides() 1, panels: aside in .tabs, div in .present
after:  2 top-level slides, Reveal.getTotalSlides() 2, panels: aside in .tabs, div in .tabs, div in .tabs
```

117, computed style of the selected button of a code group in aria mode, in Chromium:

```
light before: border 2px outset, color rgb(107, 114, 128), weight 400, Arial, focus outline auto 1px
light after:  border 0px none,   color rgb(211, 60, 67),   weight 700, Source Sans Pro, focus outline solid 2px
dark before:  border 2px outset, color rgb(154, 163, 175), weight 400, Arial, focus outline auto 1px
dark after:   border 0px none,   color rgb(255, 107, 115), weight 700, Source Sans Pro, focus outline solid 2px
```

Screenshots are in `cloud-shots/`: `aria-code-group-{light,dark}-{before,after}.png` and
`static-nested-tabs-{before,after}.png`. The first button has the keyboard focus in the code group pictures.

## Tests

| Command | Result |
| --- | --- |
| `npm test` | 430 tests, 429 pass, 0 fail, 1 skipped (base: 420) |
| the skipped one, `REVEAL_CARVE_PACKED=1 node --test test/packed-entries.test.js` | 1 pass |
| `npm run lint` | clean |
| `npm run build` (with the `tsc` types) | passes |
| `npm run lint:demos` | clean |
| `npm run check:contrast` | passes |
| `node scripts/check-pdf.mjs site` | passes |
| `node scripts/check-decks.mjs site` | fails here on the base and on the branch with the same findings, see below |

`check-decks` only finds diagrams and formulas that were not drawn: the decks load mermaid and KaTeX from
`cdn.jsdelivr.net`, which the network here blocks. The branch run was cut off after 250 s, before the last variant of
the last deck, so that deck was checked in a run of its own. CI has to confirm this check.

The three browser checks ran with `CHROME_NO_SANDBOX=1`, the switch the repository has for containers.
10 tests are new: 6 in `test/include.test.js`, 2 in `test/features.test.js`, 2 in `test/slide-html.test.js`.
No existing test, fixture or golden file changed.

## Spec repository, before and after

All 1322 `.crv` and `.md` files: expanded source, slides in css, aria and static mode (with and without heading
sections), handout and lint findings. No difference in any file.

Also, for up to 12 top-level headings per file, a deck that includes only that section (2298 includes). The slides are
the same in all of them. 42 handouts differ, in 4 files, and only by definitions that the section does not use:

| File | Handouts | Reason |
| --- | --- | --- |
| `CHANGELOG.md` | 11 | 7 unused definition lines left out of each |
| `tests/fixtures/playground-upgrade/demo-0.1.crv` | 11 | 2 or 3 left out of each |
| `CHANGELOG-0.1.md` | 12 | 1 or 2 left out of each |
| `docs/.vitepress/examples/demo.crv` | 8 | 1 or 2 left out of each |

## Time, 128 KB input, median

| Function | Before | After |
| --- | --- | --- |
| `unwrapSections`, ordinary document | 0.31 ms | 0.15 ms |
| `unwrapSections`, nested tabs repeated | 1.33 ms | 1.08 ms |
| `renderDeck` static, nested tabs repeated | 848 ms | 839 ms |
| `expandIncludes`, ordinary document | 16.3 ms | 15.8 ms |
| `expandIncludes`, `x.crv` repeated, one small section | 32.9 ms | 27.2 ms |
| `expandIncludes`, `x.crv` repeated, everything used | 55.1 ms | 66.6 ms |
| include and handout, ordinary document | 17.1 ms | 17.9 ms |
| include and handout, `x.crv` repeated, one small section | 73.1 ms | 30.9 ms |
| include and handout, `x.crv` repeated, everything used | 170 ms | 185 ms |

The theme change has no run time.

## What did not match the task

- **116, slide count.** The deck of the ticket has no slide separator, so `build` prints "1 slides" for it, before and
  after, also without the role and the inner tabs. A heading alone starts no slide. With `***` or `--split-at-heading 1`
  it prints "2 slides" before and after, and the merge happens in the browser. That is fixed.
- **116, role.** The role is not needed: nested static tabs without one also lost the inner panel.
- **117** asks for both themes in the pull request. They are in `cloud-shots/`, since no pull request was to be opened.

## Decisions to check

- A snippet definition always stays, also an unused one: snippet names count in the whole deck (C2-N-090). The handout
  does not print it. What an unused snippet refers to is left out. In a deck made of a directory it stays, because
  another chapter may use the snippet.
- Text of the deck itself that used a footnote, link or abbreviation defined only in the included file worked by
  accident. With a section include it no longer does unless the section uses it too. C2-N-054 and C2-N-055 say that a
  definition never reaches inward.
- An unused definition that stands between the blocks of the section itself stays, as written there. So do the
  definitions of a selection that holds nothing else.

## Still open, not part of the tickets

- The handout prints a used abbreviation twice: as `<abbr title>` and as a `*[HTML]: ...` line. C2-T-084 says the
  Markdown export writes no such line. The writer of the engine does this.
- `check-decks` with the CDN reachable.
- Skipped as told: codex review, CI result, pull request.

DONE
