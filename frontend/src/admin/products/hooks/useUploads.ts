import { useEffect, useRef, useState } from 'react'
import { ApiError, hasCode } from '../../../api/client.ts'
import { followSession, useConfig } from '../../../api/queries.ts'
import { notReadableText, PROXY_LIMIT_TEXT, tooManyText } from '../lib/pictureTexts.ts'
import { PictureUpload } from '../lib/pictureUpload.ts'

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** A file that is not a picture of the product yet. */
interface Upload {
  key: string
  /** Which one it is of all that were chosen on this page. */
  number: number
  file: File
  /** Knows how far it came, so a second try goes on there. */
  sending: PictureUpload
  state: 'waiting' | 'uploading' | 'failed'
  /** How much of it has arrived, from 0 to 1. */
  share: number
  error?: string
  canRetry?: boolean
}

/** Uploads pictures one after the other. They stand in the order in which they were chosen, also one that needs a second try. `value` are the ids that are there. */
export function useUploads(value: string[], onChange: (value: string[]) => void) {
  const { pictureMaxMb, pictureMaxMegapixels, picturesPerProduct } = useConfig()
  const [uploads, setUploads] = useState<Upload[]>([])
  const queue = useRef<Upload[]>([])
  const isRunning = useRef(false)
  const count = useRef(0)
  /** The numbers of the pictures that were uploaded here, by their id. */
  const numbers = useRef(new Map<string, number>())
  // An upload ends long after the render that started it.
  const latest = useRef({ value, onChange })
  useEffect(() => {
    latest.current = { value, onChange }
  })

  const change = (key: string, next: Partial<Upload>) => setUploads((all) => all.map((one) => (one.key === key ? { ...one, ...next } : one)))
  const dismiss = ({ key }: Upload) => setUploads((all) => all.filter((one) => one.key !== key))

  const run = async () => {
    if (isRunning.current) return
    isRunning.current = true
    for (let upload = queue.current.shift(); upload; upload = queue.current.shift()) {
      change(upload.key, { state: 'uploading' })
      try {
        const id = await upload.sending.send()
        const { value: before, onChange: save } = latest.current
        // The next one can be there before React has drawn this one.
        numbers.current.set(id, upload.number)
        const later = before.findIndex((other) => (numbers.current.get(other) ?? 0) > upload.number)
        latest.current = { value: before.toSpliced(later < 0 ? before.length : later, 0, id), onChange: save }
        save(latest.current.value)
        dismiss(upload)
      } catch (error) {
        followSession(error)
        change(upload.key, {
          state: 'failed',
          error: hasCode(error, 'image.not_readable') ? notReadableText(pictureMaxMegapixels)
            : hasCode(error, 'proxy_limit') ? PROXY_LIMIT_TEXT
              : error instanceof ApiError ? error.message : 'This did not work.',
          canRetry: !hasCode(error, 'image.not_readable', 'image.too_large'),
        })
      }
    }
    isRunning.current = false
  }
  const start = (added: Upload[]) => {
    queue.current.push(...added)
    void run()
  }

  /** With those that are on their way. */
  const taken = value.length + uploads.filter(({ state }) => state !== 'failed').length
  const tooMany = tooManyText(picturesPerProduct, taken)

  const add = (files: File[]) => {
    let free = picturesPerProduct - taken
    const added = files.map((file): Upload => {
      const error = !IMAGE_TYPES.includes(file.type) ? 'Only JPEG, PNG and WebP can be used.'
        : file.size === 0 ? notReadableText(pictureMaxMegapixels)
          : file.size > pictureMaxMb * 1024 * 1024 ? `Larger than ${pictureMaxMb} MB.`
            : free <= 0 ? tooMany : undefined
      if (!error) free--
      const key = crypto.randomUUID()
      return {
        key, number: ++count.current, file, sending: new PictureUpload(file, (share) => change(key, { share })), share: 0,
        state: error ? 'failed' : 'waiting', ...(error && { error, canRetry: error === tooMany }),
      }
    })
    setUploads((all) => [...all, ...added])
    start(added.filter(({ state }) => state === 'waiting'))
  }
  const retry = (upload: Upload) => {
    if (taken >= picturesPerProduct) return change(upload.key, { error: tooMany })
    change(upload.key, { state: 'waiting' })
    start([upload])
  }

  return { uploads, add, retry, dismiss, isUploading: uploads.some(({ state }) => state !== 'failed') }
}
