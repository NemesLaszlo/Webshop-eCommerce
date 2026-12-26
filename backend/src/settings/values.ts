import { z } from 'zod'

/** An empty value means "not set", because Docker Compose passes unset variables as empty text. */
export const optional = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (value === '' ? undefined : value), schema)

export const wholeNumber = (min: number, max: number) =>
  z.string().transform(Number).refine((value) => Number.isInteger(value) && value >= min && value <= max, `Write a whole number from ${min} to ${max}.`)

const UNITS: Record<string, number> = { s: 1_000, m: 60_000, h: 60 * 60_000, d: 24 * 60 * 60_000 }

/** "90m" in milliseconds. NaN for everything that is not a whole number with a unit. */
export function toMilliseconds(text: string): number {
  const [, count, unit = ''] = /^(\d+)([smhd])$/.exec(text) ?? []
  return Number(count) * (UNITS[unit] ?? NaN)
}

/** A time such as "30d". The settings get it in milliseconds. */
export const lifetime = (min: string, max: string) =>
  z.string().transform(toMilliseconds).refine(
    (value) => value >= toMilliseconds(min) && value <= toMilliseconds(max),
    `Write a number with s, m, h or d right behind it, from ${min} to ${max}.`,
  )

const SIZES: Record<string, number> = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }

/** "64mb" in bytes. NaN for everything that is not a whole number with a unit. */
function toBytes(text: string): number {
  const [, count, unit = ''] = /^(\d+)([kmg]b)$/.exec(text) ?? []
  return Number(count) * (SIZES[unit] ?? NaN)
}

/** A size such as "64mb". The settings get it in bytes. */
export const size = (min: string, max: string) =>
  z.string().transform(toBytes).refine(
    (value) => value >= toBytes(min) && value <= toBytes(max),
    `Write a whole number with kb, mb or gb right behind it, from ${min} to ${max}.`,
  )

/**
 * For `when` of a check that compares settings. It runs as soon as these ones are right, whatever else is wrong. Without it, zod would
 * leave the check out until everything else is right, and somebody would find the next problem only after the first one is solved.
 */
export const onceRight = (...names: string[]) => ({ issues }: z.core.ParsePayload): boolean =>
  !issues.some(({ path }) => names.includes(String(path?.[0])))
