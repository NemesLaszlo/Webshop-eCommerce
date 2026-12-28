import { useQuery } from '@tanstack/react-query'
import { api } from '@webshop/shared'
import { read } from '../../api/queries.ts'
import { Loaded, PageHeading } from '../../ui/page.tsx'
import { Overview } from './Overview.tsx'

export function Component() {
  const overview = useQuery(read(api.admin.overview, {}))
  return (
    <>
      <PageHeading title="Overview" />
      <Loaded query={overview}>{(data) => <Overview overview={data} />}</Loaded>
    </>
  )
}
