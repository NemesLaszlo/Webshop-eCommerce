import { expect, it } from 'vitest'
import { text } from '../src/index.ts'

const accepts = (value: string) => text(100).safeParse(value).success

it.each(['\n', '\u2028', '\u202A', '\u202E', '\u2066', '\u2069'])('refuses %j in a single line', (character) => {
  expect(accepts(`Anna${character}Kiss`)).toBe(false)
})
it.each(['\u200C', '\u200D', '\u200E', '\u200F', 'ő', '👩‍🍳'])('takes %j, which some languages need', (character) => {
  expect(accepts(`Anna${character}Kiss`)).toBe(true)
})
