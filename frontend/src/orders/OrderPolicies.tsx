import { ORDER_POLICY_SLUGS, POLICY_TITLES, type OrderDTO } from '@webshop/shared'
import { OutsideLink } from '../ui/controls.tsx'

/** Links to the versions of Terms and Returns that an order was placed under. Nothing when it names none, as an order from before these pages. */
export function OrderPolicies({ policies }: Pick<OrderDTO, 'policies'>) {
  const named = ORDER_POLICY_SLUGS.flatMap((slug) => (policies?.[slug] ? [{ slug, version: policies[slug] }] : []))
  if (named.length === 0) return null
  return (
    <p className="flex justify-between gap-x-4 text-sm">
      <span className="shrink-0">Placed under</span>
      <span className="flex flex-wrap justify-end gap-x-4">
        {named.map(({ slug, version }) => <OutsideLink key={slug} href={`/${slug}?version=${version}`}>{POLICY_TITLES[slug]}, version {version}</OutsideLink>)}
      </span>
    </p>
  )
}
