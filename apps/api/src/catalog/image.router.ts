import { idSchema, IMAGE_SIZES, MAX_IMAGE_BYTES, type ImageSize } from '@webshop/contracts'
import { Router, raw } from 'express'
import { ObjectId } from 'mongodb'
import { Errors } from '../errors.ts'
import type { Services } from '../services.ts'

const isSize = (text: string): text is ImageSize => Object.hasOwn(IMAGE_SIZES, text)

/** Pictures are not JSON, so they are not part of the endpoints in `@webshop/contracts`. */
export function createImageRouter({ images }: Services): Router {
  const router = Router()

  router.get('/api/images/:id/:size', async (req, res) => {
    const { id, size } = req.params
    if (!idSchema.safeParse(id).success || !isSize(size)) throw Errors.imageNotFound()
    const image = await images.read(new ObjectId(id), size)
    res.type('image/webp').setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    res.send(image)
  })

  router.post(
    '/api/admin/images',
    // Before the body is read, so that a stranger cannot make the server load it.
    (req, _res, next) => next(!req.user ? Errors.notSignedIn() : req.user.role !== 'admin' ? Errors.notAllowed() : undefined),
    raw({ type: () => true, limit: MAX_IMAGE_BYTES }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw Errors.imageNotReadable()
      res.json(await images.add(req.body))
    },
  )

  return router
}
