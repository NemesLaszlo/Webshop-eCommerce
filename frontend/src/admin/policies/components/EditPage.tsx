import { useQuery } from '@tanstack/react-query'
import { api, POLICY_TITLES, type PolicySlug } from '@webshop/shared'
import { read } from '../../../api/queries.ts'
import { Loaded, PageHeading } from '../../../ui/page.tsx'
import { PageEditor } from './PageEditor.tsx'
import { PolicyWarning } from './PolicyWarning.tsx'

export function EditPage({ slug }: { slug: PolicySlug }) {
  const page = useQuery(read(api.admin.page, { params: { slug } }))
  return (
    <>
      <PageHeading title={POLICY_TITLES[slug]} />
      <div className="-mt-3 mb-5"><PolicyWarning /></div>
      <Loaded query={page}>{(current) => <PageEditor current={current} />}</Loaded>
    </>
  )
}
