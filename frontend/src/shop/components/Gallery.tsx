import { useState } from 'react'
import { ProductImage } from '../../ui/shopParts.tsx'

/** The pictures of a product. The small ones choose which one is shown large. */
export function Gallery({ imageIds, name, category }: { imageIds: string[]; name: string; category: string }) {
  const [chosen, setChosen] = useState(0)
  // The product can come back from the server with fewer pictures.
  const current = Math.min(chosen, Math.max(0, imageIds.length - 1))
  return (
    <div className="min-w-0">
      <ProductImage
        imageId={imageIds[current] ?? null} size="large" category={category} isFirst className="rounded-lg border border-line"
        alt={imageIds.length > 1 ? `${name}, picture ${current + 1} of ${imageIds.length}` : name}
      />
      {imageIds.length > 1 && (
        <ul aria-label="Pictures" className="mt-3 flex flex-wrap gap-2">
          {imageIds.map((id, i) => (
            <li key={id}>
              <button
                type="button" aria-label={`Show picture ${i + 1}`} aria-pressed={i === current} onClick={() => setChosen(i)}
                className="block w-16 overflow-hidden rounded-md border-2 border-line transition-colors hover:border-field aria-pressed:border-accent"
              >
                <ProductImage imageId={id} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
