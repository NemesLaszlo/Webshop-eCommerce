import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { PageTitle } from '../ui/page.tsx'
import { CARD, TITLE } from '../ui/styles.ts'
import { Disc } from '../ui/toned.tsx'

/** The narrow page around the forms to sign in and what belongs to it. */
export function AuthPage({ title, icon, children, below }: { title: string; icon: LucideIcon; children: ReactNode; below?: ReactNode }) {
  return (
    <div className="mx-auto max-w-sm">
      <PageTitle>{title}</PageTitle>
      <div className="mb-5 flex flex-col items-center gap-3 text-center">
        <Disc look={{ tone: 'green', icon }} size="large" />
        <h1 className={TITLE}>{title}</h1>
      </div>
      <div className={`${CARD} p-5 sm:p-6`}>{children}</div>
      {below && <p className="mt-4 text-center text-sm">{below}</p>}
    </div>
  )
}
