import { StorageError } from './storageError.ts'

/**
 * For one request with all its repetitions. Shorter than what the server has for finishing its work when it stops, so a picture that is
 * being read still arrives. An upload sends two requests and can be cut off. Then `ImageService.deleteUnused` removes what is there of it.
 */
const TIMEOUT = 6_000

/** Sends a request to a storage service. It ends after some seconds, because a service that hangs must not keep the requests of customers. */
export async function askService<T>(purpose: string, request: (abortSignal: AbortSignal) => Promise<T>): Promise<T> {
  const abortSignal = AbortSignal.timeout(TIMEOUT)
  try {
    return await request(abortSignal)
  } catch (error) {
    throw new StorageError(`The storage could not ${purpose}`, abortSignal.aborted ? new Error('it took too long') : error)
  }
}
