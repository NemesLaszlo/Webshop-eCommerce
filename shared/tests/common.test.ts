import { expect, it } from 'vitest'
import { text, toOneLine } from '../src/index.ts'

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
