import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { parseCsv } from '@/scraper/csv'
import { STAMP, insert, literal, lowercaseIdentifiers, versionOf } from '@/scraper/sql'

describe('parseCsv', () => {
    test('keeps commas, quotes and newlines inside quoted fields', () => {
        // PokéAPI quotes genus and flavour text; splitting on commas shifts every later column.
        const rows = parseCsv('id,genus,flag\r\n1,"Mouse, small",1\n2,"Say ""hi""\nthere",0\n')

        expect(rows).toEqual([
            { id: '1', genus: 'Mouse, small', flag: '1' },
            { id: '2', genus: 'Say "hi"\nthere', flag: '0' }
        ])
    })

    test('reads empty fields as empty strings', () => {
        expect(parseCsv('a,b,c\n1,,3')).toEqual([{ a: '1', b: '', c: '3' }])
    })
})

describe('insert', () => {
    test('writes values that round-trip through SQLite, quotes included', () => {
        const sqlite = new Database(':memory:')
        sqlite.run('CREATE TABLE t (s TEXT, n REAL, b INTEGER, z TEXT)')

        for (const statement of insert('t', [{ s: "Farfetch'd", n: 1.5, b: true, z: null }]))
            sqlite.run(statement)

        expect(sqlite.query('SELECT * FROM t').get()).toEqual({ s: "Farfetch'd", n: 1.5, b: 1, z: null })
    })

    test('splits rows so no statement exceeds D1 100 KB limit', () => {
        const rows = Array.from({ length: 5_000 }, (_, i) => ({ id: i, text: 'x'.repeat(100) }))
        const statements = insert('t', rows)

        expect(statements.length).toBeGreaterThan(1)
        for (const statement of statements) expect(Buffer.byteLength(statement)).toBeLessThan(100_000)
        expect(statements.join('').match(/\(\d+, 'x+'\)/g)).toHaveLength(5_000)
    })

    test('takes the columns from the first row, in its order, whatever order later rows set them in', () => {
        expect(insert('t', [{ b: 1, a: 2 }, { a: 3, b: 4 }])).toEqual(['INSERT INTO t (b, a) VALUES\n(1, 2),\n(4, 3);'])
    })

    test('refuses values SQL cannot hold and rows whose columns differ from the first', () => {
        expect(() => literal(Number.NaN)).toThrow()
        expect(() => insert('t', [{ a: 1, b: 2 }, { a: 1 }])).toThrow(/row has columns a, not a, b/)
        expect(() => insert('t', [{ a: 1, b: 2 }, { a: 1, c: 2 }])).toThrow(/row has columns a, c, not a, b/)
    })
})

describe('versionOf', () => {
    test('ignores when the build ran, so the hook can recompute what data:build wrote', () => {
        const body = "INSERT INTO pokemon (ndex) VALUES (1);"
        const stamped = (at: string) => `${body}${STAMP}, '${at}'), ('data_version', 'x');\n`

        expect(versionOf(stamped('2026-11-07'))).toBe(versionOf(body))
        expect(versionOf(stamped('2026-11-08'))).toBe(versionOf(body))
        expect(versionOf(`${body} `)).not.toBe(versionOf(body))
    })
})

describe('lowercaseIdentifiers', () => {
    test('lowers identifier columns only, leaving names, nulls and the input rows as they were', () => {
        // The API lowercases what it is given and compares with `=`: `Forest` would never match.
        const rows = [{ ndex: 25, slug: 'Pikachu', habitat: 'Forest', name_en: 'Pikachu' }, { ndex: 1, slug: 'bulbasaur', habitat: null, name_en: 'Bulbasaur' }]

        expect(lowercaseIdentifiers('pokemon', rows)).toEqual([
            { ndex: 25, slug: 'pikachu', habitat: 'forest', name_en: 'Pikachu' },
            { ndex: 1, slug: 'bulbasaur', habitat: null, name_en: 'Bulbasaur' }
        ])
        expect(rows[0]!.slug).toBe('Pikachu')
        expect(lowercaseIdentifiers('pokemon_origin', [{ lang: 'EN', note: 'Pika' }])).toEqual([{ lang: 'EN', note: 'Pika' }])
    })
})
