import { useQuery } from '@tanstack/react-query'
import { api } from '@webshop/shared'
import { useState } from 'react'
import { ApiError, call, hasCode } from '../../api/client.ts'
import { readPage, useRefresh } from '../../api/queries.ts'
import { useFilters } from '../../hooks/useFilters.ts'
import { readSearch } from '../../lib/address.ts'
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx'
import { PageHeading } from '../../ui/page.tsx'
import { SearchForm } from '../../ui/shopParts.tsx'
import { Listing } from '../components/Listing.tsx'
import { Table } from '../components/Table.tsx'
import type { Change } from './userChanges.ts'
import { UserRow } from './UserRow.tsx'

const COLUMNS = [{ title: 'Name' }, { title: 'Role' }, { title: 'Status' }, { title: 'Since' }, { title: 'Actions', isNumber: true }]

export function Component() {
  const { get, page, set } = useFilters()
  const search = readSearch(get)
  const users = useQuery(readPage(api.admin.users, { query: { page, pageSize: 20, search } }))
  const refresh = useRefresh()
  const [change, setChange] = useState<Change>()

  const save = async ({ user, to }: Change) => {
    await call(api.admin.updateUser, { params: { id: user.id }, body: to }).catch((error: unknown) => {
      if (!hasCode(error, 'generic.not_found')) throw error
      void refresh(api.admin.users)
      throw new ApiError('generic.not_found', 'This account was deleted in the meantime.')
    })
    await refresh(api.admin.users)
    setChange(undefined)
  }
  return (
    <>
      <PageHeading title="Users" />
      <SearchForm label="Name or email" value={search} onSearch={(text) => set({ search: text })} className="mb-5 max-w-md" />
      <Listing query={users} one="user" isFiltered={Boolean(search)} onReset={() => set(users.data?.totalCount ? {} : { search: '' })}>
        {(items) => <Table label="Users" columns={COLUMNS}>{items.map((user) => <UserRow key={user.id} user={user} onChange={setChange} />)}</Table>}
      </Listing>
      {change && (
        <ConfirmDialog
          title={change.title} action={change.action} look={change.isDangerous ? 'danger' : 'primary'} onConfirm={() => save(change)} onClose={() => setChange(undefined)}
        >
          <p>{change.text}</p>
        </ConfirmDialog>
      )}
    </>
  )
}
