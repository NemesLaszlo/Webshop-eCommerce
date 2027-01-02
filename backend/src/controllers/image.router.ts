import { idSchema, IMAGE_SIZES, type ImageSize } from '@webshop/shared'
import { Router, raw, type ErrorRequestHandler, type RequestHandler } from 'express'
import { ObjectId } from 'mongodb'
import { z } from 'zod'
import { Errors } from '../errors.ts'
import type { Services } from '../services.ts'
import { LARGEST_PART, type PictureSettings } from '../settings/pictures.ts'

const isSize = (text: string): text is ImageSize => Object.hasOwn(IMAGE_SIZES, text)

const partParams = z.object({ id: idSchema, index: z.string().regex(/^\d{1,4}$/).transform(Number) })

/** The body parser has the same error for every body that is too large. Only the address says what it was. */
const nameTooLarge = (toError: () => Error): ErrorRequestHandler => (error: unknown, _req, _res, next) =>
  next(error instanceof Error && 'type' in error && error.type === 'entity.too.large' ? toError() : error)

/** Stands before the body is read, so that a stranger cannot make the server load it. */
const adminsOnly: RequestHandler = (req, _res, next) =>
  next(!req.user ? Errors.notSignedIn() : req.user.role !== 'admin' ? Errors.notAllowed() : undefined)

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

/** Stands behind the sessions, because only admins add pictures. The pages send them in parts, and another client may send one whole. */
export function createImageUploadRouter({ images, uploads }: Services, { maxMb }: PictureSettings): Router {
  const router = Router()

  router.post(
    '/api/admin/images',
    adminsOnly,
    raw({ type: () => true, limit: maxMb * 1024 * 1024 }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw Errors.imageNotReadable()
      res.json(await images.add(req.body))
    },
  )

  router.put(
    '/api/admin/images/uploads/:id/parts/:index',
    adminsOnly,
    // Not the size from the settings: an upload keeps the one it started with.
    raw({ type: () => true, limit: LARGEST_PART }),
    async (req, res) => {
      const { data: part } = partParams.safeParse(req.params)
      if (!part || !Buffer.isBuffer(req.body)) throw Errors.uploadPartInvalid()
      await uploads.savePart(new ObjectId(part.id), part.index, req.body)
      res.status(204).end()
    },
  )

  router.use('/api/admin/images/uploads', nameTooLarge(Errors.uploadPartInvalid))
  router.use('/api/admin/images', nameTooLarge(Errors.imageTooLarge))

  return router
}
