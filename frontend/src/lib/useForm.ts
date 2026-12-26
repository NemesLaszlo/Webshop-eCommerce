import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { z } from 'zod'
import { ApiError } from '../api/client.ts'
import { followSession } from '../api/queries.ts'

type Values = Record<string, unknown>

export interface FieldProps<V> {
  name: string
  value: V
  onChange: (value: V) => void
  error: string | undefined
}

interface Form<V extends Values> {
  values: V
  /** What a control needs: its value, how to change it, and what is wrong with it. */
  field: <K extends keyof V & string>(name: K) => FieldProps<V[K]>
  /** What is wrong with the form as a whole. */
  error: string | undefined
  isBusy: boolean
  submit: (event?: FormEvent) => void
  set: (values: Partial<V>) => void
}

/**
 * A form that is checked with the same schema as on the server, first in the browser when it is sent. Errors that only the server
 * can know appear in the same places. `onSubmit` also gets `set`, to empty fields after it worked.
 */
export function useForm<S extends z.ZodType<unknown, Values>>(
  schema: S, initial: z.input<S>, onSubmit: (values: z.output<S>, set: Form<z.input<S>>['set']) => Promise<unknown>,
): Form<z.input<S>> {
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string>()
  const [isBusy, setBusy] = useState(false)
  // Two clicks can arrive before React shows the button as busy.
  const isRunning = useRef(false)

  const set = (next: Partial<z.input<S>>) => setValues((current) => ({ ...current, ...next }))

  /** The form with new errors. Its first wrong field gets the focus as soon as React has drawn it as wrong. */
  const failed = useRef<HTMLElement>(null)
  useEffect(() => {
    failed.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    failed.current = null
  }, [errors])
  const fail = (found: Record<string, string>, form: HTMLElement | null) => {
    failed.current = form
    setErrors(found)
  }

  const run = async (form: HTMLElement | null) => {
    if (isRunning.current) return
    setError(undefined)
    const result = schema.safeParse(values)
    if (!result.success) {
      const found: Record<string, string> = {}
      for (const issue of result.error.issues) found[issue.path.join('.')] ??= issue.message
      return fail(found, form)
    }
    setErrors({})
    isRunning.current = true
    setBusy(true)
    try {
      await onSubmit(result.data, set)
    } catch (problem) {
      followSession(problem)
      if (!(problem instanceof ApiError)) {
        setError('Something went wrong. Please try again.')
        // A mistake in the code. Nobody waits for this, so the browser reports it as an error of the page, which also fails the tests.
        throw problem
      }
      const fields = Object.entries(problem.fields).map(([name, [message = '']]) => [name, message] as const)
      if (fields.length) fail(Object.fromEntries(fields), form)
      setError(problem.message)
    } finally {
      isRunning.current = false
      setBusy(false)
    }
  }

  return {
    values,
    error,
    isBusy,
    set,
    field: (name) => ({
      name,
      value: values[name],
      onChange: (value) => {
        setValues((current) => ({ ...current, [name]: value }))
        setErrors(({ [name]: _, ...others }) => others)
      },
      error: errors[name],
    }),
    submit: (event) => {
      event?.preventDefault()
      void run(event ? (event.currentTarget as HTMLElement) : null)
    },
  }
}
