import { buffer } from 'node:stream/consumers'
import { BlobServiceClient, RestError, type ContainerClient } from '@azure/storage-blob'
import type { AzureSettings } from '../../config.ts'
import type { FileStore } from './fileStore.ts'
import { askService } from './serviceRequest.ts'

/** The package would wait 4 seconds before it tries again, which is too long for somebody who looks at a page. */
const RETRY_OPTIONS = { maxTries: 3, retryDelayInMs: 200 }

/** Files in a container of Azure Blob Storage. */
export class AzureStore implements FileStore {
  private readonly container: ContainerClient

  constructor({ container, connectionString }: AzureSettings) {
    this.container = BlobServiceClient.fromConnectionString(connectionString, { retryOptions: RETRY_OPTIONS }).getContainerClient(container)
  }

  async save(name: string, content: Buffer): Promise<void> {
    await askService('save a file', (abortSignal) => this.container.getBlockBlobClient(name).uploadData(content, { abortSignal }))
  }

  read(name: string): Promise<Buffer | null> {
    return askService('read a file', async (abortSignal) => {
      try {
        // Not `downloadToBuffer`, which asks for the size first and so needs two requests.
        const { readableStreamBody: body } = await this.container.getBlobClient(name).download(0, undefined, { abortSignal })
        if (!body) throw new Error('the answer was empty')
        return await buffer(body)
      } catch (error) {
        // Not every 404: a container that does not exist has one too.
        if (error instanceof RestError && error.code === 'BlobNotFound') return null
        throw error
      }
    })
  }

  async delete(name: string): Promise<void> {
    await askService('delete a file', (abortSignal) => this.container.getBlobClient(name).deleteIfExists({ abortSignal }))
  }
}
