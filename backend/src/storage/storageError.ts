/**
 * Something that a storage could not do. The error behind it is described, but not kept as the cause: those of the packages can hold
 * headers, keys and settings, and everything that is thrown gets into the log.
 */
export class StorageError extends Error {
  constructor(problem: string, error: unknown) {
    super(`${problem}: ${describe(error)}`)
    this.name = 'StorageError'
  }
}

/** Such as "ENOTFOUND" or "AccessDenied, status 403". The message only when there is no code, or when a package is missing, to name it. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error'
  // The package of Amazon has the code in the name, and the status in `$metadata`.
  const { code, statusCode, $metadata } = error as { code?: unknown; statusCode?: unknown; $metadata?: { httpStatusCode?: unknown } }
  const status = $metadata?.httpStatusCode ?? statusCode
  const name = typeof code === 'string' && code !== 'ERR_MODULE_NOT_FOUND' ? code : typeof status === 'number' ? error.name : error.message
  return typeof status === 'number' ? `${name}, status ${status}` : name
}
