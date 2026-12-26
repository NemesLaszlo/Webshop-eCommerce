import { MAX_PAGE, MAX_SEARCH_LENGTH } from '@webshop/shared'

/** Anybody can write anything into the address. These make of it what the server takes. */

export const readPageNumber = (text: string): number => Math.min(MAX_PAGE, Math.max(1, Math.trunc(Number(text) || 1)))

/** Without the spaces around it, as on the server: they must not count as a part of its length. */
export const readText = (text: string, maxLength: number): string => text.trim().slice(0, maxLength).trim()
export const readSearch = (get: (name: string) => string): string => readText(get('search'), MAX_SEARCH_LENGTH)
