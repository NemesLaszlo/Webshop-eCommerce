import { count } from '../../../lib/format.ts'

/** Why no picture can be added. `taken` is more than `max` when the setting was lowered after the product was saved: the server lets it keep them. */
export function tooManyText(max: number, taken: number): string {
  const surplus = taken - max + 1
  const kept = taken > max ? ` This one has ${taken} and can keep them.` : ''
  return `A product can have ${count(max, 'picture')}.${kept} To add another, remove ${surplus === 1 ? 'one' : surplus} first.`
}

/** Nothing before the first part is there. After it never 0 %, which would look as if nothing moved: a file can have 200 parts. */
export const progressText = (share: number) => (share > 0 ? `${Math.max(1, Math.floor(share * 100))} %` : '')

/** For whoever runs the shop: the admin who reads it can only pass it on. */
export const PROXY_LIMIT_TEXT = 'The proxy in front of the shop refuses parts of this size. Lower PICTURE_PART_SIZE, or raise the limit of the proxy.'

/** The server gives the same answer for another kind of file and for a picture with too many pixels. */
export const notReadableText = (maxMegapixels: number) => `This file cannot be used. Choose a JPEG, PNG or WebP picture with at most ${count(maxMegapixels, 'megapixel')}.`
