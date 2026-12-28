import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { toAdminOrderDTO, toOrderDTO } from '../models/orders/order.mapper.ts'
import type { Services } from '../services.ts'
import type { ApiRouter } from './apiRouter.ts'

export function addPaymentEndpoints(router: ApiRouter, { adminPayments, payments, refunds }: Services): void {
  router.handle(api.orders.startPayment, ({ params }, { user }) => payments.start(new ObjectId(params.id), user.id))
  router.handle(api.orders.refreshPayment, async ({ params }, { user }) => toOrderDTO(await payments.refresh(new ObjectId(params.id), user.id)))

  router.handle(api.admin.orderPayment, ({ params }, { user }) => adminPayments.get(new ObjectId(params.id), user.id))
  router.handle(api.admin.refundOrder, async ({ params, body }, { user }) => toAdminOrderDTO(await refunds.refund(new ObjectId(params.id), body, user.name)))
  router.handle(api.admin.settleRefund, async ({ params, body }, { user }) => toAdminOrderDTO(await refunds.recordOutside(new ObjectId(params.id), body, user.name)))
}
