import { expect, it } from 'vitest'
import { MAX_POLICY_LENGTH, ORDER_POLICY_SLUGS, orderPoliciesDTO, POLICY_SLUGS, POLICY_TITLES, publishPolicyDTO, queryPolicyDTO, toPlainLines } from '../src/index.ts'

const read = (text: unknown) => publishPolicyDTO.safeParse({ text, baseVersion: 0 })

it.each(['\u0000', '\u0007', '\u001B', '\u202A', '\u202E', '\u2066', '\u2069'])('refuses %j in a page', (character) => {
  expect(read(`Send it${character}back`).success).toBe(false)
})
it.each(['\u200D', '\u200F', 'ő', '👩‍🍳', '<script>alert(1)</script>', '**', '# Costs\n\n- one\n- two'])('takes %j as it is', (text) => {
  expect(read(`Before ${text} after`).data?.text).toBe(`Before ${text} after`)
})
it('makes plain line breaks and spaces of those from other programs', () => {
  expect(read('  # Costs\r\n- one\ttwo\rthree\n\n').data?.text).toBe('# Costs\n- one two\nthree')
})

it.each(['\u000B', '\u000C', '\u0085', '\u2028', '\u2029'])('makes a plain line break of %j, which text from a word processor can hold', (character) => {
  expect(read(`${character}one${character}- two${character}`).data?.text).toBe('one\n- two')
  // What the preview shows while somebody types.
  expect(toPlainLines(`one${character}${character}two`)).toBe('one\n\ntwo')
})

it.each([['a', true], ['ő', true], ['\n', true], ['a', false], ['\n', false]])('counts characters: %j', (character, isWithin) => {
  const text = `a${character.repeat(MAX_POLICY_LENGTH - (isWithin ? 2 : 1))}a`
  expect([text.length, read(text).success]).toEqual([MAX_POLICY_LENGTH + (isWithin ? 0 : 1), isWithin])
})
it('counts after Windows line breaks became one character', () => {
  expect(read(`a${'\r\n'.repeat(MAX_POLICY_LENGTH - 2)}a`).data?.text).toHaveLength(MAX_POLICY_LENGTH)
})

it('takes an empty text, which removes a page, but not a missing one', () => {
  expect([read('').success, read(' \n ').data?.text, read(undefined).success, read(null).success]).toEqual([true, '', false, false])
})

it('reads the version of an address, which is text', () => {
  const version = (value?: string) => queryPolicyDTO.safeParse({ version: value })
  expect(version('2').data).toEqual({ version: 2 })
  expect(version().data).toEqual({})
  expect(['0', '-1', '1.5', 'two', ''].map((value) => version(value).success)).toEqual([false, false, false, false, false])
})

it('says for each page of an order which version it is, or that there is none', () => {
  expect(orderPoliciesDTO.safeParse({ terms: 3, returns: null }).success).toBe(true)
  expect([{ terms: 3 }, { terms: 0, returns: null }, { terms: '3', returns: null }].map((value) => orderPoliciesDTO.safeParse(value).success)).toEqual([false, false, false])
  expect(Object.keys(orderPoliciesDTO.shape)).toEqual([...ORDER_POLICY_SLUGS])
  expect(Object.keys(POLICY_TITLES)).toEqual([...POLICY_SLUGS])
})
