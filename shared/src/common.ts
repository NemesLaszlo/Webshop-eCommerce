import { z } from 'zod'

export const idSchema = z.string().regex(/^[0-9a-f]{24}$/, 'This is not a valid id.')
/** The most that Stripe takes in one payment, in every currency of the shop. */
export const MAX_AMOUNT = 99_999_999
export const amountSchema = z.int().min(0).max(MAX_AMOUNT, 'This amount is too high.')
/** Without a maximum: the total of a cart can be more than one payment may be. */
export const sumSchema = z.int().min(0)
/** Dates travel as ISO 8601 text in UTC. */
export const dateSchema = z.iso.datetime()

/**
 * With a line break in it, a name could look like a paragraph of the shop in an email or on a parcel label. The other characters turn
 * the direction of the text around, also of what stands behind it. The joiners and marks U+200C to U+200F may stay: some scripts need them.
 */
const ONE_LINE = /^[^\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]*$/u
/** Pasted text can hold tabs and other characters that nobody sees. This makes a text of it that `text` takes. */
export const toOneLine = (value: string) => value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
export const atMost = (max: number) => `At most ${max} characters.`
const line = (max: number) => z.string().trim().max(max, atMost(max)).regex(ONE_LINE, 'Only one line, without control characters.')

/** A text field with one line: spaces around it are cut, and it must not be empty. */
export const text = (max: number) => line(max).min(1, 'This field is needed.')
/** A text field with one line that may stay empty. */
export const optionalText = (max: number) => line(max).default('')
/** A text with as many lines as its author likes. It may stay empty. */
export const longText = (max: number) => z.string().trim().max(max, atMost(max)).default('')

/** "one hour", "90 minutes", "24 hours" or "7 days", for a text that says how long something lasts. */
export function toDurationText(minutes: number): string {
  const [hours, days] = [minutes / 60, minutes / 60 / 24]
  const [count, unit] = days > 1 && Number.isInteger(days) ? [days, 'day'] : Number.isInteger(hours) ? [hours, 'hour'] : [minutes, 'minute']
  return count === 1 ? `one ${unit}` : `${count} ${unit}s`
}

/** The last page that can be asked for. */
export const MAX_PAGE = 10_000
/** Query parameters are text, so numbers and yes or no are converted. */
export const pageQuery = {
  page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(12),
}
export const MAX_SEARCH_LENGTH = 100
export const searchQuery = z.string().trim().max(MAX_SEARCH_LENGTH).optional()
export const flagQuery = z.enum(['true', 'false']).transform((value) => value === 'true')

export const idParams = z.object({ id: idSchema })

export interface PageDTO<T> {
  items: T[]
  /** Of all pages together. */
  totalCount: number
  page: number
  pageSize: number
}
export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), totalCount: z.int(), page: z.int(), pageSize: z.int() })
