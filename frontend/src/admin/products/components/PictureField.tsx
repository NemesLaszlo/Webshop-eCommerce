import { ArrowLeft, ArrowRight, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useConfig } from '../../../api/queries.ts'
import type { FieldProps } from '../../../hooks/useForm.ts'
import { count } from '../../../lib/format.ts'
import { Button, IconButton } from '../../../ui/controls.tsx'
import { ProductImage } from '../../../ui/shopParts.tsx'
import { BUTTON_STYLES } from '../../../ui/styles.ts'
import { IMAGE_TYPES, type useUploads } from '../hooks/useUploads.ts'
import { tooManyText } from '../lib/pictureTexts.ts'

interface Props extends FieldProps<string[]> {
  uploads: ReturnType<typeof useUploads>
}

const UPLOAD_STATES = { waiting: 'Waiting', uploading: 'Uploading…', failed: '' }

/** The pictures of a product in their order. The first one is the one in the lists. */
export function PictureField({ value, onChange, error, uploads: { uploads, add, retry, dismiss } }: Props) {
  const { pictureMaxMb, pictureMaxMegapixels, picturesPerProduct } = useConfig()
  // More than that when the setting was lowered after the product was saved.
  const isFull = value.length >= picturesPerProduct
  const [isOver, setOver] = useState(false)
  const [message, setMessage] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const input = useRef<HTMLInputElement>(null)
  /** Which button gets the focus after the next change: its picture and its name. */
  const nextFocus = useRef<{ id: string | undefined; button: string }>(undefined)

  // A button that moves with its picture, or goes away with it, loses the focus.
  useEffect(() => {
    const target = nextFocus.current
    if (!target) return
    nextFocus.current = undefined
    const buttons = [...list.current?.querySelectorAll<HTMLButtonElement>(`[data-picture="${target.id}"] button:enabled`) ?? []]
    const button = buttons.find((one) => one.dataset.action === target.button) ?? buttons[0]
    ;(button ?? input.current)?.focus()
  }, [value])

  const move = (from: number, to: number) => {
    const next = [...value]
    const [id] = next.splice(from, 1)
    if (id === undefined) return
    next.splice(to, 0, id)
    nextFocus.current = { id, button: to < from ? 'earlier' : 'later' }
    setMessage(`Picture ${from + 1} is now picture ${to + 1}.`)
    onChange(next)
  }
  const remove = (i: number) => {
    const next = value.filter((_, at) => at !== i)
    nextFocus.current = { id: next[i] ?? next[i - 1], button: 'remove' }
    setMessage(`Picture ${i + 1} is removed.`)
    onChange(next)
  }

  return (
    <fieldset
      className={`min-w-0 rounded-md ${isOver ? 'outline-2 outline-offset-8 outline-accent' : ''}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        add([...event.dataTransfer.files])
      }}
    >
      <legend className="mb-1.5 text-sm font-medium">Pictures</legend>
      {value.length > 0 && (
        <ul ref={list} className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {value.map((id, i) => (
            <li key={id} data-picture={id} className="overflow-hidden rounded-md border border-line">
              <ProductImage imageId={id} alt={`Picture ${i + 1}`} />
              <div className="flex items-center">
                <IconButton icon={ArrowLeft} label={`Move picture ${i + 1} earlier`} data-action="earlier" disabled={i === 0} onClick={() => move(i, i - 1)} />
                <IconButton icon={ArrowRight} label={`Move picture ${i + 1} later`} data-action="later" disabled={i === value.length - 1} onClick={() => move(i, i + 1)} />
                <IconButton icon={Trash2} label={`Remove picture ${i + 1}`} data-action="remove" className="ml-auto" onClick={() => remove(i)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="sr-only">{message}</p>
      {uploads.length > 0 && (
        <ul aria-label="Uploads" className="mb-3 divide-y divide-line rounded-md border border-line px-3 text-sm">
          {uploads.map((upload) => (
            <li key={upload.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="min-w-0 flex-[1_1_8rem] [overflow-wrap:anywhere]">{upload.file.name}</span>
              {upload.state === 'failed'
                ? (
                  <>
                    <span role="alert" className="flex-[1_1_12rem] text-danger">{upload.error}</span>
                    <span className="flex gap-1">
                      {upload.canRetry && <Button look="quiet" aria-label={`Try again: ${upload.file.name}`} onClick={() => retry(upload)}>Try again</Button>}
                      <Button look="quiet" aria-label={`Dismiss: ${upload.file.name}`} onClick={() => { dismiss(upload); input.current?.focus() }}>Dismiss</Button>
                    </span>
                  </>
                )
                : (
                  <span className="text-muted">
                    <span role="status">{UPLOAD_STATES[upload.state]}</span>
                    {/* Outside of the status, or a screen reader would say every number by itself. */}
                    {upload.share > 0 && <span className="tabular-nums"> {Math.floor(upload.share * 100)} %</span>}
                  </span>
                )}
            </li>
          ))}
        </ul>
      )}
      <label className={`${BUTTON_STYLES.plain} ${isFull ? 'opacity-50' : ''} has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent`}>
        Add pictures
        <input
          ref={input} type="file" multiple accept={IMAGE_TYPES.join(',')} aria-describedby="picture-hint" aria-invalid={Boolean(error)} className="sr-only"
          // Not `disabled`: when the last picture that fits arrives, the focus can be here, and it would be lost.
          aria-disabled={isFull} onClick={(event) => { if (isFull) event.preventDefault() }}
          onChange={(event) => {
            add([...event.target.files ?? []])
            // Or the same file could not be chosen again.
            event.target.value = ''
          }}
        />
      </label>
      <p id="picture-hint" className={`mt-1.5 text-sm ${error ? 'text-danger' : 'text-muted'}`}>
        {error ?? (
          <>
            {isFull
              ? tooManyText(picturesPerProduct, value.length)
              : `JPEG, PNG or WebP, each at most ${pictureMaxMb} MB and ${count(pictureMaxMegapixels, 'megapixel')}. A product can have ${count(picturesPerProduct, 'picture')}. You can also drop files here.`}
            {' '}The first picture is shown in the lists.
          </>
        )}
      </p>
    </fieldset>
  )
}
