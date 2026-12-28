import { api } from '@webshop/shared'
import type { Services } from '../services.ts'
import type { ApiRouter } from './apiRouter.ts'

export function addOverviewEndpoints(router: ApiRouter, { overview }: Services): void {
  router.handle(api.admin.overview, () => overview.get())
}
