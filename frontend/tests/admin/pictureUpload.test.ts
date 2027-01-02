import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PictureUpload } from '../../src/admin/products/lib/pictureUpload.ts'

const ID = 'a'.repeat(24)
const IMAGE_ID = 'b'.repeat(24)
const START = 'POST /api/admin/images/uploads'
const FINISH = `POST /api/admin/images/uploads/${ID}/finish`
const part = (index: number) => `PUT /api/admin/images/uploads/${ID}/parts/${index}`

const error = (status: number, code: string) => Response.json({ code, message: code }, { status })
/** What a proxy or a server in trouble answers, by the name of the request. Each of them is used once. */
let trouble: [request: string, answer: () => Response][]
let requests: string[]
let bodies: string[]
let shares: number[]

beforeEach(() => {
  [trouble, requests, bodies, shares] = [[], [], [], []]
  vi.useFakeTimers()
  vi.stubGlobal('fetch', async (url: string, { method = '', body }: RequestInit) => {
    const request = `${method} ${url}`
    requests.push(request)
    const index = trouble.findIndex(([name]) => name === request)
    const [found] = index < 0 ? [] : trouble.splice(index, 1)
    if (found) return found[1]()
    if (request === START) return Response.json({ id: ID, partSize: 4, partCount: Math.ceil((JSON.parse(body as string) as { size: number }).size / 4) })
    if (request === FINISH) return Response.json({ id: IMAGE_ID })
    bodies.push(await (body as Blob).text())
    return new Response(null, { status: 204 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const upload = (text = '0123456789') => new PictureUpload(new File([text], 'a.png'), (share) => shares.push(share))
/** Waits for the end, with all pauses in between. */
const send = async (one: PictureUpload) => {
  const result = one.send().catch((problem: unknown) => problem)
  await vi.runAllTimersAsync()
  return result
}
const offline = () => { throw new TypeError('Failed to fetch') }
const proxy = (status: number) => () => new Response('<html>nginx</html>', { status })

it('sends a file in the parts that the server asks for, and says how far it is', async () => {
  expect(await send(upload())).toBe(IMAGE_ID)
  expect(requests).toEqual([START, part(0), part(1), part(2), FINISH])
  expect(bodies).toEqual(['0123', '4567', '89'])
  expect(shares).toEqual([1 / 3, 2 / 3, 1])
})

describe('a request that fails', () => {
  it.each([
    ['without an answer', offline], ['at a proxy', proxy(502)], ['at the storage', () => error(500, 'generic.unhandled')],
  ])('%s is sent again, up to two times, and nothing else is', async (_, answer) => {
    trouble = [START, part(1), part(1), FINISH].map((request) => [request, answer])
    expect(await send(upload())).toBe(IMAGE_ID)
    expect(requests).toEqual([START, START, part(0), part(1), part(1), part(1), part(2), FINISH, FINISH])
    expect(bodies).toEqual(['0123', '4567', '89'])
  })

  it('three times is an error, and the next try goes on with that part', async () => {
    trouble = [1, 2, 3].map(() => [part(1), offline])
    const one = upload()
    expect(await send(one)).toMatchObject({ code: 'offline' })
    requests = []
    expect(await send(one)).toBe(IMAGE_ID)
    expect(requests).toEqual([part(1), part(2), FINISH])
  })

  it.each(['image.not_readable', 'account.not_signed_in'])('with %s is not sent again', async (code) => {
    trouble = [[FINISH, () => error(400, code)]]
    expect(await send(upload())).toMatchObject({ code })
    expect(requests.filter((request) => request === FINISH)).toHaveLength(1)
  })
})

it('starts from the beginning when the server has forgotten the upload by the second try', async () => {
  trouble = [1, 2, 3].map(() => [part(1), offline])
  const one = upload()
  await send(one)
  expect(shares).toEqual([1 / 3])
  shares = []
  requests = []
  trouble = [[part(1), () => error(404, 'upload.not_found')]]
  expect(await send(one)).toBe(IMAGE_ID)
  expect(requests).toEqual([part(1), START, part(0), part(1), part(2), FINISH])
  expect(shares).toEqual([0, 1 / 3, 2 / 3, 1])
})

it('does not start again by itself for ever', async () => {
  trouble = [1, 2].map(() => [FINISH, () => error(409, 'upload.incomplete')])
  const one = upload()
  expect(await send(one)).toMatchObject({ code: 'upload.incomplete' })
  expect(requests.filter((request) => request === START)).toHaveLength(1)
})

it('names the limit of a proxy, tries it once, and asks for the size of the parts again the next time', async () => {
  trouble = [[part(0), proxy(413)]]
  const one = upload()
  expect(await send(one)).toMatchObject({ code: 'proxy_limit' })
  expect(requests).toEqual([START, part(0)])
  requests = []
  expect(await send(one)).toBe(IMAGE_ID)
  expect(requests[0]).toBe(START)
})
