import { useQuery } from '@tanstack/react-query'
import { api, ORDER_STATUSES, type OrderStatus } from '@webshop/shared'
import { readPage } from '../../../api/queries.ts'
import { useFilters } from '../../../hooks/useFilters.ts'
import { readSearch } from '../../../lib/address.ts'
import { STATUS_NAMES } from '../../../lib/format.ts'
import { Checkbox } from '../../../ui/fields.tsx'
import { PageHeading } from '../../../ui/page.tsx'
import { Select, type SelectOption } from '../../../ui/Select.tsx'
import { SearchForm } from '../../../ui/shopParts.tsx'
import { Listing } from '../../components/Listing.tsx'
import { Table } from '../../components/Table.tsx'
import { OrderRow } from '../components/OrderRow.tsx'

const OPTIONS: SelectOption<OrderStatus | ''>[] = [{ value: '', label: 'Every status' }, ...ORDER_STATUSES.map((value) => ({ value, label: STATUS_NAMES[value] }))]
const COLUMNS = [{ title: 'Order' }, { title: 'Customer' }, { title: 'Date' }, { title: 'Status' }, { title: 'Total', isNumber: true }]

export function Component() {
  const { get, page, set } = useFilters()
  const search = readSearch(get)
  // Somebody can write anything into the address.
  const status = ORDER_STATUSES.find((name) => name === get('status'))
  const isAttentionOnly = get('needsAttention') === 'true'
  const isToShipOnly = get('toShip') === 'true'
  const orders = useQuery(readPage(api.admin.orders, { query: { page, pageSize: 20, search, status, ...(isAttentionOnly && { needsAttention: 'true' }), ...(isToShipOnly && { toShip: 'true' }) } }))
  return (
    <>
      <PageHeading title="Orders" />
      <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-3">
        <SearchForm label="Number, name or email" value={search} onSearch={(text) => set({ search: text })} className="min-w-0 flex-[1_1_16rem]" />
        <Select label="Status" isLabelHidden value={status ?? ''} options={OPTIONS} onChange={(value) => set({ status: value })} className="flex-[1_1_12rem] sm:max-w-56" />
        <Checkbox label="Only what needs attention" value={isAttentionOnly} onChange={(isOn) => set({ needsAttention: isOn ? 'true' : '' })} />
        <Checkbox label="Only what has to be shipped" value={isToShipOnly} onChange={(isOn) => set({ toShip: isOn ? 'true' : '' })} />
      </div>
      <Listing
        query={orders} one="order" isFiltered={Boolean(search || status || isAttentionOnly || isToShipOnly)}
        onReset={() => set(orders.data?.totalCount ? {} : { search: '', status: '', needsAttention: '', toShip: '' })}
      >
        {(items) => <Table label="Orders" columns={COLUMNS}>{items.map((order) => <OrderRow key={order.id} order={order} />)}</Table>}
      </Listing>
    </>
  )
}
