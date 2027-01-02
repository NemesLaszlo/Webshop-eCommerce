import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { FileStore } from './fileStore.ts'

/** Parts with a slash between them. No part starts with a dot, so none of them leads out of the folder, on Windows as well. */
const SAFE_NAME = /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/

/**
 * A folder beside the files, for those that are still being written. It is as good as empty, so what an interrupted `save` left is found
 * there without reading the names of all pictures. `SAFE_NAME` allows no such name, so it is never that of a file.
 */
const UNFINISHED = '~unfinished'

const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT'

/** Files in a folder of the server, or on a share that is mounted there. */
export class FolderStore implements FileStore {
  private readonly folder: string

  constructor(folder: string) {
    this.folder = resolve(folder)
  }

  async save(name: string, content: Buffer): Promise<void> {
    const path = this.toPath(name)
    // Under its own name, a file is always complete, also when the server stops in the middle or the disk is full. The other name is a new
    // one each time, because the same file can be saved twice at the same moment, also by two servers on one share.
    const unfinished = join(dirname(path), UNFINISHED, `${basename(path)}~${randomUUID()}`)
    await mkdir(dirname(unfinished), { recursive: true })
    try {
      await writeFile(unfinished, content, { flush: true })
      await rename(unfinished, path)
    } catch (error) {
      await rm(unfinished, { force: true }).catch(() => {})
      throw error
    }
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
    // First what is left of a `save` that was interrupted, so that an error here leaves the file for the next try.
    const folder = join(dirname(path), UNFINISHED)
    const unfinished = (await namesIn(folder)).filter((other) => other.startsWith(`${basename(path)}~`)).map((other) => join(folder, other))
    // The one with only a `~` is from a version that had no folder for them.
    for (const file of [...unfinished, `${path}~`, path]) await rm(file, { force: true })
  }

  private toPath(name: string): string {
    if (!SAFE_NAME.test(name)) throw new Error('This is not a name for a file of the shop')
    return join(this.folder, name)
  }
}

async function namesIn(folder: string): Promise<string[]> {
  try {
    return await readdir(folder)
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}
