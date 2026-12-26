import type { UseQueryResult } from '@tanstack/react-query'
import type { PageDTO } from '@webshop/shared'
import { useId, type ReactNode, type Ref } from 'react'
import { useSearchParams } from 'react-router'
import { hasCode } from '../api/client.ts'
import { useConfig } from '../api/queries.ts'
import { Button, ButtonLink } from './controls.tsx'
import { CARD, TITLE } from './styles.ts'

/** The title of the browser tab. */
export function PageTitle({ children }: { children: string }) {
  const { name } = useConfig()
  return <title>{`${children} – ${name}`}</title>
}

export function PageHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <PageTitle>{title}</PageTitle>
      <h1 className={TITLE}>{title}</h1>
      {children}
    </div>
  )
}

/** A card with a heading. */
export function Section({ title, isTitleHidden = false, headingRef, className = '', children }: {
  title: ReactNode
  /** Only for screen readers, where the content explains itself. */
  isTitleHidden?: boolean
  /** For a heading that takes the focus when the content below it changes. */
  headingRef?: Ref<HTMLHeadingElement>
  className?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${CARD} min-w-0 p-4 sm:p-5 ${className}`}>
      <h2 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined} className={isTitleHidden ? 'sr-only' : 'mb-3 scroll-mt-4 font-semibold outline-none'}>{title}</h2>
      {children}
    </section>
  )
}

/** Shows what was loaded, or that it is loading, or why it could not be loaded. */
export function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>
  if (query.error) return <LoadError error={query.error} onRetry={() => void query.refetch()} />
  return <Loading />
}

export function Loading() {
  // It appears only when loading takes long enough to notice.
  return <p role="status" className="animate-[fade_0.2s_0.4s_both] py-16 text-center text-sm text-muted">Loading…</p>
}

function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const isMissing = hasCode(error, 'product.not_found', 'order.not_found', 'generic.not_found', 'generic.invalid_input')
  if (isMissing) return <NotFound />
  return (
    <Empty title="This could not be loaded" text={error.message}>
      <Button onClick={onRetry}>Try again</Button>
    </Empty>
  )
}

export function Empty({ title, text, heading: Heading = 'h2', children }: {
  title: string
  text?: string
  /** `h1` when nothing else is on the page. */
  heading?: 'h1' | 'h2'
  children?: ReactNode
}) {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <Heading className="text-lg font-semibold">{title}</Heading>
      {text && <p className="mt-2 text-sm text-muted">{text}</p>}
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  )
}

/** For a page number behind the last page, as in an old link. */
export const PastTheEnd = ({ onFirst }: { onFirst: () => void }) => <Empty title="This page is empty"><Button onClick={onFirst}>To the first page</Button></Empty>

export function NotFound() {
  return (
    <>
      <PageTitle>Not found</PageTitle>
      <Empty heading="h1" title="There is nothing here" text="The address may be wrong, or the page is gone.">
        <ButtonLink to="/">Browse products</ButtonLink>
      </Empty>
    </>
  )
}

/** The page number is in the address, so that Back works and a page can be shared. */
export function Pagination({ page, keepsScroll = false }: {
  page: Pick<PageDTO<unknown>, 'page' | 'pageSize' | 'totalCount'>
  /** For a list in the middle of a page, which scrolls to its own start. */
  keepsScroll?: boolean
}) {
  const [params, setParams] = useSearchParams()
  const pageCount = Math.ceil(page.totalCount / page.pageSize)
  if (pageCount < 2) return null
  const go = (to: number) => {
    const next = new URLSearchParams(params)
    if (to === 1) next.delete('page')
    else next.set('page', String(to))
    setParams(next, { preventScrollReset: keepsScroll })
  }
  return (
    <nav aria-label="Pages" className="mt-8 flex items-center justify-center gap-4 text-sm">
      <Button disabled={page.page <= 1} onClick={() => go(page.page - 1)}>Previous</Button>
      <span className="tabular-nums">Page {page.page} of {pageCount}</span>
      <Button disabled={page.page >= pageCount} onClick={() => go(page.page + 1)}>Next</Button>
    </nav>
  )
}
