/**
 * Footnotes of a whole handout. Each part of a slide is converted on its own, so
 * the engine's trees supply what a part cannot know: which references have a
 * definition elsewhere in the deck, and which numbers are taken.
 */

const HAS_NOTES = /\[\^|\^\[/;

/**
 * @param {Array<{ text: string, visible: boolean }>} parts Carve source in deck order; a part that is not visible
 *     only contributes the definitions that visible text uses
 * @param {{ parse: (text: string) => object, write: (document: object) => string }} engine
 * @returns {string[]} the Markdown of each part
 */
export function convertParts(parts, { parse, write }) {
    const noted = new Map();
    const definitions = new Map();

    parts.forEach(({ text, visible }, index) => {
        if (HAS_NOTES.test(text)) {
            noted.set(index, inspect(parse(text), visible, definitions));
        }
    });

    keepDefinitions([...noted.values()], definitions);
    numberInlineNotes([...noted.values()]);

    return parts.map(({ text, visible }, index) => {
        if (noted.has(index)) {
            return writePart(noted.get(index), definitions, write).trim();
        }

        return visible && text ? write(parse(text)).trim() : '';
    });
}

/**
 * The top-level blocks of a part, each with the names it refers to, its links and its inline footnotes. The first
 * definition of a name in the deck goes into `definitions` (C2-B-085).
 */
function inspect(document, visible, definitions) {
    const blocks = document.children.map((node) => {
        const block = { node, definition: node.type === 'footnote', references: [], links: [], inline: [] };

        // The writer prints neither a snippet's definition nor its text where it is used.
        if (node.type === 'snippet_definition') {
            return block;
        }

        eachNode(node, (inner) => {
            if (inner.type === 'footnote_ref') {
                block.references.push(inner.key);
            } else if (inner.type === 'inline_footnote') {
                block.inline.push(inner);
            } else if (inner.namespace === 'link') {
                block.links.push(inner.key);
            }
        });

        if (block.definition && !definitions.has(node.key)) {
            definitions.set(node.key, block);
        }

        return block;
    });

    return { document, visible, blocks };
}

/** The names in `keys` and those that their definitions refer to, as far as `follow` accepts them. */
function withNested(keys, definitions, follow = () => true) {
    const names = new Set(keys);

    // A set also visits what is added while it is walked.
    for (const key of names) {
        definitions.get(key)?.references.filter(follow).forEach((nested) => names.add(nested));
    }

    return names;
}

/**
 * Drop the definitions that do not count: a repeated name, and those that only the parts left out use or hold. A
 * definition that nothing uses is printed where it stands, with the ones it refers to unless they are left out.
 */
function keepDefinitions(parts, definitions) {
    const keysOf = (blocks) => blocks.filter((block) => block.definition && definitions.get(block.node.key) === block)
        .map(({ node }) => node.key);
    const usedBy = (blocks) => blocks.flatMap(({ definition, references }) => (definition ? [] : references));
    const shown = parts.filter(({ visible }) => visible).flatMap(({ blocks }) => blocks);
    const omitted = parts.filter(({ visible }) => !visible).flatMap(({ blocks }) => blocks);
    const held = new Set(keysOf(omitted));
    const used = withNested(usedBy(shown), definitions);
    const dropped = withNested([...held, ...usedBy(omitted)], definitions);
    const unused = keysOf(shown).filter((key) => !used.has(key) && !dropped.has(key));
    const kept = withNested(unused, definitions, (key) => !held.has(key));
    dropped.forEach((key) => used.has(key) || kept.has(key) || definitions.delete(key));

    for (const part of parts) {
        const kept = part.blocks.filter((block) => (block.definition
            ? definitions.get(block.node.key) === block
            : part.visible));

        if (!part.visible) {
            // The writer prints nothing for a link definition in use.
            const links = new Set(kept.flatMap((block) => block.links));
            kept.push(...part.blocks.filter(({ node }) => node.type === 'link_reference_definition' && links.has(node.key)));
        }

        part.blocks = kept;
    }
}

/** Turn inline footnotes into numbered ones, counting through the deck the way the writer counts through a part. */
function numberInlineNotes(parts) {
    const taken = new Set(parts.flatMap(({ blocks }) => blocks.flatMap(({ node, definition, references }) => (
        definition ? [node.key, ...references] : references))));
    let next = 1;

    for (const part of parts) {
        const text = part.blocks.filter((block) => !block.definition);
        const authored = part.blocks.filter((block) => block.definition);

        for (const block of [...text, ...authored]) {
            block.notes = block.inline.map((node) => {
                while (taken.has(String(next))) {
                    next += 1;
                }

                const note = footnote(String(next), node.children);
                next += 1;
                Object.assign(node, { type: 'footnote_ref', key: note.key, namespace: 'footnote' });
                delete node.children;

                return note;
            });
        }

        part.document.children = part.blocks.flatMap(({ node, notes }) => [node, ...notes]);
    }
}

/**
 * The writer escapes a reference without a definition in the same document, and it lists the definitions last. So a
 * definition from another part takes part as an empty one at the end, where its line is cut off again.
 */
function writePart({ document, blocks }, definitions, write) {
    const own = new Set(blocks.filter(({ definition }) => definition).map(({ node }) => node.key));
    const missing = new Set(blocks.flatMap(({ references }) => references)
        .filter((key) => definitions.has(key) && !own.has(key)));

    if (!missing.size) {
        return write(document);
    }

    missing.forEach((key) => document.children.push({ type: 'footnote', key, namespace: 'footnote', children: [] }));

    return write(document).trimEnd().split('\n').slice(0, -missing.size).join('\n');
}

function footnote(key, children) {
    return { type: 'footnote', key, namespace: 'footnote', children: [{ type: 'paragraph', children }] };
}

/** Call `visit` for `node` and every node below it, a title before the children. */
function eachNode(node, visit) {
    visit(node);

    // Most nodes are text.
    if (node.type === 'text') {
        return;
    }

    if (node.title && typeof node.title === 'object') {
        eachNode(node.title, visit);
    }

    for (const name in node) {
        if (typeof node[name] === 'object' && node[name] && name !== 'pos' && name !== 'attrs' && name !== 'title') {
            eachNode(node[name], visit);
        }
    }
}
