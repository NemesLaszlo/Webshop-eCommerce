import {
  Armchair, Backpack, BookOpen, Camera, CookingPot, Dumbbell, Footprints, Headphones, LampDesk, Laptop, NotebookPen, Palette, PawPrint, Shirt, Sprout, Tag, ToyBrick,
  Watch, Wrench, type LucideIcon,
} from 'lucide-react'
import type { Look, Tone } from './tones.ts'

/** Without red and gray, which mean that something is wrong or over. */
const TINTS: Tone[] = ['teal', 'clay', 'violet', 'green', 'amber', 'blue']

/** The words that an icon stands for, also with an s at the end. The first icon that fits wins. */
const ICONS: [LucideIcon, string[]][] = [
  [Backpack, ['bag', 'backpack', 'luggage']],
  [Watch, ['accessory', 'accessories', 'watch', 'watches', 'jewelry', 'jewellery']],
  [LampDesk, ['light', 'lighting', 'lamp']],
  [Armchair, ['furniture', 'chair', 'sofa', 'home']],
  [NotebookPen, ['office', 'stationery', 'paper']],
  [Camera, ['photo', 'photography', 'camera']],
  [CookingPot, ['kitchen', 'kitchenware', 'cooking', 'cookware', 'dining']],
  [Shirt, ['clothes', 'clothing', 'fashion', 'shirt']],
  [Footprints, ['shoe', 'footwear']],
  [BookOpen, ['book']],
  [ToyBrick, ['toy', 'game']],
  [Dumbbell, ['sport', 'fitness']],
  [Sprout, ['garden', 'gardening', 'plant']],
  [Headphones, ['audio', 'music', 'headphone']],
  [Laptop, ['electronic', 'computer']],
  [Palette, ['art', 'craft']],
  [Wrench, ['tool', 'hardware']],
  [PawPrint, ['pet']],
]

/** A category is free text of an admin. Its name alone decides how it looks, so it looks the same on every page. */
export function categoryLook(category: string): Look {
  const name = category.trim().toLowerCase()
  const words = name.split(/[^\p{L}\p{N}]+/u)
  // Whole words, because many words begin like a short one: baguettes are not bags.
  const icon = ICONS.find(([, known]) => known.some((word) => words.includes(word) || words.includes(`${word}s`)))?.[0] ?? Tag
  const sum = [...name].reduce((hash, letter) => (hash * 37 + (letter.codePointAt(0) ?? 0)) % 9973, 0)
  return { tone: TINTS[sum % TINTS.length] ?? 'teal', icon }
}
