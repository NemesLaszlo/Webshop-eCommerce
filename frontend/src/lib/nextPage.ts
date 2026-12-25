/** Where to go after signing in. Only an address of this shop, or a link could lead somebody to a copy of it. */
export function readNextPage(params: URLSearchParams): string {
  const next = params.get('next') ?? ''
  const url = URL.canParse(next, window.location.origin) ? new URL(next, window.location.origin) : null
  return next.startsWith('/') && url?.origin === window.location.origin ? url.pathname + url.search : '/'
}
