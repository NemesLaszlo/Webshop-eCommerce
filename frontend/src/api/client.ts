import type { Endpoint, ErrorCode, ErrorDTO, RequestOf, ResponseOf } from '@webshop/shared'

/** `offline` when there was no answer of the shop, and `proxy_limit` when a proxy in front of it did not let the request through. */
export type ApiErrorCode = ErrorCode | 'offline' | 'proxy_limit'

/** An error that the server answered with, or why there is no answer. */
export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly fields: Record<string, string[]>

  constructor(code: ApiErrorCode, message: string, fields: Record<string, string[]> = {}) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.fields = fields
  }
}

export const hasCode = (error: unknown, ...codes: ApiErrorCode[]): boolean => error instanceof ApiError && codes.includes(error.code)

/** What an address can hold. */
type Values = Record<string, string | number | boolean | undefined>

/** Calls an endpoint of `@webshop/shared`. What it takes and what it returns comes from there. */
export async function call<E extends Endpoint>(endpoint: E, request: RequestOf<E>, signal?: AbortSignal): Promise<ResponseOf<E>> {
  const { params = {}, query = {}, body } = request as { params?: Values; query?: Values; body?: object }
  const path = endpoint.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(String(params[name])))
  const search = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) if (value !== undefined && value !== '') search.set(name, String(value))
  const response = await send(search.size ? `${path}?${search.toString()}` : path, {
    method: endpoint.method.toUpperCase(),
    ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    ...(signal && { signal }),
  })
  return (response.status === 204 ? undefined : await response.json()) as ResponseOf<E>
}

/** Sends bytes as they are. */
export async function sendBytes(url: string, body: Blob): Promise<void> {
  await send(url, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body })
}

async function send(url: string, init: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError('offline', 'The shop cannot be reached. Please check your connection.')
  }
  if (response.ok) return response
  // A proxy in front of the server answers with a page of its own when the server is down.
  const error = (await response.json().catch(() => null)) as ErrorDTO | null
  if (error?.code) throw new ApiError(error.code, error.message, error.fields)
  if (response.status === 413) throw new ApiError('proxy_limit', 'A proxy in front of the shop refuses requests of this size.')
  throw new ApiError('offline', 'The shop does not answer. Please try again in a minute.')
}
