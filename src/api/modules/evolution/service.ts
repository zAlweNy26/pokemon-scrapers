import { eq } from 'drizzle-orm'
import type { Db } from '@/db/client'
import { pokemon } from '@/db/schema'
import { chainOf, evolutionSteps, pokemonRef } from '@/api/modules/pokemon/service'

/** The chain a species is in: references to its species, and its steps exactly as each member's detail has them. One round trip. */
export const chain = async (db: Db, ndex: number) => {
    const [[species], rows, steps] = await db.batch([
        chainOf(db, ndex),
        db
            .select({ ndex: pokemon.ndex, slug: pokemon.slug })
            .from(pokemon)
            .where(eq(pokemon.evolutionChain, chainOf(db, ndex)))
            .orderBy(pokemon.ndex),
        evolutionSteps(db, chainOf(db, ndex))
    ])
    if (!species) return undefined

    return { id: species.id, members: rows.map(pokemonRef), steps }
}
