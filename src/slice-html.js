/** HTML adjustments applied to a rendered Carve slide. */

/**
 * Carve wraps every heading in `<section id="...">`. reveal.js reads a nested
 * `<section>` as a slide, so those wrappers have to go before the rendered HTML
 * is placed inside one. (The engine can leave them off with `sections: false`;
 * this stays for renderers that ignore the option.)
 *
 * A `<section role="doc-endnotes">` needs different treatment again. Keeping it
 * as a section put the footnotes on top of the rest of the slide, because
 * reveal positions every section in the deck absolutely. Dropping it lost the
 * role and the styling hook. So it becomes an `<aside>` carrying the same
 * attributes: same semantics, and reveal has no opinion about it.
 */
export function unwrapSections(html) {
    // Three kinds of section come out of Carve, and reveal positions all of them
    // absolutely, which drops them on top of the slide's own content:
    //
    //   role      the endnotes; becomes an aside, semantics intact
    //   class     a static-mode tab or code-group panel; becomes a div
    //   id only   the wrapper around a heading; goes away entirely
    const levels = [{ body: '' }];
    let at = 0;

    for (const { 0: tag, 1: closing, 2: attrs, index } of html.matchAll(SECTION_TAG)) {
        if (attrs === undefined) {
            continue;
        }

        levels.at(-1).body += html.slice(at, index);
        at = index + tag.length;

        if (!closing) {
            levels.push({ element: /\brole=/.test(attrs) ? 'aside' : /\bclass=/.test(attrs) ? 'div' : '', attrs, body: '' });
        } else if (levels.length > 1) {
            const { element, attrs: own, body } = levels.pop();
            levels.at(-1).body += element ? `<${element}${own}>${body.trim()}</${element}>` : body;
        }
    }

    levels.at(-1).body += html.slice(at);

    return levels.map(({ body }) => body).join('').trim();
}

// Script elements and comments are matched whole, so that tags in their text are passed over.
const SECTION_TAG = /<script\b[\s\S]*?<\/script>|<!--[\s\S]*?-->|<(\/?)section(?=[\s>])((?:"[^"]*"|'[^']*'|[^'">])*)>/g;

/**
 * Attributes reveal.js expects on the `<code>` element of a highlighted block.
 * Carve puts a fence's attribute line onto the `<pre>`, so they have to move one
 * level down or the highlight plugin never sees them.
 */
export const CODE_ATTRIBUTES = [
    'data-line-numbers',
    'data-ln-start-from',
    'data-trim',
    'data-noescape',
    'data-id',
];

export function moveCodeAttributes(html, names = CODE_ATTRIBUTES) {
    return html.replace(/(<figure([^>]*)>\s*)?<pre([^>]*)>(\s*)<code([^>]*)>/g, (match, figure = '', figureAttrs = '', preAttrs, gap, codeAttrs) => {
        let remaining = preAttrs;
        let moved = '';
        const sourceAttrs = `${figureAttrs} ${preAttrs}`;

        const attribute = (raw, name) => raw.match(new RegExp(`\\s${name}="([^"]*)"`, 'i'))?.[1];
        const hasAttribute = (raw, name) => new RegExp(`\\s${name}(?:=|\\s|$)`, 'i').test(raw);
        const numbered = /(?:^|\s)line-numbers(?:\s|$)/.test(`${attribute(figureAttrs, 'class') ?? ''} ${attribute(preAttrs, 'class') ?? ''}`);
        const explicit = hasAttribute(sourceAttrs, 'data-line-numbers') || hasAttribute(codeAttrs, 'data-line-numbers');
        const highlight = attribute(preAttrs, 'data-highlight') ?? attribute(figureAttrs, 'data-highlight');
        const start = attribute(preAttrs, 'data-line-start') ?? attribute(figureAttrs, 'data-line-start');

        if (!explicit && highlight && /^(?:[1-9]\d*(?:-[1-9]\d*)?)(?:,(?:[1-9]\d*(?:-[1-9]\d*)?))*$/.test(highlight)) {
            moved += ` data-line-numbers="${highlight}"`;
        } else if (!explicit && numbered) {
            moved += ' data-line-numbers=""';
        }
        if (!hasAttribute(sourceAttrs, 'data-ln-start-from') && !hasAttribute(codeAttrs, 'data-ln-start-from') && start && /^[1-9]\d*$/.test(start)) {
            moved += ` data-ln-start-from="${start}"`;
        }
        for (const name of ['data-line-numbers', 'data-ln-start-from']) {
            if (hasAttribute(figureAttrs, name) && !hasAttribute(preAttrs, name) && !hasAttribute(codeAttrs, name)) {
                moved += figureAttrs.match(new RegExp(`\\s${name}(?:="[^"]*")?(?=\\s|$)`, 'i'))?.[0] ?? '';
            }
        }

        for (const name of names) {
            const pattern = new RegExp(`\\s${name}(="[^"]*")?(?=\\s|$)`, 'i');
            const found = remaining.match(pattern);

            if (found) {
                remaining = remaining.replace(pattern, '');
                moved += found[0];
            }
        }

        return moved ? `${figure}<pre${remaining}>${gap}<code${moved}${codeAttrs}>` : match;
    });
}

/**
 * Carve carries an attribute onto the list, not onto its items, so a bullet list
 * reveals in one go. This gives every item its own step instead.
 *
 * Two ways in, deliberately distinct:
 *
 * - `{.fragments}` (plural) on one list, handled here.
 * - `%% fragments` on a slide, or the `animateLists` option, which passes
 *   `{ all: true }` and animates every list on that slide.
 *
 * `{.fragment}` (singular) is left alone: in reveal that means "the whole list
 * is one step", and hijacking it would take away a control the author has.
 */
export function animateListItems(html, options = {}) {
    if (!options.all && !/\bfragments\b/.test(html)) {
        return html;
    }

    // The lists open at this point, each with whether its items get a step.
    const open = [];

    // A tag in the JSON of a chart is text, so script elements are passed over whole.
    return html.replace(/<script\b[\s\S]*?<\/script>|<(\/?)(ul|ol|li)\b([^>]*)>/g, (tag, closing, name, attrs) => {
        if (!name) {
            return tag;
        }

        if (name === 'li') {
            if (closing || !open.at(-1)) {
                return tag;
            }

            return /class="/.test(attrs)
                ? tag.replace(/class="([^"]*)"/, 'class="$1 fragment"')
                : `<li class="fragment"${attrs}>`;
        }

        if (closing) {
            open.pop();

            return tag;
        }

        const classes = /\sclass="([^"]*)"/.exec(attrs)?.[1].split(/\s+/) ?? [];
        const marked = classes.includes('fragments');

        // A list the author already marked as a single fragment keeps that meaning.
        open.push(marked || (!classes.includes('fragment') && (open.at(-1) ?? Boolean(options.all))));

        if (!marked) {
            return tag;
        }

        const rest = classes.filter((entry) => entry && entry !== 'fragments').join(' ');

        return `<${name}${attrs.replace(/\s*class="[^"]*"/, rest ? ` class="${rest}"` : '')}>`;
    });
}

/**
 * Render a container class as a different element.
 *
 * Carve gives you `<div class="card">` for `{.card}` plus `:::`. Sometimes the
 * slide wants a `<figure>`, an `<aside>` or a `<blockquote>` - semantics a
 * screen reader and a printed handout both care about.
 *
 * The alternative is raw HTML in the source, which only the HTML target
 * understands: plain text, ANSI and the Markdown handout all drop it. Mapping
 * the class instead keeps the source pure Carve, and any other Carve tool still
 * sees a sensible `div`.
 *
 * @param {string} html
 * @param {Record<string, string>} map e.g. { card: 'figure', sidebar: 'aside' }
 */
export function mapElements(html, map) {
    const names = Object.keys(map || {});

    if (!names.length) {
        return html;
    }

    let result = html;

    for (const name of names) {
        const element = map[name];
        const opening = new RegExp(`<div(?=\\s)([^>]*\\bclass="[^"]*\\b${name}\\b[^"]*"[^>]*)>`, 'g');
        // The theme counts the panels of a group by their tag.
        const panels = panelStarts(result);
        const positions = [];
        let match;

        while ((match = opening.exec(result)) !== null) {
            if (panels.has(match.index)) {
                continue;
            }

            positions.push({ start: match.index, length: match[0].length, attrs: match[1] });
        }

        // Walk backwards so earlier offsets stay valid while rewriting.
        for (const { start, length, attrs } of positions.reverse()) {
            const close = matchingCloseTag(result, start + length);

            if (close === -1) {
                continue;
            }

            result = result.slice(0, close)
                + `</${element}>`
                + result.slice(close + '</div>'.length);
            result = result.slice(0, start)
                + `<${element}${attrs}>`
                + result.slice(start + length);
        }
    }

    return result;
}

// The radio inputs with their labels, or the tab buttons, that the engine writes at the start of a group.
// `idPrefix` can stand in front of their ids.
const GROUP_CONTROLS = new RegExp('(?:<input type="radio"[^>]* name="[^"]*(?:tabs|codegroup)-\\d+"[^>]*><label\\b[^>]*>[\\s\\S]*?</label>)+'
    + '|(?:<button type="button" role="tab"[^>]* id="[^"]*(?:tabs|codegroup)-\\d+-[^>]*>[\\s\\S]*?</button>)+', 'g');
const PANEL = /<div\b[^>]*\sclass="(?:[^"]*\s)?(?:tab|code-group)-panel[\s"][^>]*>/y;

/** Where the panels of the tab and code groups start: the `<div>`s with their class that follow the controls. */
function panelStarts(html) {
    const starts = new Set();

    for (const { 0: controls, index } of html.matchAll(GROUP_CONTROLS)) {
        let at = index + controls.length;

        while ((PANEL.lastIndex = at, PANEL.test(html))) {
            starts.add(at);

            const close = matchingCloseTag(html, PANEL.lastIndex);

            if (close === -1) {
                break;
            }

            at = close + '</div>'.length;
        }
    }

    return starts;
}

/**
 * Index of the `</div>` that closes the `<div>` whose body starts at `from`.
 */
function matchingCloseTag(html, from) {
    // The data of a chart can hold tags as text.
    const tag = /<script(?=[\s>])[\s\S]*?<\/script>|<!--[\s\S]*?-->|<(\/?)div(?=[\s>])[^>]*>/g;
    tag.lastIndex = from;
    let depth = 0;
    let match;

    while ((match = tag.exec(html)) !== null) {
        if (match[1] === undefined) {
            continue;
        }

        if (match[1] === '/') {
            if (depth === 0) {
                return match.index;
            }

            depth -= 1;
        } else {
            depth += 1;
        }
    }

    return -1;
}

/**
 * Diagram fences that a renderer reads as text.
 *
 * In the engine's static mode a `mermaid` fence comes out as
 * `<pre class="mermaid"><code class="language-mermaid">`, with the arrows
 * escaped. Mermaid then reports a syntax error instead of drawing, which is how
 * a printed handout ends up with a picture of an error message. Unwrapping the
 * code element gives the renderer what it expects; the text stays escaped, so
 * a `<b>` in a label reaches the renderer as text and not as an element.
 */
export const DIAGRAM_CLASSES = [
    'mermaid',
    'graphviz',
    'd2',
    'plantuml',
    'wavedrom',
    'abc',
];

export function flattenDiagramFences(html, classes = DIAGRAM_CLASSES) {
    const pattern = new RegExp(
        `<pre([^>]*class="(?:${classes.join('|')})"[^>]*)>\\s*<code[^>]*>([\\s\\S]*?)<\\/code>\\s*<\\/pre>`,
        'g',
    );

    return html.replace(pattern, (match, attrs, body) => `<pre${attrs}>${body.trimEnd()}</pre>`);
}

/**
 * Data fences whose renderer reads JSON out of a script element.
 *
 * Static mode turns `<div class="chart"><script type="application/json">` into
 * `<pre class="chart"><code>`, so Chart.js and Vega find nothing and the slide
 * shows raw JSON. This puts the shape back.
 */
export const DATA_CLASSES = ['chart', 'vega-lite'];

/** JSON for a script element, which a `</` or `<!--` inside a string would end or reopen. */
export function scriptJson(json) {
    return json.replace(/<\//g, '<\\/').replace(/<!--/g, '<\\u0021--');
}

export function restoreDataFences(html, classes = DATA_CLASSES) {
    const pattern = new RegExp(
        `<pre[^>]*class="(${classes.join('|')})"[^>]*>\\s*<code[^>]*>([\\s\\S]*?)<\\/code>\\s*<\\/pre>`,
        'g',
    );

    return html.replace(pattern, (match, name, body) => {
        const json = body
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&amp;/g, '&')
            .trim();

        return `<div class="${name}" role="img" aria-label="${name}">`
            + `<script type="application/json">${scriptJson(json)}</script></div>`;
    });
}

/**
 * Mark the lines of a `{.diff}` block so a stylesheet can colour them.
 *
 * Carve passes the class through to the `<pre>`, but the added and removed
 * lines are only text, and CSS cannot select a line by what it starts with.
 */
export function markDiffLines(html) {
    return html.replace(
        /<pre([^>]*class="[^"]*\bdiff\b[^"]*"[^>]*)>\s*<code([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/g,
        (match, preAttrs, codeAttrs, body) => {
            // The marker is an inline-block spanning the full width, so the line
            // break stays where it was: a block element here would break twice.
            const lines = body.replace(/\n$/, '').split('\n').map((line) => {
                const kind = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : '';

                return kind
                    ? { html: `<span class="diff-${kind}">${line}</span>`, wrapped: true }
                    : { html: line, wrapped: false };
            });

            const body_ = lines.map((line) => line.html).join('\n');

            return `<pre${preAttrs}><code${codeAttrs}>${body_}</code></pre>`;
        },
    );
}

/**
 * reveal's highlight plugin escapes the content of a code block unless the
 * element says otherwise, which turns Carve's callout markers into visible
 * `<b class="callout">` text - measured on the built deck. A block that carries
 * markup from an extension therefore has to opt out of that escaping.
 */
export function keepInlineCodeMarkup(html) {
    return html.replace(/<code(?![^>]*data-noescape)([^>]*)>([\s\S]*?)<\/code>/g, (match, attrs, body) => {
        // Callout badges and diff line markers are both markup this package put
        // inside the code on purpose; everything else stays escaped.
        if (!/<b class="callout"|<span class="diff-(add|del)"/.test(body)) {
            return match;
        }

        return `<code data-noescape${attrs}>${body}</code>`;
    });
}

// The ids the engine numbers from one in every render: footnotes, tab groups and code groups.
const NUMBERED = '(?:fn|fnref)\\d+(?:-\\d+)?|tabs-\\d+(?:-\\d+(?:-panel)?)?|codegroup-\\d+(?:-(?:tab|panel)-\\d+)?';
// The elements that carry or point at one, and the attributes that do.
const NUMBERED_TAG = new RegExp(`<(a|li|input|label|button|div)\\b[^>]*?"#?(?:${NUMBERED})"[^>]*>`, 'g');
const HEADING_ID = new RegExp(`<h[1-6]\\b[^>]*\\sid="((?:s\\d+-)?(?:${NUMBERED}))"`, 'g');
const NUMBERED_USE = new RegExp(`(\\s(?:(?:id|name|for|aria-controls|aria-labelledby)="|href="#))(${NUMBERED})"`, 'g');
// The same ids and every prefixed one, as an author may write them: `{#fn1}` or `id="fn1"`.
const AUTHORED_ID = new RegExp(`(?:\\{[^{}\\n]*?#|\\bid=["']?)(s\\d+-[^\\s"'{}<>]+|(?:${NUMBERED})(?![\\w-]))`, 'g');

const HEADING_LINE = /^[ \t]*(?:(?:[-*+>.:]|\w{1,9}[.)]|\[.\])[ \t]+)*(?:={1,6}|#{1,6}) +(.+)$/gm;
// The letters and digits of a heading whose id may be numbered or prefixed.
const NUMBERED_HEADING = /(?:fn|fnref|codegroup|s)\d/;

/** Whether a heading of `source` may get an id like one of the engine or a prefixed one. */
export function hasNumberedHeading(source) {
    return Array.from(source.matchAll(HEADING_LINE))
        .some(([, text]) => NUMBERED_HEADING.test(text.replace(/[^\p{L}\p{N}]+/gu, '')));
}

/**
 * What `uniqueIds` shares between the fragments of a page: the `used` ids, and those its Carve `source` writes that a
 * generated one could repeat.
 */
export function pageIds(source, used = []) {
    return { used: new Set([...used, ...Array.from(source.matchAll(AUTHORED_ID), (match) => match[1])]), next: 2 };
}

/** The id the engine gives the panel of a tab button. */
const panelId = (id) => (id.startsWith('tabs-') ? `${id}-panel` : id.replace('-tab-', '-panel-'));

/** Take `own` ids on a page; returns the prefix that keeps them unique, empty if all of them are free. */
function reserveIds(own, ids) {
    let prefix = '';

    while ([...own].some((id) => ids.used.has(prefix + id))) {
        prefix = `s${ids.next}-`;
        ids.next += 1;
    }

    own.forEach((id) => ids.used.add(prefix + id));

    return prefix;
}

/**
 * Keep the engine's numbered ids unique in a page made of many renders. A
 * fragment whose ids are taken gets a prefix on all of them and on the
 * engine's own references to them. Ids and links of the author stay.
 *
 * @param {string} html
 * @param {{ used: Set<string>, next: number }} ids from `pageIds`
 */
export function uniqueIds(html, ids) {
    const notes = [...html.matchAll(/<aside\b[^>]*\srole="doc-endnotes"/g)].pop()?.index ?? -1;
    const tags = Array.from(html.matchAll(NUMBERED_TAG));
    const referred = new Set(tags
        .flatMap(([tag]) => (/\srole="doc-noteref"/.test(tag) ? /\shref="#([^"]+)"/.exec(tag)?.[1] ?? [] : [])));
    const generated = (tag, name, offset) => {
        switch (name) {
            case 'a': return /\srole="doc-(?:noteref|backlink)"/.test(tag);
            case 'li': return notes !== -1 && offset > notes && referred.has(/\sid="([^"]+)"/.exec(tag)?.[1]);
            case 'div': return /\sclass="(?:[^"]*\s)?(?:tab|code-group)-panel[\s"]/.test(tag);
            case 'button': return /\srole="tab"/.test(tag) && /\sid="(?:tabs|codegroup)-/.test(tag);
            default: return /\s(?:id|for)="(?:tabs|codegroup)-/.test(tag) && (name === 'label' || /\stype="radio"/.test(tag));
        }
    };
    const own = new Set(tags
        // The id of a panel may be the author's, so its button tells which one the engine wrote.
        .filter(({ 0: tag, 1: name, index }) => name !== 'div' && generated(tag, name, index))
        .flatMap(([tag, name]) => {
            const id = /\sid="([^"]+)"/.exec(tag)?.[1] ?? [];

            return name === 'button' ? [id, panelId(id)].filter((own) => tag.includes(`"${own}"`)) : id;
        }));

    Array.from(html.matchAll(HEADING_ID), ([, id]) => ids.used.add(id));

    const prefix = reserveIds(own, ids);

    if (!prefix) {
        return html;
    }

    // The name that the radios of a group share is no id: an author can write the same one as an id.
    return html.replace(NUMBERED_TAG, (tag, name, offset) => (generated(tag, name, offset)
        ? tag.replace(NUMBERED_USE, (use, attribute, id) => (
            own.has(id) || (name === 'input' && attribute.endsWith('name="')) ? `${attribute}${prefix}${id}"` : use))
        : tag));
}

// Script elements and comments are matched whole, so that tags in their text are passed over.
const TAG = /<script\b[\s\S]*?<\/script>|<!--[\s\S]*?-->|<[a-z][a-z\d-]*\s(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
const ATTRIBUTE = /(\s)([^\s"'=<>/]+)(\s*=\s*)("[^"]*"|'[^']*')/g;
const REFERRING = /^(?:for|aria-(?:labelledby|describedby|controls|owns|details|flowto))$/;

/**
 * A copy of `html` for the same page: every id and radio group gets a prefix,
 * and so does what refers to one inside the copy.
 *
 * @param {string} html
 * @param {{ used: Set<string>, next: number }} ids from `pageIds`
 */
export function copyWithOwnIds(html, ids) {
    const rewrite = (change) => html.replace(TAG, (tag) => (/^<(?:script\b|!--)/i.test(tag)
        ? tag
        : tag.replace(ATTRIBUTE, (match, gap, name, equals, quoted) => {
            const group = /^name$/i.test(name) && /^<input\b[^>]*\stype=["']?radio\b/i.test(tag);
            const value = change(quoted.slice(1, -1), group ? 'group' : name.toLowerCase());

            return `${gap}${name}${equals}${quoted[0]}${value}${quoted[0]}`;
        })));
    const own = new Set();
    const groups = new Set();

    rewrite((value, name) => {
        if (name === 'id' || name === 'group') {
            (name === 'id' ? own : groups).add(value);
        }

        return value;
    });

    const taken = new Set([...own, ...groups]);
    taken.forEach((id) => ids.used.add(id));

    const prefix = reserveIds(taken, ids);
    const renamed = (id) => (own.has(id) ? prefix + id : id);

    return rewrite((value, name) => {
        if (name === 'group') {
            return prefix + value;
        }

        if (name === 'id') {
            return renamed(value);
        }

        if (/^(?:xlink:)?href$/.test(name) && value.startsWith('#')) {
            return `#${renamed(value.slice(1))}`;
        }

        return REFERRING.test(name) ? value.replace(/\S+/g, renamed) : value;
    });
}
