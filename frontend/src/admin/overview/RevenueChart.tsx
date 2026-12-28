import { CURRENCY_DECIMALS, type OverviewDTO } from '@webshop/shared'
import { ChevronDown } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useConfig } from '../../api/queries.ts'
import { count, LOCALE, useMoney } from '../../lib/format.ts'

// The server counts the days in UTC. In the time zone of the reader, a day could get the name of the one before.
const dayFormat = new Intl.DateTimeFormat(LOCALE, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const formatDay = (day: string) => dayFormat.format(new Date(day))

/** The distance between the grid lines: 1, 2 or 5 with zeros, for up to three lines over the base. */
function findStep(highest: number, unit: number): number {
  const least = Math.max(highest / 3, unit)
  const power = 10 ** Math.floor(Math.log10(least))
  return [1, 2, 5].map((factor) => factor * power).find((step) => step >= least) ?? 10 * power
}

/** One bar for each day. Everything it shows on hover is also in the table below. */
export function RevenueChart({ days }: { days: OverviewDTO['days'] }) {
  const { currency } = useConfig()
  const money = useMoney()
  const plot = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState<number>()
  // Tab goes to one bar, and the arrows from there. Thirty stops would be in the way.
  const [tabStop, setTabStop] = useState(days.length - 1)

  const unit = 10 ** CURRENCY_DECIMALS[currency]
  const highest = Math.max(...days.map((day) => day.revenue))
  const step = findStep(highest, unit)
  const lineCount = Math.ceil(highest / step)
  const top = lineCount * step
  const axisFormat = new Intl.NumberFormat(LOCALE, {
    style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: top >= 10_000 * unit ? 1 : 0, notation: top >= 10_000 * unit ? 'compact' : 'standard',
  })

  // From 0 to 100. As the position and the shift to the left together, it keeps the tooltip inside the chart.
  const position = ((shown ?? 0) / Math.max(1, days.length - 1)) * 100

  const onPointer = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const i = Math.floor(((event.clientX - box.left) / box.width) * days.length)
    setShown(Math.min(days.length - 1, Math.max(0, i)))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') return setShown(undefined)
    const target = { ArrowLeft: tabStop - 1, ArrowRight: tabStop + 1, Home: 0, End: days.length - 1 }[event.key]
    if (target === undefined) return
    event.preventDefault()
    const bar = plot.current?.children[target]
    if (bar instanceof HTMLElement) bar.focus()
  }

  const day = shown === undefined ? undefined : days[shown]
  return (
    <>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-xs text-muted tabular-nums">
        <div aria-hidden className="flex flex-col-reverse justify-between text-right">
          {Array.from({ length: lineCount + 1 }, (_, i) => <span key={i} className="flex h-0 items-center justify-end">{axisFormat.format((i * step) / unit)}</span>)}
        </div>
        <div className="relative h-44">
          <div aria-hidden className="absolute inset-0 flex flex-col justify-between">
            {Array.from({ length: lineCount + 1 }, (_, i) => <span key={i} className="h-0 border-t border-line" />)}
          </div>
          <div
            ref={plot} role="group" aria-label="Revenue per day. Use the arrow keys to go through the days." className="absolute inset-0 flex touch-pan-y"
            onKeyDown={onKeyDown} onPointerDown={onPointer} onPointerMove={onPointer}
            // A finger that is lifted should leave the value there to be read.
            onPointerLeave={(event) => event.pointerType === 'mouse' && setShown(undefined)}
          >
            {days.map(({ day: date, revenue, orderCount }, i) => (
              <div
                key={date} role="img" aria-label={`${formatDay(date)}: ${money(revenue)}, ${count(orderCount, 'order')}`} tabIndex={i === tabStop ? 0 : -1}
                onFocus={() => {
                  setTabStop(i)
                  setShown(i)
                }}
                onBlur={() => setShown(undefined)}
                className={`flex flex-1 items-end justify-center rounded-sm px-px ${i === shown ? 'bg-ink/8' : ''}`}
              >
                {revenue > 0 && <span className="min-h-[3px] w-full max-w-6 rounded-t-sm bg-accent forced-color-adjust-none" style={{ height: `${(revenue / top) * 100}%` }} />}
              </div>
            ))}
          </div>
          {day && (
            <div
              aria-hidden className="pointer-events-none absolute z-10 w-max rounded-md border border-line bg-surface px-3 py-2 shadow-lg"
              style={{ left: `${position}%`, transform: `translateX(-${position}%)`, bottom: `calc(${(day.revenue / top) * 100}% + 0.5rem)` }}
            >
              <p className="text-sm font-semibold text-ink">{money(day.revenue)}</p>
              <p>{formatDay(day.day)}, {count(day.orderCount, 'order')}</p>
            </div>
          )}
        </div>
        <div aria-hidden className="relative col-start-2 mt-2 h-4">
          {days.map(({ day: date }, i) => (days.length - 1 - i) % 7 === 0 && <span key={date} className="absolute whitespace-nowrap" style={i === days.length - 1 ? { right: 0 } : { left: `${((i + 0.5) / days.length) * 100}%`, transform: 'translateX(-50%)' }}>{formatDay(date)}</span>)}
        </div>
      </div>
      <details className="group mt-4 text-sm">
        <summary className="flex list-none items-center gap-1.5 py-1.5 text-muted hover:text-ink pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
          The numbers as a table<ChevronDown size={16} aria-hidden className="shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        <table className="mt-2 w-full max-w-md tabular-nums">
          <caption className="sr-only">Revenue per day, the newest day first</caption>
          <thead>
            <tr className="text-muted">
              <th scope="col" className="py-1.5 text-left font-medium">Day (UTC)</th>
              <th scope="col" className="py-1.5 text-right font-medium">Orders</th>
              <th scope="col" className="py-1.5 text-right font-medium">Revenue</th>
            </tr>
          </thead>
          <tbody>
            {days.toReversed().map(({ day: date, revenue, orderCount }) => (
              <tr key={date} className="border-t border-line">
                <th scope="row" className="py-1.5 text-left font-normal">{formatDay(date)}</th>
                <td className="py-1.5 text-right">{orderCount}</td>
                <td className="py-1.5 text-right">{money(revenue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  )
}
