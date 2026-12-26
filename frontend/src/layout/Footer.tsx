import { useConfig, useUser } from '../api/queries.ts'
import { countryName, LOCALE, useMoney } from '../lib/format.ts'
import { TextLink } from '../ui/controls.tsx'
import { HEADING } from '../ui/styles.ts'

/** Up to this many, the countries are named. All of them are in the checkout. */
const MAX_NAMED_COUNTRIES = 12
const listFormat = new Intl.ListFormat(LOCALE)

/** What everybody wants to know before they buy, from the settings of the shop. */
export function Footer() {
  const { name, countries, shippingFee, freeShippingFrom, taxPercent } = useConfig()
  const money = useMoney()
  const user = useUser()
  const shipping = shippingFee === 0 || freeShippingFrom === 0 ? 'Shipping is free.'
    : `Shipping costs ${money(shippingFee)} for each order${freeShippingFrom === null ? '' : `, and nothing from ${money(freeShippingFrom)}`}.`
  const links = [['/', 'All products'], ['/cart', 'Your cart'], user ? ['/orders', 'Your orders'] : ['/login', 'Sign in']] as const
  return (
    <footer className="border-t border-line bg-sunken">
      <div className="mx-auto grid max-w-6xl gap-x-10 gap-y-7 px-4 py-9 text-sm sm:grid-cols-[1fr_1.5fr_auto]">
        <div className="min-w-0">
          <h2 className={`${HEADING} [overflow-wrap:anywhere]`}>{name}</h2>
          {taxPercent > 0 && <p className="mt-2 text-muted">All prices include tax.</p>}
        </div>
        <div className="min-w-0">
          <h2 className={HEADING}>Shipping</h2>
          <p className="mt-2 text-muted">{shipping}</p>
          <p className="mt-1 text-muted">
            {countries.length > MAX_NAMED_COUNTRIES ? `We ship to ${countries.length} countries.` : `We ship to ${listFormat.format(countries.map(countryName).sort((a, b) => a.localeCompare(b)))}.`}
          </p>
        </div>
        <nav aria-label="Footer" className="sm:-mt-1">
          <ul>
            {links.map(([to, text]) => <li key={to}><TextLink to={to} className="inline-flex min-h-8 items-center pointer-coarse:min-h-11">{text}</TextLink></li>)}
          </ul>
        </nav>
      </div>
    </footer>
  )
}
