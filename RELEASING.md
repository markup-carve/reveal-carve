# Releasing

Release from the current `main` commit after the release PR has merged. Prepare the version and lockfile, dated CHANGELOG section, published dependency pins, and draft GitHub release before starting the workflow. The draft's `tag_name` must be the package version and its target must be `main`.

## Verify before the release

1. Run `npm ci`, `npm run lint`, `npm run build`, `npm test`, and `npm run lint:demos`.
2. Run `npm run docs` and `node scripts/build-site.mjs site`.
3. Run `node scripts/check-decks.mjs site` and `node scripts/check-pdf.mjs site` with their required browser tooling.
4. Check `npm pack --dry-run`. Install the tarball in an empty directory with the published Carve engine and use `reveal-carve` to build a deck.
5. Check that the release draft has plain-language notes, Breaking first, and the full changelog comparison last.

## Start the release

Dispatch `.github/workflows/release.yml` on `main` with the version number, without a leading `v`. The workflow checks the npm credential, version, changelog, draft, source commit, lint, build, and tests before its `release` environment approval. After approval, it checks that `main` and the draft still target the verified commit, creates the tag, publishes to npm, and publishes the release notes.

An existing tag can be rerun by dispatching the workflow at that tag with no version input. Do not create the tag or publish the package by hand. Watch the workflow to completion and verify that the package tarball installs from npm.

The repository needs an `NPM_TOKEN` secret with package write access and a `release` environment with a required reviewer.
