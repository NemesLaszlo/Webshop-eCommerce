import { randomUUID } from 'node:crypto'
import type { StorageSettings } from '../../config.ts'
import { FolderStore } from './folderStore.ts'
import { StorageError } from './storageError.ts'

/**
 * Keeps files under names such as `images/<id>-small.webp`. A picture never changes after it was saved. A part of an upload can be
 * saved again, also at the same moment, and takes the place of the one before.
 */
export interface FileStore {
  save(name: string, content: Buffer): Promise<void>
  /** Null when there is no such file. */
  read(name: string): Promise<Buffer | null>
  /** Deleting a file that is not there is fine. */
  delete(name: string): Promise<void>
}

/** Which settings to look at when a store does not work. */
const SETTINGS: Record<StorageSettings['kind'], string> = {
  folder: 'STORAGE_FOLDER',
  s3: 'S3_BUCKET, S3_REGION, S3_ENDPOINT, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY',
  azure: 'AZURE_STORAGE_CONTAINER and AZURE_STORAGE_CONNECTION_STRING',
}

/** The store of the settings. Throws when it does not work, so that a wrong setting stops the start and not the first upload. */
export async function openFileStore(settings: StorageSettings): Promise<FileStore> {
  try {
    const store = await createStore(settings)
    await tryOut(store)
    return store
  } catch (error) {
    throw new StorageError(`The storage for files does not work, look at ${SETTINGS[settings.kind]}`, error)
  }
}

/** The packages of the services are large, so each one is only loaded when it is needed. */
async function createStore(settings: StorageSettings): Promise<FileStore> {
  switch (settings.kind) {
    case 'folder':
      return new FolderStore(settings.folder)
    case 's3': {
      const { S3Store } = await import('./s3Store.ts')
      return new S3Store(settings)
    }
    case 'azure': {
      const { AzureStore } = await import('./azureStore.ts')
      return new AzureStore(settings)
    }
  }
}

async function tryOut(store: FileStore): Promise<void> {
  // Several servers can start at the same moment, so each one has a file of its own. It is next to the pictures, because a right can be for them alone.
  const name = `images/check-${randomUUID()}`
  const content = Buffer.from(name)
  try {
    await store.save(name, content)
    if (!(await store.read(name))?.equals(content)) throw new Error('what was read is not what was written')
  } catch (error) {
    // Every start would leave one more file behind. When this fails too, the first error is the one to report.
    await store.delete(name).catch(() => {})
    throw error
  }
  await store.delete(name)
  // Amazon only says that a file is not there to those who may list the bucket. All others get an error that would fill the log.
  if (await store.read(name)) throw new Error('a deleted file is still there')
}
