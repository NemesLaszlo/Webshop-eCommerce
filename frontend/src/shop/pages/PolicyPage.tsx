import { useQuery } from '@tanstack/react-query'
import { api, POLICY_TITLES, type PolicySlug } from '@webshop/shared'
import { History } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { read, usePolicyVersions } from '../../api/queries.ts'
import { focusMain } from '../../lib/focus.ts'
import { formatDate } from '../../lib/format.ts'
import { Notice, TextLink } from '../../ui/controls.tsx'
import { Loaded, PageHeading } from '../../ui/page.tsx'
import { PolicyText } from '../../ui/PolicyText.tsx'
import { CARD } from '../../ui/styles.ts'

/** A page that the admins of the shop wrote. With `?version=2` in the address, it is the text that an older order names. */
export function PolicyPage({ slug }: { slug: PolicySlug }) {
  const [params] = useSearchParams()
  const page = useQuery(read(api.pages.get, { params: { slug }, query: { version: params.get('version') ?? undefined } }))
  const hasCurrent = usePolicyVersions()[slug] !== undefined
  return (
    <Loaded query={page}>
      {({ text, version, publishedAt, isCurrent }) => (
        <div className="mx-auto max-w-3xl">
          <PageHeading title={POLICY_TITLES[slug]} />
          {!isCurrent && (
            <Notice look={{ tone: 'amber', icon: History }} className="mb-4">
              <p>
                This is version {version}, of {formatDate(publishedAt)}. It is kept for the orders that were placed under it.{' '}
                {/* The link disappears with the note, so the focus goes to the page. */}
                {hasCurrent && <TextLink to={`/${slug}`} onClick={focusMain} className="text-amber!">Read the current version</TextLink>}
              </p>
            </Notice>
          )}
          <div className={`${CARD} p-4 sm:p-8`}>
            <PolicyText text={text} />
            <p className="mt-8 border-t border-line pt-4 text-sm text-muted">Version {version}, published on {formatDate(publishedAt)}</p>
          </div>
        </div>
      )}
    </Loaded>
  )
}
