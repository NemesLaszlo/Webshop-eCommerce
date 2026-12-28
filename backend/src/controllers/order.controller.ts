import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { toAdminOrderDTO, toOrderDTO } from '../models/orders/order.mapper.ts'
import type { Services } from '../services.ts'
import type { ApiRouter } from './apiRouter.ts'

export function addOrderEndpoints(router: ApiRouter, { orders, store, withdrawals }: Services): void {
  router.handle(api.orders.quote, ({ body }) => orders.quote(body.items))
  router.handle(api.orders.create, async ({ body }, { user }) => toOrderDTO(await orders.create(user, body)))
  router.handle(api.orders.list, ({ query }, { user }) => orders.queryOwn(user, query))
  router.handle(api.orders.get, async ({ params }, { user }) => toOrderDTO(await store.getOwn(new ObjectId(params.id), user.id)))
  router.handle(api.orders.cancel, async ({ params }, { user }) => toOrderDTO(await orders.cancel(user, new ObjectId(params.id))))
  router.handle(api.orders.withdraw, async ({ params, body }, { user }) => toOrderDTO(await withdrawals.withdraw(user, new ObjectId(params.id), body)))
  router.handle(api.orders.withdrawByNumber, ({ body }, { ip }) => withdrawals.withdrawByNumber(body, ip))

  router.handle(api.admin.orders, ({ query }) => orders.query(query))
  router.handle(api.admin.order, async ({ params }) => toAdminOrderDTO(await store.get(new ObjectId(params.id))))
  router.handle(api.admin.shipOrder, async ({ params, body }, { user }) => toAdminOrderDTO(await orders.ship(new ObjectId(params.id), body, user.name)))
  router.handle(api.admin.deliverOrder, async ({ params }, { user }) => toAdminOrderDTO(await orders.deliver(new ObjectId(params.id), user.name)))
  router.handle(api.admin.closeWithdrawal, async ({ params, body }, { user }) => toAdminOrderDTO(await withdrawals.close(new ObjectId(params.id), body, user.name)))
}
