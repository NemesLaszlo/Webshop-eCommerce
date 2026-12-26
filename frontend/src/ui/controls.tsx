import { CircleAlert, CircleCheck, Info, type LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'
import { BUTTON_STYLES, LINK, NOTICE, type ButtonLook } from './styles.ts'
import { TONES } from './tones.ts'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { look?: ButtonLook; isBusy?: boolean }

/** While it is busy, it cannot be pressed again, but it keeps the focus and its place. */
export function Button({ look = 'plain', isBusy = false, className = '', type = 'button', 'aria-disabled': isDisabled, onClick, children, ...props }: ButtonProps) {
  return (
    <button
      {...props} type={type} aria-disabled={isBusy || isDisabled} className={`${BUTTON_STYLES[look]} ${isBusy ? 'opacity-60' : ''} ${className}`}
      onClick={(event) => (isBusy ? event.preventDefault() : onClick?.(event))}
    >
      {children}
    </button>
  )
}

export function ButtonLink({ look = 'plain', className = '', ...props }: LinkProps & { look?: ButtonLook }) {
  return <Link {...props} className={`${BUTTON_STYLES[look]} ${className}`} />
}

export const TextLink = ({ className = '', ...props }: LinkProps) => <Link {...props} className={`${LINK} ${className}`} />

export function IconButton({ icon: Icon, label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return (
    <button
      type="button" aria-label={label} {...props}
      className={`inline-flex size-10 shrink-0 items-center justify-center rounded-md text-muted transition-colors enabled:hover:bg-ink/8 enabled:hover:text-ink pointer-coarse:size-11 ${className}`}
    >
      <Icon size={18} aria-hidden />
    </button>
  )
}

const NOTICE_ICON = 'mt-px shrink-0'

/** Something that did not work, read aloud at once. */
export function ErrorNote({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className={`${NOTICE} ${TONES.red}`}><CircleAlert size={18} aria-hidden className={NOTICE_ICON} /><span className="min-w-0">{children}</span></p> : null
}

export function Note({ isSuccess = false, children }: {
  /** For something that worked, and not only something to know. */
  isSuccess?: boolean
  children: ReactNode
}) {
  const Icon = isSuccess ? CircleCheck : Info
  return <div role="status" className={`${NOTICE} ${isSuccess ? TONES.green : TONES.blue}`}><Icon size={18} aria-hidden className={NOTICE_ICON} /><div className="min-w-0">{children}</div></div>
}
