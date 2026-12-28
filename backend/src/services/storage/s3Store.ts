import { DeleteObjectCommand, GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { S3Settings } from '../../config.ts'
import type { FileStore } from './fileStore.ts'
import { askService } from './serviceRequest.ts'

/** Files in a bucket of Amazon S3, or of another provider with the same API. */
export class S3Store implements FileStore {
  private readonly client: S3Client
  private readonly bucket: string

  /** The keys are looked up by the package: in the environment, or from the role that the server has at AWS. */
  constructor({ bucket, region, endpoint }: S3Settings) {
    this.bucket = bucket
    this.client = new S3Client({
      region,
      // Many other providers have no domain for each bucket, and refuse the checksums that the package adds for Amazon.
      ...(endpoint && { endpoint, forcePathStyle: true, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' }),
    })
  }

  async save(name: string, content: Buffer): Promise<void> {
    await askService('save a file', (abortSignal) =>
      this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: name, Body: content }), { abortSignal }))
  }

  read(name: string): Promise<Buffer | null> {
    return askService('read a file', async (abortSignal) => {
      try {
        const { Body: body } = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: name }), { abortSignal })
        if (!body) throw new Error('the answer was empty')
        return Buffer.from(await body.transformToByteArray())
      } catch (error) {
        // Not every 404: a bucket that does not exist has one too.
        if (error instanceof NoSuchKey) return null
        throw error
      }
    })
  }

  async delete(name: string): Promise<void> {
    await askService('delete a file', (abortSignal) =>
      this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: name }), { abortSignal }))
  }
}
