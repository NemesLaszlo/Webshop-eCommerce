import { LayoutGrid } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useCategories } from '../api/queries.ts'
import { categoryLook } from '../ui/categoryLook.ts'
import { Disc } from '../ui/toned.tsx'
import type { Look } from '../ui/tones.ts'

const ALL: Look = { tone: 'gray', icon: LayoutGrid }

/** One category, or all of them. On a phone it is one row that scrolls by itself, so that the products stay in view. */
export function CategoryChoice({ value, onChange }: { value: string; onChange: (category: string) => void }) {
  const row = useRef<HTMLDivElement>(null)
  const categories = useCategories()
  // The one in the address is shown even when its last product is gone.
  const names = [...new Set([...categories.map(({ name }) => name), ...(value ? [value] : [])])]

  // The chosen one can be far to the right. Only the row moves, never the page.
  useEffect(() => {
    const chosen = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (row.current && chosen) row.current.scrollLeft = chosen.offsetLeft - (row.current.clientWidth - chosen.offsetWidth) / 2
  }, [value, names.length])

  return (
    <div
      ref={row} role="group" aria-label="Category"
      className="relative -mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
    >
      {['', ...names].map((name) => (
        <button
          key={name} type="button" aria-pressed={name === value} onClick={() => onChange(name)}
          className="inline-flex min-h-10 max-w-60 shrink-0 items-center gap-2 rounded-full border border-line bg-surface py-1 pr-3.5 pl-1.5 text-sm font-medium transition-colors hover:border-accent aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-on-accent pointer-coarse:min-h-11"
        >
          <Disc look={name ? categoryLook(name) : ALL} size="small" />
          <span className="min-w-0 truncate">{name || 'All'}</span>
        </button>
      ))}
    </div>
  )
}
