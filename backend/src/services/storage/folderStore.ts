import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { FileStore } from './fileStore.ts'

/** Parts with a slash between them. No part starts with a dot, so none of them leads out of the folder, on Windows as well. */
const SAFE_NAME = /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/

/** Stands between the name of a file and the rest, until all of it is written. `SAFE_NAME` allows no such name, so it is never that of another file. */
const UNFINISHED = '~'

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
    // Under its own name, a file is always complete, also when the server stops in the middle or the disk is full. The other name is a new
    // one each time, because the same file can be saved twice at the same moment, also by two servers on one share.
    const unfinished = `${path}${UNFINISHED}${randomUUID()}`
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
    const [folder, start] = [dirname(path), `${basename(path)}${UNFINISHED}`]
    for (const name of await namesIn(folder)) if (name.startsWith(start)) await rm(join(folder, name), { force: true })
    await rm(path, { force: true })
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
