import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { FileStore } from './fileStore.ts'

/** Parts with a slash between them. No part starts with a dot, so none of them leads out of the folder, on Windows as well. */
const SAFE_NAME = /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/

const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT'

/** Files in a folder of the server, or on a share that is mounted there. */
export class FolderStore implements FileStore {
  private readonly folder: string

  constructor(folder: string) {
    this.folder = resolve(folder)
  }

  async save(name: string, content: Buffer): Promise<void> {
    const path = this.toPath(name)
    await mkdir(dirname(path), { recursive: true })
    // Under its own name, a file is always complete, also when the server stops in the middle or the disk is full.
    await writeFile(toUnfinished(path), content, { flush: true })
    await rename(toUnfinished(path), path)
  }

  async read(name: string): Promise<Buffer | null> {
    try {
      return await readFile(this.toPath(name))
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
  }

  async delete(name: string): Promise<void> {
    const path = this.toPath(name)
    // Also what is left of a `save` that was interrupted.
    for (const file of [toUnfinished(path), path]) await rm(file, { force: true })
  }

  private toPath(name: string): string {
    if (!SAFE_NAME.test(name)) throw new Error('This is not a name for a file of the shop')
    return join(this.folder, name)
  }
}

/** `SAFE_NAME` allows no such name, so it is never that of another file. */
const toUnfinished = (path: string): string => `${path}~`
