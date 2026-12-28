import { api } from '@webshop/shared'
import type { Config } from '../config.ts'
import { toShopConfigDTO } from '../models/shop/shopConfig.mapper.ts'
import type { ApiRouter } from './apiRouter.ts'

export function addShopEndpoints(router: ApiRouter, config: Config): void {
  router.handle(api.shop.config, async () => toShopConfigDTO(config))
}
