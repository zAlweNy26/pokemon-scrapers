import { fetchPage } from './http'

const API = 'https://bulbapedia.bulbagarden.net/w/api.php'

/** MediaWiki's limit for titles in one query from a normal user. */
const BATCH = 50

/** The query for pages' current wikitext, following redirects. */
const revisions = (titles: string) => ({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles, redirects: '1' })

/**
 * One API call, cached for 30 days. `continued` goes last, after the shared params:
 * the URL is the cache key, so its parameter order must not change.
 */
const api = async (params: Record<string, string>, continued: Record<string, string> = {}) => {
    const query = new URLSearchParams({ ...params, format: 'json', formatversion: '2', maxlag: '5', ...continued })
    const json = JSON.parse(await fetchPage(`${API}?${query}`, { maxAgeDays: 30 }))
    if (json.error) throw new Error(`Bulbapedia: ${json.error.code} - ${json.error.info}`)
    return json
}

export interface SpeciesPages {
    /** ndex → the species page's wikitext, in dex order. */
    pages: Map<number, string>
    /** Requested pages Bulbapedia does not have. */
    missing: string[]
    /** Pages whose infobox names a different dex number than the species requested. */
    mismatched: string[]
}

/**
 * Every species' Bulbapedia page, through its API: 50 titles per request (~21
 * requests, ~57 MB in all), `maxlag=5` so the wiki can defer us when busy,
 * cached for 30 days. Etymology, Pokédex entries and game locations all come
 * from these pages, so one download serves all three.
 */
export const fetchSpeciesPages = async (species: { ndex: number; name: string }[]): Promise<SpeciesPages> => {
    const pages = new Map<number, string>()
    const result: SpeciesPages = { pages, missing: [], mismatched: [] }

    for (let start = 0; start < species.length; start += BATCH) {
        const batch = species.slice(start, start + BATCH)
        const ndexByTitle = new Map(batch.map(({ ndex, name }) => [`${name} (Pokémon)`, ndex]))
        let next: Record<string, string> = {}

        do {
            const json = await api(revisions([...ndexByTitle.keys()].join('|')), next)

            // Map the titles the wiki answered with back to the ones requested.
            const requestedFor = new Map<string, string>()
            for (const { from, to } of [...(json.query.normalized ?? []), ...(json.query.redirects ?? [])])
                requestedFor.set(to, requestedFor.get(from) ?? from)

            for (const page of json.query.pages) {
                const requested = requestedFor.get(page.title) ?? page.title
                const ndex = ndexByTitle.get(requested)
                if (page.missing || !page.revisions) {
                    result.missing.push(requested)
                    continue
                }
                if (ndex === undefined) continue

                const wikitext: string = page.revisions[0].slots.main.content
                const infobox = Number(/\|\s*ndex\s*=\s*(\d+)/.exec(wikitext)?.[1])
                if (infobox !== ndex) {
                    result.mismatched.push(`${requested} (infobox #${infobox})`)
                    continue
                }

                pages.set(ndex, wikitext)
            }

            next = json.continue ?? {}
        } while (Object.keys(next).length)
    }

    result.pages = new Map([...pages].sort(([a], [b]) => a - b))
    return result
}

/** One page's wikitext through the API, cached for 30 days like the species pages. Throws when the page is gone. */
export const fetchWikitext = async (title: string): Promise<string> => {
    const json = await api(revisions(title))
    const page = json.query.pages[0]
    if (!page || page.missing || !page.revisions) throw new Error(`Bulbapedia has no page "${title}"`)
    return page.revisions[0].slots.main.content
}

/**
 * Bulbapedia's colour template for a game, from its English name: `Scarlet color`,
 * `Teal Mask color` for "Scarlet: The Teal Mask", `Let's Go Pikachu color` for
 * "Let’s Go, Pikachu!". "Legends: Arceus" and "Colosseum" are redirects the wiki follows. Pure, for tests.
 */
export const colorTemplateOf = (name: string) => `${(name.split(': The ')[1] ?? name).replace('’', "'").replace(/[,!]/g, '')} color`

/** Each game's colour (`#F34134`), in the order of `names`, from one request expanding every template. Throws for a game without one. */
export const fetchGameColors = async (names: string[]): Promise<string[]> => {
    const json = await api({
        action: 'expandtemplates',
        prop: 'wikitext',
        text: names.map((name) => `{{${colorTemplateOf(name)}}}`).join('\n')
    })
    const colors: string[] = json.expandtemplates.wikitext.split('\n')
    return names.map((name, i) => {
        // A missing template expands to a red link, not a colour.
        if (!/^[0-9A-F]{6}$/i.test(colors[i] ?? '')) throw new Error(`Bulbapedia has no "Template:${colorTemplateOf(name)}" for ${name}: got ${colors[i]}`)
        return `#${colors[i]}`
    })
}
