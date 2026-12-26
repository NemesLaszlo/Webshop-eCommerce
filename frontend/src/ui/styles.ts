/** Classes that several controls share. The colors are in src/index.css. */

const BUTTON = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-4 text-sm font-medium whitespace-nowrap pointer-coarse:min-h-11'
/**
 * The looks of a button, also for links that look like one. `primary` is for the main action, one in each view.
 * `not-disabled` and not `enabled`, which a link never is.
 */
export const BUTTON_STYLES = {
  primary: `${BUTTON} bg-accent text-on-accent not-disabled:hover:opacity-90`,
  plain: `${BUTTON} border border-line bg-surface text-ink not-disabled:hover:border-field`,
  quiet: `${BUTTON} text-ink not-disabled:hover:bg-ink/8`,
  danger: `${BUTTON} border border-danger text-danger not-disabled:hover:bg-danger/8`,
}
export type ButtonLook = keyof typeof BUTTON_STYLES

export const LINK = 'text-accent underline underline-offset-3 hover:no-underline'
export const CARD = 'rounded-lg border border-line bg-surface'
export const FIELD = `min-h-10 w-full rounded-md border border-field bg-surface px-3 py-2 text-sm text-ink not-aria-invalid:hover:border-ink aria-invalid:border-danger
  disabled:opacity-60 pointer-coarse:min-h-11`
export const TITLE = 'text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]'

/** A list that opens, and one line in it. `isActive` is where the arrow keys or the pointer are. */
export const PANEL = 'overflow-y-auto rounded-lg border border-line bg-surface p-1 text-ink shadow-lg'
export const optionStyle = (isActive: boolean) =>
  `flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2.5 text-sm pointer-coarse:min-h-11 ${isActive ? 'bg-accent/12' : ''}`

/** For what is still shown while something newer is on its way. A short wait is not worth a change. */
export const whenOld = (isOld: boolean) => (isOld ? 'opacity-60 transition-opacity delay-200' : '')
