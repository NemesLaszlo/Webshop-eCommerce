import type { OrderDTO } from '@webshop/shared'
import { formatDateTime } from '../../lib/format.ts'
import { Section } from '../../ui/page.tsx'
import { TONES } from '../../ui/tones.ts'
import { toSteps } from '../lib/orderSteps.ts'

/** From one icon to the next: down on a phone, and to the right where there is space. */
const LINE = `after:absolute after:top-11 after:bottom-1 after:left-[1.125rem] after:border-l-2 last:after:hidden
  sm:after:top-[1.125rem] sm:after:right-2 sm:after:bottom-auto sm:after:left-11 sm:after:border-t-2 sm:after:border-l-0`

/** What happened to an order and when, and what is still to come. */
export function OrderSteps({ order }: { order: OrderDTO }) {
  const steps = toSteps(order)
  return (
    <Section title="Progress" isTitleHidden>
      <ol className="flex flex-col sm:flex-row">
        {steps.map(({ name, look: { tone, icon: Icon }, at, note, isDone }, i) => (
          <li
            key={name} aria-current={isDone && !steps[i + 1]?.isDone ? 'step' : undefined}
            className={`relative flex flex-1 gap-3 pb-6 last:flex-none last:pb-0 sm:flex-col sm:gap-2.5 sm:pb-0 ${LINE} ${steps[i + 1]?.isDone ? 'after:border-field' : 'after:border-dashed after:border-line'}`}
          >
            <span aria-hidden className={`flex size-9 shrink-0 items-center justify-center rounded-full ${isDone ? TONES[tone] : 'border-2 border-dashed border-line text-muted'}`}>
              <Icon size={18} />
            </span>
            <div className="min-w-0 self-start text-sm max-sm:flex max-sm:min-h-9 max-sm:flex-col max-sm:justify-center sm:pr-3 sm:in-[li:last-child]:pr-0">
              <p className={isDone ? 'font-semibold' : 'text-muted'}>{name}{!isDone && <span className="sr-only">, not yet</span>}</p>
              {at ? <p className="text-muted"><time dateTime={at}>{formatDateTime(at)}</time></p> : note && <p className="text-muted">{note}</p>}
            </div>
          </li>
        ))}
      </ol>
    </Section>
  )
}
