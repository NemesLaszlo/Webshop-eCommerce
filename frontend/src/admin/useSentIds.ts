import { useRef } from 'react'

/**
 * Ids for changes that must count only once, by what is in them. When the answer to a change was lost, the same change goes out again
 * with the same id, and the server knows it. `forget` an id when its change has arrived: from then on, the same change is a second one.
 * Without an id, it forgets all of them.
 */
export function useSentIds(): { idOf: (content: unknown) => string; forget: (id?: string) => void } {
  const ids = useRef(new Map<string, string>())
  return {
    idOf: (content) => {
      const key = JSON.stringify(content)
      const id = ids.current.get(key) ?? crypto.randomUUID()
      ids.current.set(key, id)
      return id
    },
    forget: (id) => {
      for (const [key, known] of ids.current) if (id === undefined || known === id) ids.current.delete(key)
    },
  }
}
