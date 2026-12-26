import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import type { ApiRouter } from '../http/apiRouter.ts'
import type { Services } from '../services.ts'
import { toAdminOrderDTO, toOrderDTO } from './order.mapper.ts'

export function addOrderEndpoints(router: ApiRouter, { adminPayments, orders, overview, payments, refunds, store, withdrawals }: Services): void {
  router.handle(api.orders.quote, ({ body }) => orders.quote(body.items))
  router.handle(api.orders.create, async ({ body }, { user }) => toOrderDTO(await orders.create(user, body)))
  router.handle(api.orders.list, ({ query }, { user }) => orders.queryOwn(user, query))
  router.handle(api.orders.get, async ({ params }, { user }) => toOrderDTO(await store.getOwn(new ObjectId(params.id), user.id)))
  router.handle(api.orders.startPayment, ({ params }, { user }) => payments.start(new ObjectId(params.id), user.id))
  router.handle(api.orders.refreshPayment, async ({ params }, { user }) => toOrderDTO(await payments.refresh(new ObjectId(params.id), user.id)))
  router.handle(api.orders.cancel, async ({ params }, { user }) => toOrderDTO(await orders.cancel(user, new ObjectId(params.id))))
  router.handle(api.orders.withdraw, async ({ params, body }, { user }) => toOrderDTO(await withdrawals.withdraw(user, new ObjectId(params.id), body)))
  router.handle(api.orders.withdrawByNumber, ({ body }, { ip }) => withdrawals.withdrawByNumber(body, ip))

  router.handle(api.admin.overview, () => overview.get())
  router.handle(api.admin.orders, ({ query }) => orders.query(query))
  router.handle(api.admin.order, async ({ params }) => toAdminOrderDTO(await store.get(new ObjectId(params.id))))
  router.handle(api.admin.orderPayment, ({ params }, { user }) => adminPayments.get(new ObjectId(params.id), user.id))
  router.handle(api.admin.shipOrder, async ({ params, body }, { user }) => toAdminOrderDTO(await orders.ship(new ObjectId(params.id), body, user.name)))
  router.handle(api.admin.deliverOrder, async ({ params }, { user }) => toAdminOrderDTO(await orders.deliver(new ObjectId(params.id), user.name)))
  router.handle(api.admin.refundOrder, async ({ params, body }, { user }) => toAdminOrderDTO(await refunds.refund(new ObjectId(params.id), body, user.name)))
  router.handle(api.admin.settleRefund, async ({ params, body }, { user }) => toAdminOrderDTO(await refunds.recordOutside(new ObjectId(params.id), body, user.name)))
  router.handle(api.admin.closeWithdrawal, async ({ params, body }, { user }) => toAdminOrderDTO(await withdrawals.close(new ObjectId(params.id), body, user.name)))
}
