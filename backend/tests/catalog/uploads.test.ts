import { readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { api, imageUrl, uploadPartUrl, type ErrorDTO, type UploadDTO } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.ts'
import { createLog } from '../../src/log.ts'
import { ImageService } from '../../src/services/catalog/image.service.ts'
import { UploadService } from '../../src/services/catalog/upload.service.ts'
import type { FileStore } from '../../src/services/storage/fileStore.ts'
import { createJobs, createServices } from '../../src/services.ts'
import { TestShop, type TestClient } from '../support/shop.ts'

const KB = 1024
const HOUR = 60 * 60_000
const PART = 256 * KB

let shop: TestShop
let admin: TestClient
/** Needs three parts. Noise, because a plain color would be a tiny file. */
let file: Buffer
beforeAll(async () => {
  shop = await TestShop.open({ PICTURE_PART_SIZE: '256kb' })
  admin = await shop.admin()
  const noise = { type: 'gaussian', mean: 128, sigma: 60 } as const
  file = await sharp({ create: { width: 480, height: 480, channels: 3, background: '#336699', noise } }).png().toBuffer()
  expect(Math.ceil(file.length / PART)).toBe(3)
})
afterAll(() => shop[Symbol.asyncDispose]())

const partOf = (content: Buffer, index: number) => new Uint8Array(content.subarray(index * PART, (index + 1) * PART))
const start = async (size = file.length): Promise<UploadDTO> => (await admin.call(api.admin.startUpload, { body: { size } })).data
const finish = (id: string) => admin.call(api.admin.finishUpload, { params: { id } })

/** The status and the code of the answer. */
const put = async (id: string, index: number | string, body: Uint8Array<ArrayBuffer> | null, client = admin) => {
  const response = await client.fetch(uploadPartUrl(id, index as number), { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body })
  return [response.status, response.status === 204 ? undefined : ((await response.json()) as ErrorDTO).code]
}
const sendAll = async (content = file) => {
  const { id, partCount } = await start(content.length)
  for (let index = 0; index < partCount; index++) expect(await put(id, index, partOf(content, index))).toEqual([204, undefined])
  return id
}
const partsOf = async (id: string) =>
  (await readdir(join(shop.folder, 'images/uploads')).catch(() => [])).filter((name) => name.includes(id)).sort()
const uploadOf = (id: string) => shop.database.uploads.findOne({ _id: new ObjectId(id) })
const setAge = (id: string, age: number) => shop.database.uploads.updateOne({ _id: new ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - age) } })
/** As the schedule does it. */
const deleteOld = async () => {
  const job = createJobs(shop.services).find(({ name }) => name === 'delete-old-uploads')
  if (!job) throw new Error('The job is not on the schedule')
  await job.run()
}
/** The service with something else in place of some steps of the storage. */
const serviceWith = (changes: Partial<FileStore>, images = shop.services.images) =>
  new UploadService({ database: shop.database, files: shop.filesWith(changes), images, settings: shop.config.pictures })

describe('a picture in parts', () => {
  it('becomes the same picture as one that is sent whole, and the parts are gone', async () => {
    const { id, partSize, partCount } = await start()
    expect([partSize, partCount]).toEqual([PART, 3])
    // In any order, and one of them twice, because its first answer was lost.
    for (const index of [2, 0, 1, 0]) expect(await put(id, index, partOf(file, index))).toEqual([204, undefined])
    expect(await partsOf(id)).toHaveLength(3)

    const { status, data: image } = await finish(id)
    expect(status).toBe(200)
    expect(await partsOf(id)).toEqual([])
    const { id: whole } = (await (await admin.fetch('/api/admin/images', { method: 'POST', body: new Uint8Array(file) })).json()) as { id: string }
    const [one, other] = await Promise.all([image.id, whole].map(async (each) => Buffer.from(await (await shop.visitor().fetch(imageUrl(each, 'large'))).arrayBuffer())))
    expect(one?.equals(other ?? Buffer.alloc(0))).toBe(true)

    await shop.product({ imageIds: [image.id] })
  })

  it('takes the same part several times at the same moment', async () => {
    const { id } = await start()
    for (let round = 0; round < 10; round++) {
      expect(await Promise.all([0, 0, 0].map((index) => put(id, index, partOf(file, index))))).toEqual(Array(3).fill([204, undefined]))
    }
    expect(await partsOf(id)).toEqual([`${id}-0`])
  })

  it('can reach another server with every part', async () => {
    await using other = await openOther()
    const { id } = await start()
    expect(await put(id, 0, partOf(file, 0))).toEqual([204, undefined])
    for (const index of [1, 2]) {
      const response = await fetch(new URL(uploadPartUrl(id, index), other.url), { method: 'PUT', headers: { cookie: admin.cookie }, body: partOf(file, index) })
      expect(response.status).toBe(204)
    }
    expect((await finish(id)).status).toBe(200)
  })

  it('is refused at the start when it is too large, and exactly as large as allowed is fine', async () => {
    const max = 8 * KB * KB
    expect((await admin.call(api.admin.startUpload, { body: { size: max + 1 } })).error?.code).toBe('image.too_large')
    expect((await start(max)).partCount).toBe(32)
    expect((await admin.call(api.admin.startUpload, { body: { size: 0 } })).error?.code).toBe('generic.invalid_input')
  })

  it('takes no part that is not as long as it has to be', async () => {
    const { id } = await start()
    const [first, last] = [partOf(file, 0), partOf(file, 2)]
    for (const [index, body] of [
      [0, first.slice(1)], [0, new Uint8Array(PART + 1)], [0, last], [0, null], [0, new Uint8Array()], [2, first],
      // Parts that the upload does not have.
      [3, last], [9_999, last], [-1, first], ['x', first], ['0.5', first], [10_000, first],
    ] as const) {
      expect(await put(id, index, body), `${index}, ${body?.length} bytes`).toEqual([400, 'upload.part_invalid'])
    }
    // More than any part can have.
    expect(await put(id, 0, new Uint8Array(20 * KB * KB + 1))).toEqual([400, 'upload.part_invalid'])
    expect(await partsOf(id)).toEqual([])
    expect(await put('0'.repeat(24), 0, first)).toEqual([404, 'upload.not_found'])
  })

  it('is not finished while a part is missing, and goes on with that one', async () => {
    const { id } = await start()
    await put(id, 0, partOf(file, 0))
    await put(id, 2, partOf(file, 2))
    const { status, error } = await finish(id)
    expect([status, error?.code]).toEqual([409, 'upload.incomplete'])
    await put(id, 1, partOf(file, 1))
    expect((await finish(id)).status).toBe(200)
  })

  it('is not made of a part that is too short in the storage, although a JPEG could still be read', async () => {
    const jpeg = await sharp(file).jpeg({ quality: 100 }).toBuffer()
    expect(jpeg.length).toBeGreaterThan(PART)
    const id = await sendAll(jpeg)
    await shop.files.save(`images/uploads/${id}-0`, jpeg.subarray(0, PART / 2))
    const pictures = await shop.database.images.countDocuments()
    const { status, error } = await finish(id)
    expect([status, error?.code]).toEqual([409, 'upload.incomplete'])
    expect(await shop.database.images.countDocuments()).toBe(pictures)
    // Too long and too short by the same amount, so all of them together have the right size.
    await shop.files.save(`images/uploads/${id}-0`, jpeg.subarray(0, PART + 1))
    await shop.files.save(`images/uploads/${id}-1`, jpeg.subarray(PART + 1, 2 * PART))
    expect((await finish(id)).error?.code).toBe('upload.incomplete')
    // Sent again, they are whole.
    for (const index of [0, 1]) await put(id, index, partOf(jpeg, index))
    expect((await finish(id)).status).toBe(200)
  })

  it('keeps the size of its parts when the setting changes', async () => {
    const { id } = await start()
    const changed = new UploadService({ ...shop, images: shop.services.images, settings: { ...shop.config.pictures, partSize: 900 * KB } })
    for (const index of [0, 1, 2]) await changed.savePart(new ObjectId(id), index, Buffer.from(partOf(file, index)))
    await expect(changed.finish(new ObjectId(id))).resolves.toHaveProperty('id')
  })

  it('has to be a picture', async () => {
    const id = await sendAll(Buffer.alloc(PART + 1, '<html>'))
    const { status, error } = await finish(id)
    expect([status, error?.code]).toEqual([400, 'image.not_readable'])
  })

  it('is only for admins, and nobody else gets as far as the storage', async () => {
    const { id } = await start()
    for (const [client, status, code] of [[shop.visitor(), 401, 'account.not_signed_in'], [await shop.customer(), 403, 'account.not_allowed']] as const) {
      expect((await client.call(api.admin.startUpload, { body: { size: 1 } })).error?.code).toBe(code)
      expect(await put(id, 0, partOf(file, 0), client)).toEqual([status, code])
      expect((await client.call(api.admin.finishUpload, { params: { id } })).error?.code).toBe(code)
    }
    const foreign = await admin.fetch(uploadPartUrl(id, 0), { method: 'PUT', headers: { origin: 'https://evil.example' }, body: partOf(file, 0) })
    expect(foreign.status).toBe(403)
    expect(await partsOf(id)).toEqual([])
  })

  it('shows its parts to nobody', async () => {
    const id = await sendAll()
    for (const address of [`/api/images/uploads/${id}-0`, `/api/images/${id}/0`]) expect((await shop.visitor().fetch(address)).status).toBe(404)
  })
})

describe('finishing', () => {
  it('returns the same picture again, for somebody whose answer was lost', async () => {
    const id = await sendAll()
    const { data: first } = await finish(id)
    expect((await finish(id)).data).toEqual(first)
  })

  it('twice at the same moment makes one picture for both', async () => {
    const id = await sendAll()
    const answers = await Promise.all([finish(id), finish(id), finish(id)])
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
    expect(new Set(answers.map(({ data }) => data.id)).size).toBe(1)
    expect((await uploadOf(id))?.imageId?.toHexString()).toBe(answers[0].data.id)
  })

  it('returns the picture of the other one who was faster with the same parts', async () => {
    const id = await sendAll()
    const { promise: hasRead, resolve: read } = Promise.withResolvers<void>()
    const { promise: mayGoOn, resolve: goOn } = Promise.withResolvers<void>()
    const slowImages = new ImageService(shop.database, shop.files, shop.config.pictures)
    const add = slowImages.add.bind(slowImages)
    slowImages.add = async (content) => {
      read()
      await mayGoOn
      return add(content)
    }
    const slow = serviceWith({}, slowImages).finish(new ObjectId(id))
    await hasRead
    const { data: image } = await finish(id)
    goOn()
    expect(await slow).toEqual(image)
  })

  it('works again after the server stopped before the upload knew its picture', async () => {
    const id = await sendAll()
    const images = new ImageService(shop.database, shop.files, shop.config.pictures)
    const add = images.add.bind(images)
    images.add = async (content) => {
      await add(content)
      throw new Error('The server stopped')
    }
    await expect(serviceWith({}, images).finish(new ObjectId(id))).rejects.toThrow('The server stopped')
    expect(await partsOf(id)).toHaveLength(3)
    expect((await finish(id)).status).toBe(200)
  })

  it('is done although the parts cannot be deleted. The job takes them later', async () => {
    const id = await sendAll()
    const broken = serviceWith({ delete: () => Promise.reject(new Error('Out of order')) })
    await expect(broken.finish(new ObjectId(id))).resolves.toHaveProperty('id')
    expect(await partsOf(id)).toHaveLength(3)
    await setAge(id, 26 * HOUR)
    await deleteOld()
    expect([await partsOf(id), await uploadOf(id)]).toEqual([[], null])
  })
})

describe('an old upload', () => {
  it('ends after a day, and is deleted an hour later, so that no part is still on its way', async () => {
    const id = await sendAll()
    await setAge(id, 24 * HOUR)
    expect(await put(id, 0, partOf(file, 0))).toEqual([404, 'upload.not_found'])
    expect((await finish(id)).error?.code).toBe('upload.not_found')
    await deleteOld()
    expect(await partsOf(id)).toHaveLength(3)

    const { id: fresh } = await start()
    await put(fresh, 1, partOf(file, 1))
    await setAge(id, 25 * HOUR + 1)
    await deleteOld()
    expect([await partsOf(id), await uploadOf(id)]).toEqual([[], null])
    expect(await partsOf(fresh)).toHaveLength(1)
  })

  it('leaves its picture alone when it was finished', async () => {
    const id = await sendAll()
    const { data: image } = await finish(id)
    await setAge(id, 26 * HOUR)
    await deleteOld()
    expect(await uploadOf(id)).toBeNull()
    expect((await shop.visitor().fetch(imageUrl(image.id, 'small'))).status).toBe(200)
  })

  it('is deleted although the file of another one is locked, and the next run tries that one again', async () => {
    const [locked, other] = [await sendAll(), await sendAll()]
    for (const id of [locked, other]) await setAge(id, 26 * HOUR)
    const broken = serviceWith({
      delete: (name) => (name === `images/uploads/${locked}-1` ? Promise.reject(new Error('It is locked')) : shop.files.delete(name)),
    })
    await expect(broken.deleteOld()).rejects.toMatchObject({
      message: `Uploads that could not be deleted: 1. The first one: ${locked}`, cause: { message: 'It is locked' },
    })
    expect([(await partsOf(other)).length, await uploadOf(other)]).toEqual([0, null])
    expect(await uploadOf(locked)).not.toBeNull()
    await deleteOld()
    expect([await partsOf(locked), await uploadOf(locked)]).toEqual([[], null])
  })
})

/** A second server of the same shop, on a port of its own. Both share only the database and the storage. */
async function openOther() {
  const { database, config, files, cache } = shop
  const log = createLog(config)
  const server = createServer(createApp({ database, config, services: createServices({ database, files, cache, config, log }), log }))
  await new Promise<void>((resolve) => server.listen(0, resolve))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    [Symbol.asyncDispose]: async () => {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
