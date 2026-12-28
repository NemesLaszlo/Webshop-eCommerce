import type { ReactNode } from 'react'
import { PageHeading } from '../../ui/page.tsx'
import { CARD } from '../../ui/styles.ts'

/** The narrow page around the forms to sign in and what belongs to it. */
export function AuthPage({ title, children, below }: { title: string; children: ReactNode; below?: ReactNode }) {
  return (
    <div className="mx-auto max-w-sm">
      <PageHeading title={title} />
      <div className={`${CARD} p-5 sm:p-6`}>{children}</div>
      {below && <p className="mt-4 text-sm">{below}</p>}
    </div>
  )
}
