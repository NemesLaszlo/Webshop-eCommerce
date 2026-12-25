import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_PRODUCT } from '@webshop/shared'
import { useEffect, useRef, useState } from 'react'
import { ApiError, hasCode, uploadImage } from '../api/client.ts'
import { forgetEndedSession } from '../api/queries.ts'

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** A file that is not a picture of the product yet. */
export interface Upload {
  key: string
  file: File
  state: 'waiting' | 'uploading' | 'failed'
  error?: string
  canRetry?: boolean
}

/** Uploads pictures one after the other, so that they keep the order in which they were chosen. `value` are the ids that are there. */
export function useUploads(value: string[], onChange: (value: string[]) => void) {
  const [uploads, setUploads] = useState<Upload[]>([])
  const queue = useRef<Upload[]>([])
  const isRunning = useRef(false)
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
        const { id } = await uploadImage(upload.file)
        const { value: before, onChange: save } = latest.current
        // The next one can be there before React has drawn this one.
        latest.current = { value: [...before, id], onChange: save }
        save(latest.current.value)
        dismiss(upload)
      } catch (error) {
        forgetEndedSession(error)
        change(upload.key, {
          state: 'failed', error: error instanceof ApiError ? error.message : 'This did not work.', canRetry: !hasCode(error, 'image.not_readable', 'image.too_large'),
        })
      }
    }
    isRunning.current = false
  }
  const start = (added: Upload[]) => {
    queue.current.push(...added)
    void run()
  }

  const add = (files: File[]) => {
    let free = MAX_IMAGES_PER_PRODUCT - value.length - uploads.filter(({ state }) => state !== 'failed').length
    const added = files.map((file): Upload => {
      const error = !IMAGE_TYPES.includes(file.type) ? 'Only JPEG, PNG and WebP can be used.'
        : file.size > MAX_IMAGE_BYTES ? `Larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`
          : free <= 0 ? `A product can have ${MAX_IMAGES_PER_PRODUCT} pictures.` : undefined
      if (!error) free--
      return { key: crypto.randomUUID(), file, state: error ? 'failed' : 'waiting', ...(error && { error }) }
    })
    setUploads((all) => [...all, ...added])
    start(added.filter(({ state }) => state === 'waiting'))
  }
  const retry = (upload: Upload) => {
    change(upload.key, { state: 'waiting' })
    start([upload])
  }

  return { uploads, add, retry, dismiss, isUploading: uploads.some(({ state }) => state !== 'failed') }
}
