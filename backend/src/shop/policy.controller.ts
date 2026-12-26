import { api } from '@webshop/shared'
import type { ApiRouter } from '../http/apiRouter.ts'
import type { Services } from '../services.ts'

export function addPolicyEndpoints(router: ApiRouter, { policies }: Services): void {
  router.handle(api.pages.list, () => policies.list())
  router.handle(api.pages.get, ({ params, query }) => policies.get(params.slug, query.version))

  router.handle(api.admin.pages, () => policies.listForAdmin())
  router.handle(api.admin.page, ({ params }) => policies.getForAdmin(params.slug))
  router.handle(api.admin.publishPage, ({ params, body }, { user }) => policies.publish(params.slug, body, user.name))
}
