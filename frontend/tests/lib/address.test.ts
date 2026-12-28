import { MAX_PAGE, MAX_SEARCH_LENGTH, queryOrdersDTO } from '@webshop/shared'
import { describe, expect, it } from 'vitest'
import { readPageNumber } from '../../src/lib/address.ts'
import { isFiltered, readFilters } from '../../src/shop/lib/readFilters.ts'

describe('the address', () => {
  it.each([['', 1], ['3', 3], ['2.7', 2], ['0', 1], ['-4', 1], ['two', 1], ['99999999', MAX_PAGE], ['1e999', MAX_PAGE]])('has the page %j, which is read as %i', (text, page) => {
    expect(readPageNumber(text)).toBe(page)
    expect(queryOrdersDTO.safeParse({ page }).success).toBe(true)
  })
  it('loses the spaces around a search before it is cut', () => {
    const search = 'a'.repeat(MAX_SEARCH_LENGTH)
    expect(readFilters((name) => (name === 'search' ? `   ${search}bc` : name === 'category' ? ' Mugs ' : ''))).toMatchObject({ search, category: 'Mugs' })
  })
  it.each([
    ['', false], ['search=%20', false], ['category=%20', false], ['order=newest', false], ['order=nonsense', false], ['inStock=1', false], ['minPrice=x', false],
    ['search=cup', true], ['category=Mugs', true], ['order=name', true], ['inStock=true', true], ['minPrice=0', true], ['maxPrice=500', true],
  ])('with %j has a filter: %j', (search, expected) => {
    const params = new URLSearchParams(search)
    expect(isFiltered(readFilters((name) => params.get(name) ?? ''))).toBe(expected)
  })
})
