import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import type { Services } from '../services.ts'
import type { ApiRouter } from './apiRouter.ts'

export function addCatalogEndpoints(router: ApiRouter, { catalog, products, reviews, uploads }: Services): void {
  router.handle(api.catalog.products, ({ query }) => catalog.query(query))
  router.handle(api.catalog.product, ({ params }) => catalog.get(params.slug))
  router.handle(api.catalog.categories, () => catalog.categories())

  router.handle(api.catalog.reviews, ({ params, query }) => reviews.query(new ObjectId(params.id), query))
  router.handle(api.catalog.ownReview, ({ params }, { user }) => reviews.getOwn(new ObjectId(params.id), user))
  router.handle(api.catalog.saveReview, ({ params, body }, { user }) => reviews.save(new ObjectId(params.id), user, body))
  router.handle(api.admin.reviews, ({ params, query }) => reviews.queryAny(new ObjectId(params.id), query))
  router.handle(api.admin.deleteReview, ({ params }) => reviews.delete(new ObjectId(params.id)))

  router.handle(api.admin.products, ({ query }) => products.query(query))
  router.handle(api.admin.product, ({ params }) => products.get(new ObjectId(params.id)))
  router.handle(api.admin.createProduct, ({ body }) => products.create(body))
  router.handle(api.admin.updateProduct, ({ params, body }) => products.update(new ObjectId(params.id), body))
  router.handle(api.admin.adjustStock, ({ params, body }) => products.adjustStock(new ObjectId(params.id), body))

  // The parts are not JSON: `createImageUploadRouter` takes them.
  router.handle(api.admin.startUpload, ({ body }) => uploads.start(body.size))
  router.handle(api.admin.finishUpload, ({ params }) => uploads.finish(new ObjectId(params.id)))
}
