import type { OverviewDTO } from '@webshop/shared'
import { Unplug } from 'lucide-react'
import { formatDateTime } from '../lib/format.ts'
import { Notice } from '../ui/controls.tsx'
import { HEADING } from '../ui/styles.ts'

/** Says when the events of Stripe do not reach the shop, and what to do. A shop that never got one is no reason: it may be new. */
export function StripeEvents({ webhook }: {
  /** The version before does not send it. It can still answer while the shop is being updated. */
  webhook: OverviewDTO['webhook'] | undefined
}) {
  if (!webhook) return null
  const { refusedAt, refusedReason, missedAt } = webhook
  if (!refusedAt && !missedAt) return null
  const isThin = refusedReason === 'thin'
  return (
    // As large as "Needs attention", which can be right above it.
    <Notice look={{ tone: 'amber', icon: Unplug }} className="gap-3! rounded-lg! p-4! sm:p-5! lg:col-span-2">
      <h2 className={`${HEADING} mb-1`}>Check the connection to Stripe</h2>
      <div className="space-y-2">
        {refusedAt && (isThin ? (
          <p>
            On {formatDateTime(refusedAt)}, Stripe sent an event in a form that the shop cannot read. Make the endpoint in the Stripe Dashboard again with the payload style Snapshot, and
            put its new secret into <Code>STRIPE_WEBHOOK_SECRET</Code>.
          </p>
        ) : (
          <p>
            On {formatDateTime(refusedAt)}, the shop could not handle an event of Stripe. The log of the server says why. Stripe sends it again for up to three days, and until that works, an
            order may not be up to date.
          </p>
        ))}
        {missedAt && (
          <p>
            An event of {formatDateTime(missedAt)} did not arrive. Compare the address and the secret of the endpoint in the Stripe Dashboard with <Code>PUBLIC_URL</Code> and <Code>STRIPE_WEBHOOK_SECRET</Code>.
            {' '}<Code>npm run cli -- check-stripe</Code> tells more.
          </p>
        )}
        {/* Not after an event that failed: what the shop asks for itself goes the same way, and can fail for the same reason. */}
        {(isThin || !refusedAt) && <p>Orders catch up by themselves: every 15 minutes, the shop asks Stripe what happened. With a restricted key, that needs the right to read Events.</p>}
      </div>
    </Notice>
  )
}

/** Something to type or to look for, as it is written. */
const Code = ({ children }: { children: string }) => <code className="font-mono text-[0.92em]">{children}</code>
