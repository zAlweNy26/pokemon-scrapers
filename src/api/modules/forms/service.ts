import { and, count, eq, inArray, sql, type SQLWrapper } from 'drizzle-orm'
import type { Db } from '@/db/client'
import type { SQLiteSelect } from 'drizzle-orm/sqlite-core'
import { form, formHomeGame, formType, pokemon, type FormCategory } from '@/db/schema'
import { nameColumns, nameProjection, namesOf } from '@/api/names'
import { spritesFor } from '@/api/sprites'
import { encountersOf, formDocuments, formFacts, formHas, groupBy, matches, typesOf, variantsOf } from '@/api/modules/pokemon/service'

export interface FormFilters {
    gen?: number
    type?: string
    depositable?: boolean
    homeGame?: string
    isDefault?: boolean
    category?: FormCategory
    limit: number
    offset: number
}

const filterConditions = (filters: FormFilters) => {
    const conditions = []

    if (filters.gen !== undefined) conditions.push(eq(pokemon.gen, filters.gen))

    if (filters.type !== undefined) conditions.push(formHas(formType, formType.formId, matches(formType.type, filters.type)))

    // The form's own flag: no any-form rule here, unlike the species filter.
    if (filters.depositable !== undefined) conditions.push(eq(form.depositable, filters.depositable))

    if (filters.homeGame !== undefined)
        conditions.push(formHas(formHomeGame, formHomeGame.formId, matches(formHomeGame.game, filters.homeGame)))

    if (filters.isDefault !== undefined) conditions.push(eq(form.isDefault, filters.isDefault))

    if (filters.category !== undefined) conditions.push(eq(form.category, filters.category))

    return conditions.length ? and(...conditions) : undefined
}

/** One round trip: the page's types and HOME games are selected through the same page as a subquery. */
export const list = async (db: Db, filters: FormFilters, imageBaseUrl: string) => {
    const where = filterConditions(filters)
    const scoped = <Select extends SQLiteSelect>(select: Select) =>
        select.innerJoin(pokemon, eq(pokemon.ndex, form.ndex)).where(where)
    const pageOf = <Select extends SQLiteSelect>(select: Select) =>
        scoped(select).orderBy(form.ndex, sql`${form.isDefault} DESC`, form.id).limit(filters.limit).offset(filters.offset)
    const ids = pageOf(db.select({ id: form.id }).from(form).$dynamic())

    const [counted, page, typeRows, homeRows] = await db.batch([
        scoped(db.select({ total: count() }).from(form).$dynamic()),
        pageOf(
            db
                .select({
                    id: form.id,
                    slug: form.slug,
                    ...nameColumns(form),
                    ndex: form.ndex,
                    // Renamed: D1 batches key rows by column name, and the form's is `slug` too.
                    speciesSlug: sql<string>`${pokemon.slug}`.as('species_slug'),
                    isDefault: form.isDefault,
                    category: form.category,
                    depositable: form.depositable,
                    spriteKey: form.spriteKey,
                    shinySpriteKey: form.shinySpriteKey,
                    femaleSpriteKey: form.femaleSpriteKey,
                    femaleShinySpriteKey: form.femaleShinySpriteKey
                })
                .from(form)
                .$dynamic()
        ),
        typesOf(db, ids),
        homeGamesOf(db, ids)
    ])
    const types = groupBy(typeRows, (row) => row.formId, (row) => row.type)
    const homeGames = groupBy(homeRows, (row) => row.formId, (row) => row.game)

    return {
        total: counted[0]?.total ?? 0,
        items: page.map((row) => ({
            slug: row.slug,
            name: namesOf(row),
            species: { ndex: row.ndex, slug: row.speciesSlug },
            isDefault: row.isDefault,
            category: row.category,
            depositable: row.depositable,
            homeGames: homeGames.get(row.id) ?? [],
            types: types.get(row.id) ?? [],
            sprites: spritesFor(imageBaseUrl, row.spriteKey),
            shinySprites: spritesFor(imageBaseUrl, row.shinySpriteKey),
            variants: variantsOf(row, imageBaseUrl)
        }))
    }
}

/** The HOME games of the forms `formIds` selects, as `typesOf` has their types. */
const homeGamesOf = (db: Db, formIds: SQLWrapper) =>
    db
        .select({ formId: formHomeGame.formId, game: formHomeGame.game })
        .from(formHomeGame)
        .where(inArray(formHomeGame.formId, formIds))
        .orderBy(formHomeGame.formId, formHomeGame.game)

/** One form as `forms[]` in /v1/pokemon/:idOrName has it, plus its species. Slugs match case-insensitively. */
export const detail = async (db: Db, slug: string, imageBaseUrl: string) => {
    // Slugs are stored lowercase; COLLATE NOCASE would skip the unique index and scan every form, five times.
    const where = eq(form.slug, slug.toLowerCase())

    const [forms, species, typeRows, abilityRows, homeRows, shinyRows, encounters] = await db.batch([
        db.select().from(form).where(where),
        db
            .select({ ndex: pokemon.ndex, slug: pokemon.slug, ...nameProjection })
            .from(pokemon)
            .innerJoin(form, eq(form.ndex, pokemon.ndex))
            .where(where),
        ...formFacts(db, where),
        encountersOf(db, where)
    ])

    const [document] = formDocuments(forms, typeRows, abilityRows, homeRows, shinyRows, imageBaseUrl)
    const [owner] = species
    if (!document || !owner) return undefined

    return { ...document, species: { ndex: owner.ndex, slug: owner.slug, name: namesOf(owner) }, encounters }
}
