/**
 * Include resolution for deck sources.
 *
 * `{{ path }}` is Carve syntax, and the engine resolves it only when the parse
 * is given an include resolver, because reading files a document names is a
 * trust boundary. Decks are sliced into slides before they are rendered, so the
 * expansion is a separate pass over the source text.
 *
 * This module drives that pass with the engine's own filesystem resolver, which
 * brings root containment, a byte budget, a depth limit and a dependency list.
 * A build knows from `dependencies` exactly which files a deck was made of,
 * which is what watch mode needs.
 */

const DIRECTIVE = /^[ \t]*\{\{\s*[^}\n]+?\s*\}\}[ \t]*$/m;

const DEFINITIONS = new Set([
    'footnote', 'link_reference_definition', 'abbreviation_def', 'snippet_definition', 'citation_definition',
]);

export class IncludeError extends Error {}

export function hasIncludes(source) {
    return DIRECTIVE.test(source);
}

/**
 * @param {string} source Carve source text
 * @param {object} options
 * @param {string} options.from Path of the file the source came from
 * @param {string} [options.root] Directory includes may not escape, defaults to `from`'s directory
 * @param {object} options.engine The Carve 0.2 module (`parseWithDiagnostics`, `write`, `stringOffsetOfByte`)
 * @param {Function} options.resolver `fileSystemResolver` from `@markup-carve/carve/node`
 * @param {boolean} [options.chapter] The source is a part of a deck, so another part may use its snippets
 * @returns {{ source: string, dependencies: Array<object>, warnings: Array<object> }}
 */
export function expandIncludes(source, { from, root, engine, resolver, maxDepth, chapter } = {}) {
    if (!engine?.parseWithDiagnostics || !engine?.write || !engine?.stringOffsetOfByte) {
        throw new IncludeError(
            'reveal-carve: this Carve engine cannot expand includes. Pass --no-includes, '
            + 'or use the Carve 0.2 engine.',
        );
    }

    const base = root || dirnameOf(from);
    const answered = new Map();
    const inner = resolver(base);
    // The text each include answered, so a whole-file include is spliced in as written:
    // the deck's `---` slide separators are text in Carve 0.2 and must reach the slicer as they are.
    const recording = (request) => {
        const answer = inner(request);

        if (answer && answer.text !== undefined) {
            answered.set(answer.id, typeof answer.text === 'string' ? answer.text : new TextDecoder().decode(answer.text));
        }

        return answer;
    };
    const dependencies = [];
    const warnings = [];
    const limit = maxDepth || 16;
    let snippets = null;

    /** What a section include selected, as its file spells it, with the definitions it takes from elsewhere in it. */
    const sectionText = (text, children) => {
        const bytes = new TextEncoder().encode(text);
        const slice = (first, last) => new TextDecoder('utf-8', { ignoreBOM: true })
            .decode(bytes.subarray(first.pos.startOffset, last.pos.endOffset));
        const blocks = children.filter((node) => !isDefinition(node));
        const from = blocks[0]?.pos.startOffset;
        const to = blocks.at(-1)?.pos.endOffset;

        // Behind a quote or list marker the lines carry the container, so the writer has to spell them.
        if (!blocks.length || (from > 0 && bytes[from - 1] !== 10)) {
            return null;
        }

        const outside = children.filter(isDefinition).filter(({ pos: { startOffset: at } }) => at < from || at >= to);

        return [slice(blocks[0], blocks.at(-1)), ...outside.map((node) => slice(node, node))].join('\n\n');
    };

    const expand = (text, file, depth) => {
        const parsed = engine.parseWithDiagnostics(text, {
            includes: { resolver: recording, ...(file ? { file } : {}), ...(maxDepth ? { depth: maxDepth } : {}) },
            positions: true,
        });
        const document = parsed.tree ?? parsed.document;
        snippets ??= snippetNames(document, chapter);
        const failed = parsed.diagnostics.filter((d) => /^include-/.test(d.code) && d.severity === 'error');
        const missing = parsed.diagnostics.filter((d) => /^include-(not-found|outside-root|unreadable|non-text)$/.test(d.code));

        if (missing.length || failed.length) {
            const nameOf = (d) => nodeAt(document, d.path)?.path ?? d.message;
            const names = [...new Set([...missing, ...failed].map(nameOf))];

            throw new IncludeError(`include could not be resolved: ${names.join(', ')}`);
        }

        warnings.push(...parsed.diagnostics.filter((d) => /^include-/.test(d.code)));
        const top = document.children.filter((node) => node.type === 'include' && node.children && node.pos);
        let out = '';
        let at = 0;

        for (const node of top) {
            const start = engine.stringOffsetOfByte(text, node.pos.startOffset);
            const end = engine.stringOffsetOfByte(text, node.pos.endOffset);
            const file = answered.get(node.file);
            const children = selectedChildren(node, snippets);
            let written = Object.keys(node.options ?? {}).length || depth >= limit ? null : file;

            if (written && node.section) {
                written = sectionText(file, children);
            }

            dependencies.push({ id: resolvePath(base, node.file), path: node.path, resolved: true });

            const replacement = (typeof written === 'string'
                ? expand(written, node.file, depth + 1)
                : engine.write({ ...document, children })).replace(/\n+$/, '');

            out += text.slice(at, start) + replacement;
            at = end;
        }

        out += text.slice(at);

        // An included file's own frontmatter configures nothing: only the entry source owns deck settings.
        const head = document.children[0];

        if (depth > 0 && head?.type === 'frontmatter' && head.pos) {
            const cut = engine.stringOffsetOfByte(text, head.pos.endOffset);

            return out.slice(cut).replace(/^\r?\n/, '');
        }

        return out;
    };

    return { source: expand(source, relativeTo(base, from), 0), dependencies, warnings };
}

const isDefinition = ({ type }) => DEFINITIONS.has(type);

/** Call `visit` for every node at or below `value`; `childrenOf` gives the children of an expanded include. */
function eachNode(value, visit, childrenOf = ({ children }) => children) {
    if (value.type) {
        visit(value);
    }

    const inside = value.type === 'include' && value.children ? childrenOf(value) : value;

    for (const name in inside) {
        if (typeof inside[name] === 'object' && inside[name] && name !== 'pos' && name !== 'attrs') {
            eachNode(inside[name], visit, childrenOf);
        }
    }
}

/** The names of the snippets that the deck uses. In a chapter every snippet counts as used. */
function snippetNames(document, chapter) {
    const names = new Set();

    eachNode(document, (node) => {
        if (node.type === 'snippet_use' || (chapter && node.type === 'snippet_definition')) {
            names.add(nameOf(node));
        }
    });

    return names;
}

/** What ties a definition to its uses. */
const nameOf = ({ type, name, namespace, key }) => (type.startsWith('snippet_') ? `snippet:${name}` : `${namespace}:${key}`);

/**
 * The children of an expanded include. Behind a selection the engine lists every other definition of the file
 * (C2-N-020, C2-N-031). Those that nothing in the selection uses are left out, except snippets: their names count in
 * the whole deck (C2-N-090).
 */
function selectedChildren({ section, options, children }, snippets) {
    const last = children.findLastIndex((node) => !isDefinition(node));

    if (last === -1 || !(section || options?.lines || options?.region)) {
        return children;
    }

    const others = new Map();
    const used = new Set(snippets);
    const addUses = (value) => eachNode(
        value,
        (node) => isDefinition(node) || used.add(nameOf(node)),
        (include) => selectedChildren(include, snippets),
    );

    for (const node of children.slice(last + 1)) {
        others.set(nameOf(node), [...(others.get(nameOf(node)) ?? []), node]);
    }

    addUses(children.slice(0, last + 1));

    // A set also visits what is added while it is walked.
    for (const name of used) {
        addUses(others.get(name) ?? []);
    }

    return children.filter((node, index) => index <= last || node.type === 'snippet_definition' || used.has(nameOf(node)));
}

/** The includes at or below a node whose file was read, in document order, also those that selected nothing. */
export function includesOf(node) {
    const nested = (node.children ?? []).flatMap(includesOf);

    return node.type === 'include' && node.file ? [node, ...nested] : nested;
}

/** The node an RFC 6901 pointer names. */
function nodeAt(document, pointer) {
    let node = document;

    for (const step of String(pointer || '').split('/').slice(1)) {
        node = node?.[step.replaceAll('~1', '/').replaceAll('~0', '~')];
    }

    return node;
}

function resolvePath(base, file) {
    if (!file) {
        return file;
    }

    return file.startsWith('/') ? file : `${base.replace(/\/+$/, '')}/${file}`;
}

function relativeTo(base, file) {
    const prefix = `${String(base).replace(/\/+$/, '')}/`;

    return String(file).startsWith(prefix) ? String(file).slice(prefix.length) : undefined;
}

function dirnameOf(path) {
    const cut = String(path).lastIndexOf('/');

    return cut === -1 ? '.' : path.slice(0, cut);
}
