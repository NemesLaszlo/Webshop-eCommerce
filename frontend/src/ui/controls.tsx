import { CircleAlert, CircleCheck, ExternalLink, Info, type LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'
import { BUTTON_ICON, BUTTON_STYLES, LINK, type ButtonLook } from './styles.ts'
import { TONES, type Look } from './tones.ts'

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

/** To a page of somebody else, or to one of the shop that must not take the place of this one. It opens in a new tab. */
export const OutsideLink = ({ href, className = '', children }: { href: string; className?: string | undefined; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className={`${LINK} [overflow-wrap:anywhere] ${className}`}>
    {children}<ExternalLink size={14} aria-hidden className="ml-1 inline align-[-0.125em]" /><span className="sr-only">, opens a new tab</span>
  </a>
)

/** Opens the mail program. */
export const MailLink = ({ address }: { address: string }) => <a href={`mailto:${address}`} className={`${LINK} [overflow-wrap:anywhere]`}>{address}</a>

export function IconButton({ icon: Icon, label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return (
    <button
      type="button" aria-label={label} {...props}
      className={`inline-flex size-10 shrink-0 items-center justify-center rounded-md text-muted transition-colors enabled:hover:bg-ink/8 enabled:hover:text-ink pointer-coarse:size-11 ${className}`}
    >
      <Icon size={BUTTON_ICON} aria-hidden />
    </button>
  )
}

/** A message on a soft fill, always with an icon. */
export function Notice({ look: { tone, icon: Icon }, role, className = '', children }: { look: Look; role?: 'alert' | 'status'; className?: string; children: ReactNode }) {
  return (
    <div role={role} className={`flex gap-2.5 rounded-md px-3 py-2.5 text-sm [overflow-wrap:anywhere] ${TONES[tone]} ${className}`}>
      <Icon size={18} aria-hidden className="mt-px shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Something that did not work, read aloud at once. */
export const ErrorNote = ({ children }: { children: ReactNode }) => (children ? <Notice look={{ tone: 'red', icon: CircleAlert }} role="alert">{children}</Notice> : null)

export function Note({ isSuccess = false, children }: {
  /** For something that worked, and not only something to know. */
  isSuccess?: boolean
  children: ReactNode
}) {
  return <Notice look={isSuccess ? { tone: 'green', icon: CircleCheck } : { tone: 'blue', icon: Info }} role="status">{children}</Notice>
}

/** Something to type or to look for, as it is written. */
export const Code = ({ children }: { children: string }) => <code className="font-mono text-[0.92em]">{children}</code>
