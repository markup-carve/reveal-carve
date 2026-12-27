/**
 * Finding a frontmatter block, without parsing it.
 *
 * The parser lives in `frontmatter.js` and pulls in a YAML library, which has no
 * business in a browser bundle: the page already has its title and theme. The
 * runtime still reads renderer names and the legacy slide boundary switch.
 * This module holds the string work both paths share.
 */

/** A line that opens a mapping: `key:` or `key: value`. */
const MAPPING_LINE = /^[A-Za-z_][\w-]*[ \t]*:(?:[ \t]|$)/;

/**
 * Whether a block reads as metadata rather than as the first slide.
 *
 * A leading `---` can still be literal source, and old decks used it as a
 * separator. Such a
 * block is handed back as content: YAML would read `# Title` as a comment and
 * fail the build over a heading.
 */
function looksLikeMetadata(text, format, tagged) {
    if (tagged) {
        return true;
    }

    if (format === 'json') {
        return text.trim().startsWith('{');
    }

    return text
        .split('\n')
        .some((line) => !line.trim().startsWith('#') && MAPPING_LINE.test(line.trim()));
}

/**
 * Split a source into its frontmatter block and the deck below it.
 *
 * @param {string} source
 * @returns {{block: string|null, format: string, source: string}} `block` is
 *   null when the source carries no frontmatter, and `source` is then unchanged.
 */
export function splitFrontmatter(source) {
    const opening = /^(?:\uFEFF)?---(?: ?([a-zA-Z0-9]+))?[ \t]*\r?\n/.exec(source);

    if (!opening) {
        return { block: null, format: 'yaml', source };
    }

    const rest = source.slice(opening[0].length);
    const closing = /^---[ \t]*(?:\r?\n|$)/m.exec(rest);

    // An unmatched leading separator is a slide boundary, not metadata.
    if (!closing) {
        return { block: null, format: 'yaml', source };
    }

    const format = opening[1] || 'yaml';
    const text = rest.slice(0, closing.index);

    if (!looksLikeMetadata(text, format, Boolean(opening[1]))) {
        return { block: null, format, source };
    }

    return {
        block: text,
        format,
        source: rest.slice(closing.index + closing[0].length),
    };
}

/**
 * The renderer list, read without a YAML parser.
 *
 * A page already has its title, language and theme. Anything malformed is
 * ignored here and reported by the build
 * step, which does parse the block properly.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function readRenderers(source) {
    const { block, format } = splitFrontmatter(source);

    if (!block) {
        return [];
    }

    if (format === 'json') {
        try {
            const data = JSON.parse(block);

            return [...new Set(data?.reveal?.renderers || [])];
        } catch {
            return [];
        }
    }

    const settings = revealBlock(block);
    const inline = /^\s*renderers[ \t]*:[ \t]*\[([^\]]*)\]/m.exec(settings);

    if (inline) {
        return [...new Set(inline[1].split(',').map((name) => name.trim().replace(/['"]/g, '')).filter(Boolean))];
    }

    const list = /^(\s*)renderers[ \t]*:[ \t]*$/m.exec(settings);

    if (!list) {
        return [];
    }

    const after = settings.slice(list.index + list[0].length).split('\n');
    const names = [];

    for (const line of after) {
        const item = /^\s*-[ \t]*(.+?)[ \t]*$/.exec(line);

        if (!item) {
            if (line.trim()) {
                break;
            }

            continue;
        }

        names.push(item[1].replace(/['"]/g, ''));
    }

    return [...new Set(names)];
}

/** Read the one frontmatter boundary setting used by the browser plugin. */
export function readLegacyDashSeparator(source) {
    const { block, format } = splitFrontmatter(source);
    if (!block) {
        return false;
    }
    if (format === 'json') {
        try {
            return JSON.parse(block)?.reveal?.legacyDashSeparator === true;
        } catch {
            return false;
        }
    }
    if (format !== 'yaml') {
        return false;
    }

    return /^\s+legacyDashSeparator[ \t]*:[ \t]*true[ \t]*$/m.test(revealBlock(block));
}

/** The settings under `reveal:` as indented lines, without YAML comments and carriage returns. */
function revealBlock(block) {
    const lines = block.split(/\r?\n/).map((line) => line.replace(/(?:^|[ \t])#.*$/, ''));
    const flow = /^reveal[ \t]*:\s*\{([^{}]*)\}[ \t]*$/m.exec(lines.join('\n'));

    if (flow) {
        return (flow[1].match(/(?:\[[^\]]*\]|[^,[])+/g) ?? [])
            .map((setting) => `  ${setting.trim().replace(/^(["'])(\w+)\1[ \t]*:[ \t]*/, '$2: ')}`)
            .join('\n');
    }

    const start = lines.findIndex((line) => /^reveal[ \t]*:[ \t]*$/.test(line)) + 1;
    const end = lines.findIndex((line, index) => index >= start && /^\S/.test(line));

    return start ? lines.slice(start, end === -1 ? undefined : end).join('\n') : '';
}
