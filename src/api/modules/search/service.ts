import { and, eq, or, sql } from 'drizzle-orm'
import type { SelectResultFields } from 'drizzle-orm/query-builders/select.types'
import type { Db } from '@/db/client'
import { form, pokemon } from '@/db/schema'
import { matchedLanguage, nameAliases, nameProjection, namesOf } from '@/api/names'
import { spritesFor } from '@/api/sprites'
import { listColumns, speciesDepositable } from '@/api/modules/pokemon/service'

/** Every column the FTS index covers, so the prefix fallback searches the same ground. */
const searchableColumns = [pokemon.slug, ...Object.values(nameProjection)]

/**
 * FTS5 treats bare input as query syntax, where a stray quote or asterisk is a
 * parse error rather than a search term. Wrapping in a quoted string (with inner
 * quotes doubled) makes any user input a literal phrase.
 */
const asPhrase = (query: string) => `"${query.replace(/"/g, '""')}"`

/**
 * The trigram tokenizer cannot index anything shorter than three characters,
 * which would leave two-character Japanese, Korean and Chinese names
 * unsearchable. Those fall back to a LIKE prefix scan - over ~1500 rows it
 * costs nothing, and it keeps the feature honest in every language rather than
 * only in Latin script.
 */
const MIN_TRIGRAM_LENGTH = 3

/** A list row without the form id; the full-text path selects the same columns by hand. */
type SearchRow = Omit<SelectResultFields<typeof listColumns>, 'formId'>

export const search = async (db: Db, query: string, limit: number, imageBaseUrl: string) => {
    const rows =
        query.length >= MIN_TRIGRAM_LENGTH
            ? await matchFullText(db, query, limit)
            : await matchPrefix(db, query, limit)

    return rows.map((row) => {
        const name = namesOf(row)

        return {
            ndex: row.ndex,
            slug: row.slug,
            generation: row.gen,
            name,
            matchedIn: matchedLanguage(name, query),
            depositable: !!row.depositable,
            sprites: spritesFor(imageBaseUrl, row.spriteKey)
        }
    })
}

/**
 * Raw SQL rather than the query builder: `pokemon_fts` is an FTS5 virtual table,
 * which Drizzle's schema DSL cannot describe, and `MATCH`/`rank` have no builder
 * equivalent. Values are still bound as parameters.
 */
const matchFullText = (db: Db, query: string, limit: number) =>
    db.all<SearchRow>(sql`
        SELECT pokemon.ndex, pokemon.slug, pokemon.gen, f.sprite_key AS spriteKey,
               ${speciesDepositable} AS depositable, ${sql.raw(nameAliases('pokemon'))}
        FROM pokemon_fts x
        JOIN pokemon ON pokemon.ndex = x.rowid
        JOIN form f ON f.ndex = pokemon.ndex AND f.is_default = 1
        WHERE pokemon_fts MATCH ${asPhrase(query)}
        ORDER BY rank
        LIMIT ${limit}
    `)

const matchPrefix = async (db: Db, query: string, limit: number): Promise<SearchRow[]> => {
    // Escaped, not stripped: stripping turned `%%` into the pattern `%`, which matches every row.
    const pattern = `${query.replace(/[\\%_]/g, '\\$&')}%`

    return db
        .select(listColumns)
        .from(pokemon)
        .innerJoin(form, and(eq(form.ndex, pokemon.ndex), eq(form.isDefault, true)))
        .where(or(...searchableColumns.map((column) => sql`${column} LIKE ${pattern} ESCAPE '\\' COLLATE NOCASE`)))
        .orderBy(pokemon.ndex)
        .limit(limit)
}
