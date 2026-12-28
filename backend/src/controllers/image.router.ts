import { idSchema, IMAGE_SIZES, type ImageSize } from '@webshop/shared'
import { Router, raw, type ErrorRequestHandler } from 'express'
import { ObjectId } from 'mongodb'
import { Errors } from '../errors.ts'
import type { Services } from '../services.ts'
import type { PictureSettings } from '../settings/pictures.ts'

const isSize = (text: string): text is ImageSize => Object.hasOwn(IMAGE_SIZES, text)

/** The body parser has the same error for every body that is too large. Here it is a picture. */
const nameTooLarge: ErrorRequestHandler = (error: unknown, _req, _res, next) =>
  next(error instanceof Error && 'type' in error && error.type === 'entity.too.large' ? Errors.imageTooLarge() : error)

/**
 * Pictures are not JSON, so they are not part of the endpoints in `@webshop/shared`. This router stands before the sessions: every
 * cache may keep a picture, so its answer must never carry the cookie of somebody.
 */
export function createImageRouter({ images }: Services): Router {
  const router = Router()

  router.get('/api/images/:id/:size', async (req, res) => {
    const { id, size } = req.params
    if (!idSchema.safeParse(id).success || !isSize(size)) throw Errors.imageNotFound()
    const image = await images.read(new ObjectId(id), size)
    res.type('image/webp').setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    res.send(image)
  })

  return router
}

/** Stands behind the sessions, because only admins add pictures. */
export function createImageUploadRouter({ images }: Services, { maxMb }: PictureSettings): Router {
  const router = Router()

  router.post(
    '/api/admin/images',
    // Before the body is read, so that a stranger cannot make the server load it.
    (req, _res, next) => next(!req.user ? Errors.notSignedIn() : req.user.role !== 'admin' ? Errors.notAllowed() : undefined),
    raw({ type: () => true, limit: maxMb * 1024 * 1024 }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw Errors.imageNotReadable()
      res.json(await images.add(req.body))
    },
  )
  router.use('/api/admin/images', nameTooLarge)

  return router
}
