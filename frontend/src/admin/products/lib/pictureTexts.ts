import { count } from '../../../lib/format.ts'

/** Why no picture can be added. `taken` is more than `max` when the setting was lowered after the product was saved: the server lets it keep them. */
export function tooManyText(max: number, taken: number): string {
  const surplus = taken - max + 1
  const kept = taken > max ? ` This one has ${taken} and can keep them.` : ''
  return `A product can have ${count(max, 'picture')}.${kept} To add another, remove ${surplus === 1 ? 'one' : surplus} first.`
}

/** The server gives the same answer for another kind of file and for a picture with too many pixels. */
export const notReadableText = (maxMegapixels: number) => `This file cannot be used. Choose a JPEG, PNG or WebP picture with at most ${count(maxMegapixels, 'megapixel')}.`
