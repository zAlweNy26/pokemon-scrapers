import { Elysia } from 'elysia'
import { openapi } from '@elysiajs/openapi'
import { z } from 'zod'
import { RATE_LIMITS } from '@/api/platform'

// Inline so the Worker serves no static asset. A house, not a Poke Ball: the API
// is unaffiliated. The red is the theme's light-mode accent below.
const favicon = `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
        '<rect width="32" height="32" rx="8" fill="#c92f36"/>' +
        '<path d="M16 6 5 15h3v11h6v-7h4v7h6V15h3z" fill="#fff"/>' +
        '</svg>'
)}`

/** The public API, for the copy-paste examples in the introduction. */
const API_URL = 'https://homedex.danyn.dev'

// Replaces Elysia's Scalar theme whole: graphite with one red accent, DM Sans and DM Mono.
const customCss = `
/* Self-hosted from public/fonts (SIL OFL 1.1, licences beside them), so no visit calls Google. Latin and Latin Extended, as Google Fonts splits them. */
@font-face { font-family: 'DM Mono'; font-style: normal; font-weight: 400; font-display: swap; src: url(/fonts/dm-mono-400-latin-ext.woff2) format('woff2'); unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF; }
@font-face { font-family: 'DM Mono'; font-style: normal; font-weight: 400; font-display: swap; src: url(/fonts/dm-mono-400-latin.woff2) format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'DM Mono'; font-style: normal; font-weight: 500; font-display: swap; src: url(/fonts/dm-mono-500-latin-ext.woff2) format('woff2'); unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF; }
@font-face { font-family: 'DM Mono'; font-style: normal; font-weight: 500; font-display: swap; src: url(/fonts/dm-mono-500-latin.woff2) format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'DM Sans'; font-style: normal; font-weight: 400 700; font-display: swap; src: url(/fonts/dm-sans-400-700-latin-ext.woff2) format('woff2'); unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF; }
@font-face { font-family: 'DM Sans'; font-style: normal; font-weight: 400 700; font-display: swap; src: url(/fonts/dm-sans-400-700-latin.woff2) format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
.scalar-app, .light-mode, .dark-mode {
  --scalar-font: "DM Sans", system-ui, sans-serif;
  --scalar-font-code: "DM Mono", ui-monospace, monospace;
  --scalar-radius: 6px; --scalar-radius-lg: 10px; --scalar-radius-xl: 12px;
}
.light-mode {
  --scalar-background-1: #fafaf9; --scalar-background-2: #f1f0ee; --scalar-background-3: #e6e5e2; --scalar-background-accent: #c92f3612;
  --scalar-border-color: #e1e0dc;
  --scalar-color-1: #1c1b1a; --scalar-color-2: #55514c; --scalar-color-3: #85807a;
  --scalar-color-accent: #c92f36;
  --scalar-sidebar-item-active-background: #c92f3614;
  --scalar-button-1: #1c1b1a; --scalar-button-1-color: #fff; --scalar-button-1-hover: #000;
}
.dark-mode {
  --scalar-background-1: #151515; --scalar-background-2: #1d1d1d; --scalar-background-3: #292929; --scalar-background-accent: #ff6b6b14;
  --scalar-border-color: #2e2e2e;
  --scalar-color-1: #f2f0ee; --scalar-color-2: #b3aea8; --scalar-color-3: #7f7a74;
  --scalar-color-accent: #ff6b6b;
  --scalar-sidebar-item-active-background: #ff6b6b1a;
  --scalar-button-1: #f2f0ee; --scalar-button-1-color: #151515; --scalar-button-1-hover: #fff;
}
.light-mode, .dark-mode {
  --scalar-sidebar-background-1: var(--scalar-background-1);
  --scalar-sidebar-color-1: var(--scalar-color-1);
  --scalar-sidebar-color-2: var(--scalar-color-2);
  --scalar-sidebar-border-color: var(--scalar-border-color);
  --scalar-sidebar-item-hover-background: var(--scalar-background-2);
  --scalar-sidebar-item-hover-color: var(--scalar-color-1);
  --scalar-sidebar-color-active: var(--scalar-color-accent);
  --scalar-sidebar-search-background: var(--scalar-background-2);
  --scalar-sidebar-search-color: var(--scalar-color-3);
  --scalar-sidebar-search-border-color: var(--scalar-border-color);
  --scalar-color-blue: var(--scalar-color-accent);
}
/* Pinned over the top edge rather than a border: it stays on scroll and shifts nothing. */
body::before {
  content: ""; position: fixed; top: 0; left: 0; right: 0; height: 3px; z-index: 1000;
  background: var(--scalar-color-accent); pointer-events: none;
}
.scalar-app h1 { font-weight: 700; letter-spacing: -0.03em; }
/* Wordmark atop the desktop sidebar: the favicon's house and the name. */
.t-doc__sidebar::before {
  content: "homedex"; display: flex; align-items: center; gap: 10px; flex: none;
  padding: 14px 12px 4px 12px; font-size: 17px; font-weight: 700; letter-spacing: -0.02em; color: var(--scalar-color-1);
  background: url("${favicon}") no-repeat 12px 13px / 22px; text-indent: 32px;
}
.scalar-app h2 { letter-spacing: -0.02em; text-wrap: balance; }
.scalar-app * { scrollbar-color: var(--scalar-border-color) transparent; }
.scalar-app :focus-visible { outline-color: var(--scalar-color-accent); }
::selection { background: var(--scalar-sidebar-item-active-background); color: var(--scalar-color-1); }
`

const TITLE = 'homedex · API reference'
const DESCRIPTION =
    'A free JSON API for Pokémon data general-purpose APIs cover poorly: HOME depositability per form, ' +
    'names in all nine game languages, real forms, per-game locations and name etymology.'

/** Scalar's settings; the spec it loads is the plugin's /openapi.json. */
const scalar = {
    url: '/openapi.json',
    theme: 'none',
    withDefaultFonts: false,
    darkMode: true,
    // Scalar shows its toolbar on any local host by default; off, `bun run dev` looks like production.
    showDeveloperTools: 'never',
    // "Ask AI" would send readers' questions and this spec to Scalar's hosted AI.
    agent: { disabled: true }
}

/**
 * Our page rather than the plugin's: its <head> carries no link-preview tags and
 * describes the page with the whole introduction, markdown included, and crawlers
 * do not run Scalar to fix that. og.png is public/og.png, served by Void as a static asset.
 * Scalar is pinned: the theme above styles its own classes and variables, which a release may rename.
 */
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TITLE}</title>
<meta name="description" content="${DESCRIPTION}">
<link rel="icon" href="${favicon}">
<link rel="preload" href="/fonts/dm-sans-400-700-latin.woff2" as="font" type="font/woff2" crossorigin>
<meta property="og:type" content="website">
<meta property="og:site_name" content="homedex">
<meta property="og:title" content="${TITLE}">
<meta property="og:description" content="${DESCRIPTION}">
<meta property="og:url" content="${API_URL}/docs">
<meta property="og:image" content="${API_URL}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="homedex: Pokémon data, form by form, beside a sample API response">
<meta name="twitter:card" content="summary_large_image">
<style>${customCss}body { margin: 0; }</style>
</head>
<body>
<div id="app"></div>
<script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.78.0/dist/browser/standalone.min.js"></script>
<script>Scalar.createApiReference('#app', ${JSON.stringify(scalar).replace(/</g, '\\u003c')})</script>
</body>
</html>
`

/**
 * Scalar UI at /docs, machine-readable spec at /openapi.json.
 *
 * The spec is generated from the same zod schemas that validate requests and
 * serialise responses, so documentation cannot drift from behaviour - a wrong
 * doc would be a failing request.
 */
export const documentation = new Elysia({ name: 'documentation' }).use(
    openapi({
        // The plugin serves only the spec; /docs is `page` above.
        provider: null,
        // The plugin knows TypeBox natively and needs an explicit converter for
        // any Standard Schema validator.
        //
        // Both options are load-bearing. Bare `z.toJSONSchema` throws on a schema
        // containing a transform (the boolean query parameter), and the plugin
        // swallows that - silently emitting an endpoint with no parameters at all.
        // `io: 'input'` is also the correct view for documentation: it describes
        // what a client sends ("true"/"false", defaults optional) rather than what
        // the handler receives after parsing.
        mapJsonSchema: {
            zod: (schema: z.ZodType) =>
                z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })
        },
        specPath: '/openapi.json',
        exclude: { paths: ['/health'] },
        documentation: {
            info: {
                title: 'homedex',
                version: '1.0.0',
                description: [
                    'Pokémon data focused on what general-purpose APIs cover poorly:',
                    'Pokémon HOME depositability, names in all nine game languages,',
                    'real form handling, per-game encounter locations and name etymology.',
                    '',
                    '## Getting started',
                    '',
                    'No key and no sign-up: every endpoint is a `GET` that returns JSON.',
                    '',
                    '```sh',
                    `curl ${API_URL}/v1/pokemon/pikachu`,
                    '```',
                    '',
                    '```js',
                    `const response = await fetch('${API_URL}/v1/pokemon/25')`,
                    'const pikachu = await response.json()',
                    '// The forms Pokémon HOME can store',
                    'pikachu.forms.filter((form) => form.depositable).map((form) => form.slug)',
                    '```',
                    '',
                    '- **HOME depositability per form.** Every form says whether HOME can store it and which games it can move into; `/v1/pokemon` and `/v1/forms` filter on both.',
                    '- **Nine languages.** Names come in all nine languages the games ship in, wherever the games have them, and `/v1/search` finds a species by any of them.',
                    '- **Forms are first-class.** Each form has its own types, stats, abilities and sprites, and a `category` saying why it exists; `/v1/forms` lists them all.',
                    "- **The games' own words.** Pokédex entries (per game) and ability and move descriptions are the games' text, in every language they shipped in.",
                    '',
                    '## Good to know',
                    '',
                    `**Rate limits.** ${RATE_LIMITS.global} requests per ${RATE_LIMITS.windowSeconds}s per IP overall, ${RATE_LIMITS.search} per ${RATE_LIMITS.windowSeconds}s for`,
                    '`/v1/search`. Limits are enforced per Cloudflare location.',
                    '',
                    '**Caching.** Responses carry strong ETags derived from the dataset',
                    'version. Send `If-None-Match` and you will get a 304 for free.',
                    '',
                    '**Licence.** Data is CC BY-NC-SA 2.5, inherited from Bulbapedia.',
                    'Non-commercial use only. Not affiliated with Nintendo, Game Freak',
                    'or The Pokémon Company.'
                ].join('\n'),
                contact: { name: 'Source and issues', url: 'https://github.com/zAlweNy26/pokemon-scrapers' },
                license: {
                    name: 'CC BY-NC-SA 2.5',
                    url: 'https://creativecommons.org/licenses/by-nc-sa/2.5/'
                }
            },
            // This order is the sidebar's.
            tags: [
                {
                    name: 'Pokémon',
                    description: [
                        'Species, their forms and evolution chains, and name search.',
                        '',
                        'A **species** (`/v1/pokemon/{idOrName}`) is one National Dex number and holds everything about it,',
                        'its forms included. A **form** (`/v1/forms/{slug}`) is one look of a species, with its own types,',
                        'stats, abilities, sprites and HOME depositability; every species has exactly one default form.',
                        'List endpoints return slim records: follow the slug or `uri` for the full document.'
                    ].join('\n')
                },
                {
                    name: 'Traits',
                    description: [
                        'Types, abilities, moves and egg groups.',
                        '',
                        'Each list gives the identifiers the `/v1/pokemon` filters take and their names in every language.',
                        'A type or ability page also lists, page by page, the species that filter returns.'
                    ].join('\n')
                },
                {
                    name: 'Games',
                    description: [
                        'Generations, games, the games HOME connects to, and regional Pokédexes.',
                        '',
                        'Games are named two ways: a **version** (`scarlet`) for Pokédex entries, locations and encounters,',
                        'and a **version group** (`scarlet-violet`) for evolutions and HOME games. `/v1/games` gives both for each game.'
                    ].join('\n')
                },
                {
                    name: 'Meta',
                    description: [
                        'Dataset version, provenance and counts.',
                        '',
                        '`dataVersion` changes exactly when the data does and seeds every ETag: compare it to know when to refresh a copy.'
                    ].join('\n')
                }
            ]
        }
    })
).get(
    '/docs',
    // A new Response each time: one built once has a body that can be read only once.
    () => new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
    { detail: { hide: true } }
)
