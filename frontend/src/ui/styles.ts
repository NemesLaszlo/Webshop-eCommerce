/** Classes that several controls share. The colors are in src/index.css. */

const BUTTON = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-4 text-sm font-medium whitespace-nowrap pointer-coarse:min-h-11'
/** The looks of a button, also for links that look like one. `primary` is for the main action, one in each view. */
export const BUTTON_STYLES = {
  primary: `${BUTTON} bg-accent text-on-accent enabled:hover:opacity-90`,
  plain: `${BUTTON} border border-line bg-surface text-ink enabled:hover:border-field`,
  quiet: `${BUTTON} text-ink enabled:hover:bg-ink/8`,
  danger: `${BUTTON} border border-danger text-danger enabled:hover:bg-danger/8`,
}
export type ButtonLook = keyof typeof BUTTON_STYLES

export const LINK = 'text-accent underline underline-offset-3 hover:no-underline'
export const CARD = 'rounded-lg border border-line bg-surface'
export const FIELD = `min-h-10 w-full rounded-md border border-field bg-surface px-3 py-2 text-sm text-ink not-aria-invalid:hover:border-ink aria-invalid:border-danger
  disabled:opacity-60 pointer-coarse:min-h-11`
export const TITLE = 'text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]'
