import type { ReactNode } from 'react'
import { CARD } from '../ui/styles.ts'

export const AccountSection = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section aria-labelledby={id} className={`${CARD} p-4 sm:p-5`}>
    <h2 id={id} className="mb-4 text-lg font-semibold">{title}</h2>
    {children}
  </section>
)
