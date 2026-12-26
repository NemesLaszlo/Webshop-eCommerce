import { expect, it } from 'vitest'
import { HIGHEST_PICTURES_PER_PRODUCT, saveProductDTO, text, toDurationText, toOneLine } from '../src/index.ts'

const accepts = (value: string) => text(100).safeParse(value).success

it.each(['\n', '\u2028', '\u202A', '\u202E', '\u2066', '\u2069'])('refuses %j in a single line', (character) => {
  expect(accepts(`Anna${character}Kiss`)).toBe(false)
  expect(accepts(toOneLine(`Anna${character}Kiss`))).toBe(true)
})
it('makes one line of pasted text, without gluing its words together', () => {
  expect(toOneLine('Anna\t\r\nKiss')).toBe('Anna Kiss')
  expect(toOneLine('\u202EAnna\u202C Kiss')).toBe('Anna Kiss')
})
it.each(['\u200C', '\u200D', '\u200E', '\u200F', 'ő', '👩‍🍳'])('takes %j, which some languages need', (character) => {
  expect(accepts(`Anna${character}Kiss`)).toBe(true)
})

it.each([
  [5, '5 minutes'], [59, '59 minutes'], [60, 'one hour'], [90, '90 minutes'], [120, '2 hours'], [1_440, '24 hours'], [2_160, '36 hours'], [2_880, '2 days'],
  [10_080, '7 days'],
])('says %i minutes as %s', (minutes, words) => {
  expect(toDurationText(minutes)).toBe(words)
})

it('takes as many pictures of a product as the highest setting allows, and no more', () => {
  const save = (count: number) => saveProductDTO.shape.imageIds.safeParse(Array.from({ length: count }, (_, i) => i.toString(16).padStart(24, '0'))).success
  expect([save(HIGHEST_PICTURES_PER_PRODUCT), save(HIGHEST_PICTURES_PER_PRODUCT + 1)]).toEqual([true, false])
})
