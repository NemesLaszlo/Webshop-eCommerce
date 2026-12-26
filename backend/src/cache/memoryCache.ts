import type { Cache } from './cache.ts'

/** What an entry takes next to its text, in bytes. It also limits how many small ones there can be, because visitors can ask for any range of prices. */
const ENTRY_SIZE = 250

interface Entry {
  group: string
  value: Promise<unknown>
  expiresAt: number
  /** 0 while it is being loaded. */
  size: number
}

/**
 * About what an entry takes, in bytes. Node cannot say it. Pages of products take 1.7 bytes for each character of their JSON, and writing
 * that takes much less time than loading them did.
 */
const sizeOf = (name: string, value: unknown): number => ENTRY_SIZE + 2 * (name.length + JSON.stringify(value).length)

/** In the memory of this server. Another server does not see it, and does not notice when it is cleared. */
export class MemoryCache implements Cache {
  /** The entry that was not used for the longest time comes first. */
  private readonly entries = new Map<string, Entry>()
  private readonly maxSize: number
  private size = 0

  /** When it takes more than this many bytes, it gives up what was not used for the longest time. */
  constructor(maxSize: number) {
    this.maxSize = maxSize
  }

  read<T>(group: string, key: string, lifetime: number, load: () => Promise<T>): Promise<T> {
    const name = `${group}:${key}`
    const known = this.entries.get(name)
    if (known) this.remove(name, known)
    const entry = known && known.expiresAt > Date.now() ? known : { group, value: load(), expiresAt: Date.now() + lifetime, size: 0 }
    this.entries.set(name, entry)
    this.size += entry.size
    if (entry !== known) entry.value.then((value) => this.keep(name, entry, value), () => this.remove(name, entry))
    return entry.value as Promise<T>
  }

  /** What is being loaded goes too, and is not kept when it comes. */
  async clear(group: string): Promise<void> {
    for (const [name, entry] of this.entries) if (entry.group === group) this.remove(name, entry)
  }

  close(): void {
    this.entries.clear()
    this.size = 0
  }

  private keep(name: string, entry: Entry, value: unknown): void {
    if (this.entries.get(name) !== entry) return
    entry.size = sizeOf(name, value)
    this.size += entry.size
    // It would push out all the others first, and then itself.
    if (entry.size > this.maxSize) this.remove(name, entry)
    for (const [oldName, old] of this.entries) {
      if (this.size <= this.maxSize) return
      this.remove(oldName, old)
    }
  }

  /** Only this one, and not a newer entry with the same name. */
  private remove(name: string, entry: Entry): void {
    if (this.entries.get(name) !== entry) return
    this.entries.delete(name)
    this.size -= entry.size
  }
}
