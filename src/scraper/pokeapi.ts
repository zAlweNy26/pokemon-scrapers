import { parseCsv } from './csv'
import { checkoutPinned } from './git'

/**
 * PokéAPI's CSV data, read from a git checkout - zero requests to PokéAPI's servers.
 * Pinned so a build is reproducible; bump it deliberately to take new data.
 */
export const POKEAPI_COMMIT = 'e5b79b2e15d7c50735a945936afd4cd1cfd94eae'

const REPO = 'https://github.com/PokeAPI/pokeapi.git'
const DIR = new URL('../../.cache/pokeapi/', import.meta.url).pathname
const CSV_DIR = `${DIR}data/v2/csv/`

/** A shallow, sparse clone holding only data/v2/csv, checked out at POKEAPI_COMMIT. */
export const checkoutPokeApi = () =>
    checkoutPinned({ repo: REPO, dir: DIR, commit: POKEAPI_COMMIT, sparse: ['data/v2/csv'], ready: `${CSV_DIR}pokemon.csv` })

export const readTable = async (name: string) => parseCsv(await Bun.file(`${CSV_DIR}${name}.csv`).text())

/** PokéAPI `languages.id` for each of our language keys, best source first. */
export const LANGUAGE_IDS = {
    en: ['9'],
    ja: ['11', '1'],
    de: ['6'],
    fr: ['5'],
    it: ['8'],
    es: ['7'],
    ko: ['3'],
    zh_hans: ['12'],
    zh_hant: ['4']
} as const

export type Language = keyof typeof LANGUAGE_IDS

export const LANGUAGES = Object.keys(LANGUAGE_IDS) as Language[]
