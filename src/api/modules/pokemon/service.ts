import { and, count, eq, exists, inArray, notExists, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import type { SelectResultFields } from 'drizzle-orm/query-builders/select.types'
import { alias, type SQLiteSelect } from 'drizzle-orm/sqlite-core'
import type { Db } from '@/db/client'
import {
    ability, availability, encounter, evolution, form, formAbility, formHomeGame, formShiny, formType, generation, pokedexEntry,
    pokemon, pokemonDexNumber, pokemonEggGroup, pokemonOrigin, type Form, type Pokemon, type ShinyStatus
} from '@/db/schema'
import { nameColumns, nameProjection, namesOf, textsOf, type NameColumns } from '@/api/names'
import { spritesFor } from '@/api/sprites'
import type { SortKey } from './model'

export interface ListFilters {
    gen?: number
    type?: string
    region?: string
    depositable?: boolean
    homeGame?: string
    ability?: string
    eggGroup?: string
    obtainableIn?: string
    exclusiveTo?: string
    habitat?: string
    pokedex?: string
    sort?: SortKey | `-${SortKey}`
    limit: number
    offset: number
}

/**
 * HOME depositability is species-level everywhere it is published: true when at
 * least one form can enter HOME. One expression, so the filter, list items,
 * search results and the detail document cannot disagree.
 */
const anyDepositable = sql`(SELECT 1 FROM ${form} AS df
    WHERE df.ndex = ${pokemon.ndex} AND df.depositable = 1)`

export const speciesDepositable = exists(anyDepositable).mapWith(Boolean)

/**
 * Exactly what the list projection returns. `detail()` deliberately does not
 * share this: it selects the whole `pokemon` row, so listing columns here for
 * its benefit would only over-select on the hot list query.
 */
export const listColumns = {
    ndex: pokemon.ndex,
    slug: pokemon.slug,
    gen: pokemon.gen,
    ...nameProjection,
    formId: form.id,
    spriteKey: form.spriteKey,
    depositable: speciesDepositable
}

/** Rows to a lookup of arrays, preserving the order the query returned them in. */
export const groupBy = <Row, Key, Value>(
    rows: Row[],
    keyOf: (row: Row) => Key,
    valueOf: (row: Row) => Value
): Map<Key, Value[]> => {
    const grouped = new Map<Key, Value[]>()

    for (const row of rows) {
        const key = keyOf(row)
        const existing = grouped.get(key)

        if (existing) existing.push(valueOf(row))
        else grouped.set(key, [valueOf(row)])
    }

    return grouped
}

/** Columns of the species and its default form, as the list query joins them. */
const sortColumns: Record<SortKey, SQLWrapper> = {
    ndex: pokemon.ndex,
    name: pokemon.nameEn,
    // Null when any stat is, so the species sorts with the other unknowns.
    bst: sql`${form.hp} + ${form.atk} + ${form.def} + ${form.spAtk} + ${form.spDef} + ${form.spd}`,
    hp: form.hp,
    atk: form.atk,
    def: form.def,
    spAtk: form.spAtk,
    spDef: form.spDef,
    spd: form.spd,
    height: form.heightM,
    weight: form.weightKg
}

/** Nulls last either way, then dex number, so every page boundary is stable. */
const orderOf = (sort: NonNullable<ListFilters['sort']> = 'ndex') => {
    const descending = sort.startsWith('-')
    const column = sortColumns[(descending ? sort.slice(1) : sort) as SortKey]

    return [sql`${column} ${descending ? sql`DESC` : sql`ASC`} NULLS LAST`, pokemon.ndex]
}

/**
 * Case-insensitive, as callers expect from a name filter. This scans rather than
 * using an index (the indexes are BINARY), which costs nothing at ~1,000 species.
 */
export const matches = (column: SQLWrapper, value: string) => sql`${column} = ${value} COLLATE NOCASE`

/** Species with a row in a per-species table matching `condition`. */
const speciesHas = (table: SQLWrapper, ndex: SQLWrapper, condition: SQL) =>
    exists(sql`(SELECT 1 FROM ${table} WHERE ${ndex} = ${pokemon.ndex} AND ${condition})`)

/** Forms with a row in a per-form table matching `condition`; the species and the forms list both filter with it. */
export const formHas = (table: SQLWrapper, formId: SQLWrapper, condition: SQL) =>
    exists(sql`(SELECT 1 FROM ${table} WHERE ${formId} = ${form.id} AND ${condition})`)

/** Species where any form has a row in a per-form table matching `condition`, as `depositable` counts forms. */
const anyForm = (table: typeof formHomeGame | typeof formAbility, formId: SQLWrapper, condition: SQL) =>
    exists(
        sql`(SELECT 1 FROM ${table} INNER JOIN ${form} AS af ON af.id = ${formId}
             WHERE af.ndex = ${pokemon.ndex} AND ${condition})`
    )

const filterConditions = (filters: ListFilters) => {
    const conditions = []

    if (filters.gen !== undefined) conditions.push(eq(pokemon.gen, filters.gen))

    if (filters.region !== undefined) conditions.push(matches(generation.region, filters.region))

    if (filters.type !== undefined) conditions.push(formHas(formType, formType.formId, matches(formType.type, filters.type)))

    // Asymmetric on purpose: `false` must mean *no* form can enter HOME. Testing
    // `depositable = 0` would match any species that merely has a blocked form -
    // which is most of them, Pikachu included.
    if (filters.depositable !== undefined)
        conditions.push(filters.depositable ? exists(anyDepositable) : notExists(anyDepositable))

    // A version group (`scarlet-violet`), as HOME publishes it.
    if (filters.homeGame !== undefined)
        conditions.push(anyForm(formHomeGame, formHomeGame.formId, matches(formHomeGame.game, filters.homeGame)))

    if (filters.ability !== undefined)
        conditions.push(anyForm(formAbility, formAbility.formId, matches(formAbility.ability, filters.ability)))

    if (filters.eggGroup !== undefined)
        conditions.push(speciesHas(pokemonEggGroup, pokemonEggGroup.ndex, matches(pokemonEggGroup.eggGroup, filters.eggGroup)))

    // A version (`scarlet`), not a version group: availability is recorded per game.
    if (filters.obtainableIn !== undefined)
        conditions.push(
            speciesHas(availability, availability.ndex, sql`${matches(availability.game, filters.obtainableIn)} AND ${availability.obtainable} = 1`)
        )

    if (filters.exclusiveTo !== undefined)
        conditions.push(
            speciesHas(availability, availability.ndex, sql`${matches(availability.game, filters.exclusiveTo)} AND ${availability.exclusive} = 1`)
        )

    if (filters.habitat !== undefined) conditions.push(matches(pokemon.habitat, filters.habitat))

    if (filters.pokedex !== undefined)
        conditions.push(speciesHas(pokemonDexNumber, pokemonDexNumber.ndex, matches(pokemonDexNumber.pokedex, filters.pokedex)))

    return conditions.length ? and(...conditions) : undefined
}

/** The filtered species with their default forms: a count, and a page of whatever a select picks from `pokemon`. */
const listed = (db: Db, filters: ListFilters) => {
    const where = filterConditions(filters)
    const scoped = <Select extends SQLiteSelect>(select: Select) =>
        select
            .innerJoin(form, and(eq(form.ndex, pokemon.ndex), eq(form.isDefault, true)))
            .innerJoin(generation, eq(generation.id, pokemon.gen))
            .where(where)

    return {
        total: scoped(db.select({ total: count() }).from(pokemon).$dynamic()),
        page: <Select extends SQLiteSelect>(select: Select) =>
            scoped(select).orderBy(...orderOf(filters.sort)).limit(filters.limit).offset(filters.offset)
    }
}

/** One round trip: the page's types are selected through the same page as a subquery. */
export const list = async (db: Db, filters: ListFilters, imageBaseUrl: string) => {
    const { total, page } = listed(db, filters)
    const [counted, rows, types] = await db.batch([
        total,
        page(db.select(listColumns).from(pokemon).$dynamic()),
        typesOf(db, page(db.select({ id: form.id }).from(pokemon).$dynamic()))
    ])

    return { total: counted[0]?.total ?? 0, items: listItems(rows, types, imageBaseUrl) }
}

/** `list` as references alone, for the pages that name the species a filter returns. */
export const listRefs = async (db: Db, filters: ListFilters) => {
    const { total, page } = listed(db, filters)
    const [counted, rows] = await db.batch([total, page(db.select({ ndex: pokemon.ndex, slug: pokemon.slug }).from(pokemon).$dynamic())])

    return { total: counted[0]?.total ?? 0, items: rows.map(pokemonRef) }
}

/** The species in one regional Pokédex, in its order, as references with their regional numbers. */
export const pokedex = async (db: Db, slug: string, page: { limit: number; offset: number }) => {
    const where = matches(pokemonDexNumber.pokedex, slug)

    const [counted, rows] = await db.batch([
        db.select({ total: count() }).from(pokemonDexNumber).where(where),
        db
            .select({ ndex: pokemon.ndex, slug: pokemon.slug, number: pokemonDexNumber.number })
            .from(pokemonDexNumber)
            .innerJoin(pokemon, eq(pokemon.ndex, pokemonDexNumber.ndex))
            .where(where)
            .orderBy(pokemonDexNumber.number)
            .limit(page.limit)
            .offset(page.offset)
    ])

    return { total: counted[0]?.total ?? 0, items: rows.map((row) => ({ ...pokemonRef(row), number: row.number })) }
}

/** A species as other resources name it; `pokemonRefSchema` documents the shape. */
export const pokemonRef = ({ ndex, slug }: { ndex: number; slug: string }) => ({ ndex, slug, uri: `/v1/pokemon/${ndex}` })

/** Rows selected with `listColumns` and their `typesOf` rows, as the list items every listing returns. */
const listItems = (
    rows: SelectResultFields<typeof listColumns>[],
    typeRows: { formId: number; type: string }[],
    imageBaseUrl: string
) => {
    const types = groupBy(typeRows, (row) => row.formId, (row) => row.type)

    return rows.map((row) => ({
        ndex: row.ndex,
        slug: row.slug,
        generation: row.gen,
        name: namesOf(row),
        types: types.get(row.formId) ?? [],
        depositable: row.depositable,
        sprites: spritesFor(imageBaseUrl, row.spriteKey)
    }))
}

/** The types of the forms `formIds` selects, by slot: a statement to batch beside the page it is a subquery of. */
export const typesOf = (db: Db, formIds: SQLWrapper) =>
    db
        .select({ formId: formType.formId, type: formType.type })
        .from(formType)
        .where(inArray(formType.formId, formIds))
        .orderBy(formType.formId, formType.slot)

// Digits only: Number() would also read `1e1`, `0x19` and ` 25` as dex numbers.
const isDexNumber = (idOrName: string) => /^\d+$/.test(idOrName)

/** Accepts a National Dex number, a slug, or an English name - case-insensitively. */
export const findSpecies = async (db: Db, idOrName: string): Promise<Pokemon | undefined> => {
    const where = isDexNumber(idOrName)
        ? eq(pokemon.ndex, Number(idOrName))
        : sql`(${matches(pokemon.slug, idOrName)} OR ${matches(pokemon.nameEn, idOrName)})`

    const [row] = await db.select().from(pokemon).where(where).limit(1)

    return row
}

/**
 * The types, abilities and HOME games of the forms `where` picks out, to spread
 * into a batch. With `formDocuments`, the one definition of a published form, so
 * /v1/pokemon/:idOrName and /v1/forms/:slug cannot drift apart.
 */
export const formFacts = (db: Db, where: SQL) =>
    [
        db
            .select({ formId: formType.formId, slot: formType.slot, type: formType.type })
            .from(formType)
            .innerJoin(form, eq(form.id, formType.formId))
            .where(where)
            .orderBy(formType.formId, formType.slot),
        db
            .select({
                formId: formAbility.formId,
                slug: ability.slug,
                ...nameColumns(ability),
                isHidden: formAbility.isHidden
            })
            .from(formAbility)
            .innerJoin(form, eq(form.id, formAbility.formId))
            // Inner join is safe: the build fails if an ability has no name row.
            .innerJoin(ability, eq(ability.slug, formAbility.ability))
            .where(where)
            .orderBy(formAbility.formId, formAbility.slot),
        db
            .select({ formId: formHomeGame.formId, game: formHomeGame.game })
            .from(formHomeGame)
            .innerJoin(form, eq(form.id, formHomeGame.formId))
            .where(where)
            .orderBy(formHomeGame.formId, formHomeGame.game),
        db
            .select({ formId: formShiny.formId, generation: formShiny.generation, status: formShiny.status, games: formShiny.games })
            .from(formShiny)
            .innerJoin(form, eq(form.id, formShiny.formId))
            .where(where)
            .orderBy(formShiny.formId, formShiny.generation)
    ] as const

type SpriteKeys = Pick<Form, 'spriteKey' | 'shinySpriteKey' | 'femaleSpriteKey' | 'femaleShinySpriteKey'>

/** Male and female looks when HOME draws them apart; otherwise none, as the form's own sprites are its only look. */
export const variantsOf = (keys: SpriteKeys, imageBaseUrl: string) => {
    const look = (gender: 'male' | 'female', sprite: string | null, shiny: string | null) => ({
        gender,
        sprites: spritesFor(imageBaseUrl, sprite),
        shinySprites: spritesFor(imageBaseUrl, shiny)
    })

    return keys.femaleSpriteKey
        ? [look('male', keys.spriteKey, keys.shinySpriteKey), look('female', keys.femaleSpriteKey, keys.femaleShinySpriteKey)]
        : []
}

/** Form rows and their `formFacts` rows, as published forms. */
export const formDocuments = (
    forms: Form[],
    typeRows: { formId: number; type: string }[],
    abilityRows: (NameColumns & { formId: number; slug: string; isHidden: boolean })[],
    homeRows: { formId: number; game: string }[],
    shinyRows: { formId: number; generation: number; status: ShinyStatus; games: string | null }[],
    imageBaseUrl: string
) => {
    const types = groupBy(typeRows, (row) => row.formId, (row) => row.type)

    const homeGames = groupBy(homeRows, (row) => row.formId, (row) => row.game)

    const shiny = groupBy(shinyRows, (row) => row.formId, ({ generation, status, games }) => ({ generation, status, games }))

    const abilities = groupBy(
        abilityRows,
        (row) => row.formId,
        (row) => ({ slug: row.slug, name: namesOf(row), hidden: row.isHidden })
    )

    return forms.map((entry) => ({
        slug: entry.slug,
        name: namesOf(entry),
        isDefault: entry.isDefault,
        category: entry.category,
        depositable: entry.depositable,
        isShinyLocked: entry.isShinyLocked,
        shinyAvailability: shiny.get(entry.id) ?? [],
        canGigantamax: entry.canGigantamax,
        alphaIn: [
            ...(entry.alphaLegendsArceus ? (['legends-arceus'] as const) : []),
            ...(entry.alphaLegendsZa ? (['legends-za'] as const) : [])
        ],
        homeGames: homeGames.get(entry.id) ?? [],
        types: types.get(entry.id) ?? [],
        abilities: abilities.get(entry.id) ?? [],
        height: entry.heightM,
        weight: entry.weightKg,
        stats: {
            hp: entry.hp,
            atk: entry.atk,
            def: entry.def,
            spAtk: entry.spAtk,
            spDef: entry.spDef,
            spd: entry.spd
        },
        // The build writes all six or none.
        evYield:
            entry.evHp === null
                ? null
                : {
                      hp: entry.evHp,
                      atk: entry.evAtk!,
                      def: entry.evDef!,
                      spAtk: entry.evSpAtk!,
                      spDef: entry.evSpDef!,
                      spd: entry.evSpd!
                  },
        baseExperience: entry.baseExperience,
        sprites: spritesFor(imageBaseUrl, entry.spriteKey),
        shinySprites: spritesFor(imageBaseUrl, entry.shinySpriteKey),
        variants: variantsOf(entry, imageBaseUrl)
    }))
}

/**
 * Encounters `where` picks out, each with the slug of the form found there, to put
 * in a batch. The one definition, so /v1/pokemon/:idOrName and /v1/forms/:slug agree.
 */
export const encountersOf = (db: Db, where: SQL) =>
    db
        .select({
            game: encounter.game,
            location: encounter.location,
            method: encounter.method,
            // Renamed: D1 batches key rows by column name.
            form: sql<string>`${form.slug}`.as('form_slug')
        })
        .from(encounter)
        .innerJoin(form, eq(form.id, encounter.formId))
        .where(where)
        .orderBy(encounter.game, encounter.location, form.id)

const evolvesFrom = alias(pokemon, 'evolves_from')
const evolvesInto = alias(pokemon, 'evolves_into')
const fromForm = alias(form, 'from_form')
const intoForm = alias(form, 'into_form')

/**
 * Every evolution method in a chain, to put in a batch. The one definition of
 * `evolutionChain.steps`, so /v1/pokemon/:idOrName and /v1/evolution-chains/:ndex
 * cannot drift apart. The slugs are renamed because D1 batches return rows keyed
 * by column name: four columns all called `slug` would collapse into one.
 */
/** A species' evolution chain id, as a subquery: lets the chain's statements join the batch that looks the species up. */
export const chainOf = (db: Db, ndex: number) =>
    db.select({ id: pokemon.evolutionChain }).from(pokemon).where(eq(pokemon.ndex, ndex))

export const evolutionSteps = (db: Db, chain: number | SQLWrapper) =>
    db
        .select({
            from: sql<string>`${evolvesFrom.slug}`.as('from_slug'),
            into: sql<string>`${evolvesInto.slug}`.as('into_slug'),
            fromForm: sql<string | null>`${fromForm.slug}`.as('from_form_slug'),
            intoForm: sql<string | null>`${intoForm.slug}`.as('into_form_slug'),
            trigger: evolution.trigger,
            game: evolution.game,
            isDefault: evolution.isDefault,
            conditions: evolution.conditions
        })
        .from(evolution)
        .innerJoin(evolvesFrom, eq(evolvesFrom.ndex, evolution.fromNdex))
        .innerJoin(evolvesInto, eq(evolvesInto.ndex, evolution.ndex))
        .leftJoin(fromForm, eq(fromForm.id, evolution.fromFormId))
        .leftJoin(intoForm, eq(intoForm.id, evolution.intoFormId))
        .where(eq(evolvesInto.evolutionChain, chain))
        .orderBy(evolution.id)

/**
 * The full document in one round trip for a dex number, two for a name (looked up
 * first). Thirteen statements are cheaper batched than awaited in sequence, and
 * this is the endpoint most likely to miss the cache.
 */
export const detail = async (db: Db, idOrName: string, imageBaseUrl: string) => {
    const ndex = isDexNumber(idOrName) ? Number(idOrName) : (await findSpecies(db, idOrName))?.ndex
    if (ndex === undefined) return undefined

    const [
        [species], forms, typeRows, abilityRows, homeRows, shinyRows, eggGroups, origins, encounters, dexNumbers, evolutions, entries, places
    ] = await db.batch([
        db.select().from(pokemon).where(eq(pokemon.ndex, ndex)),
        db.select().from(form).where(eq(form.ndex, ndex)).orderBy(sql`${form.isDefault} DESC`, form.id),
        ...formFacts(db, eq(form.ndex, ndex)),
        db
            .select({ eggGroup: pokemonEggGroup.eggGroup })
            .from(pokemonEggGroup)
            .where(eq(pokemonEggGroup.ndex, ndex))
            .orderBy(pokemonEggGroup.eggGroup),
        db
            .select({ lang: pokemonOrigin.lang, note: pokemonOrigin.note })
            .from(pokemonOrigin)
            .where(eq(pokemonOrigin.ndex, ndex))
            .orderBy(pokemonOrigin.lang),
        encountersOf(db, eq(encounter.ndex, ndex)),
        db
            .select({ pokedex: pokemonDexNumber.pokedex, number: pokemonDexNumber.number })
            .from(pokemonDexNumber)
            .where(eq(pokemonDexNumber.ndex, ndex))
            .orderBy(pokemonDexNumber.pokedex),
        // The whole family, so a client can draw the tree from any member.
        evolutionSteps(db, chainOf(db, ndex)),
        // rowid is the build's order: oldest game first, each form after the species.
        db.select().from(pokedexEntry).where(eq(pokedexEntry.ndex, ndex)).orderBy(sql`rowid`),
        db
            .select({
                game: availability.game,
                dlc: availability.dlc,
                area: availability.area,
                obtainable: availability.obtainable,
                exclusive: availability.exclusive,
                originMark: availability.originMark
            })
            .from(availability)
            .where(eq(availability.ndex, ndex))
            .orderBy(sql`rowid`)
    ])
    if (!species) return undefined

    return {
        ndex: species.ndex,
        slug: species.slug,
        generation: species.gen,
        category: textsOf('category', species),
        name: namesOf(species),
        catchRate: species.catchRate,
        baseFriendship: species.baseFriendship,
        genderRate: species.genderRate,
        eggCycles: species.eggCycles,
        isLegendary: species.isLegendary,
        isMythical: species.isMythical,
        isBaby: species.isBaby,
        isSubLegendary: species.isSubLegendary,
        isUltraBeast: species.isUltraBeast,
        isParadox: species.isParadox,
        pronunciation: species.pronunciation ? { respelling: species.pronunciation, ipa: species.pronunciationIpa } : null,
        hasGenderDifferences: species.hasGenderDifferences,
        formsSwitchable: species.formsSwitchable,
        growthRate: species.growthRate,
        color: species.color,
        shape: species.shape,
        habitat: species.habitat,
        dexNumbers: Object.fromEntries(dexNumbers.map((row) => [row.pokedex, row.number])),
        evolutionChain: { id: species.evolutionChain, steps: evolutions },
        eggGroups: eggGroups.map((row) => row.eggGroup),
        origins: Object.fromEntries(origins.map((row) => [row.lang, row.note])),
        depositable: forms.some((entry) => entry.depositable),
        forms: formDocuments(forms, typeRows, abilityRows, homeRows, shinyRows, imageBaseUrl),
        // '' is the stored "none" for these key columns; the API says null.
        pokedexEntries: entries.map((row) => ({ game: row.game, form: row.form || null, text: textsOf('text', row) })),
        availability: places.map((row) => ({
            game: row.game,
            dlc: row.dlc || null,
            area: row.area,
            obtainable: row.obtainable,
            exclusive: row.exclusive,
            originMark: row.originMark
        })),
        encounters
    }
}
