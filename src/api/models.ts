import { Elysia } from 'elysia'
import { z } from 'zod'
import type { Names, Texts } from './names'
import type { Sprites } from './sprites'

/**
 * Shared schemas. Zod here rather than TypeBox: Elysia accepts any Standard
 * Schema validator, `.model()` still yields named `$ref`s in the OpenAPI
 * document, and zod reports the offending property on a failure - which
 * TypeBox does not do for coerced query parameters.
 */

/** RFC 9457 problem details, as rendered by the errors plugin. */
/**
 * A PokéAPI identifier (`water`, `scarlet-violet`), in any case. They are stored
 * lowercase, so lowering the input once here makes every lookup a plain `=` that
 * can use the index, instead of a case-insensitive comparison at each query.
 */
export const identifier = (max: number) => z.string().max(max).toLowerCase()

const problemSchema = z.object({
    type: z.string().meta({ examples: ['/errors/not-found'] }),
    title: z.string().meta({ examples: ['Not Found'] }),
    status: z.number().meta({ examples: [404] }),
    detail: z.string().optional(),
    instance: z.string().optional(),
    /** RFC 9457 extension member: per-field detail on validation failures. */
    errors: z
        .array(z.object({ property: z.string().optional(), message: z.string() }))
        .optional()
})

export const paginationMeta = z.object({
    total: z.number().describe('Matching records before pagination'),
    limit: z.number(),
    offset: z.number()
})

/**
 * `satisfies` is load-bearing, not decoration: it pins this published schema to
 * the language table in src/api/names.ts, so adding a language there and
 * forgetting it here is a compile error instead of a field that quietly never
 * appears in the response.
 */
export const namesSchema = z
    .object({
        en: z.string(),
        ja: z.string().nullable(),
        de: z.string().nullable(),
        fr: z.string().nullable(),
        it: z.string().nullable(),
        es: z.string().nullable(),
        ko: z.string().nullable(),
        zh_hans: z.string().nullable(),
        zh_hant: z.string().nullable()
    })
    .describe('The name in each of the nine languages the core games ship in') satisfies z.ZodType<Names>

/** Like `namesSchema`, but every language may be missing. */
export const categorySchema = namesSchema
    .extend({ en: z.string().nullable() })
    .describe('The species category ("Mouse Pokémon") in each language') satisfies z.ZodType<Texts>

export const spritesSchema = z
    .record(z.string(), z.string())
    .nullable()
    .describe(
        'Absolute image URLs keyed by pixel width; null when no artwork is published'
    ) satisfies z.ZodType<Sprites | null>

/**
 * Query booleans, spelled out as an enum rather than coerced.
 * `z.coerce.boolean()` would read the string "false" as true.
 */
export const booleanString = z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')

/** Hard caps, not defaults a caller can talk us out of. */
export const MAX_PAGE_SIZE = 100
export const MAX_QUERY_LENGTH = 64

/**
 * Registered by every module rather than once on the root instance: an Elysia
 * plugin is type-checked in isolation, so a module referencing `'Problem'` by
 * name has to have the model in scope itself. Instances are deduplicated by
 * name, so using this everywhere costs nothing.
 */
export const sharedModels = new Elysia({ name: 'models.shared' }).model({
    Problem: problemSchema,
    // Never sent by a handler: src/api/handler.ts answers the matching If-None-Match itself.
    NotModified: z
        .never()
        .describe('Not Modified: the `If-None-Match` ETag still matches, so the copy you hold is current. No body.')
})
