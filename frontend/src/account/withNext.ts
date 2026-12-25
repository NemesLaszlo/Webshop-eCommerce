/** Another page to sign in or register, which leads on to the same place. Its link replaces the page, so that Back leaves both. */
export function withNext(path: string, params: URLSearchParams): string {
  const next = params.get('next')
  return next ? `${path}?next=${encodeURIComponent(next)}` : path
}
