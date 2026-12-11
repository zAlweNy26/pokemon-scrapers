/**
 * `bun run data:check` - checks a built data/dataset.sql before it is loaded:
 * structure, value ranges, text encoding, a few facts nobody disputes, and every
 * species, list page and reference endpoint through the real API, response
 * schemas included. Writes .cache/homedex.sqlite to open in any SQLite viewer.
 * Exits non-zero on any issue; gaps the sources leave are printed, not failed.
 */
import { handleRequest } from '@/api/handler'
import { setLogSink } from '@/api/log'
import type { ZodType } from 'zod'
import { MAX_PAGE_SIZE } from '@/api/models'
import { pokemonModels } from '@/api/modules/pokemon/model'
import { referenceModels } from '@/api/modules/reference/model'
import { searchModels } from '@/api/modules/search/model'
import type { Env, RateLimiter } from '@/api/platform'
import { asD1, check, openDatabase } from './database'
import { languageColumns, unwrap } from './build'
import { LANGUAGES, readTable } from './pokeapi'
import { DATASET } from './sql'

const COPY = new URL('../../.cache/homedex.sqlite', import.meta.url).pathname

const file = Bun.file(DATASET)
if (!(await file.exists())) {
    console.error('✗ data/dataset.sql not found - run `bun run data:build` first')
    process.exit(1)
}

const db = await openDatabase(await file.text())
await Bun.write(COPY, db.serialize())

const issues: string[] = []
const scalar = (sql: string) => Object.values(db.query(sql).get() as object)[0]
const all = <T>(sql: string) => db.query(sql).all() as T[]

/** Prints a check; a failing one is an issue. */
const expect = (label: string, ok: boolean, detail: unknown = '') => {
    console.log(`${ok ? '✓' : '✗'} ${label}${detail === '' ? '' : `: ${typeof detail === 'object' ? JSON.stringify(detail) : detail}`}`)
    if (!ok) issues.push(label)
}
const none = (label: string, sql: string) => {
    const n = scalar(sql) as number
    expect(label, n === 0, n)
}

console.log('— Structure')
for (const problem of check(db)) expect(problem, false)
expect('no broken foreign keys', all('PRAGMA foreign_key_check').length === 0)
expect('SQLite integrity', scalar('PRAGMA integrity_check') === 'ok')
none('species without exactly one default form', 'SELECT count(*) FROM pokemon p WHERE (SELECT count(*) FROM form f WHERE f.ndex = p.ndex AND f.is_default = 1) != 1')
none('gaps in the dex numbers', 'SELECT max(ndex) - min(ndex) + 1 - count(*) FROM pokemon')
const perGeneration = all<{ n: number }>('SELECT count(*) n FROM pokemon GROUP BY gen ORDER BY gen').map((row) => row.n)
expect('species per generation', JSON.stringify(perGeneration) === '[151,100,135,107,156,72,88,96,120]', perGeneration)

console.log('\n— Values')
none('stats missing or outside 1..255', 'SELECT count(*) FROM form WHERE coalesce(min(hp, atk, def, sp_atk, sp_def, spd), 0) < 1 OR max(hp, atk, def, sp_atk, sp_def, spd) > 255')
none('height or weight <= 0 (unknown is null)', 'SELECT count(*) FROM form WHERE height_m <= 0 OR weight_kg <= 0')
none('catch rate outside 0..255', 'SELECT count(*) FROM pokemon WHERE catch_rate NOT BETWEEN 0 AND 255')
none('gender rate outside -1..8', 'SELECT count(*) FROM pokemon WHERE gender_rate NOT BETWEEN -1 AND 8')
none('forms without one or two types', 'SELECT count(*) FROM form f WHERE (SELECT count(*) FROM form_type t WHERE t.form_id = f.id) NOT IN (1, 2)')
none('storable forms without abilities', 'SELECT count(*) FROM form f WHERE depositable = 1 AND NOT EXISTS (SELECT 1 FROM form_ability a WHERE a.form_id = f.id)')
none('species without egg groups', 'SELECT count(*) FROM pokemon p WHERE NOT EXISTS (SELECT 1 FROM pokemon_egg_group e WHERE e.ndex = p.ndex)')
// Terastal Terapagos is the one form worth 4 (2 Def + 2 Sp. Def, checked on Bulbapedia).
none('EV yield partly unknown, outside 0..3 per stat or 1..3 in total', "SELECT count(*) FROM form WHERE (ev_hp IS NULL) != (coalesce(ev_atk, ev_def, ev_sp_atk, ev_sp_def, ev_spd) IS NULL) OR min(ev_hp, ev_atk, ev_def, ev_sp_atk, ev_sp_def, ev_spd) < 0 OR max(ev_hp, ev_atk, ev_def, ev_sp_atk, ev_sp_def, ev_spd) > 3 OR (slug != 'terapagos-terastal' AND (ev_hp + ev_atk + ev_def + ev_sp_atk + ev_sp_def + ev_spd) NOT BETWEEN 1 AND 3)")
none('evolutions crossing families', 'SELECT count(*) FROM evolution e JOIN pokemon a ON a.ndex = e.from_ndex JOIN pokemon b ON b.ndex = e.ndex WHERE a.evolution_chain != b.evolution_chain')
none('evolution forms of another species', 'SELECT count(*) FROM evolution e LEFT JOIN form f ON f.id = e.from_form_id LEFT JOIN form t ON t.id = e.into_form_id WHERE f.ndex != e.from_ndex OR t.ndex != e.ndex')
// 0 is real: Victini opens the Unova dex as #000.
none('negative regional dex numbers', 'SELECT count(*) FROM pokemon_dex_number WHERE number < 0')
none('species shown twice in one regional dex', 'SELECT count(*) FROM (SELECT pokedex, number FROM pokemon_dex_number GROUP BY pokedex, number HAVING count(*) > 1)')
// Bulbapedia has a row for every species in every game since Scarlet and Violet;
// a missing one means a version label stopped mapping (src/scraper/pokedex.ts).
none('species without Scarlet, Violet or Legends Z-A locations', "SELECT count(*) FROM pokemon p WHERE (SELECT count(*) FROM availability a WHERE a.ndex = p.ndex AND a.dlc = '' AND a.game IN ('scarlet', 'violet', 'legends-za')) != 3")
none('species without a Pokédex entry', 'SELECT count(*) FROM pokemon p WHERE NOT EXISTS (SELECT 1 FROM pokedex_entry e WHERE e.ndex = p.ndex)')
none('Pokédex entries or locations for a game before the species existed', 'SELECT count(*) FROM (SELECT ndex, game FROM pokedex_entry UNION SELECT ndex, game FROM availability) x JOIN pokemon p USING (ndex) WHERE x.game IN (\'red\', \'blue\', \'yellow\') AND p.gen > 1')
none('Pokédexes missing a name in some language', `SELECT count(*) FROM pokedex WHERE ${languageColumns('name').map((column) => `${column} IS NULL`).join(' OR ')}`)
none('species HOME cannot store at all', 'SELECT count(*) FROM pokemon p WHERE NOT EXISTS (SELECT 1 FROM form f WHERE f.ndex = p.ndex AND f.depositable = 1)')

console.log('\n— Text')
// Game text from Poké Corpus, and the few columns Bulbapedia still writes (CLAUDE.md, "Game text only").
const gameColumns = [
    ...LANGUAGES.flatMap((language) => [
        `pokemon.name_${language}`, `pokemon.category_${language}`, `form.name_${language}`, `type.name_${language}`,
        `ability.name_${language}`, `move.name_${language}`, `ability.description_${language}`,
        `move.description_${language}`, `pokedex.name_${language}`, `pokedex_entry.text_${language}`
    ]),
    'pokedex_entry.form'
]
const wikiColumns = ['pokemon_origin.note', 'availability.area']
const textsIn = (columns: string[]) =>
    columns.flatMap((column) => {
        const [table, name] = column.split('.')
        return all<{ value: string }>(`SELECT ${name} AS value FROM ${table} WHERE ${name} IS NOT NULL`).map(({ value }) => ({ column, value }))
    })
const gameTexts = textsIn(gameColumns)
const wikiTexts = textsIn(wikiColumns)
const everyText = [...gameTexts, ...wikiTexts]
for (const [label, texts, pattern] of [
    ['mojibake', everyText, /Ã[\u0080-¿]|Â[\u0080-¿]|â€|�/],
    ['control characters', everyText, /[\u0000-\u0008\u000B-\u001F\u007F]/],
    ['leading or trailing spaces', everyText, /^\s|\s$/],
    // '' is the games' own in places (Gold's "6'6''"), so only Bulbapedia's text is held to it.
    ['wiki markup or HTML entities', wikiTexts, /\{\{|\}\}|\[\[|\]\]|''|<\/?[a-z]|&[a-z#0-9]+;/i],
    ['game text codes left in', gameTexts, /\\[nlprc]|<[A-Z_.]+>|\[(VAR |~ )|\{[a-z_]+\}|@|\n/]
] as const) {
    const hits = texts.filter(({ value }) => pattern.test(value))
    expect(
        `no ${label} in ${texts.length} texts`,
        hits.length === 0,
        hits.length ? hits.slice(0, 3).map(({ column, value }) => `${column}: ${value.slice(0, 50)}`) : ''
    )
}

// Game text only (CLAUDE.md): the corpus's English entries, as rendered, against the text PokéAPI extracted from
// the games. Printed, not failed: the two extractions differ on some entries; a jump means our rendering broke.
const versionIds = new Map((await readTable('versions')).map((row) => [row.id!, row.identifier!]))
const gameText = new Map(
    (await readTable('pokemon_species_flavor_text'))
        .filter((row) => row.language_id === '9')
        .map((row) => [`${row.species_id}|${versionIds.get(row.version_id!)}`, row.flavor_text!])
)
const same = (text: string) => unwrap(text.replace(/\f/g, '\n')).replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()
const compared = all<{ ndex: number; game: string; text: string }>("SELECT ndex, game, text_en AS text FROM pokedex_entry WHERE form = '' AND text_en IS NOT NULL")
    .map((entry) => ({ ...entry, game_text: gameText.get(`${entry.ndex}|${entry.game}`) }))
    .filter((entry) => entry.game_text !== undefined)
const differing = compared.filter((entry) => same(entry.text) !== same(entry.game_text!))
console.log(
    `  Pokédex entries differing from PokéAPI's game text: ${differing.length} of ${compared.length}`,
    differing.slice(0, 3).map((entry) => `#${entry.ndex} ${entry.game}`).join(' ')
)

console.log('\n— Facts')
const fact = (label: string, sql: string, want: unknown) => {
    const got = db.query(sql).get()
    expect(label, JSON.stringify(got) === JSON.stringify(want), got)
}
fact('Pikachu base stats', "SELECT hp, atk, def, sp_atk, sp_def, spd FROM form WHERE slug = 'pikachu'", { hp: 35, atk: 55, def: 40, sp_atk: 50, sp_def: 50, spd: 90 })
fact('Charizard is fire/flying', "SELECT group_concat(type) types FROM (SELECT type FROM form_type t JOIN form f ON f.id = t.form_id WHERE f.slug = 'charizard' ORDER BY slot)", { types: 'fire,flying' })
fact('Bulbasaur in four languages', 'SELECT name_ja, name_de, name_fr, name_ko FROM pokemon WHERE ndex = 1', { name_ja: 'フシギダネ', name_de: 'Bisasam', name_fr: 'Bulbizarre', name_ko: '이상해씨' })
fact('accents survive (Flabébé)', 'SELECT name_en FROM pokemon WHERE ndex = 669', { name_en: 'Flabébé' })
fact('Snorlax weighs 460 kg', "SELECT weight_kg FROM form WHERE slug = 'snorlax'", { weight_kg: 460 })
fact('Mega Charizard X is not storable in HOME', "SELECT depositable FROM form WHERE slug = 'charizard-mega-x'", { depositable: 0 })
fact('Eevee evolves into eight species', "SELECT count(DISTINCT ndex) n FROM evolution WHERE from_ndex = 133", { n: 8 })
fact('Pikachu evolves with a Thunder Stone', "SELECT trigger, conditions FROM evolution WHERE from_ndex = 25 AND game = 'red-blue'", { trigger: 'use-item', conditions: '{"item":"thunder-stone"}' })
fact('Amped Toxtricity takes 13 natures', "SELECT json_array_length(conditions, '$.natures') n FROM evolution e JOIN form f ON f.id = e.into_form_id WHERE f.slug = 'toxtricity-amped'", { n: 13 })
fact('Pikachu is #74 in Paldea', "SELECT number FROM pokemon_dex_number WHERE ndex = 25 AND pokedex = 'paldea'", { number: 74 })
fact('Mewtwo legendary, Mew mythical, Pichu a baby', 'SELECT (SELECT is_legendary FROM pokemon WHERE ndex = 150) l, (SELECT is_mythical FROM pokemon WHERE ndex = 151) m, (SELECT is_baby FROM pokemon WHERE ndex = 172) b', { l: 1, m: 1, b: 1 })
fact('Gengar yields 3 Sp. Atk EVs', "SELECT ev_sp_atk, base_experience FROM form WHERE slug = 'gengar'", { ev_sp_atk: 3, base_experience: 225 })
fact('a Mega keeps its own name', "SELECT name_en, name_ja FROM form WHERE slug = 'venusaur-mega'", { name_en: 'Mega Venusaur', name_ja: 'メガフシギバナ' })
fact("Pikachu's Red entry", "SELECT text_en, text_ja FROM pokedex_entry WHERE ndex = 25 AND form = '' AND game = 'red'", { text_en: 'When several of these POKéMON gather, their electricity could build and cause lightning storms.', text_ja: 'なんびきかが　あつまっていると　そこに　もうれつな　でんきが　たまり　いなづまが　おちることがあるという。' })
fact('Thunderbolt is described in every language', "SELECT count(*) n FROM move WHERE slug = 'thunderbolt' AND description_en IS NOT NULL AND description_ja IS NOT NULL AND description_ko IS NOT NULL AND description_zh_hant IS NOT NULL", { n: 1 })
fact('Alolan Meowth has its own Sun entry', "SELECT count(*) n FROM pokedex_entry WHERE ndex = 52 AND form = 'Alolan Form' AND game = 'sun'", { n: 1 })
fact('Pikachu lives in Viridian Forest (Red)', "SELECT area, obtainable FROM availability WHERE ndex = 25 AND game = 'red'", { area: 'Viridian Forest, Power Plant', obtainable: 1 })
fact('Pikachu is in Mega Dimension', "SELECT count(*) n FROM availability WHERE ndex = 25 AND game = 'legends-za' AND dlc = 'mega-dimension'", { n: 1 })

console.log('\n— Through the API, response schemas included')
setLogSink(() => {})
const allow: RateLimiter = { limit: async () => ({ success: true }) }
const env: Env = { DB: asD1(db), RL_GLOBAL: allow, RL_SEARCH: allow, DATA_VERSION: 'check', IMAGE_BASE_URL: 'https://images.test' }
const species = scalar('SELECT count(*) FROM pokemon') as number
// Elysia does not validate responses, so each body is parsed with its published model here.
const paths: [string, ZodType | null][] = [
    ...Array.from({ length: species }, (_, i): [string, ZodType] => [`/v1/pokemon/${i + 1}`, pokemonModels.Pokemon]),
    ...Array.from({ length: Math.ceil(species / MAX_PAGE_SIZE) }, (_, i): [string, ZodType] => [`/v1/pokemon?limit=${MAX_PAGE_SIZE}&offset=${i * MAX_PAGE_SIZE}`, pokemonModels.PokemonList]),
    ...['pika', 'Quaj', 'ゲンガ', '皮卡', 'Mr. M', 'farfetch', 'flabé', 'nidoran', 'ピカ', '이상'].map((q): [string, ZodType] => [`/v1/search?q=${encodeURIComponent(q)}`, searchModels.SearchResults]),
    ['/v1/types', referenceModels.Types], ['/v1/abilities', referenceModels.Abilities], ['/v1/moves', referenceModels.Moves],
    ['/v1/generations', referenceModels.Generations], ['/v1/games', referenceModels.Games], ['/v1/games/the-indigo-disk-violet', referenceModels.Game],
    ['/v1/meta', null], ['/openapi.json', null]
]
const failed: string[] = []
for (const [path, model] of paths) {
    const response = await handleRequest(new Request(`http://homedex.test${path}`), env)
    if (response.status !== 200) failed.push(`${path} → ${response.status} ${(await response.text()).slice(0, 100)}`)
    else if (model) {
        const parsed = model.safeParse(await response.json())
        if (!parsed.success) failed.push(`${path} → ${parsed.error.issues.slice(0, 2).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
    }
}
expect(`${paths.length} requests answered 200, as their schemas say`, failed.length === 0, failed.length ? failed.slice(0, 3) : '')

console.log('\n— Gaps the sources leave (not failures)')
const missing = (column: string, table: string) =>
    Object.fromEntries(LANGUAGES.map((l) => [l, scalar(`SELECT count(*) FROM ${table} WHERE ${column}_${l} IS NULL`)]).filter(([, n]) => n))
console.log('  categories missing:', missing('category', 'pokemon'))
console.log('  form names missing:', missing('name', 'form'))
console.log('  Pokédex entries per game:', Object.fromEntries(all<{ game: string; n: number }>("SELECT game, count(*) n FROM pokedex_entry WHERE form = '' GROUP BY game ORDER BY min(rowid)").map((r) => [r.game, r.n])))
for (const table of ['type', 'ability', 'move']) console.log(`  ${table} names missing:`, missing('name', table))
console.log('  unknown EV yield:', scalar('SELECT count(*) FROM form WHERE ev_hp IS NULL'), 'forms')
console.log('  unknown size:', all<{ slug: string }>('SELECT slug FROM form WHERE height_m IS NULL OR weight_kg IS NULL').map((r) => r.slug).join(' ') || 'none')
console.log('  forms without abilities (none storable):', scalar('SELECT count(*) FROM form f WHERE NOT EXISTS (SELECT 1 FROM form_ability a WHERE a.form_id = f.id)'))
console.log('  storable but in no game:', all<{ slug: string }>('SELECT slug FROM form f WHERE depositable = 1 AND NOT EXISTS (SELECT 1 FROM form_home_game g WHERE g.form_id = f.id)').map((r) => r.slug).join(' ') || 'none')

console.log(`\nLocal copy: .cache/homedex.sqlite`)
if (issues.length) {
    console.error(`✗ ${issues.length} issue(s): ${issues.join('; ')}`)
    process.exit(1)
}
console.log('✓ no issues')
