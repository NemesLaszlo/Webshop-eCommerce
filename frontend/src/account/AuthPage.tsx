import type { ReactNode } from 'react'
import { PageTitle } from '../ui/page.tsx'
import { CARD, TITLE } from '../ui/styles.ts'

/** The narrow page around the forms to sign in and what belongs to it. */
export function AuthPage({ title, children, below }: { title: string; children: ReactNode; below?: ReactNode }) {
  return (
    <div className="mx-auto max-w-sm">
      <PageTitle>{title}</PageTitle>
      <h1 className={`${TITLE} mb-5`}>{title}</h1>
      <div className={`${CARD} p-5`}>{children}</div>
      {below && <p className="mt-4 text-center text-sm">{below}</p>}
    </div>
  )
}
