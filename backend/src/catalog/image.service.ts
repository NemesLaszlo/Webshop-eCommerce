import { IMAGE_SIZES, type ImageDTO, type ImageSize } from '@webshop/shared'
import { Binary, ObjectId } from 'mongodb'
import sharp from 'sharp'
import type { Database } from '../database/database.ts'
import { Errors } from '../errors.ts'

/** Refuses small files that unpack to enormous pictures. */
const MAX_PIXELS = 50_000_000
/** The message of `image.not_readable` names them. */
const FORMATS = ['jpeg', 'png', 'webp']
/** A picture that no product uses may belong to a form that is still open. */
const UNUSED_AFTER = 24 * 60 * 60_000

/**
 * Pictures are stored in the database. They are small after the conversion, every server sees them, and one backup holds everything.
 */
export class ImageService {
  private readonly database: Database

  constructor(database: Database) {
    this.database = database
  }

  /**
   * The upload is decoded and written again as WebP. What is stored was made here, so a file that only pretends to be a picture, or
   * hides something in one, does not get through. The place where a photo was taken is removed as well.
   */
  async add(upload: Buffer): Promise<ImageDTO> {
    const convert = async (width: number) => {
      const image = sharp(upload, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      const { format } = await image.metadata()
      if (!format || !FORMATS.includes(format)) throw new Error(`The format ${format} is not allowed`)
      return new Binary(await image.rotate().resize({ width, height: width, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer())
    }
    const _id = new ObjectId()
    try {
      const small = await convert(IMAGE_SIZES.small)
      const large = await convert(IMAGE_SIZES.large)
      await this.database.images.insertOne({ _id, small, large, usedAt: new Date() })
    } catch (error) {
      // Everything that sharp throws comes from the file.
      if (error instanceof Error && error.constructor === Error) throw Errors.imageNotReadable(error)
      throw error
    }
    return { id: _id.toHexString() }
  }

  async read(id: ObjectId, size: ImageSize): Promise<Buffer> {
    const image = await this.database.images.findOne({ _id: id }, { projection: { [size]: 1 } })
    if (!image) throw Errors.imageNotFound()
    return Buffer.from(image[size].buffer)
  }

  /** For a product that is about to be saved with them. Until then, `deleteUnused` leaves them alone. Throws when one does not exist. */
  async reserve(ids: ObjectId[]): Promise<void> {
    const { matchedCount } = await this.database.images.updateMany({ _id: { $in: ids } }, { $set: { usedAt: new Date() } })
    if (matchedCount !== ids.length) throw Errors.imageNotFound()
  }

  /** Deletes pictures that neither a product nor an order shows. */
  async deleteUnused(): Promise<void> {
    const used: unknown[] = await this.database.products.distinct('imageIds')
    used.push(...(await this.database.orders.distinct('lines.imageId') as unknown[]))
    await this.database.images.deleteMany({
      usedAt: { $lt: new Date(Date.now() - UNUSED_AFTER) }, _id: { $nin: used.filter((id) => id instanceof ObjectId) },
    })
  }
}
