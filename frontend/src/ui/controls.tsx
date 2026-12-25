import type { LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'
import { BUTTON_STYLES, LINK, type ButtonLook } from './styles.ts'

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
  return <Link {...props} className={`${BUTTON_STYLES[look].replaceAll('enabled:', '')} ${className}`} />
}

export const TextLink = ({ className = '', ...props }: LinkProps) => <Link {...props} className={`${LINK} ${className}`} />

export function IconButton({ icon: Icon, label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return (
    <button
      type="button" aria-label={label} {...props}
      className={`inline-flex size-10 shrink-0 items-center justify-center rounded-md text-muted enabled:hover:bg-ink/8 enabled:hover:text-ink pointer-coarse:size-11 ${className}`}
    >
      <Icon size={18} aria-hidden />
    </button>
  )
}

/** Something that did not work, read aloud at once. */
export function ErrorNote({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="rounded-md border border-danger px-3 py-2 text-sm text-danger">{children}</p> : null
}

export function Note({ children }: { children: ReactNode }) {
  return <div role="status" className="rounded-md border border-line bg-sunken px-3 py-2 text-sm">{children}</div>
}
