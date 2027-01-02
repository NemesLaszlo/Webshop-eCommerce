import { api, uploadPartUrl, type UploadDTO } from '@webshop/shared'
import { call, hasCode, sendBytes } from '../../../api/client.ts'

/** How long to wait before the same request is sent again. */
const PAUSES = [500, 1_500]

/**
 * Sends one file in the parts that the server asks for. They are small enough for the usual limits of proxies, and only a part that gets
 * lost has to be sent again. After an error, `send` can be called again and goes on where it stopped.
 */
export class PictureUpload {
  private readonly file: File
  private readonly onProgress: (share: number) => void
  private upload: UploadDTO | null = null
  /** How many parts have arrived. */
  private arrived = 0

  /** `onProgress` gets a number from 0 to 1 after each part. */
  constructor(file: File, onProgress: (share: number) => void) {
    this.file = file
    this.onProgress = onProgress
  }

  /** The id of the picture. */
  async send(): Promise<string> {
    const isSecondTry = this.upload !== null
    try {
      return await this.run()
    } catch (error) {
      // The size of the parts can be another one by the next try.
      if (hasCode(error, 'upload.not_found', 'upload.incomplete', 'proxy_limit')) this.forget()
      // After a day, the server has forgotten the upload.
      if (isSecondTry && hasCode(error, 'upload.not_found', 'upload.incomplete')) return this.run()
      throw error
    }
  }

  private async run(): Promise<string> {
    const { id, partSize, partCount } = this.upload ??= await persist(() => call(api.admin.startUpload, { body: { size: this.file.size } }))
    for (; this.arrived < partCount; this.onProgress(++this.arrived / partCount)) {
      const index = this.arrived
      await persist(() => sendBytes(uploadPartUrl(id, index), this.file.slice(index * partSize, (index + 1) * partSize)))
    }
    return (await persist(() => call(api.admin.finishUpload, { params: { id } }))).id
  }

  private forget(): void {
    this.upload = null
    this.arrived = 0
    this.onProgress(0)
  }
}

/** Every request of an upload can be sent twice without harm. An error of the server can be a storage that did not answer in time. */
async function persist<T>(request: () => Promise<T>): Promise<T> {
  for (const pause of PAUSES) {
    try {
      return await request()
    } catch (error) {
      if (!hasCode(error, 'offline', 'generic.unhandled')) throw error
      await new Promise((resolve) => setTimeout(resolve, pause))
    }
  }
  return request()
}
