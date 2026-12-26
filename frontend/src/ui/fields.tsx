import { Minus, Plus } from 'lucide-react'
import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import type { FieldProps } from '../lib/useForm.ts'
import { FIELD } from './styles.ts'

interface FrameProps {
  label: string
  hint?: ReactNode
  error?: string | undefined
  isLabelHidden?: boolean
  className?: string
  children: (id: string, describedBy: string | undefined) => ReactNode
}

/** The label, the hint and the error around every control. */
export function FieldFrame({ label, hint, error, isLabelHidden = false, className = '', children }: FrameProps) {
  const id = useId()
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className={isLabelHidden ? 'sr-only' : 'mb-1.5 block w-fit text-sm font-medium'}>{label}</label>
      {children(id, error ? `${id}-error` : hint ? `${id}-hint` : undefined)}
      {error && <p id={`${id}-error`} className="mt-1 text-sm text-danger">{error}</p>}
      {hint && !error && <p id={`${id}-hint`} className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">{hint}</p>}
    </div>
  )
}

type TextFieldProps = Omit<FieldProps<string>, 'value'> & { value: string | undefined; label: string; hint?: ReactNode; isLabelHidden?: boolean; className?: string; isSecret?: boolean; button?: ReactNode }
  & Pick<InputHTMLAttributes<HTMLInputElement>, 'type' | 'autoComplete' | 'inputMode'>

/** Pasted text can hold tabs and other characters that nobody sees. The server refuses them, so they become spaces here. */
const toOneLine = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')

export function TextField({ label, hint, error, isLabelHidden = false, className = '', isSecret = false, button, value, onChange, type = 'text', ...props }: TextFieldProps) {
  return (
    <FieldFrame label={label} hint={hint} error={error} isLabelHidden={isLabelHidden} className={className}>
      {(id, describedBy) => (
        <div className="relative">
          <input
            {...props} id={id} type={type} value={value ?? ''} aria-invalid={Boolean(error)} aria-describedby={describedBy}
            onChange={(event) => onChange(isSecret ? event.target.value : toOneLine(event.target.value))} className={`${FIELD} ${button ? 'pr-16' : ''}`}
          />
          {button}
        </div>
      )}
    </FieldFrame>
  )
}

export function PasswordField(props: Omit<TextFieldProps, 'type' | 'isSecret' | 'button'>) {
  const [isVisible, setVisible] = useState(false)
  return (
    <TextField
      {...props} isSecret type={isVisible ? 'text' : 'password'}
      button={(
        <button type="button" aria-pressed={isVisible} onClick={() => setVisible(!isVisible)} className="absolute inset-y-0 right-0 w-16 rounded-md text-sm text-muted hover:text-ink">
          {isVisible ? 'Hide' : 'Show'}<span className="sr-only"> {props.label}</span>
        </button>
      )}
    />
  )
}

export function TextArea({ label, hint, error, value, onChange, name, rows = 4 }: FieldProps<string> & {
  label: string
  hint?: ReactNode
  rows?: number
}) {
  return (
    <FieldFrame label={label} hint={hint} error={error}>
      {(id, describedBy) => (
        <textarea
          id={id} name={name} rows={rows} value={value} aria-invalid={Boolean(error)} aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)} className={FIELD}
        />
      )}
    </FieldFrame>
  )
}

export function Checkbox({ label, value, onChange }: { label: ReactNode; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex w-fit items-center gap-2.5 py-1.5 text-sm">
      <input type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  )
}

/** A whole number with buttons to change it by one. */
export function QuantityField({ label, value, onChange, max }: { label: string; value: number; onChange: (value: number) => void; max: number }) {
  // While somebody types, the field may be empty. The number changes only when there is one.
  const [text, setText] = useState<string>()
  const set = (next: number) => onChange(Math.max(1, Math.min(max, next)))
  const button = 'flex w-10 shrink-0 items-center justify-center text-muted enabled:hover:bg-ink/8 enabled:hover:text-ink pointer-coarse:w-11'
  return (
    <div
      role="group" aria-label={label}
      className="flex min-h-10 w-32 overflow-hidden rounded-md border border-field bg-surface focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent pointer-coarse:min-h-11"
    >
      <button type="button" className={button} aria-label="One less" disabled={value <= 1} onClick={() => set(value - 1)}><Minus size={16} aria-hidden /></button>
      <input
        aria-label={label} inputMode="numeric" autoComplete="off" value={text ?? value} className="w-full min-w-0 bg-transparent text-center text-sm tabular-nums outline-none"
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, '').slice(0, 3)
          setText(digits)
          if (Number(digits) > 0) set(Number(digits))
        }}
        onBlur={() => setText(undefined)}
      />
      <button type="button" className={button} aria-label="One more" disabled={value >= max} onClick={() => set(value + 1)}><Plus size={16} aria-hidden /></button>
    </div>
  )
}
