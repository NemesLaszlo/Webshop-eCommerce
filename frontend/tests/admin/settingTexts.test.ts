import { describe, expect, it } from 'vitest'
import { lowStockWords } from '../../src/admin/lib/lowStockWords.ts'
import { notReadableText, progressText, tooManyText } from '../../src/admin/products/lib/pictureTexts.ts'

describe('the texts about pictures', () => {
  it('say how many have to go before there is room for another one', () => {
    expect(tooManyText(8, 8)).toBe('A product can have 8 pictures. To add another, remove one first.')
    expect(tooManyText(1, 1)).toBe('A product can have 1 picture. To add another, remove one first.')
  })
  it('do not ask anybody to remove what a product may keep', () => {
    expect(tooManyText(2, 3)).toBe('A product can have 2 pictures. This one has 3 and can keep them. To add another, remove 2 first.')
  })
  it('name the limit for a picture that is too large to be read', () => {
    expect(notReadableText(50)).toContain('at most 50 megapixels.')
    expect(notReadableText(1)).toContain('at most 1 megapixel.')
  })
  it('say how much has arrived, and never 0 % once something has', () => {
    expect([0, 1 / 200, 1 / 3, 199 / 200, 1].map(progressText)).toEqual(['', '1 %', '33 %', '99 %', '100 %'])
  })
})

it('with a limit of 0, only what is sold out counts as low stock', () => {
  expect(lowStockWords(0)).toMatchObject({ name: 'Sold out', only: 'Only sold out' })
  expect(lowStockWords(1_000)).toMatchObject({ name: 'Running out', some: '1,000 or fewer left.' })
})
