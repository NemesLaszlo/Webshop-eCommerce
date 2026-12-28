import { useQuery } from '@tanstack/react-query'
import { api } from '@webshop/shared'
import { read } from '../../../api/queries.ts'
import { Loaded, PageHeading } from '../../../ui/page.tsx'
import { Table } from '../../components/Table.tsx'
import { PageRow } from '../components/PageRow.tsx'
import { PolicyWarning } from '../components/PolicyWarning.tsx'

const COLUMNS = [{ title: 'Page' }, { title: 'Status' }, { title: 'Last change' }]

export function Component() {
  const pages = useQuery(read(api.admin.pages, {}))
  return (
    <>
      <PageHeading title="Pages" />
      <div className="-mt-3 mb-5"><PolicyWarning /></div>
      <Loaded query={pages}>{(items) => <Table label="Pages" columns={COLUMNS}>{items.map((page) => <PageRow key={page.slug} page={page} />)}</Table>}</Loaded>
    </>
  )
}
