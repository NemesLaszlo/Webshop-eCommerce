import { Check, Ellipsis, LayoutGrid } from 'lucide-react'
import { useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react'
import { flushSync } from 'react-dom'
import { useCategories } from '../../api/queries.ts'
import { categoryLook } from '../../ui/categoryLook.ts'
import { Disc } from '../../ui/toned.tsx'
import type { Look } from '../../ui/tones.ts'

const ALL: Look = { tone: 'gray', icon: LayoutGrid }
const MORE: Look = { tone: 'gray', icon: Ellipsis }
/** With all of many, the way to the search would be long, for the eyes and for the Tab key. */
const MAX_FIRST = 12

/** One category, or all of them. On a phone it is one row that scrolls by itself, so that the products stay in view. */
export function CategoryChoice({ value, onChange }: { value: string; onChange: (category: string) => void }) {
  const row = useRef<HTMLDivElement>(null)
  const [isOpen, setOpen] = useState(false)
  const categories = useCategories()
  // The one in the address is shown even when its last product is gone.
  const names = [...new Set([...categories.map(({ name }) => name), ...(value ? [value] : [])])]
  // The button takes the place of one, so it has to stand for at least two.
  const shown = isOpen || names.length <= MAX_FIRST + 1 ? names : names.filter((name, i) => i < MAX_FIRST || name === value)

  // The chosen one can be far to the right. Only the row moves, never the page.
  useEffect(() => {
    const chosen = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (row.current && chosen) row.current.scrollLeft = chosen.offsetLeft - (row.current.clientWidth - chosen.offsetWidth) / 2
  }, [value, names.length])

  const showAll = () => {
    const firstNew = names.findIndex((name) => !shown.includes(name))
    flushSync(() => setOpen(true))
    // The button is gone, so the focus goes to what came in its place. "All" stands before the names.
    const next = row.current?.querySelectorAll('button')[firstNew + 1]
    next?.focus()
    // The focus alone does not scroll when a part of it can be seen already.
    next?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  return (
    <div
      ref={row} role="group" aria-label="Category"
      className="relative -mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
    >
      {['', ...shown].map((name) => (
        <Choice key={name} look={name ? categoryLook(name) : ALL} text={name || 'All'} aria-pressed={name === value} onClick={() => onChange(name)} />
      ))}
      {shown.length < names.length && <Choice look={MORE} text="More categories" onClick={showAll} />}
    </div>
  )
}

function Choice({ look, text, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { look: Look; text: string }) {
  return (
    <button
      {...props} type="button"
      className="inline-flex min-h-10 max-w-60 shrink-0 scroll-mx-4 items-center gap-2 rounded-full border border-line bg-surface py-1 pr-3.5 pl-1.5 text-sm font-medium transition-colors hover:border-accent aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-on-accent pointer-coarse:min-h-11"
    >
      {/* The check says it too, because a fill is gone when the system sets the colors. */}
      <Disc look={props['aria-pressed'] ? { ...look, icon: Check } : look} size="small" />
      <span className="min-w-0 truncate">{text}</span>
    </button>
  )
}
