import {
  Armchair, Backpack, BookOpen, Camera, CookingPot, Dumbbell, Footprints, Headphones, LampDesk, Laptop, NotebookPen, Palette, PawPrint, Shirt, Sprout, Tag, ToyBrick,
  Watch, Wrench, type LucideIcon,
} from 'lucide-react'
import type { Look, Tone } from './tones.ts'

/** Without red and gray, which mean that something is wrong or over. */
const TINTS: Tone[] = ['teal', 'clay', 'violet', 'green', 'amber', 'blue']

/** How the words begin that an icon stands for. The first one that fits wins. */
const ICONS: [LucideIcon, string[]][] = [
  [Backpack, ['bag', 'backpack', 'luggage']],
  [Watch, ['accessor', 'watch', 'jewel']],
  [LampDesk, ['light', 'lamp']],
  [Armchair, ['furniture', 'chair', 'sofa', 'home']],
  [NotebookPen, ['office', 'stationery', 'paper']],
  [Camera, ['photo', 'camera']],
  [CookingPot, ['kitchen', 'cook', 'dining']],
  [Shirt, ['cloth', 'fashion', 'shirt']],
  [Footprints, ['shoe', 'footwear']],
  [BookOpen, ['book']],
  [ToyBrick, ['toy', 'game']],
  [Dumbbell, ['sport', 'fitness']],
  [Sprout, ['garden', 'plant']],
  [Headphones, ['audio', 'music']],
  [Laptop, ['electronic', 'computer']],
  [Palette, ['arts', 'craft']],
  [Wrench, ['tool', 'hardware']],
  [PawPrint, ['pet']],
]

/** A category is free text of an admin. Its name alone decides how it looks, so it looks the same on every page. */
export function categoryLook(category: string): Look {
  const name = category.trim().toLowerCase()
  const words = name.split(/[^\p{L}\p{N}]+/u)
  const icon = ICONS.find(([, beginnings]) => beginnings.some((beginning) => words.some((word) => word.startsWith(beginning))))?.[0] ?? Tag
  const sum = [...name].reduce((hash, letter) => (hash * 37 + (letter.codePointAt(0) ?? 0)) % 9973, 0)
  return { tone: TINTS[sum % TINTS.length] ?? 'teal', icon }
}
