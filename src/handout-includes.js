/**
 * Which definitions a handout leaves out: an include of a section, a region or lines also brings the other
 * definitions of its file, and the handout would print the unused ones. In doubt a definition is printed.
 */

const nameOf = ({ namespace, key, name }) => `${namespace}:${key ?? name}`;

/**
 * @param {(options: object) => string} read Reads the deck with these options added to those of `readSource`
 * @param {(source: string) => string} build Makes a handout of the source
 * @returns {string} the handout without the appended definitions that nothing uses
 */
export function handoutOfUsed(read, build) {
    const authored = [];
    let count = 0;
    const keepAll = (selected, appended) => {
        count += appended.length;

        return appended;
    };
    const full = build(read({ authored, keepAppended: keepAll }));

    if (!count) {
        return full;
    }

    const text = authored.join('\n');
    let short;

    try {
        short = build(read({
            keepAppended: (selected, appended) => usedOf(selected, appended, text),
            onWarning: () => {},
        }));
    } catch {
        // Something needs a definition after all.
        return full;
    }

    // Without the definitions a list may go on with other numbers, and so may the inline notes.
    return onlyLosesLines(full, short) ? short : full;
}

/** Those of the `appended` definitions that the `selected` blocks reach, or that `text` may refer to. */
function usedOf(selected, appended, text) {
    const first = new Map();
    appended.forEach((node) => first.has(nameOf(node)) || first.set(nameOf(node), node));
    // A definition in the selection wins, and its content is read with the selection.
    selected.forEach((node) => first.delete(nameOf(node)));

    const used = new Set(appended.filter((node) => mayUse(text, node)).map(nameOf));
    const read = (node) => eachNode(node, (inner) => used.add(nameOf(inner)));
    selected.forEach(read);

    // A set also visits what is added while it is walked.
    for (const name of used) {
        read(first.get(name) ?? {});
    }

    return appended.filter((node) => used.has(nameOf(node)));
}

function mayUse(text, { type, key, name }) {
    const reference = { footnote: `[^${key}]`, link_reference_definition: `[${key}]`, snippet_definition: `$${name}` };

    return text.includes(reference[type] ?? key);
}

/** Whether `short` is `full` without some lines, and no two blocks of `full` became one. */
function onlyLosesLines(full, short) {
    const expected = linesOf(short);
    let at = 0;
    let parted = false;

    for (const line of linesOf(full)) {
        parted ||= line.parted;

        if (line.text === expected[at]?.text) {
            if (at && parted && !expected[at].parted) {
                return false;
            }

            at += 1;
            parted = false;
        }
    }

    return at === expected.length;
}

/** The lines with text, and whether a blank line stands before each. */
function linesOf(markdown) {
    let parted = false;

    return markdown.split('\n').flatMap((text) => {
        const line = { text, parted };
        parted = !text;

        return text ? [line] : [];
    });
}

function eachNode(value, visit) {
    if (value.type) {
        visit(value);
    }

    for (const name in value) {
        if (typeof value[name] === 'object' && value[name] && name !== 'pos' && name !== 'attrs') {
            eachNode(value[name], visit);
        }
    }
}
