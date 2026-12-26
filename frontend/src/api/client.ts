import type { Endpoint, ErrorCode, ErrorDTO, RequestOf, ResponseOf } from '@webshop/shared'

/** An error that the server answered with, or `offline` when there was no answer. */
export class ApiError extends Error {
  readonly code: ErrorCode | 'offline'
  readonly fields: Record<string, string[]>

  constructor(code: ErrorCode | 'offline', message: string, fields: Record<string, string[]> = {}) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.fields = fields
  }
}

export const hasCode = (error: unknown, ...codes: (ErrorCode | 'offline')[]): boolean => error instanceof ApiError && codes.includes(error.code)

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

export async function uploadImage(file: File): Promise<{ id: string }> {
  return (await (await send('/api/admin/images', { method: 'POST', body: file })).json()) as { id: string }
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
  throw error?.code ? new ApiError(error.code, error.message, error.fields) : new ApiError('offline', 'The shop does not answer. Please try again in a minute.')
}
