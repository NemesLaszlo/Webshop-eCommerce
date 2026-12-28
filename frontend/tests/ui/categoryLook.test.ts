import { Backpack, BookOpen, CookingPot, Palette, Shirt, Tag, Watch } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { categoryLook } from '../../src/ui/categoryLook.ts'

describe('the look of a category', () => {
  it.each([['Bags', Backpack], ['Travel bags', Backpack], ['KITCHENWARE', CookingPot], ['T-shirts', Shirt], ['Watches', Watch], ['Arts & crafts', Palette], ['Pots & kitchen', CookingPot], ['Used/books', BookOpen]])('finds an icon for %s', (name, icon) => {
    expect(categoryLook(name).icon).toBe(icon)
  })
  it.each(['Handbags', 'Baguettes', 'Petite', 'Homeopathy', 'Things', 'Őszi újdonságok', '日本', '&', ''])('is neutral for %j', (name) => {
    expect(categoryLook(name).icon).toBe(Tag)
  })
  it('depends on the name alone, however it is written', () => {
    expect(categoryLook(' bags ')).toEqual(categoryLook('Bags'))
  })
  it('never has the colors of problems and of what is over, and uses all the others', () => {
    const tones = new Set(Array.from({ length: 200 }, (_, i) => categoryLook(`Shelf ${i}`).tone))
    expect([...tones].sort()).toEqual(['amber', 'blue', 'clay', 'green', 'teal', 'violet'])
  })
})
