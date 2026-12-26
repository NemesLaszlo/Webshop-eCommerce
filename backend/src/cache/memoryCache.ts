import type { Cache } from './cache.ts'

/** Visitors can ask for any range of prices, so without a limit they could fill the memory. */
const MAX_ENTRIES = 1_000

interface Entry {
  value: Promise<unknown>
  expiresAt: number
}

/** In the memory of this server. Another server does not see it, and does not notice when it is cleared. */
export class MemoryCache implements Cache {
  /** In each group, the entry that was not used for the longest time comes first. */
  private readonly groups = new Map<string, Map<string, Entry>>()

  read<T>(group: string, key: string, lifetime: number, load: () => Promise<T>): Promise<T> {
    const entries = this.entriesOf(group)
    const known = entries.get(key)
    entries.delete(key)
    const entry = known && known.expiresAt > Date.now() ? known : { value: load(), expiresAt: Date.now() + lifetime }
    entries.set(key, entry)
    if (entry !== known) {
      entry.value.catch(() => {
        if (entries.get(key) === entry) entries.delete(key)
      })
      const [oldest] = entries.keys()
      if (entries.size > MAX_ENTRIES && oldest !== undefined) entries.delete(oldest)
    }
    return entry.value as Promise<T>
  }

  /** What is being loaded still belongs to the old entries, where nobody looks any more. */
  async clear(group: string): Promise<void> {
    this.groups.delete(group)
  }

  close(): void {
    this.groups.clear()
  }

  private entriesOf(group: string): Map<string, Entry> {
    const entries = this.groups.get(group) ?? new Map<string, Entry>()
    this.groups.set(group, entries)
    return entries
  }
}
