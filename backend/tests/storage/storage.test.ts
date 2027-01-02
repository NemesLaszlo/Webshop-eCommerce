import { chmod, mkdir, mkdtemp, readdir, rm, rmdir, writeFile } from 'node:fs/promises'
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { inspect } from 'node:util'
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3'
import { BlobServiceClient } from '@azure/storage-blob'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AzureSettings, S3Settings, StorageSettings } from '../../src/config.ts'
import { AzureStore } from '../../src/services/storage/azureStore.ts'
import { openFileStore, type FileStore } from '../../src/services/storage/fileStore.ts'
import { FolderStore } from '../../src/services/storage/folderStore.ts'
import { S3Store } from '../../src/services/storage/s3Store.ts'
import { StorageError } from '../../src/services/storage/storageError.ts'

/**
 * The folder is always tested. The two services are tested when these say where a stand-in for them runs (CI does that):
 *  - S3_TEST_ENDPOINT, such as http://127.0.0.1:9090 for `adobe/s3mock`
 *  - AZURE_TEST_CONNECTION_STRING, such as "UseDevelopmentStorage=true" for Azurite on its usual port
 */
const { S3_TEST_ENDPOINT: s3Endpoint = '', AZURE_TEST_CONNECTION_STRING: azureConnection = '' } = process.env

let folder = ''
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'webshop-storage-'))
  // The package of Amazon looks for the keys here. No stand-in checks them.
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test-key')
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test-secret')
})
afterAll(async () => {
  vi.unstubAllEnvs()
  await rm(folder, { recursive: true })
})

async function createBucket(endpoint: string): Promise<StorageSettings> {
  const bucket = `webshop-${crypto.randomUUID()}`
  const client = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true })
  await client.send(new CreateBucketCommand({ Bucket: bucket }))
  return { kind: 's3', bucket, region: 'us-east-1', endpoint }
}

async function createContainer(connectionString: string): Promise<StorageSettings> {
  const container = `webshop-${crypto.randomUUID()}`
  await BlobServiceClient.fromConnectionString(connectionString).createContainer(container)
  return { kind: 'azure', container, connectionString }
}

/** What every store has to do. `prepare` makes an empty place for files. */
const testStore = (prepare: () => Promise<StorageSettings>) => () => {
  let files: FileStore
  beforeAll(async () => {
    files = await openFileStore(await prepare())
  })

  it('returns what was saved, byte for byte', async () => {
    const content = Buffer.from(Array.from({ length: 300_000 }, (_, index) => (index * 7) % 256))
    await files.save('images/one-small.webp', content)
    await files.save('images/one-large.webp', Buffer.from('large'))
    expect((await files.read('images/one-small.webp'))?.equals(content)).toBe(true)
    expect(String(await files.read('images/one-large.webp'))).toBe('large')
  })

  it('takes the same file again, as a migration does that was interrupted', async () => {
    for (const content of ['first', 'second']) await files.save('images/again.webp', Buffer.from(content))
    expect(String(await files.read('images/again.webp'))).toBe('second')
  })

  it('takes the same file several times at the same moment, and keeps one of them whole', async () => {
    const contents = ['a', 'b', 'c', 'd'].map((letter) => letter.repeat(900 * 1024))
    for (let round = 0; round < 5; round++) await Promise.all(contents.map((content) => files.save('images/uploads/same-0', Buffer.from(content))))
    expect(contents).toContain(String(await files.read('images/uploads/same-0')))
  })

  it('says null for a file that is not there, and deletes it without an error', async () => {
    expect(await files.read('images/missing.webp')).toBeNull()
    await files.delete('images/missing.webp')
    await files.save('images/short.webp', Buffer.from('short'))
    await files.delete('images/short.webp')
    expect(await files.read('images/short.webp')).toBeNull()
  })
}

describe('a folder as a store', testStore(async () => ({ kind: 'folder', folder: join(folder, 'new/folder') })))
describe.skipIf(!s3Endpoint)('S3', testStore(() => createBucket(s3Endpoint)))
describe.skipIf(!azureConnection)('Azure Blob Storage', testStore(() => createContainer(azureConnection)))

/** All files below a folder, without the folders. Sorted, because every system has an order of its own. */
const filesIn = async (path: string): Promise<string[]> =>
  (await readdir(path, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile()).map((entry) => relative(path, join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort()

describe('a folder', () => {
  it.each(['../outside', 'images/../../outside', '..\\outside', '/etc/passwd', 'C:\\outside', 'C:outside', 'images/file:stream', '.env', 'images//file', ''])(
    'refuses the name "%s"', async (name) => {
      const files = new FolderStore(join(folder, 'inside'))
      await expect(files.save(name, Buffer.from('x'))).rejects.toThrow(/not a name/)
      await expect(files.read(name)).rejects.toThrow(/not a name/)
      await expect(files.delete(name)).rejects.toThrow(/not a name/)
    })

  it('never shows a file that is not complete, and deletes what is left of it', async () => {
    const path = join(folder, 'interrupted')
    const files = new FolderStore(path)
    await files.save('done.webp', Buffer.from('done'))
    expect(await filesIn(path)).toEqual(['done.webp'])
    // With a folder in the way of its name, it cannot be saved, and nothing of it stays.
    await mkdir(join(path, 'blocked.webp'))
    await expect(files.save('blocked.webp', Buffer.from('x'))).rejects.toThrow(/EISDIR/)
    expect(await filesIn(path)).toEqual(['done.webp'])
    await rmdir(join(path, 'blocked.webp'))
    // What servers leave that stop in the middle of `save`. The first one is from a version that had no folder for them.
    const ofOthers = ['~unfinished/half.webp2~0b1c', '~unfinished/one-half.webp~0b1c']
    for (const name of ['half.webp~', '~unfinished/half.webp~0b1c', '~unfinished/half.webp~9f2e', ...ofOthers]) await writeFile(join(path, name), 'ha')
    expect(await files.read('half.webp')).toBeNull()
    await files.delete('half.webp')
    expect(await filesIn(path)).toEqual(['done.webp', ...ofOthers])
  })

  it('deletes a file without reading the names of all others, which takes long for many and can be forbidden', async () => {
    const files = new FolderStore(join(folder, 'forbidden'))
    await files.save('images/one.webp', Buffer.from('one'))
    await files.save('images/other.webp', Buffer.from('other'))
    await chmod(join(folder, 'forbidden/images'), 0o300)
    try {
      await files.delete('images/one.webp')
      expect([await files.read('images/one.webp'), String(await files.read('images/other.webp'))]).toEqual([null, 'other'])
    } finally {
      await chmod(join(folder, 'forbidden/images'), 0o700)
    }
  })

  it('shows a whole file at every moment, also while others save the same one', async () => {
    const files = new FolderStore(join(folder, 'same'))
    const contents = ['a', 'b', 'c', 'd'].map((letter) => Buffer.alloc(900 * 1024, letter))
    const [first = Buffer.alloc(0)] = contents
    await files.save('part', first)
    let isSaving = true
    const incomplete: (number | undefined)[] = []
    const watch = async () => {
      while (isSaving) {
        const seen = await files.read('part')
        if (!contents.some((content) => seen?.equals(content))) incomplete.push(seen?.length)
      }
    }
    const watching = watch()
    try {
      for (let round = 0; round < 20; round++) await Promise.all(contents.map((content) => files.save('part', content)))
    } finally {
      isSaving = false
      await watching
    }
    expect(incomplete).toEqual([])
    expect(await filesIn(join(folder, 'same'))).toEqual(['part'])
  })

  it('reports a file that cannot be read, and does not call it missing', async () => {
    const files = new FolderStore(join(folder, 'broken'))
    await files.save('images/file.webp', Buffer.from('x'))
    // A folder in the place of a file is the one mistake that no system can read.
    await expect(files.read('images')).rejects.toThrow(/EISDIR/)
  })
})

describe('a storage that does not work', () => {
  const SECRET = 'c2VjcmV0LWtleQ=='
  const s3 = (endpoint: string): S3Settings => ({ kind: 's3', bucket: 'my-bucket', region: 'us-east-1', endpoint })
  const azure = (endpoint: string): AzureSettings => ({
    kind: 'azure', container: 'my-container',
    connectionString: `DefaultEndpointsProtocol=http;AccountName=me;AccountKey=${SECRET};BlobEndpoint=${endpoint}/me;`,
  })
  const services: [string, (endpoint: string) => FileStore][] = [
    ['S3', (endpoint) => new S3Store(s3(endpoint))], ['Azure', (endpoint) => new AzureStore(azure(endpoint))],
  ]

  const servers: Server[] = []
  afterEach(() => {
    vi.restoreAllMocks()
    for (const server of servers.splice(0)) {
      server.closeAllConnections()
      server.close()
    }
  })
  /** The address of a service that answers like this. */
  const listen = async (answer: RequestListener): Promise<string> => {
    const server = createServer(answer)
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }
  const shortenTimeout = () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    return vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(300))
  }

  it.each(services)('%s is given up when it does not answer', async (_, open) => {
    const files = open(await listen(() => {}))
    const timeout = shortenTimeout()
    for (const request of [() => files.read('a'), () => files.save('a', Buffer.from('a')), () => files.delete('a')]) {
      await expect(request()).rejects.toThrow(/took too long/)
    }
    // The server gives up after eight seconds when it stops, and one request must be over by then.
    for (const [milliseconds] of timeout.mock.calls) expect(milliseconds).toBeLessThan(8_000)
  })

  it.each(services)('%s is given up when it stops in the middle of a file', async (_, open) => {
    const files = open(await listen((_req, res) => void res.writeHead(200, { etag: '"1"', 'content-length': '1000' }).write('half')))
    shortenTimeout()
    await expect(files.read('a')).rejects.toThrow(/took too long/)
  })

  it.each(services)('%s is asked again after a failure that passes', async (_, open) => {
    let count = 0
    const files = open(await listen((_req, res) => void (++count === 1 ? res.writeHead(503).end() : res.setHeader('etag', '"1"').end('content'))))
    expect(String(await files.read('a'))).toBe('content')
    expect(count).toBe(2)
  })

  it.each(services)('%s is reported without the keys, and not as a missing file', async (_, open) => {
    const files = open(await listen((req, res) => {
      const code = 'AuthenticationFailed'
      res.writeHead(403, { 'content-type': 'application/xml', 'x-ms-error-code': code })
        .end(`<Error><Code>${code}</Code><Message>${req.headers.authorization}</Message><AWSAccessKeyId>test-key</AWSAccessKeyId></Error>`)
    }))
    const error = await files.read('a').catch((reason: unknown) => reason)
    expect(error).toMatchObject({ message: 'The storage could not read a file: AuthenticationFailed, status 403' })
    // With all that a log would write.
    const details = inspect(error, { showHidden: true, depth: null })
    for (const secret of ['test-key', 'Signature', 'SharedKey', SECRET]) expect(details).not.toContain(secret)
  })

  it.each<[string, (endpoint: string) => StorageSettings]>([['S3', s3], ['Azure', azure]])('leaves no file behind in %s when it cannot be read', async (_, settings) => {
    const requests: string[] = []
    const url = await listen((req, res) => {
      requests.push(`${req.method} ${req.url?.replace(/\?.*/, '')}`)
      res.writeHead({ PUT: 201, DELETE: 202 }[req.method ?? ''] ?? 403).end()
    })
    await expect(openFileStore(settings(url))).rejects.toThrow(/could not read a file: .*403/)
    const [saved = '', , deleted] = requests
    expect([requests.length, deleted]).toEqual([3, saved.replace('PUT', 'DELETE')])
  })

  it('is named when its package is missing', () => {
    const error = Object.assign(new Error("Cannot find package '@aws-sdk/client-s3'"), { code: 'ERR_MODULE_NOT_FOUND' })
    expect(new StorageError('It does not work', error).message).toBe("It does not work: Cannot find package '@aws-sdk/client-s3'")
  })

  it.each<[string, StorageSettings, RegExp]>([
    ['a folder that is a file', { kind: 'folder', folder: import.meta.filename }, /STORAGE_FOLDER: (EEXIST|ENOTDIR)$/],
    ['a bucket without a server', s3('http://127.0.0.1:1'), /S3_BUCKET.*S3_ENDPOINT.*: .*ECONNREFUSED$/],
    ['a container without a server', azure('http://127.0.0.1:1'), /AZURE_STORAGE_CONTAINER.*: .*ECONNREFUSED$/],
    ['a text that is no connection string', { kind: 'azure', container: 'my-container', connectionString: SECRET }, /AZURE_STORAGE_CONNECTION_STRING: /],
  ])('stops the start for %s, and names the setting but not its value', async (_, settings, message) => {
    const error = await openFileStore(settings).catch((reason: unknown) => reason)
    if (!(error instanceof Error)) throw new Error('The storage was opened')
    expect(error.message).toMatch(message)
    expect(error.cause).toBeUndefined()
    for (const value of [SECRET, 'my-bucket', 'my-container', import.meta.filename]) expect(error.message).not.toContain(value)
  })
})
