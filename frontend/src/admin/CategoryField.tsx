import { useId, useState, type KeyboardEvent } from 'react'
import { useCategories } from '../api/queries.ts'
import type { FieldProps } from '../lib/useForm.ts'
import { FieldFrame } from '../ui/fields.tsx'
import { FIELD } from '../ui/styles.ts'

/** Any text, with the categories that exist as suggestions, so that one does not end up written in two ways. */
export function CategoryField({ name, value, onChange, error }: FieldProps<string>) {
  const listId = useId()
  const [isOpen, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const typed = value.trim().toLowerCase()
  const names = useCategories().map((category) => category.name)
  // With a whole name in the field, somebody who opens the list looks for another one.
  const options = names.some((one) => one.toLowerCase() === typed) ? names : names.filter((one) => one.toLowerCase().includes(typed))
  const isShown = isOpen && options.length > 0

  const close = () => {
    setOpen(false)
    setActive(-1)
  }
  const choose = (option: string) => {
    onChange(option)
    close()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!isShown) return setOpen(true)
      const next = active + (event.key === 'ArrowDown' ? 1 : -1)
      setActive(next >= options.length ? 0 : next < 0 ? options.length - 1 : next)
    } else if (event.key === 'Enter' && isShown && options[active] !== undefined) {
      // Only chooses. The form is sent with the next one.
      event.preventDefault()
      choose(options[active])
    } else if (event.key === 'Escape' && isShown) {
      event.preventDefault()
      close()
    }
  }

  return (
    <FieldFrame label="Category" error={error} hint="Choose one or write a new one.">
      {(id, describedBy) => (
        <div className="relative">
          <input
            id={id} name={name} type="text" autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={isShown} aria-controls={listId}
            aria-activedescendant={isShown && active >= 0 ? `${listId}-${active}` : undefined} aria-invalid={Boolean(error)} aria-describedby={describedBy}
            value={value} className={FIELD} onKeyDown={onKeyDown} onBlur={close} onClick={() => setOpen(true)}
            onChange={(event) => {
              onChange(event.target.value)
              setOpen(true)
              setActive(-1)
            }}
          />
          <div
            id={listId} role="listbox" aria-label="Categories" hidden={!isShown}
            // The focus stays in the field.
            onMouseDown={(event) => event.preventDefault()}
            className="absolute inset-x-0 top-full z-10 mt-1 max-h-60 overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-lg"
          >
            {isShown && options.map((option, i) => (
              <div
                key={option} id={`${listId}-${i}`} role="option" aria-selected={i === active} onClick={() => choose(option)} onPointerMove={() => setActive(i)}
                ref={i === active ? (element) => element?.scrollIntoView({ block: 'nearest' }) : undefined}
                className={`flex min-h-9 cursor-pointer items-center rounded-md px-2.5 text-sm [overflow-wrap:anywhere] pointer-coarse:min-h-11 ${i === active ? 'bg-accent/12' : ''}`}
              >
                {option}
              </div>
            ))}
          </div>
        </div>
      )}
    </FieldFrame>
  )
}
