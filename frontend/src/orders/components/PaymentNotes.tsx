import { Clock, FlaskConical, Landmark, Lock, type LucideIcon } from 'lucide-react'
import { useConfig } from '../../api/queries.ts'
import { Notice } from '../../ui/controls.tsx'

const NOTES: [LucideIcon, string][] = [
  [Lock, 'Stripe handles the payment. We never see your card number.'],
  [Landmark, 'You are charged when you pay. Your bank may ask you to approve it, and a direct debit takes a few days.'],
  [Clock, 'If you do not pay in time, we cancel the order and you are not charged.'],
]

/** What somebody may want to know before they pay. Until when they can pay is said above the form. */
export function PaymentNotes() {
  const { stripePublishableKey } = useConfig()
  return (
    <>
      {stripePublishableKey.startsWith('pk_test_') && <TestCards />}
      <ul className="space-y-2.5 text-sm text-muted">
        {NOTES.map(([Icon, text]) => <li key={text} className="flex gap-2.5"><Icon size={16} aria-hidden className="mt-0.5 shrink-0" />{text}</li>)}
      </ul>
    </>
  )
}

/** From https://docs.stripe.com/testing */
const TEST_CARDS = [['4242 4242 4242 4242', 'works'], ['4000 0025 0000 3155', 'needs approval'], ['4000 0000 0000 0002', 'is declined']] as const

function TestCards() {
  return (
    // scripts/screenshots.ts finds it by its label, and takes it out of the pictures.
    <div role="note" aria-label="Test cards">
      <Notice look={{ tone: 'blue', icon: FlaskConical }}>
        <p className="font-semibold">This shop is in test mode, so no money moves</p>
        <p className="mt-1">Use one of these card numbers with any future date and any security code.</p>
        <dl className="mt-2 space-y-1">
          {TEST_CARDS.map(([number, result]) => <div key={number} className="flex flex-col sm:flex-row sm:gap-x-3"><dt className="font-medium whitespace-nowrap tabular-nums">{number}</dt><dd>{result}</dd></div>)}
        </dl>
      </Notice>
    </div>
  )
}
