import type { ReactNode } from 'react'

/** One line of a `dl` on the page of an order. */
export const DetailRow = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-4"><dt className="text-muted">{name}</dt><dd className="tabular-nums [overflow-wrap:anywhere]">{children}</dd></div>
)
